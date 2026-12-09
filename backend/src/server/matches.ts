import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { banNotice } from '@/lib/ban';
import { missingSignupRequirements } from '@/lib/profile-requirements';
import { getSessionUser, getViewer } from '@/server/auth';
import { matchTeamLimit, isOffRole } from '@/lib/admin-options';
import { activeTitleMap } from '@/server/records';
import { getMatchRegistrationSnapshot } from '@/server/match-registration';
import { isLineupReady, LINEUP_PENDING_MESSAGE } from '@/lib/lineup-readiness';
import { captainRequestBody, cleanupCaptainLogo, prepareCaptainLogo } from '@/server/captain-teams';
import {
  cancelSignupForMatch,
  getMatchById,
  getMatchPlayers,
  matchFrom,
  signupForMatch,
  type SignupOptions,
} from '@/lib/repository';
import {
  POSITIONS,
  isBracketTeamCount,
  isPosition,
  pairTeams,
  rankFee,
  resolveScore,
  scoreMap,
  totalRoundsFor,
  type Position,
} from '@/server/roster';

const notFound = () => NextResponse.json({ error: '赛事不存在' }, { status: 404 });

/** 查找结果：区分「赛事不存在」与「该轮次暂无对战数据」，供页面与路由共用。 */
type Lookup<T> =
  { kind: 'ok'; data: T } | { kind: 'missing'; reason: 'match' | 'round' | 'lineup' };

const lookupError = (reason: 'match' | 'round' | 'lineup') =>
  NextResponse.json(
    {
      error:
        reason === 'lineup'
          ? LINEUP_PENDING_MESSAGE
          : reason === 'match'
            ? '赛事不存在'
            : '该轮次暂无对战数据',
    },
    { status: reason === 'lineup' ? 409 : 404 },
  );

function validId(id: string | number) {
  const matchId = Number(id);
  return Number.isInteger(matchId) && matchId > 0 ? matchId : null;
}

async function loadMatchBundle(matchId: number) {
  const [match, teams, signs, rounds, scores, records] = await Promise.all([
    prisma.match.findUnique({ where: { id: matchId } }),
    prisma.team.findMany({ where: { matchId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] }),
    prisma.matchSignup.findMany({ where: { matchId } }),
    prisma.matchRound.findMany({
      where: { matchId },
      orderBy: [{ roundNo: 'asc' }, { id: 'asc' }],
    }),
    prisma.matchScore.findMany({ where: { matchId } }),
    prisma.matchGameRecord.findMany({ where: { matchId } }),
  ]);
  return {
    match,
    teams: match?.captainPosition
      ? teams.filter(
          (team) => team.captainSignupId || signs.some((sign) => sign.teamId === team.id),
        )
      : teams,
    signs,
    rounds,
    scores,
    records,
  };
}

/** 名次中文：冠军/亚军单独处理，其余按淘汰轮次折算。 */
const PLACE_CN: Record<number, string> = {
  4: '四强',
  8: '八强',
  16: '十六强',
  32: '三十二强',
};

/**
 * 计算某支队伍在赛事中的名次标签：
 * - 冠军/亚军直接比对 championTeamId / runnerupTeamId；
 * - 其余按「最后一次出现在对阵中的轮次」折算：单败淘汰 2^(总轮数-轮次+1) 强，
 *   六队模式第一轮输为六强、第二轮输为四强。
 */
function placementLabel(
  match: {
    bo: string;
    teamCount: number;
    customTeamCount?: number;
    championTeamId: number | null;
    runnerupTeamId: number | null;
  },
  myTeamId: number,
  rounds: { roundNo: number; teamOneId: number; teamTwoId: number }[],
): string | null {
  if (match.championTeamId === myTeamId) return '冠军';
  if (match.runnerupTeamId === myTeamId) return '亚军';
  const lastRound = rounds.reduce((max, row) => {
    if (row.teamOneId !== myTeamId && row.teamTwoId !== myTeamId) return max;
    return Math.max(max, row.roundNo);
  }, 0);
  if (!lastRound) return null;
  if (matchTeamLimit(match.bo, match.customTeamCount) === 6) {
    if (lastRound === 1) return '六强';
    if (lastRound === 2) return '四强';
    return null;
  }
  const totalRounds = Math.max(1, Math.round(Math.log2(Math.max(match.teamCount, 2))));
  const place = 2 ** (totalRounds - lastRound + 1);
  if (place === 2) return '亚军';
  return PLACE_CN[place] ?? `${place}强`;
}

const MATCH_PAGE_DEFAULT = 12;
const MATCH_PAGE_MAX = 100;

const asInt = (value: string | null, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
};

/**
 * 赛事列表（分页）。
 * - scope: active=进行中(非 FINISHED) / finished=历史 / mine=我报名的；status 为精确状态筛选，二者互斥。
 * - keyword: 名称模糊；dateFrom/dateTo 按排期时间；createdFrom/createdTo 按创建时间（后台管理用）。
 * - sort: date_asc（默认，当前赛事按时间先后）/ date_desc（历史页分页）/ created_desc（后台赛事管理）。
 */
