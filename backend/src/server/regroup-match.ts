import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { RANKS, matchTeamLimit, normalizeRank, signupRankError } from '@/lib/admin-options';
import { rebalanceSignupWaitlist } from '@/lib/repository';
import { badRequest, requiredId } from './api';
import { assertSecondaryAdmin } from './permissions';

function matchName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100)
    throw badRequest('赛事名称需为 1 至 100 个字符');
  return value.trim();
}

export async function regroupMatch(id: number, actor: number, body: Record<string, unknown>) {
  if (body.mode !== 'merge' && body.mode !== 'split') throw badRequest('请选择拆分或合并');
  const merge = body.mode === 'merge';
  if (merge) await assertSecondaryAdmin(actor);
  const otherId = merge ? requiredId(body.otherId, '请选择要并入的赛事') : null;
  if (otherId === id) throw badRequest('不能合并同一场赛事');
  const ids = otherId ? [id, otherId] : [id];
  const name = matchName(body.name);
  const secondName = merge ? '' : matchName(body.secondName);
  if (secondName === name) throw badRequest('两个组的名称不能相同');

  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Match" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
      const matches = await tx.match.findMany({
        where: { id: { in: ids } },
        orderBy: { id: 'asc' },
        include: {
          teams: { select: { id: true, captainSignupId: true }, orderBy: { id: 'asc' } },
          feeCardUses: { orderBy: { id: 'asc' } },
          auctionDraft: { select: { id: true } },
          _count: {
            select: {
              rounds: true,
              scores: true,
              gameRecords: true,
              allInCardUses: true,
              heroProtections: true,
              heroProtectionAwards: true,
              heroProtectionUses: true,
            },
          },
        },
      });
      const base = matches.find((m) => m.id === id);
      const other = matches.find((m) => m.id === otherId);
      if (!base || matches.length !== ids.length) throw badRequest('赛事不存在，请刷新');
      for (const m of matches) {
        if (
          m.type !== 'REGULAR' ||
          m.status !== 'CREATED' ||
          m.currentRound !== 1 ||
          m.roundEnded ||
          m.prizeDistributed ||
          m.recordsConfirmed ||
          m.feeCardFirstRoundDone ||
          m.auctionDraft ||
          Object.values(m._count).some(Boolean) ||
          m.teams.some((t) => !t.captainSignupId)
        )
          throw badRequest('仅支持未开始选人的常规赛，请先检查「' + m.name + '」的阵容和赛果');
      }
      if (other?.importTarget) throw badRequest('请先取消被合并赛事的战绩导入目标');
      if (
        (await tx.matchMarket.count({ where: { matchId: { in: ids } } })) ||
        (await tx.communityGameImport.count({ where: { matchId: { in: ids } } }))
      )
        throw badRequest('已有竞猜或战绩导入记录，不能调整分组');
      if (
        await tx.match.findFirst({
          where: { id: { notIn: ids }, name: { in: merge ? [name] : [name, secondName] } },
        })
      )
        throw badRequest('赛事名称已存在，请更换名称');

      const signs = await tx.matchSignup.findMany({
        where: { matchId: { in: ids } },
        include: { user: { select: { profile: { select: { rank: true } } } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const users = new Set<number>();
      for (const s of signs) {
        if (users.has(s.userId))
          throw badRequest('UID ' + s.userId + ' 在两场均有报名，请先保留其中一条');
        users.add(s.userId);
        if (
          s.teamId &&
          !matches.some((m) => m.teams.some((t) => t.id === s.teamId && t.captainSignupId === s.id))
        )
          throw badRequest('已开始选人，请先清空选人');
      }
      const ranks = RANKS.filter((rank) => normalizeRank(rank));
      const high = normalizeRank(body.highRank);
      const cut = ranks.indexOf(high);
      const min = base.minSignupRank;
      const max = base.maxSignupRank;
      if (
        !merge &&
        (cut < 0 ||
          !ranks[cut + 1] ||
          signupRankError(high, min, max) ||
          signupRankError(ranks[cut + 1], min, max))
      )
        throw badRequest('分界段位必须在当前报名范围内，且两组均需有可报名段位');
      const limits = other
        ? [
            {
              name,
              minSignupRank:
                min && other.minSignupRank
                  ? ranks[Math.max(ranks.indexOf(min), ranks.indexOf(other.minSignupRank))]
                  : '',
              maxSignupRank:
                max && other.maxSignupRank
                  ? ranks[Math.min(ranks.indexOf(max), ranks.indexOf(other.maxSignupRank))]
                  : '',
            },
          ]
        : [
            { name, minSignupRank: min, maxSignupRank: ranks[cut + 1] },
            { name: secondName, minSignupRank: high, maxSignupRank: max },
          ];
      const buckets = limits.map(() => [] as typeof signs);
      for (const s of signs) {
        const rank = normalizeRank(s.user.profile?.rank || s.rankAtSignup);
        const index = limits.findIndex(
          (g) => !signupRankError(rank, g.minSignupRank, g.maxSignupRank),
        );
        if (index < 0) throw badRequest('UID ' + s.userId + ' 段位缺失或超出分组范围，请先核对');
        buckets[index].push(s);
      }
      const limit = matchTeamLimit(base.bo, base.customTeamCount) ?? Infinity;
      const groups = buckets.map((rows, i) => {
        const positions = new Map<string, number>();
        let waitlisted = 0;
        for (const row of rows) {
          const count = (positions.get(row.mainPosition) ?? 0) + 1;
          positions.set(row.mainPosition, count);
          if (count > limit) waitlisted++;
          if (
            row.feeCardInventoryId &&
            (!base.allowItemCards || count > limit || row.mainPosition !== base.captainPosition)
          )
            throw badRequest('UID ' + row.userId + ' 已使用降费卡，调整后无法保留队长资格');
        }
        return { ...limits[i], formal: rows.length - waitlisted, waitlisted };
      });
      const cards = matches.flatMap((m) => m.feeCardUses);
      if (new Set(cards.map((card) => card.userId)).size !== cards.length)
        throw badRequest('同一用户在两场均用过降费卡，不能直接合并');
      const token = createHash('sha256')
        .update(JSON.stringify([id, matches, signs, groups]))
        .digest('hex');
      if (body.token === undefined)
        return { groups, token, bo: base.bo, captain: base.captainPosition };
      if (body.token !== token) throw badRequest('报名或赛事设置已变化，请重新预览');

      // 只重建自动生成的队长队伍，保留报名 ID、报名时间、队名和队标。
      await tx.team.deleteMany({ where: { matchId: { in: ids }, captainSignupId: { not: null } } });
      await tx.matchSignup.updateMany({
        where: { matchId: { in: ids } },
        data: { isCaptain: false, teamPosition: '', positionOrder: 0 },
      });
      await tx.match.update({
        where: { id },
        data: { ...limits[0], playerCount: buckets[0].length, teamCount: 0 },
      });
      let newId: number | null = null;
      if (other) {
        await tx.matchSignup.updateMany({ where: { matchId: other.id }, data: { matchId: id } });
        await tx.matchFeeCardUse.updateMany({
          where: { matchId: other.id },
          data: { matchId: id },
        });
        await tx.match.delete({ where: { id: other.id } });
      } else {
        const {
          date,
          bo,
          customTeamCount,
          roundFormats,
          allowItemCards,
          signupPasswordHash,
          round,
          useFee,
          captainPosition,
          prizePoolJson,
          liveUrl,
        } = base;
        const created = await tx.match.create({
          data: {
            ...limits[1],
            date,
            bo,
            customTeamCount,
            roundFormats,
            allowItemCards,
            signupPasswordHash,
            round,
            useFee,
            captainPosition,
            prizePoolJson,
            liveUrl,
            createdById: actor,
            playerCount: buckets[1].length,
            teamCount: 0,
          },
        });
        newId = created.id;
        const moved = buckets[1].map((s) => s.userId);
        await tx.matchSignup.updateMany({
          where: { matchId: id, userId: { in: moved } },
          data: { matchId: newId },
        });
        await tx.matchFeeCardUse.updateMany({
          where: { matchId: id, userId: { in: moved } },
          data: { matchId: newId },
        });
      }
      for (const matchId of newId ? [id, newId] : [id]) {
        if (base.captainPosition)
          await tx.matchSignup.updateMany({
            where: { matchId, mainPosition: base.captainPosition, isWaitlisted: false },
            data: { isCaptain: true },
          });
        await rebalanceSignupWaitlist(matchId, tx);
      }
      return { msg: merge ? '赛事已合并' : '已按段位拆分赛事', newId };
    },
    { isolationLevel: 'Serializable', timeout: 15000 },
  );
}
