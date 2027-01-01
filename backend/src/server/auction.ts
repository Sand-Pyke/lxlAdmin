import { randomInt } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  MANAGER,
  publicRoom,
  advance,
  operate,
  replaceAutoPick,
  bid,
  room,
  check,
  ready,
  get,
  captains,
  members,
  lanes,
  AuctionError,
  type Room,
} from "@/lib/auction";
import { badRequest } from "@/server/api";

type DB = Prisma.TransactionClient;
type Input = Record<string, unknown>;
type Actor = { id: number; admin: boolean };
async function lobby(db: DB, matchId: number, stats: boolean) {
  const m = await db.match.findUnique({
    where: { id: matchId },
    select: { name: true, bo: true, captainPosition: true, customTeamCount: true, status: true },
  });
  check(m?.bo === "竞拍模式" && m.status === "CREATED", "该赛事不在竞拍阶段");
  const signs = await db.matchSignup.findMany({
    where: { matchId, isWaitlisted: false },
    orderBy: { id: "asc" },
    include: {
      ownedTeam: { select: { id: true } },
      user: {
        select: {
          avatarFrame: true,
          profile: { select: { avatar: true, rank: true, favoriteHeroes: true } },
        },
      },
    },
  });
  const records = stats
    ? await db.matchGameRecord.findMany({
        where: { userId: { in: signs.map((p) => p.userId) } },
        orderBy: { id: "desc" },
        select: {
          userId: true,
          kills: true,
          deaths: true,
          assists: true,
          result: true,
          champion: true,
        },
      })
    : [];
  return room(
    m.name,
    m.customTeamCount,
    m.captainPosition,
    signs.map((p) => {
      const games = records.filter((g) => g.userId === p.userId),
        heroes = new Map<string, number>();
      let ka = 0,
        deaths = 0,
        wins = 0;
      for (const g of games) {
        ka += g.kills + g.assists;
        deaths += g.deaths;
        wins += Number(g.result === "win");
        heroes.set(g.champion, (heroes.get(g.champion) || 0) + 1);
      }
      const profile = p.user.profile;
      return {
        id: p.id,
        name: p.displayName,
        role: p.mainPosition,
        avatar: profile?.avatar || "",
        frame: p.user.avatarFrame,
        rank: profile?.rank || p.rankAtSignup,
        intro: p.declaration,
        heroes:
          profile?.favoriteHeroes ||
          [...heroes]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map((x) => x[0])
            .join(","),
        games: games.length,
        win: Math.round((wins * 100) / Math.max(1, games.length)),
        kda: (ka / Math.max(deaths, 1)).toFixed(2),
        recent: games.slice(0, 5).map((g) => g.result === "win"),
        team: p.captainTeamName,
        logo: p.captainTeamLogo,
        teamId: p.ownedTeam?.id ?? p.teamId ?? 0,
      };
    }),
  );
}
async function publish(tx: DB, matchId: number, r: Room) {
  const teams = await tx.team.findMany({ where: { matchId, captainSignupId: { not: null } } });
  const current = await tx.matchSignup.findMany({
    where: { matchId, isWaitlisted: false },
    select: { id: true, mainPosition: true },
  });
  const roles = new Map(current.map((p) => [p.id, p.mainPosition]));
  check(
    teams.length === r.size &&
      current.length === r.players.length &&
      r.players.every((p) => roles.get(p.id) === p.role),
    "名单已变更，请核对",
  );
  for (const [i, id] of r.order.entries()) {
    const c = get(r, id),
      teamId = c.teamId;
    const lineup = [
      ...(r.captain === MANAGER ? [] : [c]),
      ...members(r, id).map((d) => get(r, d.id)),
    ];
    check(
      teams.some((t) => t.id === teamId && t.captainSignupId === id) &&
        lineup.length === 5 &&
        lanes.every((l) => lineup.some((p) => p.role === l)),
      "队伍或分路异常",
    );
    await tx.team.update({ where: { id: teamId }, data: { sortOrder: i + 1, draftOrder: i + 1 } });
    for (const p of lineup) {
      const changed = await tx.matchSignup.updateMany({
        where: { matchId, id: p.id, mainPosition: p.role, isWaitlisted: false },
        data: {
          teamId,
          teamPosition: p.role,
          isCaptain: p.id === id,
          positionOrder: lanes.indexOf(p.role) + 1,
        },
      });
      check(changed.count === 1, "报名名单已变化");
    }
  }
  await tx.match.update({
    where: { id: matchId },
    data: {
      status: "LIVE",
      playerCount: r.size * 5,
      teamCount: r.size,
      feeCardFirstRoundDone: true,
    },
  });
}
const timers = new Map<number, ReturnType<typeof setTimeout>>();
function schedule(matchId: number, deadline: number) {
  clearTimeout(timers.get(matchId));
  timers.delete(matchId);
  if (deadline)
    timers.set(
      matchId,
      setTimeout(
        () => {
          timers.delete(matchId);
          void mutate(matchId).catch((e) => console.error("auction timer", matchId, e.message));
        },
        Math.max(5, deadline - Date.now() + 5),
      ),
    );
}
export async function recoverAuctions() {
  const pending = await prisma.auctionRoom.findMany({
    where: { deadline: { not: null } },
    select: { matchId: true, deadline: true },
  });
  for (const row of pending) if (row.deadline) schedule(row.matchId, row.deadline.getTime());
}
async function mutate(matchId: number, actor?: Actor, body: Input = {}) {
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Match" WHERE id=${matchId} FOR UPDATE`;
      const saved = await tx.auctionRoom.findUnique({ where: { matchId } });
      const now = Date.now();
      if (!saved && !actor) return { deadline: 0 };
      if (!saved && actor && (!actor.admin || body.action !== "lock"))
        throw new AuctionError("尚未锁定名单");
      const r = saved ? (saved.state as unknown as Room) : await lobby(tx, matchId, true);
      const rev = saved?.revision ?? 0;
      const expired = advance(r, now, randomInt);
      if (!actor && !expired) return { deadline: r.end || r.next };
      if (actor && !expired) {
        const m = await tx.match.findUnique({
          where: { id: matchId },
          select: { bo: true, status: true },
        });
        check(m?.bo === "竞拍模式" && m.status === "CREATED" && !r.finished, "赛事已开赛");
        if (actor.admin) {
          check(body.revision === rev, "状态已变化，请确认后重试");
          const action = String(body.action);
          if (action === "reset") {
            check(saved, "尚未锁定");
            await tx.auctionRoom.delete({ where: { matchId } });
            return { deadline: 0 };
          }
          if (!saved)
            check(action === "lock" && ready(r), "请集齐各路正式选手、队长战队及自我介绍");
          else if (action === "replace") {
            replaceAutoPick(r, body.team, body.outgoing, body.incoming, actor.id, now);
          } else operate(r, action, now, randomInt, body.order);
          if (r.finished) await publish(tx, matchId, r);
        } else {
          check(
            saved && body.action === "bid" && body.revision === rev,
            "价格或轮次已变化，请重新确认",
          );
          const me = await tx.matchSignup.findUnique({
            where: { userId_matchId: { userId: actor.id, matchId } },
          });
          check(
            me?.isCaptain && !me.isWaitlisted && captains(r).some((p) => p.id === me.id),
            "只有正式队长可以竞价",
          );
          bid(r, me.id, body.lot, body.amount, Date.now(), randomInt);
        }
      }
      const deadline = r.end || r.next;
      const data = {
        state: r as unknown as Prisma.InputJsonValue,
        deadline: deadline ? new Date(deadline) : null,
      };
      if (saved)
        await tx.auctionRoom.update({
          where: { matchId },
          data: { ...data, revision: { increment: 1 } },
        });
      else
        await tx.auctionRoom.create({
          data: { matchId, ...data, revision: randomInt(1, 1000000000) },
        });
      return { deadline, expired };
    },
    { timeout: 15000 },
  );
  schedule(matchId, result.deadline);
  if (actor && result.expired) throw new AuctionError("本轮已结束，请查看最新状态");
}
export async function auction(matchId: number, actor: Actor, input?: Input, known = -1) {
  try {
    if (input) await mutate(matchId, actor, input);
    let meta = await prisma.auctionRoom.findUnique({
      where: { matchId },
      select: { revision: true, deadline: true, presence: true },
    });
    if (meta?.deadline && meta.deadline.getTime() <= Date.now()) {
      await mutate(matchId);
      meta = await prisma.auctionRoom.findUnique({
        where: { matchId },
        select: { revision: true, deadline: true, presence: true },
      });
    }
    if (meta?.deadline && !timers.has(matchId)) schedule(matchId, meta.deadline.getTime());
    if (meta && meta.revision === known)
      return { now: Date.now(), revision: known, presence: meta.presence };
    const saved = meta ? await prisma.auctionRoom.findUnique({ where: { matchId } }) : null;
    const current = saved ? (saved.state as unknown as Room) : await lobby(prisma, matchId, false);
    const me = actor.admin
      ? null
      : await prisma.matchSignup.findUnique({
          where: { userId_matchId: { userId: actor.id, matchId } },
          select: { id: true },
        });
    return {
      now: Date.now(),
      revision: saved?.revision ?? 0,
      presence: saved?.presence ?? {},
      me: me?.id || 0,
      room: actor.admin ? { ...current, history: [] } : publicRoom(current, me?.id || 0),
    };
  } catch (e) {
    if (e instanceof AuctionError) throw badRequest(e.message);
    throw e;
  }
}