export async function listMatches(
  request: NextRequest,
  user: Awaited<ReturnType<typeof getSessionUser>>,
) {
  const params = new URL(request.url).searchParams;
  const page = Math.max(0, asInt(params.get('page')));
  const pageSize = Math.min(
    Math.max(asInt(params.get('pageSize'), MATCH_PAGE_DEFAULT), 1),
    MATCH_PAGE_MAX,
  );

  const scope = params.get('scope');
  const status = params.get('status');
  const keyword = params.get('keyword')?.trim() ?? '';
  const sort = params.get('sort') ?? 'date_asc';

  const where: Prisma.MatchWhereInput = {};
  if (status) where.status = status as Prisma.MatchWhereInput['status'];
  else if (scope === 'active') where.status = { not: 'FINISHED' };
  else if (scope === 'finished') where.status = 'FINISHED';
  if (keyword) where.name = { contains: keyword, mode: 'insensitive' };

  const parseDay = (value: string | null, endOfDay: boolean) => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    if (endOfDay) date.setHours(23, 59, 59, 999);
    return date;
  };
  const dateFrom = parseDay(params.get('dateFrom'), false);
  const dateTo = parseDay(params.get('dateTo'), true);
  if (dateFrom || dateTo) {
    where.date = { ...(dateFrom ? { gte: dateFrom } : {}), ...(dateTo ? { lte: dateTo } : {}) };
  }
  const createdFrom = parseDay(params.get('createdFrom'), false);
  const createdTo = parseDay(params.get('createdTo'), true);
  if (createdFrom || createdTo) {
    where.createdAt = {
      ...(createdFrom ? { gte: createdFrom } : {}),
      ...(createdTo ? { lte: createdTo } : {}),
    };
  }

  // mine：只返回当前用户已报名的赛事。
  if (scope === 'mine') {
    const signedIds = user
      ? (
          await prisma.matchSignup.findMany({
            where: { userId: user.id },
            select: { matchId: true },
          })
        ).map((signup) => signup.matchId)
      : [];
    where.id = { in: signedIds };
  }

  const orderBy: Prisma.MatchOrderByWithRelationInput[] =
    sort === 'date_desc'
      ? [{ date: 'desc' }, { id: 'desc' }]
      : sort === 'created_desc'
        ? [{ createdAt: 'desc' }, { id: 'desc' }]
        : [{ date: 'asc' }, { id: 'asc' }];

  const [total, rows, signedIds] = await Promise.all([
    prisma.match.count({ where }),
    prisma.match.findMany({
      relationLoadStrategy: 'join',
      where,
      orderBy,
      skip: page * pageSize,
      take: pageSize,
      include: {
        createdBy: {
          select: { username: true, profile: { select: { gameName: true, name: true } } },
        },
      },
    }),
    user
      ? prisma.matchSignup.findMany({ where: { userId: user.id }, select: { matchId: true } })
      : [],
  ]);
  const signedSet = new Set(signedIds.map((signup) => signup.matchId));

  // 「我的比赛」：计算当前用户在每个赛事中的队伍名与名次（冠军/亚军/四强/六强…）。
  const myPlacements = new Map<number, { teamName: string; placement: string | null }>();
  if (scope === 'mine' && user) {
    const mySignups = await prisma.matchSignup.findMany({
      where: { userId: user.id },
      select: { matchId: true, teamId: true },
    });
    const teamIdByMatch = new Map(mySignups.map((signup) => [signup.matchId, signup.teamId]));
    const matchIds = rows.map((match) => match.id);
    if (matchIds.length) {
      const [teams, rounds] = await Promise.all([
        prisma.team.findMany({
          where: { matchId: { in: matchIds } },
          select: { id: true, matchId: true, name: true },
        }),
        prisma.matchRound.findMany({
          where: { matchId: { in: matchIds } },
          select: { matchId: true, roundNo: true, teamOneId: true, teamTwoId: true },
        }),
      ]);
      const nameByTeam = new Map(teams.map((team) => [team.id, team.name]));
      const roundsByMatch = new Map<number, typeof rounds>();
      for (const row of rounds) {
        const list = roundsByMatch.get(row.matchId) ?? [];
        list.push(row);
        roundsByMatch.set(row.matchId, list);
      }
      for (const match of rows) {
        // 名次只在赛事结束后才确定；进行中/未开赛不展示。
        if (match.status !== 'FINISHED') continue;
        const teamId = teamIdByMatch.get(match.id) ?? null;
        if (teamId === null) continue;
        const placement = placementLabel(match, teamId, roundsByMatch.get(match.id) ?? []);
        myPlacements.set(match.id, { teamName: nameByTeam.get(teamId) ?? '', placement });
      }
    }
  }

  return NextResponse.json({
    match_list: rows.map((match) => {
      const mine = myPlacements.get(match.id);
      return {
        ...matchFrom(match, signedSet.has(match.id)),
        ...(user?.isAdmin ? {} : { createdAt: undefined, createdByName: undefined }),
        player_count: match.playerCount,
        team_count: match.teamCount,
        live_url: match.liveUrl,
        ...(mine ? { myTeamName: mine.teamName, myPlacement: mine.placement } : {}),
      };
    }),
    total,
    page,
    pageSize,
    hasMore: (page + 1) * pageSize < total,
  });
}

