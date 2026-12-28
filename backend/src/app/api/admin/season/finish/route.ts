import { coreAdminRoute, requiredId } from '@/server/api';
import { completeSeasonPodium } from '@/server/season';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) =>
  completeSeasonPodium(requiredId(body.seasonId), body),
);
