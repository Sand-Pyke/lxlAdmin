import { coreAdminRoute, requiredId } from '@/server/api';
import { setSeasonPrizePool } from '@/server/prize';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute<{ id: string }>(async ({ params, body }) =>
  setSeasonPrizePool(requiredId(params.id), body.prize_pool),
);
