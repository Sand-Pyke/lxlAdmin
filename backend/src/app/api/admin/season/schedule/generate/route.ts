import { coreAdminRoute, requiredId } from '@/server/api';
import { generateRoundRobinSchedule } from '@/server/season';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) =>
  generateRoundRobinSchedule(requiredId(body.seasonId)),
);
