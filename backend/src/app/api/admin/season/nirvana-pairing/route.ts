import { coreAdminRoute, requiredId } from '@/server/api';
import { updateSemifinalPairing } from '@/server/season';

export const dynamic = 'force-dynamic';

export const POST = coreAdminRoute(async ({ body }) => {
  const seasonId = requiredId(body.seasonId);
  const pairs = Array.isArray(body.pairs)
    ? (body.pairs as { matchId?: unknown; teamOneId?: unknown; teamTwoId?: unknown }[]).map(
        (pair) => ({
          matchId: requiredId(pair.matchId),
          teamOneId: requiredId(pair.teamOneId),
          teamTwoId: requiredId(pair.teamTwoId),
        }),
      )
    : [];
  return updateSemifinalPairing(seasonId, 'NIRVANA_SEMIFINAL', pairs);
});