/** 赛事详情：阵容 + 队伍 + 手动选定的对阵 + 夺冠热门。 */
export async function getMatchDetail(request: NextRequest, id: string | number) {
  const matchId = validId(id);
  if (!matchId) return notFound();
  const user = await getSessionUser(request);
  const { match, teams, signs } = await loadMatchBundle(matchId);
  if (!match) return notFound();

  const players = await getMatchPlayers(matchId);

  const hotRows = await prisma.matchSignup.groupBy({
    by: ['teamId'],
    where: { teamId: { not: null } },
    _count: { _all: true },
  });
  const hotTeamIds = hotRows.map((row) => row.teamId).filter((id): id is number => id !== null);
  const hotTeams = await prisma.team.findMany({
    where: { id: { in: hotTeamIds } },
    select: { id: true, name: true },
  });
  const hotNames = new Map(hotTeams.map((team) => [team.id, team.name]));
  const counts = hotRows
    .map((row) => ({
      name: hotNames.get(row.teamId as number) ?? '未命名',
      players: row._count._all,
    }))
    .sort((a, b) => b.players - a.players)
    .slice(0, 4);
  const hotTotal = counts.reduce((sum, entry) => sum + entry.players, 0) || 1;

  const tmMap = new Map(teams.map((team) => [team.id, team.name]));
  const vs =
    match.teamOneId && tmMap.has(match.teamOneId) && match.teamTwoId && tmMap.has(match.teamTwoId)
      ? [tmMap.get(match.teamOneId), tmMap.get(match.teamTwoId)]
      : [];

  return NextResponse.json({
    match: {
      id: match.id,
      name: match.name,
      date: match.date?.toISOString() ?? null,
      status: match.status,
      player_count: match.playerCount,
      team_count: match.teamCount,
      live_url: match.liveUrl,
      bo: match.bo,
      custom_team_count: match.customTeamCount,
      round_formats: match.roundFormats,
      min_signup_rank: match.minSignupRank,
      max_signup_rank: match.maxSignupRank,
      round: match.round,
      use_fee: match.useFee,
      current_round: match.currentRound,
    },
    players: players.map((player) => ({
      id: player.signupId,
      user_id: player.id,
      game_name: player.gameName,
      declaration: player.declaration,
      username: player.name,
      account: player.username,
      main_pos: player.mainPosition,
      sub_pos: player.subPosition,
      rank: player.rank,
      avatar: player.avatar,
      avatar_frame: player.avatarFrame,
      can_substitute: player.canSubstitute,
      is_waitlisted: player.isWaitlisted,
      team_id: player.teamId,
      team_pos: player.teamPosition,
    })),
    teams: teams.map((team) => ({
      id: team.id,
      name: team.name,
      player_count: signs.filter((sign) => sign.teamId === team.id).length,
    })),
    vs,
    hot_teams: counts.map((entry) => ({
      name: entry.name,
      players: entry.players,
      pct: Math.max(Math.round((entry.players * 100) / hotTotal), 1),
    })),
    is_signed: user ? signs.some((sign) => sign.userId === user.id) : false,
  });
}

function lineupRows(
  signs: {
    userId: number;
    displayName: string;
    mainPosition: string;
    teamId: number | null;
    teamPosition: string;
  }[],
  ranks: Map<
    number,
    {
      rank: string;
      avatar: string;
      avatarFrame: string;
      name: string;
      gameName: string;
      title: string;
      mainPosition: string;
      subPosition: string;
    }
  >,
  teamId: number | null,
) {
  const members = teamId ? signs.filter((sign) => sign.teamId === teamId) : [];
  return POSITIONS.map((position: Position) => {
    const sign = members.find((member) => member.teamPosition === position);
    if (!sign)
      return {
        pos: position,
        userId: null,
        name: '',
        rank: '',
        avatar: '',
        avatarFrame: '',
        title: '',
        isOffRole: false,
      };
    const profile = ranks.get(sign.userId);
    return {
      pos: position,
      userId: sign.userId,
      // 对战预览优先展示游戏ID（召唤师名），没设置再回退到报名昵称/账户名。
      name: profile?.gameName || sign.displayName || profile?.name || '',
      rank: profile?.rank ?? '',
      avatar: profile?.avatar ?? '',
      avatarFrame: profile?.avatarFrame ?? '',
      title: profile?.title ?? '',
      isOffRole: isOffRole(sign.mainPosition, profile?.mainPosition, profile?.subPosition),
    };
  });
}

