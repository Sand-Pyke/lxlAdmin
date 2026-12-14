import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { playerDisplayName } from '@/lib/player-display-name';
import { badRequest, coreAdminRoute, requiredId } from '@/server/api';

export const dynamic = 'force-dynamic';

type Reward = {
  id: number;
  userId: number;
  username: string | null;
  name: string | null;
  gameName: string | null;
  source: 'REGULAR' | 'SEASON' | null;
  matchId: number | null;
  roundNo: number | null;
  note: string;
  amount: number;
  createdAt: Date;
};

// Prisma 的 createdAt 是无时区的 UTC 时间，比较时避免使用数据库会话的时区。
function dayStart(day: string, nextDay = false) {
  const date = new Date(day + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(+date) ||
    date.toISOString().slice(0, 10) !== day
  )
    throw badRequest('日期无效');
  return new Date(+date - 8 * 3600000 + (nextDay ? 86400000 : 0)).toISOString().slice(0, -1);
}

export const GET = coreAdminRoute(async ({ query }) => {
  const page = requiredId(query.get('page') ?? 1);
  if (page > 2147483647) throw badRequest('页码无效');
  const pageSize = 10;
  const keyword = (query.get('search') ?? '').trim().slice(0, 100);
  const source = query.get('source');
  const start = query.get('start');
  const end = query.get('end');
  if (source && source !== 'REGULAR' && source !== 'SEASON') throw badRequest('赛事类型无效');
  if (start && end && start > end) throw badRequest('日期范围无效');

  // 以实际到账流水为准，即使直播间或关联比赛已移除也保留历史记录。
  const filter = Prisma.sql`
    FROM "PointTransaction" t
    LEFT JOIN "LiveStreamReward" r ON t."refType" = 'STREAM_ROUND'
      AND r.id = t."refId" AND r."userId" = t."userId"
    LEFT JOIN "User" u ON u.id = t."userId"
    LEFT JOIN "PlayerProfile" p ON p."userId" = t."userId"
    WHERE t.type = 'STREAM_REWARD'
    ${source ? Prisma.sql`AND r.source::text = ${source}` : Prisma.empty}
    ${start ? Prisma.sql`AND t."createdAt" >= ${dayStart(start)}::timestamp` : Prisma.empty}
    ${end ? Prisma.sql`AND t."createdAt" < ${dayStart(end, true)}::timestamp` : Prisma.empty}
    ${
      /^\d+$/.test(keyword)
        ? Prisma.sql`AND t."userId"::text = ${keyword}`
        : keyword
          ? Prisma.sql`
      AND strpos(lower(concat_ws(' ', u.username, p.name, p."gameName", t.note)), lower(${keyword})) > 0`
          : Prisma.empty
    }
  `;
  const [[summary], rows] = await prisma.$transaction(
    [
      prisma.$queryRaw<{ total: number; people: number; amount: number }[]>`
      SELECT count(*)::int AS total, count(DISTINCT t."userId")::int AS people,
        coalesce(sum(t.amount), 0)::float8 AS amount ${filter}`,
      prisma.$queryRaw<Reward[]>`
      SELECT t.id, t."userId", u.username, p.name, p."gameName", r.source::text AS source,
        r."matchId", r."roundNo", t.note, t.amount, t."createdAt"
      ${filter}
      ORDER BY t."createdAt" DESC, t.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  return {
    ...summary,
    pageSize,
    records: rows.map(({ gameName, name, ...row }) => ({
      ...row,
      name: playerDisplayName(gameName, name || row.username) || '未知用户',
    })),
  };
});
