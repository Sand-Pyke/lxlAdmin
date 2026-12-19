import { coreAdminRoute, requiredId } from '@/server/api';

import { startPlayoffs, updateSemifinalPairing } from '@/server/season';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) => {
  const seasonId = requiredId(body.seasonId);
  const adjust = body.action === 'adjust';
  if (!adjust && body.pairs === undefined) return startPlayoffs(seasonId);
  const pairs = Array.isArray(body.pairs)
    ? body.pairs.map((pair) => ({
        matchId: adjust ? requiredId(pair?.matchId) : 0,
        teamOneId: requiredId(pair?.teamOneId),
        teamTwoId: requiredId(pair?.teamTwoId),
      }))
    : [];
  return adjust
    ? updateSemifinalPairing(seasonId, 'SEMIFINAL', pairs)
    : startPlayoffs(seasonId, pairs);
});