/** 对位页数据：?round=N 查看指定固化轮次，缺省显示当前轮。 */
export async function getMatchLineupData(id: string | number, roundParam?: string | null) {
  const matchId = validId(id);
  if (!matchId) return { kind: 'missing' as const, reason: 'match' as const };
  const { match, teams, signs, rounds, scores, records } = await loadMatchBundle(matchId);
  if (!match) return { kind: 'missing' as const, reason: 'match' as const };
  if (!isLineupReady(match, teams, signs))
    return { kind: 'missing' as const, reason: 'lineup' as const };

  const requested = roundParam ? Number(roundParam) : null;
  const totalRounds = isBracketTeamCount(teams.length)
    ? totalRoundsFor(teams.length)
    : Math.max(1, match.currentRound || 1, ...rounds.map((row) => row.roundNo));
  // 历史脏数据可能把 currentRound 推到总轮数之外，展示时收敛到总轮数。
  const currentRound = Math.min(match.currentRound || 1, totalRounds);
  const viewRound = requested ?? currentRound;

  let pairs;
  if (requested !== null) {
    const fixed = rounds.filter((row) => row.roundNo === requested);
    if (fixed.length) {
      pairs = fixed.map((row) => [row.teamOneId, row.teamTwoId] as [number, number]);
    } else {
      if (requested !== currentRound) return { kind: 'missing' as const, reason: 'round' as const };
      pairs = pairTeams(
        match,
        teams.filter((team) => team.id),
      ) as [number, number][];
    }
  } else {
    const fixed = rounds.filter((row) => row.roundNo === currentRound);
    pairs =
      fixed.length > 0
        ? fixed.map((row) => [row.teamOneId, row.teamTwoId] as [number, number])
        : (pairTeams(
            match,
            teams.filter((team) => team.id),
          ) as [number, number][]);
  }

  const profiles = await prisma.playerProfile.findMany({
    where: { userId: { in: signs.map((sign) => sign.userId) } },
    select: {
      userId: true,
      rank: true,
      avatar: true,
      name: true,
      gameName: true,
      mainPosition: true,
      subPosition: true,
      user: { select: { avatarFrame: true } },
    },
  });
  const rankMap = new Map(
    profiles.map((profile) => [
      profile.userId,
      { ...profile, avatarFrame: profile.user.avatarFrame, title: '' },
    ]),
  );
  // 对战表也要带出当前生效称号，统一徽章展示。
  const titleMap = await activeTitleMap([...rankMap.keys()]);
  for (const [userId, entry] of rankMap) entry.title = titleMap.get(userId) ?? '';

  // 每队费用 = 队内选手段位费之和，与分队面板、大屏选人的「已用费用」同一套算法。
  // 段位取用户当前段位（改段位后实时生效），没有资料时回退到报名时的快照。
  const teamFee = new Map<number, number>();
  for (const sign of signs) {
    if (!sign.teamId) continue;
    const rank = rankMap.get(sign.userId)?.rank || sign.rankAtSignup;
    teamFee.set(sign.teamId, (teamFee.get(sign.teamId) ?? 0) + rankFee(rank));
  }

  const tmMap = new Map(teams.map((team) => [team.id, team.name]));
  const userTeam = new Map<number, number>();
  for (const sign of signs) if (sign.teamId) userTeam.set(sign.userId, sign.teamId);

  const map = scoreMap(scores);
  const roundRecords = records.filter((record) => (record.roundNo || 1) === viewRound);

  return {
    kind: 'ok' as const,
    data: {
      match: {
        id: match.id,
        name: match.name,
        status: match.status,
        bo: match.bo || 'BO1',
        current_round: currentRound,
        view_round: viewRound,
        use_fee: Boolean(match.useFee),
      },
      pairs: pairs.map(([teamOneId, teamTwoId]) => ({
        team1: {
          id: teamOneId,
          name: teamOneId ? (tmMap.get(teamOneId) ?? '待定') : '待定',
          logo: teams.find((team) => team.id === teamOneId)?.logo ?? '',
          fee: teamFee.get(teamOneId) ?? 0,
          rows: lineupRows(signs, rankMap, teamOneId ?? null),
        },
        team2: {
          id: teamTwoId ?? null,
          name: teamTwoId ? (tmMap.get(teamTwoId) ?? '待定') : '待定',
          logo: teams.find((team) => team.id === teamTwoId)?.logo ?? '',
          fee: teamTwoId ? (teamFee.get(teamTwoId) ?? 0) : 0,
          rows: lineupRows(signs, rankMap, teamTwoId ?? null),
        },
        score: resolveScore(map, viewRound, teamOneId, teamTwoId ?? null, roundRecords, userTeam),
      })),
      rounds: [...new Set(rounds.map((row) => row.roundNo))].sort((a, b) => a - b),
    },
  };
}

/** 对位页路由：?round=N 查看指定固化轮次，缺省显示当前轮。 */
export async function getMatchLineup(id: string | number, roundParam?: string | null) {
  const outcome = await getMatchLineupData(id, roundParam);
  if (outcome.kind !== 'ok') return lookupError(outcome.reason);
  return NextResponse.json(outcome.data);
}

