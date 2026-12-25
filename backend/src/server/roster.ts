import type { Prisma, Match, MatchGameRecord, MatchScore, MatchSignup, Team } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { notifyWaitlistPromotion } from '@/server/waitlist-notifications';
import { RANK_FEES, reducedDraftRank } from '@/lib/fee-reduction';
import { badRequest } from '@/server/api';
import { balanceDraft } from '@/lib/draft-balance';
import {
  CUSTOM_FORMAT,
  EIGHT_TEAM_FORMAT,
  boForRound,
  boScoreHint,
  isValidBoScore,
  matchTeamLimit,
} from '@/lib/admin-options';
import { eightTeamSemifinals } from '@/lib/eight-team-semifinals';
import { statusStillBlocked } from '@/server/permissions';
import { awardHeroProtectionCard } from '@/server/hero-protection';
import { settleMarketsForRegularScore } from '@/server/market-settlement';
import { rewardLiveStreamers } from '@/server/stream-rewards';
import { streamDay } from '@/server/live-streams';
import { distributeMatchPrizes } from '@/server/prize';
import {
  activeMatchTeamWhere,
  assertCaptainTeamsReady,
  cleanupCaptainLogo,
} from '@/server/captain-teams';

/**
 * 队伍、轮次与比分的领域逻辑（迁移自原 Flask 服务的 _pair_teams / rank_fee /
 * match_budget / _score_map / _get_score / _team_score）。
 */

export const POSITIONS = ['TOP', 'JUG', 'MID', 'ADC', 'SUP'] as const;
export type Position = (typeof POSITIONS)[number];

export function isPosition(value: unknown): value is Position {
  return typeof value === 'string' && (POSITIONS as readonly string[]).includes(value);
}

// 未定段/空 = 0；降费卡只改变排序，不改变这里的真实费用。
export function rankFee(rank: string | null | undefined) {
  return RANK_FEES[rank ?? ''] ?? 0;
}

type SignWithRank = MatchSignup & { user?: { profile?: { rank: string } | null } | null };

/** 报名记录的有效段位：优先用户当前段位（改段位后实时生效），回退到报名快照。 */
export function signRank(sign: SignWithRank) {
  return sign.user?.profile?.rank || sign.rankAtSignup || '';
}

/** 每队动态预算 = ceil(选手池总费用 / 队伍数) + 1 宽松费（防止预算卡死凑不齐 5 人）。 */
export async function matchBudget(matchId: number, db: Prisma.TransactionClient = prisma) {
  const [signs, teamCount] = await Promise.all([
    db.matchSignup.findMany({
      relationLoadStrategy: 'join',
      where: { matchId, isWaitlisted: false },
      include: { user: { select: { profile: { select: { rank: true } } } } },
    }),
    db.team.count({ where: activeMatchTeamWhere(matchId) }),
  ]);
  const total = signs.reduce((sum, sign) => sum + rankFee(signRank(sign)), 0);
  return budgetForTeamCount(total, teamCount);
}

export function budgetForTeamCount(total: number, teamCount: number) {
  if (teamCount <= 0) return Math.max(total, 1);
  return Math.max(1, Math.ceil(total / teamCount) + 1);
}

export type TeamPair = [number, number | null];

/** 对阵配对：手动选的对战排第一，其余队伍继续两两配对（缺队补 null → 待定）。 */
export function pairTeams(
  match: Pick<Match, 'teamOneId' | 'teamTwoId'>,
  teams: Pick<Team, 'id'>[],
): TeamPair[] {
  const teamIds = new Set(teams.map((team) => team.id));
  const pairs: TeamPair[] = [];
  let used = new Set<number>();

  if (
    match.teamOneId &&
    match.teamTwoId &&
    teamIds.has(match.teamOneId) &&
    teamIds.has(match.teamTwoId)
  ) {
    pairs.push([match.teamOneId, match.teamTwoId]);
    used = new Set([match.teamOneId, match.teamTwoId]);
  }

  const rest = teams.filter((team) => !used.has(team.id)).map((team) => team.id);
  for (let index = 0; index < rest.length; index += 2) {
    pairs.push([rest[index], rest[index + 1] ?? null]);
  }

  if (!pairs.length && teams.length) {
    pairs.push([teams[0].id, teams[1]?.id ?? null]);
  }
  return pairs;
}

type ScoreMap = Map<string, [number, number]>;

type ScoreRow = Pick<MatchScore, 'roundNo' | 'teamOneId' | 'teamTwoId' | 'scoreOne' | 'scoreTwo'>;

const scoreKey = (roundNo: number, teamOneId: number, teamTwoId: number) =>
  `${roundNo}:${teamOneId}:${teamTwoId}`;

/** 手动战果查找表（优先于按战绩统计）。 */
export function scoreMap(scores: ScoreRow[]): ScoreMap {
  const map: ScoreMap = new Map();
  for (const score of scores) {
    map.set(scoreKey(score.roundNo, score.teamOneId, score.teamTwoId), [
      score.scoreOne,
      score.scoreTwo,
    ]);
  }
  return map;
}

type ScoreRecord = Pick<MatchGameRecord, 'userId' | 'gameNo' | 'result'>;

/** 对阵比分：按小局统计两队各自 win 数（小局内同队多名胜者算 1 分）。 */
export function teamScore(
  records: ScoreRecord[],
  userTeam: Map<number, number>,
  teamOneId: number,
  teamTwoId: number | null,
): [number, number] {
  const games = new Map<number, ScoreRecord[]>();
  for (const record of records) {
    const teamId = userTeam.get(record.userId);
    if (teamId !== teamOneId && teamId !== teamTwoId) continue;
    const bucket = games.get(record.gameNo) ?? [];
    bucket.push(record);
    games.set(record.gameNo, bucket);
  }

  let scoreOne = 0;
  let scoreTwo = 0;
  for (const [, gameRecords] of [...games].sort((a, b) => a[0] - b[0])) {
    const winsOne = gameRecords.filter(
      (r) => r.result === 'win' && userTeam.get(r.userId) === teamOneId,
    ).length;
    const winsTwo = gameRecords.filter(
      (r) => r.result === 'win' && userTeam.get(r.userId) === teamTwoId,
    ).length;
    if (winsOne > winsTwo) scoreOne += 1;
    else if (winsTwo > winsOne) scoreTwo += 1;
  }
  return [scoreOne, scoreTwo];
}

/** 取比分：手动设置的战果优先，否则按战绩统计。 */
export function resolveScore(
  map: ScoreMap,
  roundNo: number,
  teamOneId: number,
  teamTwoId: number | null,
  records: ScoreRecord[],
  userTeam: Map<number, number>,
): [number, number] {
  if (teamTwoId === null) return [0, 0];
  const direct = map.get(scoreKey(roundNo, teamOneId, teamTwoId));
  if (direct) return direct;
  const swapped = map.get(scoreKey(roundNo, teamTwoId, teamOneId));
  if (swapped) return [swapped[1], swapped[0]];
  return teamScore(records, userTeam, teamOneId, teamTwoId);
}

