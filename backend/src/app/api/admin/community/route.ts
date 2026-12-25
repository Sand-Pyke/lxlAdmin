import { adminRoute, requiredId } from '@/server/api';
import { listCommunityPosts, moderate } from '@/server/community';
export const dynamic = 'force-dynamic';
export const GET = adminRoute(async ({ query }) => listCommunityPosts(query));
export const POST = adminRoute(async ({ body, adminId }) => {
  await moderate(requiredId(body.id), adminId, body);
  return { msg: '已处理' };
});