/** 赛程轮次数据：固化轮次 + 当前未固化轮次，附每场比分。 */
export async function getMatchRoundsData(id: string | number) {
  const matchId = validId(id);
  if (!matchId) return { kind: 'missing' as const, reason: 'match' as const };
  const { match, teams, signs, rounds, scores, records } = await loadMatchBundle(matchId);
  if (!match) return { kind: 'missing' as const, reason: 'match' as const };
  if (!isLineupReady(match, teams, signs))
    return {
      kind: 'ok' as const,
      data: {
        lineup_ready: false,
        rounds: [],
        format: match.bo || 'BO1',
        custom_team_count: match.customTeamCount,
        round_formats: match.roundFormats,
        current_round: 1,
        total_rounds: 0,
        champion_team_id: null,
        champion_name: '',
      },
    };
  const protections = await prisma.matchHeroProtection.findMany({
    where: { matchId },
    select: { teamId: true, roundNo: true, heroName: true },
  });
  const protectedHeroes = new Map(
    protections.map((item) => [`${item.roundNo}:${item.teamId}`, item.heroName]),
  );

  const byRound = new Map<number, [number, number | null][]>();
  for (const row of rounds) {
    const bucket = byRound.get(row.roundNo) ?? [];
    bucket.push([row.teamOneId, row.teamTwoId]);
    byRound.set(row.roundNo, bucket);
  }

  const teamCount = teams.length;
  const currentRound = match.currentRound || 1;
  const totalRounds = isBracketTeamCount(teamCount)
    ? totalRoundsFor(teamCount)
    : Math.max(1, currentRound, ...rounds.map((row) => row.roundNo));
  // 历史脏数据可能把 currentRound 推到总轮数之外，展示时收敛到总轮数。
  const liveRound = Math.min(currentRound, totalRounds);
  if (!byRound.has(liveRound)) {
    const pending = (
      pairTeams(
        match,
        teams.filter((team) => team.id),
      ) as [number, number | null][]
    ).filter((pair) => pair[1]);
    if (pending.length) byRound.set(liveRound, pending);
  }

  const tmMap = new Map(teams.map((team) => [team.id, team.name]));
  const userTeam = new Map<number, number>();
  for (const sign of signs) if (sign.teamId) userTeam.set(sign.userId, sign.teamId);
  const map = scoreMap(scores);

  // 冠军：赛事结束 → 最后一轮（决赛）唯一对阵的胜者。
  let championTeamId: number | null = null;
  if (match.status === 'FINISHED') {
    const finalPairs = byRound.get(totalRounds) ?? [];
    if (finalPairs.length === 1) {
      const [t1, t2] = finalPairs[0];
      if (t1 != null && t2 != null) {
        const [s1, s2] = resolveScore(
          map,
          totalRounds,
          t1,
          t2,
          records.filter((record) => (record.roundNo || 1) === totalRounds),
          userTeam,
        );
        if (s1 !== s2) championTeamId = s1 > s2 ? t1 : t2;
      }
    }
  }

  const out = [...byRound.keys()]
    .filter((roundNo) => roundNo <= totalRounds)
    .sort((a, b) => a - b)
    .map((roundNo) => {
      const roundRecords = records.filter((record) => (record.roundNo || 1) === roundNo);
      const pairs = (byRound.get(roundNo) ?? [])
        .filter((pair) => pair[1])
        .map(([teamOneId, teamTwoId]) => {
          const hasScore = scores.some(
            (score) =>
              score.roundNo === roundNo &&
              ((score.teamOneId === teamOneId && score.teamTwoId === teamTwoId) ||
                (score.teamOneId === teamTwoId && score.teamTwoId === teamOneId)),
          );
          return {
            team1_logo: teams.find((team) => team.id === teamOneId)?.logo ?? '',
            team2_logo: teams.find((team) => team.id === teamTwoId)?.logo ?? '',
            team1: tmMap.get(teamOneId) ?? '待定',
            team2: tmMap.get(teamTwoId as number) ?? '待定',
            t1: teamOneId,
            t2: teamTwoId,
            team1_protected_hero: protectedHeroes.get(`${roundNo}:${teamOneId}`) ?? '',
            team2_protected_hero: protectedHeroes.get(`${roundNo}:${teamTwoId}`) ?? '',
            score: resolveScore(map, roundNo, teamOneId, teamTwoId, roundRecords, userTeam),
            has_score: hasScore,
          };
        });
      return { round_no: roundNo, pairs };
    });

  return {
    kind: 'ok' as const,
    data: {
      rounds: out,
      lineup_ready: true,
      format: match.bo || 'BO1',
      custom_team_count: match.customTeamCount,
      round_formats: match.roundFormats,
      current_round: liveRound,
      total_rounds: totalRounds,
      champion_team_id: championTeamId,
      champion_name: championTeamId ? (tmMap.get(championTeamId) ?? '冠军') : '',
    },
  };
}

/** 赛程轮次路由。 */
export async function getMatchRounds(id: string | number) {
  const outcome = await getMatchRoundsData(id);
  if (outcome.kind !== 'ok') return lookupError(outcome.reason);
  return NextResponse.json(outcome.data);
}

/** 赛果页查询参数：查看指定轮次的某组对阵。 */
export type MatchResultOptions = {
  round?: number | null;
  teamOneId?: number | null;
  teamTwoId?: number | null;
  /** 只按单支队伍定位：在该轮对阵中找到包含该队的组（个人主页战绩跳转用）。 */
  teamId?: number | null;
};