/** 单败淘汰允许的队伍数：2/4/8/16/32。 */
const VALID_TEAM_COUNTS = [2, 4, 6, 8, 16, 32];

export function isBracketTeamCount(count: number) {
  return VALID_TEAM_COUNTS.includes(count);
}

/** 单败淘汰总轮数 = log2(队伍数)，最少 1 轮。 */
export function totalRoundsFor(teamCount: number) {
  return Math.max(1, Math.round(Math.log2(Math.max(teamCount, 2))));
}

/**
 * 结束本轮：校验本轮全部对阵都已录入系列比分且分出胜负，固化本轮对阵，
 * 并把各组胜者按顺序配对成下一轮；只剩一组（决赛）时判定冠军并结束赛事。
 */
export async function endRound(
  matchId: number,
  wildcardTeamId?: number,
  actorId?: number,
  expectedRoundNo?: number,
) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) return { kind: 'not_found' as const };
  if (expectedRoundNo !== undefined && match.currentRound !== expectedRoundNo)
    return { kind: 'stale_round' as const };
  if (await statusStillBlocked(actorId, match.status === 'CREATED'))
    return { kind: 'not_started' as const };
  if (await statusStillBlocked(actorId, match.status === 'FINISHED'))
    return { kind: 'already_finished' as const };

  const teams = await prisma.team.findMany({
    where: activeMatchTeamWhere(matchId),
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  const teamLimit = matchTeamLimit(match.bo, match.customTeamCount);
  const sixTeamMode = teamLimit === 6;
  const fixedTeamCount =
    match.bo === CUSTOM_FORMAT || teamLimit === 2 || teamLimit === 6 || teamLimit === 8;
  if (
    fixedTeamCount
      ? teams.length !== teamLimit
      : !isBracketTeamCount(teams.length) || teams.length === 6
  ) {
    return { kind: 'bad_team_count' as const };
  }

  const roundNo = match.currentRound || 1;
  if (roundNo > totalRoundsFor(teams.length)) return { kind: 'already_finished' as const };

  // 当前轮对阵：优先用已固化的 MatchRound；第 1 轮未固化时按队伍顺序现场生成。
  const frozen = await prisma.matchRound.findMany({
    where: { matchId, roundNo },
    orderBy: { id: 'asc' },
  });
  const pairs: [number, number][] = frozen.length
    ? frozen.map((row) => [row.teamOneId, row.teamTwoId] as [number, number])
    : pairTeams(match, teams).filter((pair): pair is [number, number] => pair[1] !== null);
  if (!pairs.length) return { kind: 'empty' as const };

  const map = scoreMap(
    await prisma.matchScore.findMany({
      where: { matchId, roundNo },
      select: { roundNo: true, teamOneId: true, teamTwoId: true, scoreOne: true, scoreTwo: true },
    }),
  );

  const winners: number[] = [];
  const losers: number[] = [];
  for (const [teamOneId, teamTwoId] of pairs) {
    const direct = map.get(scoreKey(roundNo, teamOneId, teamTwoId));
    const swapped = map.get(scoreKey(roundNo, teamTwoId, teamOneId));
    let scoreOne: number;
    let scoreTwo: number;
    if (direct) {
      scoreOne = direct[0];
      scoreTwo = direct[1];
    } else if (swapped) {
      scoreOne = swapped[1];
      scoreTwo = swapped[0];
    } else {
      return { kind: 'no_score' as const };
    }
    if (scoreOne === scoreTwo) return { kind: 'tie' as const };
    winners.push(scoreOne > scoreTwo ? teamOneId : teamTwoId);
    losers.push(scoreOne > scoreTwo ? teamTwoId : teamOneId);
  }

  if (sixTeamMode && roundNo === 1) {
    if (wildcardTeamId === undefined) return { kind: 'wildcard_required' as const };
    if (!losers.includes(wildcardTeamId)) return { kind: 'invalid_wildcard' as const };
  }

  const lockRound = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`;
    const current = await tx.match.findUnique({
      where: { id: matchId },
      select: { currentRound: true, status: true },
    });
    if (!current || current.currentRound !== roundNo || current.status !== match.status)
      throw badRequest('赛事轮次或状态已变化，请刷新后重试');
    if (roundNo === 1 && match.bo === EIGHT_TEAM_FORMAT) {
      const latest = scoreMap(await tx.matchScore.findMany({ where: { matchId, roundNo } }));
      if (pairs.some(([one, two], index) => {
        const [s1, s2] = resolveScore(latest, roundNo, one, two, [], new Map());
        return s1 === s2 || (s1 > s2 ? one : two) !== winners[index];
      })) throw badRequest('首轮战果已变化，请刷新后重试');
    }
  };

  if (pairs.length === 1) {
    // 决赛：冠军出炉，赛事结束。
    const [finalTeamOneId, finalTeamTwoId] = pairs[0];
    const championTeamId = winners[0];
    const runnerupTeamId = championTeamId === finalTeamOneId ? finalTeamTwoId : finalTeamOneId;
    const finalSignups = await prisma.matchSignup.findMany({
      where: {
        matchId,
        teamId: { in: [championTeamId, runnerupTeamId] },
      },
      select: { userId: true, teamId: true },
    });
    const championUserIds = finalSignups
      .filter((s) => s.teamId === championTeamId)
      .map((s) => s.userId);
    const runnerupUserIds = finalSignups
      .filter((s) => s.teamId === runnerupTeamId)
      .map((s) => s.userId);
    await prisma.$transaction(async (tx) => {
      await lockRound(tx);
      await tx.matchRound.deleteMany({ where: { matchId, roundNo } });
      await tx.matchRound.createMany({
        data: pairs.map(([teamOneId, teamTwoId]) => ({
          matchId,
          roundNo,
          teamOneId,
          teamTwoId,
        })),
      });
      await tx.matchGameRecord.updateMany({
        where: { matchId, userId: { in: championUserIds } },
        data: { teamRank: 1 },
      });
      await tx.matchGameRecord.updateMany({
        where: { matchId, userId: { in: runnerupUserIds } },
        data: { teamRank: 2 },
      });
      await tx.match.update({
        where: { id: matchId },
        data: {
          status: 'FINISHED',
          roundEnded: true,
          championTeamId,
          runnerupTeamId,
        },
      });
      // 原有夺冠返卡：任一轮实际用卡的冠军队选手，每人每赛事仍只奖励一张。
      const winningProtections = await tx.matchHeroProtection.findMany({
        where: {
          matchId,
          teamId: championTeamId,
          ownerId: { in: championUserIds },
          card: { consumedAt: { not: null } },
        },
        distinct: ['ownerId'],
        select: { ownerId: true },
      });
      for (const protection of winningProtections)
        await awardHeroProtectionCard(tx, protection.ownerId, matchId, 'CHAMPION');
    });
    // 冠军池发放（best-effort）：决赛固化名次后按最终名次给参赛队员发冠军币。
    const warning = await distributeMatchPrizes(matchId).then(
      () => undefined,
      (error: unknown) => {
        const code = (error as { code?: string } | null)?.code;
        console.error('Match prize settlement failed', { matchId, code });
        return '赛事已结束，冠军池结算未完成，请核对发放状态。';
      },
    );
    return { kind: 'ok' as const, roundNo, finished: true, championTeamId, warning };
  }

  // 半决赛及之前：胜者按顺序两两配对成下一轮。
  const nextRound = roundNo + 1;
  const nextPairs: {
    matchId: number;
    roundNo: number;
    teamOneId: number;
    teamTwoId: number;
  }[] = [];
  if (sixTeamMode && roundNo === 1) {
    // 六队模式：3 名胜者 + 1 张外卡晋级半决赛。
    // 外卡不能和它首轮所在对阵的胜者再次交手，因此让外卡对阵「不同组的胜者」，
    // 其余两名胜者互相配对（外卡对阵固定放第二组，与展示顺序保持一致）。
    const wildcardGroup = pairs.findIndex(([a, b]) => a === wildcardTeamId || b === wildcardTeamId);
    const wildcardOpponent = winners.find((_, index) => index !== wildcardGroup);
    const remaining = winners.filter((winner) => winner !== wildcardOpponent);
    nextPairs.push({
      matchId,
      roundNo: nextRound,
      teamOneId: remaining[0],
      teamTwoId: remaining[1],
    });
    nextPairs.push({
      matchId,
      roundNo: nextRound,
      teamOneId: wildcardOpponent!,
      teamTwoId: wildcardTeamId!,
    });
  } else {
    for (let index = 0; index < winners.length; index += 2) {
      if (winners[index + 1] === undefined) continue;
      nextPairs.push({
        matchId,
        roundNo: nextRound,
        teamOneId: winners[index],
        teamTwoId: winners[index + 1],
      });
    }
  }
  await prisma.$transaction(async (tx) => {
    await lockRound(tx);
    await tx.matchRound.deleteMany({ where: { matchId, roundNo } });
    await tx.matchRound.createMany({
      data: pairs.map(([teamOneId, teamTwoId]) => ({ matchId, roundNo, teamOneId, teamTwoId })),
    });
    await tx.matchRound.deleteMany({ where: { matchId, roundNo: nextRound } });
    await tx.matchRound.createMany({ data: nextPairs });
    await tx.match.update({
      where: { id: matchId },
      data: { currentRound: nextRound, roundEnded: true },
    });
  });
  return { kind: 'ok' as const, roundNo, finished: false, championTeamId: null };
}

async function rewardRegularStreamRound(
  tx: Prisma.TransactionClient,
  match: Match,
  result: { roundNo: number; teamOneId: number; teamTwoId: number; scoreOne: number; scoreTwo: number },
  earlySemifinal: boolean,
) {
  const { day, start, end } = streamDay(new Date());
  const date = match.date ?? match.createdAt;
  const { roundNo, teamOneId, teamTwoId, scoreOne, scoreTwo } = result;
  if (match.status !== 'LIVE' || date < start || date >= end) return;
  if (!isValidBoScore(boForRound(match.bo, roundNo, match.roundFormats), scoreOne, scoreTwo)) return;

  const participants = await tx.matchSignup.findMany({
    where: {
      matchId: match.id,
      teamId: { in: [teamOneId, teamTwoId] },
      isWaitlisted: false,
      user: { liveStreamRooms: { some: {} } },
    },
    select: { userId: true },
  });
  if (!participants.length) return;
  // 提前确定的八队半决赛已在比分写入前校验过。其余场次按正式轮次和已确定对阵核对。
  if (!earlySemifinal) {
    if (roundNo !== match.currentRound) return;
    const frozen = await tx.matchRound.findMany({
      where: { matchId: match.id, roundNo },
      select: { teamOneId: true, teamTwoId: true },
    });
    const pairs = frozen.length || roundNo !== 1
      ? frozen.map((row) => [row.teamOneId, row.teamTwoId])
      : pairTeams(match, await tx.team.findMany({
          where: activeMatchTeamWhere(match.id),
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          select: { id: true },
        }));
    if (!pairs.some(([one, two]) =>
      (one === teamOneId && two === teamTwoId) || (one === teamTwoId && two === teamOneId),
    )) return;
  }
  await rewardLiveStreamers(
    tx, { source: 'REGULAR', matchId: match.id, roundNo, name: match.name },
    participants.map((member) => member.userId), day,
  );
}

/** 手动设置某轮对战战果（几比几）。 */
export async function setScore(input: {
  matchId: number;
  roundNo: number;
  teamOneId: number;
  teamTwoId: number;
  scoreOne: number;
  scoreTwo: number;
}) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${input.matchId} FOR UPDATE`;
      const { matchId, roundNo, teamOneId, teamTwoId, scoreOne, scoreTwo } = input;
      const match = await tx.match.findUnique({ where: { id: matchId } });
      if (match?.bo === CUSTOM_FORMAT || match?.bo === EIGHT_TEAM_FORMAT) {
        if (match.bo === CUSTOM_FORMAT && roundNo > match.roundFormats.length)
          throw badRequest('轮次超出本场自定义赛程');
        const bo = boForRound(match.bo, roundNo, match.roundFormats);
        if (!isValidBoScore(bo, scoreOne, scoreTwo)) throw badRequest(boScoreHint(bo));
      }
      if (match?.bo === EIGHT_TEAM_FORMAT && (roundNo === 1 || roundNo === 2)) {
        const frozen = await tx.matchRound.findMany({
          where: { matchId, roundNo: { in: [1, 2] } },
          orderBy: { id: 'asc' },
        });
        const firstRound = frozen.filter((row) => row.roundNo === 1);
        const quarterfinals = firstRound.length
          ? firstRound.map(({ teamOneId, teamTwoId }) => [teamOneId, teamTwoId] as const)
          : pairTeams(match, await tx.team.findMany({
              where: activeMatchTeamWhere(matchId),
              orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
              select: { id: true },
            }));
        const scores = await tx.matchScore.findMany({ where: { matchId, roundNo: 1 } });
        const semifinals = match.currentRound > 1
          ? frozen.filter((row) => row.roundNo === 2)
          : eightTeamSemifinals(quarterfinals, scores);
        if (roundNo === 2) {
          const ready = match.currentRound > 1 || match.status === 'LIVE';
          if (!ready || !semifinals.some((pair) =>
            (pair.teamOneId === teamOneId && pair.teamTwoId === teamTwoId) ||
            (pair.teamOneId === teamTwoId && pair.teamTwoId === teamOneId),
          )) throw badRequest('该半决赛对阵尚未确定，请刷新后重试');
        } else if (match.status === 'LIVE' || firstRound.length) {
          if (!quarterfinals.some(([one, two]) =>
            (one === teamOneId && two === teamTwoId) || (one === teamTwoId && two === teamOneId),
          )) throw badRequest('该对阵不属于首轮，请刷新后重试');

          const [oldOne, oldTwo] = resolveScore(scoreMap(scores), 1, teamOneId, teamTwoId, [], new Map());
          const oldWinner = oldOne === oldTwo ? null : oldOne > oldTwo ? teamOneId : teamTwoId;
          const newWinner = scoreOne > scoreTwo ? teamOneId : teamTwoId;
          const semifinal = oldWinner !== newWinner && semifinals.find(
            (pair) => pair.teamOneId === oldWinner || pair.teamTwoId === oldWinner,
          );
          if (semifinal) {
            const { teamOneId: one, teamTwoId: two } = semifinal;
            const [market, score] = await Promise.all([
              tx.matchMarket.findFirst({
                where: { matchId, matchRoundNo: 2, teamOneId: one, teamTwoId: two },
                select: { id: true },
              }),
              tx.matchScore.findFirst({
                where: { matchId, roundNo: 2, OR: [
                  { teamOneId: one, teamTwoId: two }, { teamOneId: two, teamTwoId: one },
                ] },
                select: { id: true },
              }),
            ]);
            if (match.currentRound > 1 || market || score)
              throw badRequest('半决赛已开盘、录入战果或正式晋级，不能更改该首轮对阵的胜方');
          }
          if (!firstRound.length && quarterfinals.length === 4) {
            await tx.matchRound.createMany({
              data: quarterfinals.flatMap(([one, two]) =>
                two === null ? [] : [{ matchId, roundNo: 1, teamOneId: one, teamTwoId: two }],
              ),
            });
          }
        }
      }
      const direct = await tx.matchScore.findUnique({
        where: {
          matchId_roundNo_teamOneId_teamTwoId: { matchId, roundNo, teamOneId, teamTwoId },
        },
      });
      if (direct) {
        await tx.matchScore.update({
          where: { id: direct.id },
          data: { scoreOne, scoreTwo },
        });
        await settleMarketsForRegularScore(tx, input);
        return;
      }

      const swapped = await tx.matchScore.findUnique({
        where: {
          matchId_roundNo_teamOneId_teamTwoId: {
            matchId,
            roundNo,
            teamOneId: teamTwoId,
            teamTwoId: teamOneId,
          },
        },
      });
      if (swapped) {
        await tx.matchScore.update({
          where: { id: swapped.id },
          data: { scoreOne: scoreTwo, scoreTwo: scoreOne },
        });
        await settleMarketsForRegularScore(tx, input);
        return;
      }

      await tx.matchScore.create({
        data: { matchId, roundNo, teamOneId, teamTwoId, scoreOne, scoreTwo },
      });
      await settleMarketsForRegularScore(tx, input);
      if (match) {
        const earlySemifinal = match.bo === EIGHT_TEAM_FORMAT && match.currentRound === 1 && roundNo === 2;
        await rewardRegularStreamRound(tx, match, input, earlySemifinal);
      }
    },
    { timeout: 30000 },
  );
}

