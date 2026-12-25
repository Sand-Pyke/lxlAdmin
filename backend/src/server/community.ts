import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { badRequest, notFound, forbidden } from '@/server/api';
import { deleteStoredObject } from '@/server/uploads';

const reports = { where: { resolved: false }, select: { reason: true } };
export async function listCommunityPosts(query: URLSearchParams) {
  const page = Math.max(0, Math.min(100000, Math.trunc(Number(query.get('page'))) || 0));
  const take = Math.max(1, Math.min(50, Math.trunc(Number(query.get('pageSize'))) || 10));
  const term = query.get('q')?.trim().slice(0, 80);
  const filter: Prisma.CommunityCommentWhereInput = {
    ...(query.get('reports') === '1' ? { reports: { some: { resolved: false } } } : {}),
    ...(term
      ? {
          OR: [
            { title: { contains: term, mode: 'insensitive' } },
            { content: { contains: term, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const where: Prisma.CommunityCommentWhereInput = {
    parentId: null,
    ...(Object.keys(filter).length ? { OR: [filter, { comments: { some: filter } }] } : {}),
  };
  const [total, posts, pending] = await Promise.all([
    prisma.communityComment.count({ where }),
    prisma.communityComment.findMany({
      where,
      include: { reports, comments: { include: { reports }, orderBy: { id: 'asc' } } },
      orderBy: { id: 'desc' },
      take,
      skip: page * take,
    }),
    prisma.forumReport.count({ where: { resolved: false } }),
  ]);
  const ids = posts
    .flatMap((p) => [p, ...p.comments])
    .flatMap((p) => (p.authorId ? [p.authorId] : []));
  const [profiles, mutes] = await Promise.all([
    prisma.playerProfile.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, gameName: true },
    }),
    prisma.forumMute.findMany({ where: { userId: { in: ids }, until: { gt: new Date() } } }),
  ]);
  function dto(c: (typeof posts)[number]['comments'][number]) {
    return {
      id: c.id,
      title: c.title,
      content: c.content,
      images: c.images,
      created_at: c.createdAt.toISOString(),
      pinned: c.pinned,
      featured: c.featured,
      locked: c.locked,
      author: c.matchId
        ? '赛事中心'
        : c.anonymous
          ? c.alias || '匿名用户'
          : profiles.find((p) => p.userId === c.authorId)?.gameName || '联赛选手',
      canMute: !!c.authorId,
      muted: !!mutes.find((m) => m.userId === c.authorId),
      reports: c.reports.map((r) => r.reason),
      floorNo: c.floorNo,
      nested: !!c.floorId,
    };
  }
  return {
    total,
    pending,
    posts: posts.map((p) => ({ ...dto(p), comments: p.comments.map(dto) })),
  };
}

export async function moderate(id: number, adminId: number, body: Record<string, unknown>) {
  const item = await prisma.communityComment.findUnique({ where: { id } });
  if (!item) throw notFound('发言不存在');
  const action = body.action;
  if (action === 'resolve') {
    await prisma.forumReport.updateMany({
      where: { itemId: id, resolved: false },
      data: { resolved: true },
    });
    return;
  }
  if (action === 'mute' || action === 'unmute') {
    const userId = item.authorId;
    if (!userId) throw badRequest('无法对历史匿名发言禁言');
    const target = await prisma.user.findUnique({ where: { id: userId } });
    if (
      !target ||
      target.isAdmin ||
      target.isCoreAdmin ||
      target.isSecondaryAdmin ||
      userId === adminId
    )
      throw forbidden('不能对该账号禁言');
    if (action === 'unmute') {
      await prisma.forumMute.deleteMany({ where: { userId } });
      return;
    }
    const until = new Date(Date.now() + 86400000);
    await prisma.forumMute.upsert({
      where: { userId },
      update: { adminId, until },
      create: { userId, adminId, until },
    });
    return;
  }
  if (
    item.parentId ||
    !(action === 'featured' || action === 'locked' || action === 'pinned') ||
    typeof body.enabled !== 'boolean'
  )
    throw badRequest('操作无效');
  const enabled = body.enabled;
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.communityComment.updateMany({
      where: { id, [action]: !enabled },
      data: { [action]: enabled },
    });
    if (count && action === 'featured' && enabled && item.authorId)
      await tx.userNotification.create({
        data: {
          userId: item.authorId,
          type: 'FORUM:' + id + ':' + id,
          title: '你的帖子已被设为精华',
          content: item.title,
        },
      });
  });
}

export async function deleteCommunityComment(id: number) {
  const files = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommunityComment" WHERE id=${id} FOR UPDATE`;
    const item = await tx.communityComment.findUnique({ where: { id } });
    if (!item) throw notFound('内容已删除');
    const rows = await tx.communityComment.findMany({
      where: { OR: [{ id }, { parentId: id }, { floorId: id }] },
      select: { images: true, id: true },
    });
    await tx.communityComment.delete({ where: { id } });
    await tx.userNotification.deleteMany({
      where: { type: { in: rows.map((r) => 'FORUM:' + (item.parentId ?? id) + ':' + r.id) } },
    });
    if (item.parentId) {
      const root = await tx.communityComment.findUnique({
        where: { id: item.parentId },
        include: { comments: { take: 1, orderBy: { id: 'desc' } } },
      });
      if (root)
        await tx.communityComment.update({
          where: { id: root.id },
          data: { bumpedAt: root.comments[0]?.createdAt ?? root.createdAt },
        });
    }
    return rows.flatMap((r) => r.images);
  });
  for (const name of files)
    if (/^[a-f0-9]{32}\.webp$/.test(name))
      await deleteStoredObject('forum', name).catch(() => console.warn('论坛配图清理失败', id));
}