/**
 * 赛果页数据（单败淘汰）：
 * 轮次 → 该轮多组对阵（每组系列比分）→ 点击某组查看该组逐局明细。
 */
export async function getMatchResultData(id: string | number, options: MatchResultOptions = {}) {
  const matchId = validId(id);
  if (!matchId) return { kind: 'missing' as const, reason: 'match' as const };
  const { match, teams, signs, rounds, scores, records } = await loadMatchBundle(matchId);
  if (!match) return { kind: 'missing' as const, reason: 'match' as const };
  if (!isLineupReady(match, teams, signs))
    return { kind: 'missing' as const, reason: 'lineup' as const };

  const players = await getMatchPlayers(matchId);

  // 今日 FMVP（若已设置）：赛果页展示用游戏昵称。
  const fmvpUser = match.fmvpUserId
    ? await prisma.user.findUnique({
        where: { id: match.fmvpUserId },
        select: {
          username: true,
          profile: { select: { gameName: true, name: true } },
        },
      })
    : null;

  const teamCount = teams.length;
  const currentRound = match.currentRound || 1;
  const totalRounds = isBracketTeamCount(teamCount)
    ? totalRoundsFor(teamCount)
    : Math.max(1, currentRound, ...rounds.map((row) => row.roundNo));
  // 历史脏数据可能把 currentRound 推到总轮数之外，展示时收敛到总轮数。
  const liveRound = Math.min(currentRound, totalRounds);

  // 每组对阵（第 1 轮未固化时现场生成），按轮次归集。
  const byRound = new Map<number, [number, number][]>();
  for (const row of rounds) {
    const bucket = byRound.get(row.roundNo) ?? [];
    bucket.push([row.teamOneId, row.teamTwoId]);
    byRound.set(row.roundNo, bucket);
  }
  if (!byRound.has(liveRound)) {
    const pending = pairTeams(match, teams).filter(
      (pair): pair is [number, number] => pair[1] !== null,
    );
    if (pending.length) byRound.set(liveRound, pending);
  }

  const tmMap = new Map(teams.map((team) => [team.id, team.name]));
  const map = scoreMap(scores);

  // 轮次列表：1..totalRounds，并包含所有已固化轮次。
  const roundNumbers = new Set<number>(byRound.keys());
  for (let roundNo = 1; roundNo <= totalRounds; roundNo++) roundNumbers.add(roundNo);
  const sortedRounds = [...roundNumbers].sort((a, b) => a - b);

  const requestedRound = options.round ?? liveRound;
  const selectedRound = sortedRounds.includes(requestedRound)
    ? requestedRound
    : (sortedRounds[sortedRounds.length - 1] ?? liveRound);

  const hasManual = (roundNo: number, teamOneId: number, teamTwoId: number) =>
    scores.some(
      (score) =>
        score.roundNo === roundNo &&
        ((score.teamOneId === teamOneId && score.teamTwoId === teamTwoId) ||
          (score.teamOneId === teamTwoId && score.teamTwoId === teamOneId)),
    );

  // 系列比分为手动录入；records 传空，避免回退到逐局统计。
  const manualScore = (roundNo: number, teamOneId: number, teamTwoId: number) =>
    resolveScore(map, roundNo, teamOneId, teamTwoId, [], new Map<number, number>());

  const isSamePair = (x: number, y: number, a: number, b: number) =>
    (x === a && y === b) || (x === b && y === a);

  const roundPairs = byRound.get(selectedRound) ?? [];
  const requestedPair =
    options.teamOneId != null && options.teamTwoId != null
      ? ([options.teamOneId, options.teamTwoId] as [number, number])
      : null;
  const byTeamPair =
    options.teamId != null
      ? (roundPairs.find(([x, y]) => x === options.teamId || y === options.teamId) ?? null)
      : null;
  const selectedPair =
    (requestedPair
      ? (roundPairs.find(([x, y]) => isSamePair(x, y, requestedPair[0], requestedPair[1])) ?? null)
      : null) ??
    byTeamPair ??
    roundPairs[0] ??
    null;

  const pairs = roundPairs.map(([teamOneId, teamTwoId]) => {
    const score = manualScore(selectedRound, teamOneId, teamTwoId);
    return {
      team_one_id: teamOneId,
      team_two_id: teamTwoId,
      team1: tmMap.get(teamOneId) ?? '待定',
      team2: tmMap.get(teamTwoId) ?? '待定',
      score: [score[0], score[1]] as [number, number],
      has_score: hasManual(selectedRound, teamOneId, teamTwoId),
      selected: selectedPair
        ? isSamePair(teamOneId, teamTwoId, selectedPair[0], selectedPair[1])
        : false,
    };
  });

  // 冠军：赛事结束 → 最后一轮（决赛）唯一对阵的胜者。
  let championTeamId: number | null = null;
  if (match.status === 'FINISHED') {
    const finalPairs = byRound.get(totalRounds) ?? [];
    if (finalPairs.length === 1) {
      const [t1, t2] = finalPairs[0];
      const userTeam = new Map<number, number>();
      for (const sign of signs) if (sign.teamId) userTeam.set(sign.userId, sign.teamId);
      const [s1, s2] = resolveScore(
        map,
        totalRounds,
        t1,
        t2,
        records.filter((record) => (record.roundNo || 1) === totalRounds),
        userTeam,
      );
      if (s1 !== s2) championTeamId = s1 > s2 ? t1 : t2;
    }
  }

  // 选中对阵的逐局明细（按小局归集，限定该轮与该两组）。
  const slotMap = new Map(players.map((player) => [player.id, player]));
  const teamNames = new Map(teams.map((team) => [team.id, team.name]));

  const games = new Map<number, typeof records>();
  if (selectedPair) {
    const [t1, t2] = selectedPair;
    for (const record of records) {
      if ((record.roundNo || 1) !== selectedRound) continue;
      // 战绩记录的 teamId 经常是空的（手工录入与自动导入都没有写它），
      // 这里和下方逐行展示保持一致：回落到选手的报名队伍去归属。
      const teamId = record.teamId ?? slotMap.get(record.userId)?.teamId ?? null;
      if (teamId !== t1 && teamId !== t2) continue;
      const bucket = games.get(record.gameNo) ?? [];
      bucket.push(record);
      games.set(record.gameNo, bucket);
    }
  }

  return {
    kind: 'ok' as const,
    data: {
      match: {
        id: match.id,
        name: match.name,
        date: match.date?.toISOString() ?? null,
        status: match.status,
        bo: match.bo || 'BO1',
        current_round: liveRound,
        total_rounds: totalRounds,
        champion_team_id: championTeamId,
        champion_name: championTeamId ? (tmMap.get(championTeamId) ?? '冠军') : '',
        fmvp_name: fmvpUser
          ? fmvpUser.profile?.gameName || fmvpUser.profile?.name || fmvpUser.username
          : '',
      },
      rounds: sortedRounds,
      selected_round: selectedRound,
      pairs,
      selected_pair: selectedPair
        ? {
            team_one_id: selectedPair[0],
            team_two_id: selectedPair[1],
            team1_logo: teams.find((team) => team.id === selectedPair[0])?.logo ?? '',
            team2_logo: teams.find((team) => team.id === selectedPair[1])?.logo ?? '',
            team1: tmMap.get(selectedPair[0]) ?? '待定',
            team2: tmMap.get(selectedPair[1]) ?? '待定',
          }
        : null,
      games: [...games.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([gameNo, rows]) => ({
          game_no: gameNo,
          round_no: rows[0].roundNo,
          rows: rows.map((record) => {
            const slot = slotMap.get(record.userId);
            const teamId = record.teamId ?? slot?.teamId ?? null;
            return {
              id: record.id,
              user_id: record.userId,
              username: slot?.username ?? '',
              display_name: slot?.gameName || slot?.name || slot?.username || '',
              avatar: slot?.avatar ?? '',
              rank: slot?.rank ?? '',
              champion: record.champion,
              result: record.result,
              kills: record.kills,
              deaths: record.deaths,
              assists: record.assists,
              is_mvp: record.isMvp,
              is_svp: record.isSvp,
              team_rank: record.teamRank,
              team_pos: record.teamPosition || slot?.teamPosition || '无',
              team_id: teamId,
              team_name: teamId ? (teamNames.get(teamId) ?? '') : '',
              level: record.level,
              cs: record.cs,
              gold: record.gold,
              vision: record.vision,
              damage_to_champions: record.damageToChampions,
              items: record.items ? record.items.split(',').filter(Boolean) : [],
            };
          }),
        })),
    },
  };
}