/** 原地洗牌；随后依赖稳定排序保留完全相同条件下的随机次序。 */
function shuffle<T>(items: T[]) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [items[index], items[other]] = [items[other], items[index]];
  }
  return items;
}

/**
 * 一轮手动选人全部录完后更新下一轮选人顺位。
 * 每轮结束都按累计费用升序重新生成顺位，同费随机；降费卡只影响队长就位后的首轮排序。
 */
export async function reorderDraftAfterCompletedRound(
  matchId: number,
  transaction?: Prisma.TransactionClient,
  draftTeamIds?: readonly number[],
  pickedTeamId?: number,
): Promise<{ id: number; draftOrder: number; sortOrder?: number }[] | null> {
  if (!transaction) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;
      return reorderDraftAfterCompletedRound(matchId, tx, draftTeamIds, pickedTeamId);
    });
  }
  const db = transaction;
  const activeTeams = await db.team.findMany({
    relationLoadStrategy: 'join',
    where: activeMatchTeamWhere(matchId),
    include: { _count: { select: { signups: { where: { isWaitlisted: false, matchId } } } } },
    orderBy: [{ draftOrder: 'asc' }, { id: 'asc' }],
  });
  // 局部选人只影响选人顺位，全场满员时统一生成对阵。
  const allFull = activeTeams.every((team) => team._count.signups >= POSITIONS.length);
  const teams =
    draftTeamIds && !allFull
      ? activeTeams.filter((team) => draftTeamIds.includes(team.id))
      : activeTeams;
  // 提前组满的队伍不参与轮次判断。最后一轮每补齐一队，不能让剩余队伍重新抽签。
  const pending = teams.filter((team) => team._count.signups < POSITIONS.length);
  const completedRound = pending[0]?._count.signups ?? POSITIONS.length;
  if (
    !teams.length ||
    !completedRound ||
    pending.some((team) => team._count.signups !== completedRound) ||
    (completedRound === POSITIONS.length - 1 &&
      pickedTeamId !== undefined &&
      !pending.some((team) => team.id === pickedTeamId))
  )
    return null;
  const [signs, match] = await Promise.all([
    db.matchSignup.findMany({
      relationLoadStrategy: 'join',
      where: { matchId, teamId: { not: null }, isWaitlisted: false },
      include: { user: { select: { profile: { select: { rank: true } } } } },
      orderBy: [{ positionOrder: 'asc' }, { id: 'asc' }],
    }),
    db.match.findUniqueOrThrow({ where: { id: matchId } }),
  ]);

  const members = new Map<number, typeof signs>();
  for (const sign of signs) {
    if (!sign.teamId) continue;
    const teamMembers = members.get(sign.teamId) ?? [];
    teamMembers.push(sign);
    members.set(sign.teamId, teamMembers);
  }

  // 队长就位（每队1人）后生成首轮选人顺位；每队选入第2人后进入第二轮。
  const firstRound = completedRound === 1 && !match.feeCardFirstRoundDone;

  const nextOrder = shuffle(
    teams.map((team) => {
      const teamMembers = members.get(team.id) ?? [];
      const usedFee = teamMembers.reduce((sum, member) => sum + rankFee(signRank(member)), 0);
      const captain = teamMembers.find((member) => member.isCaptain) ?? teamMembers[0];
      const originalRank = signRank(captain);
      const full = team._count.signups >= POSITIONS.length;
      const reduced =
        !full && firstRound && captain.feeCardInventoryId ? reducedDraftRank(originalRank) : null;
      return {
        team,
        full,
        // 仅排序分数临时扣减，matchBudget / teamUsage / 分配预算校验仍用真实费用。
        draftFee: usedFee - (reduced ? rankFee(originalRank) - reduced.fee : 0),
      };
    }),
  ).sort((a, b) => Number(a.full) - Number(b.full) || a.draftFee - b.draftFee);

  const orders = nextOrder.map(({ team }, index) => ({
    id: team.id,
    draftOrder: index + 1,
    ...(allFull && match.status === 'CREATED' ? { sortOrder: index + 1 } : {}),
  }));
  const write = async (tx: Prisma.TransactionClient) => {
    await Promise.all(
      orders.map(({ id, ...data }) => tx.team.update({ where: { id }, data })),
    );
    if (firstRound)
      await tx.userInventory.updateMany({
        where: {
          status: 'RESERVED',
          feeCardSignup: { matchId, isWaitlisted: false, teamId: { not: null } },
        },
        data: { status: 'USED', usedAt: new Date() },
      });
    if (completedRound >= 2 && !match.feeCardFirstRoundDone)
      await tx.match.update({
        where: { id: matchId },
        data: { feeCardFirstRoundDone: true },
      });
  };
  await write(transaction);
  return orders;
}

