import { coreAdminRoute, requiredId } from '@/server/api';
import { updateSeason } from '@/server/season';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) =>
  updateSeason(requiredId(body.seasonId), body),
);