/** 赛果页路由。 */
export async function getMatchResult(id: string | number, options: MatchResultOptions = {}) {
  const outcome = await getMatchResultData(id, options);
  if (outcome.kind !== 'ok') return lookupError(outcome.reason);
  return NextResponse.json(outcome.data);
}

/** 报名选项：只选一个分路，外加一段最多 50 字的参赛宣言。 */
async function signupOptionsFrom(request: NextRequest): Promise<SignupOptions | NextResponse> {
  const body = await captainRequestBody(request);
  if (!body || typeof body !== 'object')
    return NextResponse.json({ error: '请求必须是JSON格式' }, { status: 400 });

  const main = body.main_pos ?? body.mainPosition;
  if (!isPosition(main)) return NextResponse.json({ error: '分路不合法' }, { status: 400 });

  const declaration = String(body.declaration ?? '').trim();
  if (declaration.length > 50)
    return NextResponse.json({ error: '参赛宣言最多 50 字' }, { status: 400 });
  if (body.waitlist_confirmed !== undefined && typeof body.waitlist_confirmed !== 'boolean')
    return NextResponse.json({ error: '候补确认参数不合法' }, { status: 400 });
  if (body.use_fee_card !== undefined && typeof body.use_fee_card !== 'boolean')
    return NextResponse.json({ error: '降费卡参数不合法' }, { status: 400 });
  return {
    teamName: typeof body.team_name === 'string' ? body.team_name : '',
    teamLogo: typeof body.team_logo === 'string' ? body.team_logo : '',
    logoFile: body.logo_file,
    mainPosition: main,
    declaration,
    waitlistConfirmed: body.waitlist_confirmed === true,
    useFeeCard: body.use_fee_card === true,
  };
}

