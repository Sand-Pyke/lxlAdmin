import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { playerDisplayName } from '@/lib/player-display-name';
import { badRequest, coreAdminRoute, notFound, requiredId } from '@/server/api';
import { listStreamRooms, streamDay } from '@/server/live-streams';

export const dynamic = 'force-dynamic';

function liveRoomUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2000) throw badRequest('请输入有效的直播链接');
  const url = URL.parse(value.trim());
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw badRequest('请输入 HTTP 或 HTTPS 直播链接');
  return url.href;
}

function duplicateRoom(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
    throw badRequest('该用户已添加这个直播链接');
  throw error;
}

export const GET = coreAdminRoute(async ({ query }) => {
  if (!query.has('search')) return { rooms: await listStreamRooms() };
  const search = (query.get('search') ?? '').trim().slice(0, 100);
  const users = await prisma.user.findMany({
    where: {
      status: 'APPROVED',
      ...(search
        ? {
            OR: [
              { username: { contains: search, mode: 'insensitive' } },
              { profile: { name: { contains: search, mode: 'insensitive' } } },
              { profile: { gameName: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    select: { id: true, username: true, profile: { select: { name: true, gameName: true } } },
    orderBy: { id: 'desc' },
    take: 20,
  });
  return {
    users: users.map(({ id, username, profile }) => ({
      id,
      username,
      name: playerDisplayName(profile?.gameName, profile?.name || username),
    })),
  };
});

export const POST = coreAdminRoute(async ({ body }) => {
  const userId = requiredId(body.userId, '请选择直播人');
  const url = liveRoomUrl(body.url);
  const user = await prisma.user.findFirst({
    where: { id: userId, status: 'APPROVED' },
    select: { id: true },
  });
  if (!user) throw badRequest('请选择已审核的用户');
  await prisma.liveStreamRoom.create({ data: { userId, url } }).catch(duplicateRoom);
  return { msg: '直播间已添加' };
});

export const PATCH = coreAdminRoute(async ({ body }) => {
  const id = requiredId(body.id);
  const data: Prisma.LiveStreamRoomUpdateManyMutationInput = {};
  if ('url' in body) data.url = liveRoomUrl(body.url);
  if ('mode' in body) {
    const { mode } = body;
    if (mode !== 'AUTO' && mode !== 'LIVE' && mode !== 'OFFLINE') throw badRequest('直播状态无效');
    data.mode = mode;
    data.manualDay = mode === 'AUTO' ? null : streamDay(new Date()).day;
  }
  if (!Object.keys(data).length) throw badRequest('缺少要更新的直播间信息');
  const result = await prisma.liveStreamRoom
    .updateMany({ where: { id }, data })
    .catch(duplicateRoom);
  if (!result.count) throw notFound('直播间不存在');
  return { msg: '直播间已更新' };
});

export const DELETE = coreAdminRoute(async ({ body }) => {
  const id = requiredId(body.id);
  await prisma.liveStreamRoom.deleteMany({ where: { id } });
  return { msg: '直播间已移除' };
});