/** 队伍名映射 + 每队已用费用。 */
export async function teamUsage(matchId: number) {
  const [teams, signs] = await Promise.all([
    prisma.team.findMany({
      where: activeMatchTeamWhere(matchId),
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    prisma.matchSignup.findMany({
      where: { matchId, isWaitlisted: false },
      include: { user: { include: { profile: { select: { rank: true } } } } },
    }),
  ]);
  const usedFee = new Map<number, number>();
  const memberCount = new Map<number, number>();
  for (const sign of signs) {
    if (!sign.teamId) continue;
    usedFee.set(sign.teamId, (usedFee.get(sign.teamId) ?? 0) + rankFee(signRank(sign)));
    memberCount.set(sign.teamId, (memberCount.get(sign.teamId) ?? 0) + 1);
  }
  return { teams, signs, usedFee, memberCount };
}

async function syncTeamCount(matchId: number) {
  const teamCount = await prisma.team.count({ where: activeMatchTeamWhere(matchId) });
  await prisma.match.update({ where: { id: matchId }, data: { teamCount } });
}

/** 队长固定为首位选入的成员；若队长离队，当前队内最早选入者自动接任。 */
async function ensureTeamCaptain(teamId: number, db: Prisma.TransactionClient = prisma) {
  const team = await db.team.findUnique({ where: { id: teamId }, include: { match: true } });
  if (team?.match.captainPosition) {
    await db.matchSignup.updateMany({ where: { teamId }, data: { isCaptain: false } });
    await db.matchSignup.updateMany({
      where: { teamId, mainPosition: team.match.captainPosition },
      data: { isCaptain: true },
    });
    return;
  }
  const members = await db.matchSignup.findMany({
    where: { teamId },
    select: { id: true, isCaptain: true },
    orderBy: [{ positionOrder: 'asc' }, { id: 'asc' }],
  });
  if (!members.length || members.some((member) => member.isCaptain)) return;
  await db.matchSignup.update({ where: { id: members[0].id }, data: { isCaptain: true } });
}

export async function createTeam(matchId: number, name: string, actorId?: number) {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`;
      const match = await tx.match.findUnique({ where: { id: matchId } });
      if (!match) return { kind: 'match_not_found' as const };
      if (await statusStillBlocked(actorId, match.status !== 'CREATED'))
        return { kind: 'match_started' as const };
      const teamCount = await tx.team.count({ where: activeMatchTeamWhere(matchId) });
      if (match.bo === CUSTOM_FORMAT && teamCount >= match.customTeamCount)
        throw badRequest(`本场自定义赛事最多 ${match.customTeamCount} 支队伍`);
      const maxOrder = await tx.team.aggregate({
        where: { matchId },
        _max: { sortOrder: true, draftOrder: true },
      });
      const sortOrder = (maxOrder._max.sortOrder ?? 0) + 1;
      const draftOrder = (maxOrder._max.draftOrder ?? 0) + 1;
      await tx.team.create({ data: { matchId, name, sortOrder, draftOrder } });
      await tx.match.update({
        where: { id: matchId },
        data: { teamCount: await tx.team.count({ where: activeMatchTeamWhere(matchId) }) },
      });
      return { kind: 'ok' as const };
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') return { kind: 'duplicate' as const };
    throw error;
  }
}

export async function createDraftTeams(matchId: number, names: string[], actorId: number) {
  return prisma.$transaction(async (tx) => {
    const [match] = await tx.$queryRaw<
      Pick<Match, 'status' | 'bo' | 'customTeamCount' | 'captainPosition'>[]
    >`SELECT status, bo, "customTeamCount", "captainPosition" FROM "Match" WHERE id = ${matchId} FOR UPDATE`;
    if (!match) return { kind: 'match_not_found' as const };
    if (await statusStillBlocked(actorId, match.status !== 'CREATED'))
      return { kind: 'match_started' as const };
    if (match.captainPosition) throw badRequest('请使用本场队长已设置的队伍');

    const teamSelect = {
      id: true,
      name: true,
      sortOrder: true,
      draftOrder: true,
      logo: true,
    } as const;
    const existing = await tx.team.findMany({ where: { matchId }, select: teamSelect });
    const byName = new Map(existing.map((team) => [team.name.trim().toUpperCase(), team]));
    const missing = names.filter((name) => !byName.has(name.toUpperCase()));
    const teamCount = existing.length + missing.length;
    if (match.bo === CUSTOM_FORMAT && missing.length && teamCount > match.customTeamCount)
      throw badRequest(`本场自定义赛事最多 ${match.customTeamCount} 支队伍`);

    if (missing.length) {
      const sortOrder = Math.max(0, ...existing.map((team) => team.sortOrder));
      const draftOrder = Math.max(0, ...existing.map((team) => team.draftOrder));
      const created = await tx.team.createManyAndReturn({
        data: missing.map((name, index) => ({
          matchId,
          name,
          sortOrder: sortOrder + index + 1,
          draftOrder: draftOrder + index + 1,
        })),
        select: teamSelect,
      });
      for (const team of created) byName.set(team.name.toUpperCase(), team);
      await tx.match.update({ where: { id: matchId }, data: { teamCount } });
    }
    return {
      kind: 'ok' as const,
      teamCount,
      teams: names.map((name) => {
        const team = byName.get(name.toUpperCase())!;
        return {
          id: team.id,
          name: team.name,
          logo: team.logo,
          sort_order: team.sortOrder,
          draft_order: team.draftOrder,
          player_count: 0,
          used_fee: 0,
        };
      }),
    };
  });
}

export async function deleteTeam(teamId: number, actorId?: number) {
  const team = await prisma.team.findUnique({ where: { id: teamId } });
  if (!team) return { kind: 'not_found' as const };
  const match = await prisma.match.findUnique({ where: { id: team.matchId } });
  if (!match) return { kind: 'match_not_found' as const };
  if (await statusStillBlocked(actorId, match.status !== 'CREATED'))
    return { kind: 'match_started' as const };
  // 队员移回未分配（外键为 SetNull，这里显式清空位置槽以便前端立即反映）
  await prisma.$transaction(async (tx) => {
    if (team.captainSignupId)
      await tx.matchSignup.update({
        where: { id: team.captainSignupId },
        data: { captainTeamName: '', captainTeamLogo: '' },
      });
    const signups = await tx.matchSignup.findMany({
      where: { teamId },
      select: { id: true, isWaitlisted: true, waitlistOrigin: true },
    });
    await Promise.all(
      signups.map((signup) =>
        tx.matchSignup.update({
          where: { id: signup.id },
          data: {
            teamId: null,
            teamPosition: '',
            positionOrder: 0,
            isCaptain: false,
            isWaitlisted: signup.isWaitlisted || signup.waitlistOrigin,
          },
        }),
      ),
    );
    await tx.team.delete({ where: { id: teamId } });
  });
  await syncTeamCount(team.matchId);
  if (team.captainSignupId) await cleanupCaptainLogo(team.logo);
  return { kind: 'ok' as const };
}

/** 重排队伍顺位：按传入的 teamIds 顺序写入 sortOrder（1..n），决定对战配对顺序。 */
export async function reorderTeams(matchId: number, teamIds: number[], actorId?: number) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) return { kind: 'match_not_found' as const };
  if (await statusStillBlocked(actorId, match.status !== 'CREATED'))
    return { kind: 'match_started' as const };
  const teams = await prisma.team.findMany({
    where: activeMatchTeamWhere(matchId),
    select: { id: true },
  });
  if (teams.length !== teamIds.length || new Set(teamIds).size !== teamIds.length) {
    return { kind: 'team_mismatch' as const };
  }
  const idSet = new Set(teams.map((team) => team.id));
  if (!teamIds.every((id) => idSet.has(id))) return { kind: 'team_mismatch' as const };
  const counts = await prisma.matchSignup.groupBy({
    by: ['teamId'],
    where: { matchId, teamId: { in: teams.map((team) => team.id) } },
    _count: { _all: true },
  });
  const countByTeam = new Map(counts.map((row) => [row.teamId, row._count._all]));
  if (teams.some((team) => (countByTeam.get(team.id) ?? 0) < 5)) {
    return { kind: 'not_ready' as const };
  }
  await prisma.$transaction(
    teamIds.map((id, index) =>
      prisma.team.update({ where: { id }, data: { sortOrder: index + 1 } }),
    ),
  );
  return { kind: 'ok' as const };
}

/** 把报名记录分配到队伍/位置槽。目标位置已有人时自动互换位置。 */
type AssignSignupInput = {
  signId: number;
  teamId: number | null;
  teamPosition: string | null;
  /** 临时预算覆盖（仅本次分配生效）：预算不足时由管理员临时调额后传入。 */
  overrideBudget?: number;
  /** 后台操作者：核心管理员可绕过赛事状态限制。 */
  actorId?: number;
  /** 大屏当前参与选人的队伍，避免未勾选的空队伍阻止轮次结束。 */
  draftTeamIds?: number[];
  balancedDraft?: boolean;
};

export async function assignSignup(input: AssignSignupInput) {
  const sign = await prisma.matchSignup.findUnique({
    where: { id: input.signId },
    select: { matchId: true },
  });
  if (!sign) return { kind: 'sign_not_found' as const };
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${sign.matchId} FOR UPDATE`;
      if (input.draftTeamIds) {
        const ids = input.draftTeamIds;
        if (
          ids.length < 2 ||
          new Set(ids).size !== ids.length ||
          (input.teamId !== null && !ids.includes(input.teamId))
        )
          throw badRequest('选人队伍范围无效');
        const count = await tx.team.count({ where: { matchId: sign.matchId, id: { in: ids } } });
        if (count !== ids.length) throw badRequest('选人队伍不属于本场赛事');
      }
      return assignSignupInTransaction(input, tx);
    },
    { timeout: 15000 },
  );
}

