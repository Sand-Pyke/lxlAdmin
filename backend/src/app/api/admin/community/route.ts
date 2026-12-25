import { coreAdminRoute, requiredId } from '@/server/api';
import { listCommunityPosts, moderate } from '@/server/community';
export const dynamic = 'force-dynamic';
export const GET = coreAdminRoute(async ({ query }) => listCommunityPosts(query));
export const POST = coreAdminRoute(async ({ body, adminId }) => {
  await moderate(requiredId(body.id), adminId, body);
  return { msg: '已处理' };
});
