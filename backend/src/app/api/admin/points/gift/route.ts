import { badRequest, coreAdminRoute } from '@/server/api';
import { sponsorGift } from '@/server/shop';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) => {
  const { userId, itemId, note = '' } = body;
  for (const id of [userId, itemId]) {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 2_147_483_647) {
      throw badRequest('请选择用户和礼品');
    }
  }
  if (typeof note !== 'string' || note.length > 500) throw badRequest('奖励说明最多 500 字');
  return sponsorGift(Number(userId), Number(itemId), note.trim());
});
