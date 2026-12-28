import { adminRoute, requiredId, assertOk, badRequest } from '@/server/api';

import { autoAssign } from '@/server/roster';

export const dynamic = 'force-dynamic';

export const POST = adminRoute(async ({ body, adminId }) => {
  // 整场分配会重排阵容，拒绝旧页面带范围参数的请求。
  if (Object.keys(body).some((key) => key !== 'matchId')) throw badRequest('请刷新页面后重试');
  const matchId = requiredId(body.matchId);
  const { assigned } = assertOk(await autoAssign(matchId, adminId));
  return {
    msg: `智能分配完成，共分配 ${assigned} 名正式选手（优先按主/副位置入队并平衡费用）`,
    assigned,
  };
});