/** 报名前的资料校验：未补全的资料项（空数组表示可以报名）。 */
async function missingSignupFields(userId: number) {
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      kookName: true,
      profile: { select: { gameName: true, mainPosition: true, rank: true } },
    },
  });
  return missingSignupRequirements({
    gameName: account?.profile?.gameName ?? '',
    mainPosition: account?.profile?.mainPosition ?? '',
    rank: account?.profile?.rank ?? '',
    kookName: account?.kookName ?? '',
  });
}

export async function updateSignup(request: NextRequest, id: string, action: 'signup' | 'cancel') {
  const matchId = validId(id);
  if (!matchId) return notFound();
  const user = await getSessionUser(request);
  if (!user) return NextResponse.json({ error: '请先登录' }, { status: 401 });

  let result;
  if (action === 'signup') {
    const options = await signupOptionsFrom(request);
    if (options instanceof NextResponse) return options;
    // 处罚期内禁止报名：先于资料校验返回，避免处罚用户看到「补全资料」之类的误导。
    const account = await prisma.user.findUnique({
      where: { id: user.id },
      select: { banUntil: true },
    });
    const banText = banNotice(account?.banUntil);
    if (banText) return NextResponse.json({ error: banText }, { status: 403 });
    const missing = await missingSignupFields(user.id);
    if (missing.length)
      return NextResponse.json(
        { error: `报名前请先在「我的资料」补全：${missing.join('、')}`, missing },
        { status: 400 },
      );
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { captainPosition: true },
    });
    let uploaded = '';
    if (match?.captainPosition && options.mainPosition === match.captainPosition) {
      const prepared = await prepareCaptainLogo(
        matchId,
        user.id,
        options.teamLogo ?? '',
        options.logoFile,
      );
      options.teamLogo = prepared.logo;
      options.uploadedLogo = prepared.uploaded;
      if (prepared.uploaded) uploaded = prepared.logo;
    }
    try {
      result = await signupForMatch(matchId, user.id, options);
      if (uploaded && result.kind !== 'ok') await cleanupCaptainLogo(uploaded);
    } catch (error) {
      if (uploaded) await cleanupCaptainLogo(uploaded);
      throw error;
    }
  } else {
    result = await cancelSignupForMatch(matchId, user.id);
  }

  if (result.kind === 'not_found') return notFound();
  if (result.kind === 'closed')
    return NextResponse.json({ error: '比赛已开始或已结束，报名已截止' }, { status: 409 });
  if (result.kind === 'exists')
    return NextResponse.json({ error: '已报名该赛事' }, { status: 409 });
  if (result.kind === 'waitlist_confirmation_required')
    return NextResponse.json(
      { error: '当前位置已满，是否加入替补候补？', code: 'WAITLIST_CONFIRMATION_REQUIRED' },
      { status: 409 },
    );
  return NextResponse.json({
    ok: true,
    message:
      action === 'signup'
        ? result.kind === 'ok' && 'isWaitlisted' in result && result.isWaitlisted
          ? '已加入替补候补'
          : '报名成功'
        : '已取消报名',
  });
}

/** 页面数据：赛事 + 名单 + 赛程 + 当前登录者的报名状态。 */
export async function getMatchPageData(id: number) {
  const [match, rounds, viewer] = await Promise.all([
    getMatchById(id),
    getMatchRoundsData(id),
    getViewer(),
  ]);
  // 报名页只展示名单，不需要加载每位用户的完整账号资料和历史战绩聚合。
  const players = match ? (await getMatchRegistrationSnapshot(id)).players : [];
  const signup = viewer ? players.find((player) => player.id === viewer.id) : undefined;
  return {
    match,
    players,
    rounds: rounds.kind === 'ok' ? rounds.data.rounds : [],
    totalRounds: rounds.kind === 'ok' ? rounds.data.total_rounds : 0,
    lineupReady: rounds.kind === 'ok' && rounds.data.lineup_ready,
    championName: rounds.kind === 'ok' ? rounds.data.champion_name : '',
    viewer: viewer
      ? {
          id: viewer.id,
          username: viewer.username,
          isCoreAdmin: viewer.isCoreAdmin,
          mainPosition: viewer.profile?.mainPosition ?? '',
          rank: viewer.profile?.rank ?? '',
          // 处罚截止时间：非空且在处罚期内时，赛事页用提示代替报名按钮。
          banUntil: viewer.banUntil ? viewer.banUntil.toISOString() : null,
          // 报名前必须补全的资料（空数组 = 资料完善），供赛事页决定是否展示报名按钮。
          missingFields: missingSignupRequirements({
            gameName: viewer.profile?.gameName ?? '',
            mainPosition: viewer.profile?.mainPosition ?? '',
            rank: viewer.profile?.rank ?? '',
            kookName: viewer.kookName ?? '',
          }),
        }
      : null,
    signed: signup
      ? {
          mainPosition: signup.position,
          isWaitlisted: signup.isWaitlisted,
        }
      : null,
  };
}

export { matchFrom };
