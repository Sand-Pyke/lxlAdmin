import { coreAdminRoute, requiredId } from '@/server/api';
import { generateSeasonSchedule } from '@/server/season';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) =>
  generateSeasonSchedule(requiredId(body.seasonId)),
);