async function assignSignupInTransaction(input: AssignSignupInput, tx: Prisma.TransactionClient) {
  const { signId, teamId } = input;
  const sign = await tx.matchSignup.findUnique({
    relationLoadStrategy: 'join',
    where: { id: signId },
    include: { match: true, user: { select: { profile: { select: { rank: true } } } } },
  });
  if (!sign) return { kind: 'sign_not_found' as const };
  const match = sign.match;
  if (
    match.status !== 'CREATED' &&
    (input.balancedDraft || (await statusStillBlocked(input.actorId, true)))
  )
    return { kind: 'match_started' as const };
  const wasUnassigned = sign.teamId === null;

  if (teamId === null) {
    await tx.matchSignup.update({
      where: { id: signId },
      data: {
        teamId: null,
        teamPosition: '',
        positionOrder: 0,
        isCaptain: false,
        isWaitlisted: sign.isWaitlisted || sign.waitlistOrigin,
      },
    });
    if (sign.teamId) await ensureTeamCaptain(sign.teamId, tx);
    return { kind: 'ok' as const };
  }

  const team = await tx.team.findUnique({
    relationLoadStrategy: 'join',
    where: { id: teamId },
    include: {
      signups: { include: { user: { select: { profile: { select: { rank: true } } } } } },
    },
  });
  if (!team || team.matchId !== sign.matchId) return { kind: 'team_mismatch' as const };
  if (match.captainPosition) await assertCaptainTeamsReady(tx, sign.matchId);
  const teammates = team.signups.filter((member) => member.id !== signId);
  if (
    team.captainSignupId &&
    sign.mainPosition === match.captainPosition &&
    team.captainSignupId !== sign.id
  )
    throw badRequest('队长只能加入自己设置的队伍');

  if (match.captainPosition) {
    const isCaptain = sign.mainPosition === match.captainPosition;
    if (!isCaptain && !team.signups.length) throw badRequest('请先将本场指定分路的队长分配到该队');
    if (isCaptain && teammates.some((member) => member.mainPosition === match.captainPosition))
      throw badRequest('该队已有队长，每队只能有一名指定分路的队长');
  }

  const targetMemberCount = teammates.length;
  if (input.balancedDraft && sign.teamId !== teamId && targetMemberCount >= 3)
    throw badRequest('大屏选人 2.0 的最后两个位置请使用智能分配');
  if (sign.teamId !== teamId && targetMemberCount >= POSITIONS.length) {
    return { kind: 'team_full' as const };
  }

  if (input.teamPosition && !isPosition(input.teamPosition)) {
    return { kind: 'invalid_position' as const };
  }

  if (match.useFee) {
    const budget =
      typeof input.overrideBudget === 'number' && input.overrideBudget > 0
        ? input.overrideBudget
        : await matchBudget(sign.matchId, tx);
    const used = teammates.reduce((sum, member) => sum + rankFee(signRank(member)), 0);
    const fee = rankFee(signRank(sign));
    if (used + fee > budget) {
      return { kind: 'over_budget' as const, used, budget, fee };
    }
  }

  const maxOrder = team.signups.reduce((max, row) => Math.max(max, row.positionOrder), 0);
  const occupied = input.teamPosition
    ? teammates.find((member) => member.teamPosition === input.teamPosition)
    : undefined;
  const isCaptain = match.captainPosition
    ? sign.mainPosition === match.captainPosition
    : sign.teamId === teamId
      ? sign.isCaptain
      : targetMemberCount === 0;

  if (occupied) {
    const vacated = isPosition(sign.teamPosition) ? sign.teamPosition : null;
    await tx.matchSignup.update({
      where: { id: occupied.id },
      data: {
        teamPosition: vacated ?? '',
        positionOrder: vacated ? occupied.positionOrder : 0,
      },
    });
  }
  await tx.matchSignup.update({
    where: { id: signId },
    data: {
      teamId,
      teamPosition: input.teamPosition ?? '',
      positionOrder: maxOrder + 1,
      isCaptain,
      isWaitlisted: false,
      waitlistOrigin: sign.isWaitlisted || sign.waitlistOrigin,
    },
  });

  if (sign.isWaitlisted) await notifyWaitlistPromotion(tx, sign.userId, match.name, team.name);
  if (sign.teamId && sign.teamId !== teamId) await ensureTeamCaptain(sign.teamId, tx);
  const captainAlreadySet = isCaptain || teammates.some((member) => member.isCaptain);
  if (match.captainPosition || !captainAlreadySet) await ensureTeamCaptain(teamId, tx);

  const orders =
    wasUnassigned || sign.teamId !== teamId
      ? await reorderDraftAfterCompletedRound(sign.matchId, tx, input.draftTeamIds, teamId)
      : null;
  const draftPick =
    input.draftTeamIds &&
    wasUnassigned &&
    !occupied &&
    !sign.isWaitlisted &&
    captainAlreadySet &&
    !match.captainPosition
      ? {
          signId,
          teamId,
          teamPosition: input.teamPosition ?? '',
          positionOrder: maxOrder + 1,
          isCaptain,
          orders: orders ?? [],
          playerCount: teammates.filter((member) => !member.isWaitlisted).length + 1,
          usedFee: teammates.reduce(
            (sum, member) => sum + (member.isWaitlisted ? 0 : rankFee(signRank(member))),
            rankFee(signRank(sign)),
          ),
        }
      : undefined;
  return { kind: 'ok' as const, draftOrderUpdated: Boolean(orders), draftPick };
}

