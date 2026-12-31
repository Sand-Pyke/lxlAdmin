import type { NextRequest } from "next/server";
import { getSessionUser } from "@/server/auth";
import { withApiErrors, badRequest, requiredId } from "@/server/api";
import { prisma } from "@/lib/prisma";
import { releaseCaptainTeam, cleanupCaptainLogo } from "@/server/captain-teams";
import { MANAGER } from "@/lib/auction";
import { auction } from "@/server/auction";

export function handler(admin: boolean) {
  return async (request: NextRequest, ctx: { params: Promise<{ id: string }> }) =>
    withApiErrors(async () => {
      const user = await getSessionUser(request);
      if (!user || (admin && !user.isAdmin))
        return Response.json({ error: "请先登录有权限的账号" }, { status: 403 });
      const actor = { id: user.id, admin },
        matchId = requiredId((await ctx.params).id);
      if (request.method === "POST") {
        if (!request.headers.get("content-type")?.includes("application/json"))
          throw badRequest("请求格式错误");
        const body = await request.json().catch(() => null);
        if (!body || typeof body.action !== "string") throw badRequest("请指定操作");
        if (admin && (body.action === "appoint" || body.action === "dismiss")) {
          const userId = requiredId(String(body.userId));
          const logo = await prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`;
            const m = await tx.match.findUnique({
              where: { id: matchId },
              select: {
                bo: true,
                status: true,
                captainPosition: true,
                customTeamCount: true,
                auctionRoom: { select: { matchId: true } },
              },
            });
            if (
              m?.bo !== "竞拍模式" ||
              m.captainPosition !== MANAGER ||
              m.status !== "CREATED" ||
              m.auctionRoom
            )
              throw badRequest("仅新竞拍赛事锁定名单前可调整队长");
            const existing = await tx.matchSignup.findUnique({
              where: { userId_matchId: { matchId, userId } },
            });
            if (body.action === "dismiss") {
              if (existing?.mainPosition !== MANAGER || existing.id !== body.signupId)
                throw badRequest("队长信息已变更，请刷新");
              await releaseCaptainTeam(tx, existing.id);
              await tx.matchSignup.delete({ where: { id: existing.id } });
              return existing.captainTeamLogo;
            }
            if (existing) throw badRequest("该用户已报名或已担任本场队长");
            if (
              (await tx.matchSignup.count({ where: { matchId, mainPosition: MANAGER } })) >=
              m.customTeamCount
            )
              throw badRequest("竞拍队长人数已满");
            const u = await tx.user.findUnique({
              where: { id: userId },
              select: {
                username: true,
                status: true,
                banUntil: true,
                profile: { select: { gameName: true } },
              },
            });
            if (!u || u.status !== "APPROVED" || (u.banUntil && u.banUntil > new Date()))
              throw badRequest("请选择正常可用的用户");
            await tx.matchSignup.create({
              data: {
                matchId,
                userId,
                mainPosition: MANAGER,
                isCaptain: true,
                displayName: u.profile?.gameName || u.username,
              },
            });
            return "";
          });
          if (logo) await cleanupCaptainLogo(logo);
          return Response.json({ ok: true });
        }
        if (body.action === "heartbeat" && !admin) {
          await prisma.$executeRaw`UPDATE "AuctionRoom" a SET presence=presence || jsonb_build_object(s.id::text,${Date.now()}::bigint) FROM "MatchSignup" s WHERE a."matchId"=${matchId} AND s."matchId"=a."matchId" AND s."userId"=${user.id} AND s."isCaptain" AND NOT s."isWaitlisted"`;
          return Response.json({ ok: true });
        }
        return Response.json(await auction(matchId, actor, body));
      }
      const query = request.nextUrl.searchParams;
      let known = Number(query.get("revision") || -1);
      const first = await auction(matchId, actor, undefined, known);
      if (!query.has("stream")) return Response.json(first);
      const encoder = new TextEncoder();
      let stopped = false;
      const stream = new ReadableStream({
        async start(controller) {
          let data = first;
          controller.enqueue(encoder.encode("retry: 500\n\n"));
          try {
            for (let i = 0; i < 200 && !request.signal.aborted && !stopped; i++) {
              if (i) data = await auction(matchId, actor, undefined, known);
              if (stopped || request.signal.aborted) break;
              known = data.revision;
              controller.enqueue(encoder.encode("data: " + JSON.stringify(data) + "\n\n"));
              if (data.room?.finished) break;
              await new Promise((resolve) => setTimeout(resolve, known ? 600 : 3000));
            }
          } finally {
            if (!stopped) controller.close();
          }
        },
        cancel() {
          stopped = true;
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    });
}
