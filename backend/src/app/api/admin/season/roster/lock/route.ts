import { coreAdminRoute, requiredId } from '@/server/api';
import { setSeasonRosterLock } from '@/server/season';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) =>
  setSeasonRosterLock(requiredId(body.seasonId), body.locked),
);