/** 智能自动分人：只分配正式名额，保留选手分路并尽量平衡各队费用。 */
export async function autoAssign(matchId: number, actorId?: number) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) return { kind: 'match_not_found' as const };
  if (await statusStillBlocked(actorId, match.status !== 'CREATED'))
    return { kind: 'match_started' as const };

  const budget = await matchBudget(matchId);
  let assigned = 0;

  for (;;) {
    const { teams, signs, usedFee, memberCount } = await teamUsage(matchId);
    if (!teams.length) break;

    let formalTeamCount = Math.floor(signs.length / POSITIONS.length);
    if (formalTeamCount % 2 === 1) formalTeamCount -= 1;
    const formalSlots = Math.max(0, formalTeamCount) * POSITIONS.length;
    const assignedCount = signs.filter((sign) => sign.teamId !== null).length;
    const remainingFormalSlots = Math.max(0, formalSlots - assignedCount);
    const pool = signs
      .filter((sign) => !sign.teamId)
      .sort((a, b) => a.id - b.id)
      .slice(0, remainingFormalSlots)
      .map((sign) => ({ sign, fee: rankFee(signRank(sign)) }));
    if (!pool.length) break;

    const members = new Map<number, MatchSignup[]>();
    for (const sign of signs) {
      if (!sign.teamId) continue;
      const bucket = members.get(sign.teamId) ?? [];
      bucket.push(sign);
      members.set(sign.teamId, bucket);
    }

    const open = teams
      .map((team) => {
        const occupied = new Set(
          (members.get(team.id) ?? []).map((member) => member.teamPosition).filter(Boolean),
        );
        return {
          team,
          used: usedFee.get(team.id) ?? 0,
          count: memberCount.get(team.id) ?? 0,
          free: POSITIONS.filter((position) => !occupied.has(position)),
        };
      })
      .filter((entry) => entry.count < POSITIONS.length && entry.free.length);
    if (!open.length) break;

    const placements = pool.flatMap(({ sign, fee }) => {
      const preferredPositions = [sign.mainPosition, sign.subPosition].filter(isPosition);
      const options = open.flatMap((entry) => {
        if (
          entry.team.captainSignupId &&
          sign.mainPosition === match.captainPosition &&
          entry.team.captainSignupId !== sign.id
        )
          return [];
        if (match.captainPosition) {
          const isCaptain = sign.mainPosition === match.captainPosition;
          if (!isCaptain && entry.count === 0) return [];
          if (
            isCaptain &&
            (members.get(entry.team.id) ?? []).some(
              (member) => member.mainPosition === match.captainPosition,
            )
          )
            return [];
        }
        const preferredPosition = preferredPositions.find((position) =>
          entry.free.includes(position),
        );
        const position = preferredPosition ?? (sign.canSubstitute ? entry.free[0] : undefined);
        if (!position || fee > budget - entry.used) return [];
        return [
          {
            sign,
            fee,
            team: entry.team,
            used: entry.used,
            count: entry.count,
            position,
            preference: position === sign.mainPosition ? 0 : position === sign.subPosition ? 1 : 2,
          },
        ];
      });
      const bestPreference = Math.min(...options.map((option) => option.preference));
      return options.filter((option) => option.preference === bestPreference);
    });
    if (!placements.length) break;

    const placementsBySign = new Map<number, typeof placements>();
    for (const placement of placements) {
      const options = placementsBySign.get(placement.sign.id) ?? [];
      options.push(placement);
      placementsBySign.set(placement.sign.id, options);
    }
    const candidates = [...placementsBySign.values()];
    candidates.sort(
      (a, b) =>
        a.length - b.length ||
        a[0].preference - b[0].preference ||
        b[0].fee - a[0].fee ||
        a[0].sign.id - b[0].sign.id,
    );
    const chosenTeamPlacements = candidates[0];
    const chosen = chosenTeamPlacements[0];
    const teamFees = teams.map((team) => usedFee.get(team.id) ?? 0);
    const averageFee = teamFees.reduce((sum, fee) => sum + fee, 0) / teams.length;
    chosenTeamPlacements.sort(
      (a, b) =>
        Math.abs(a.used + chosen.fee - averageFee) - Math.abs(b.used + chosen.fee - averageFee) ||
        a.count - b.count ||
        a.team.id - b.team.id,
    );
    const picked = chosenTeamPlacements[0];
    const result = await assignSignup({
      signId: chosen.sign.id,
      teamId: picked.team.id,
      teamPosition: picked.position,
      actorId,
    });
    if (result.kind !== 'ok') throw badRequest('队伍信息发生变化，请重新智能分配');
    assigned += 1;
  }

  return { kind: 'ok' as const, assigned };
}

