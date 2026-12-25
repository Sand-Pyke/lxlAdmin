import { prisma } from '@/lib/prisma';
import { coreAdminRoute, badRequest, requiredId, notFound } from '@/server/api';
import { categories, actions, createReview, normalizePhrase } from '@/server/forum-review';

export const dynamic = 'force-dynamic';
export const GET = coreAdminRoute(async ({ query }) => {
  const page = Math.min(100000, Math.max(1, Math.floor(Number(query.get('page')) || 1)));
  const paging = { take: 15, skip: (page - 1) * 15 };
  const action = query.get('action'),
    category = query.get('category'),
    q = query.get('q')?.trim().slice(0, 80);
  const filter = {
    ...(action === 'filtered' ? { action: { not: 'ALLOW' } } : action ? { action } : {}),
    ...(category ? { category } : {}),
  };
  if (query.get('logs') === '1') {
    const where = { ...filter, ...(q ? { rule: { contains: q } } : {}) };
    const [items, total] = await Promise.all([
      prisma.forumReviewLog.findMany({ where, ...paging, orderBy: { id: 'desc' } }),
      prisma.forumReviewLog.count({ where }),
    ]);
    return { items, total, categories };
  }
  const where = {
    ...filter,
    ...(q
      ? { OR: [{ phrase: { contains: q } }, { normalized: { contains: normalizePhrase(q) || q } }] }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.forumRule.findMany({
      where,
      ...paging,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    }),
    prisma.forumRule.count({ where }),
  ]);
  return { items, total, categories };
});
export const POST = coreAdminRoute(async ({ body }) => {
  if (body.op === 'test') {
    if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 500)
      throw badRequest('请输入 1 至 500 个字');
    return { result: createReview(await prisma.forumRule.findMany())(body.text) };
  }
  if (body.op === 'delete') {
    const id = requiredId(body.id);
    const result = await prisma.forumRule.deleteMany({ where: { id } });
    if (!result.count) throw notFound('词条不存在');
    return { msg: '词条已删除' };
  }
  const action = String(body.action),
    category = action === 'ALLOW' ? '其他' : String(body.category);
  if (body.op !== 'save' || !actions.includes(action) || !categories.includes(category))
    throw badRequest('请选择类别和处理方式');
  const editing = body.id != null;
  const words =
    typeof body.phrases === 'string'
      ? body.phrases
          .split(/\r?\n/)
          .map((v) => v.trim())
          .filter(Boolean)
      : [];
  if (!words.length || words.length > 500 || (editing && words.length !== 1))
    throw badRequest('每次导入 1 至 500 行，编辑时只允许一个词条');
  const data = words.map((phrase) => {
    if (phrase.length > 80 || phrase.includes('\0'))
      throw badRequest('每条最多 80 字，不能包含空字符');
    const normalized = normalizePhrase(phrase);
    if (!normalized) throw badRequest('词条需包含文字或数字');
    return { phrase, normalized, action, category };
  });
  if (!editing) {
    const { count } = await prisma.forumRule.createMany({ data, skipDuplicates: true });
    return { msg: '新增 ' + count + ' 条，跳过重复 ' + (words.length - count) + ' 条' };
  }
  try {
    const result = await prisma.forumRule.updateMany({
      where: { id: requiredId(body.id) },
      data: data[0],
    });
    if (!result.count) throw notFound('词条不存在');
    return { msg: '已更新词条' };
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e && e.code === 'P2002')
      throw badRequest('归一化后已存在相同词条');
    throw e;
  }
});