/** 大屏 2.0：锁定已有阵容，只为选定队伍补齐剩余位置。 */
export async function autoAssignDraftRemainder(matchId: number, teamIds: number[]) {
  if (teamIds.length < 2 || new Set(teamIds).size !== teamIds.length)
    throw badRequest('选人队伍范围无效');
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`;
      const match = await tx.match.findUnique({ where: { id: matchId } });
      if (!match) return { kind: 'match_not_found' as const };
      if (match.status !== 'CREATED') return { kind: 'match_started' as const };
      const expected = matchTeamLimit(match.bo, match.customTeamCount);
      const [teams, signs] = await Promise.all([
        tx.team.findMany({
          where: { ...activeMatchTeamWhere(matchId), id: { in: teamIds } },
          select: { id: true },
        }),
        tx.matchSignup.findMany({
          where: {
            matchId,
            isWaitlisted: false,
            OR: [{ teamId: null }, { teamId: { in: teamIds } }],
          },
          include: { user: { include: { profile: { select: { rank: true } } } } },
        }),
      ]);
      if (teams.length !== teamIds.length || (expected && teams.length !== expected))
        throw badRequest('请先选齐本场赛制要求的队伍');
      const orders = new Map<number, number>();
      const lineups = teams.map(({ id }) => {
        const members = signs.filter((sign) => sign.teamId === id);
        if (members.length < 3 || !members.some((sign) => sign.isCaptain))
          throw badRequest('请先为每支队伍选定队长，并完成前两轮手动选人');
        const occupied = new Set(members.map((sign) => sign.teamPosition));
        if (
          occupied.size !== members.length ||
          [...occupied].some((position) => !isPosition(position))
        )
          throw badRequest('已有选手的位置重复或未设置，请先调整阵容');
        orders.set(id, Math.max(...members.map((sign) => sign.positionOrder)));
        return {
          id,
          fee: members.reduce((sum, sign) => sum + rankFee(signRank(sign)), 0),
          positions: POSITIONS.filter((position) => !occupied.has(position)),
        };
      });
      if (lineups.every((lineup) => lineup.positions.length === 0))
        return {
          kind: 'ok' as const,
          assigned: 0,
          feeGap:
            Math.max(...lineups.map((lineup) => lineup.fee)) -
            Math.min(...lineups.map((lineup) => lineup.fee)),
        };
      await assertCaptainTeamsReady(tx, matchId);
      const pool = signs.filter(
        (sign) =>
          !sign.teamId && (!match.captainPosition || sign.mainPosition !== match.captainPosition),
      );
      const plan = balanceDraft(
        lineups,
        pool.map((sign) => ({
          id: sign.id,
          fee: rankFee(signRank(sign)),
          main: sign.mainPosition,
          secondary: sign.subPosition,
          canSubstitute: sign.canSubstitute,
        })),
        match.useFee ? await matchBudget(matchId, tx) : Infinity,
      );
      if (!plan)
        throw badRequest(
          match.useFee
            ? '未找到同时满足分路和队伍预算的完整方案，请调整手选阵容或报名分路'
            : '未找到能补齐全部分路的方案，请调整手选阵容或报名分路',
        );
      for (const pick of plan.picks) {
        const positionOrder = (orders.get(pick.teamId) ?? 0) + 1;
        orders.set(pick.teamId, positionOrder);
        await tx.matchSignup.update({
          where: { id: pick.signId },
          data: {
            teamId: pick.teamId,
            teamPosition: pick.position,
            positionOrder,
            isCaptain: false,
          },
        });
      }
      await reorderDraftAfterCompletedRound(matchId, tx, teamIds);
      return { kind: 'ok' as const, assigned: plan.picks.length, feeGap: plan.feeGap };
    },
    { timeout: 15000 },
  );
}

/** Clear all team assignments while keeping the match teams and signups. */
export async function clearTeamAssignments(matchId: number, actorId?: number) {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) return { kind: 'match_not_found' as const };
  if (await statusStillBlocked(actorId, match.status === 'FINISHED'))
    return { kind: 'already_finished' as const };
  const [score, round, record] = await Promise.all([
    prisma.matchScore.findFirst({ where: { matchId }, select: { id: true } }),
    prisma.matchRound.findFirst({ where: { matchId }, select: { id: true } }),
    prisma.matchGameRecord.findFirst({ where: { matchId }, select: { id: true } }),
  ]);
  if (score || round || record) return { kind: 'has_results' as const };

  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.match.updateMany({
      where: { id: matchId, status: match.status },
      data: { status: 'CREATED', currentRound: 1, roundEnded: false, feeCardFirstRoundDone: false },
    });
    if (current.count !== 1) return null;
    const signups = await tx.matchSignup.findMany({
      where: { matchId },
      select: { id: true, isWaitlisted: true, waitlistOrigin: true },
    });
    await Promise.all(
      signups.map((signup) =>
        tx.matchSignup.update({
          where: { id: signup.id },
          data: {
            teamId: null,
            teamPosition: '',
            positionOrder: 0,
            isCaptain: false,
            // Never-selected waitlists have no waitlistOrigin; preserve their current status too.
            isWaitlisted: signup.isWaitlisted || signup.waitlistOrigin,
          },
        }),
      ),
    );
    return signups.length;
  });
  if (!result) return { kind: 'not_started' as const };
  return { kind: 'ok' as const, cleared: result };
}
