import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './helpers/load-source.mjs';

process.env.ADMIN_SESSION_SECRET = 'isolated-draft-order-test-secret-only';
const { reorderDraftAfterCompletedRound } = sourceLoader({})('server/roster.ts');

async function reorder(counts, pickedTeamId) {
  const ranks = ['钻石', '王者', '黄金', '翡翠'];
  const teams = counts.map((signups, i) => ({ id: i + 1, _count: { signups } }));
  const tx = {
    team: { findMany: async () => teams, update: async () => {} },
    match: { findUniqueOrThrow: async () => ({ feeCardFirstRoundDone: true }) },
    matchSignup: {
      findMany: async () =>
        teams.flatMap(({ id, _count }) =>
          Array.from({ length: _count.signups }, () => ({
            teamId: id,
            rankAtSignup: ranks[id - 1],
          })),
        ),
    },
  };
  const result = await reorderDraftAfterCompletedRound(1, tx, undefined, pickedTeamId);
  return result?.map(({ id }) => id) ?? null;
}

test('full rosters sort by total fee after teams still picking each round', async () => {
  for (const count of [1, 2, 3, 4]) {
    assert.deepEqual(await reorder([5, count, 5, count], 4), [4, 2, 3, 1]);
  }
  assert.deepEqual(await reorder([5, 5, 5, 5], 4), [3, 4, 1, 2]);
});

test('unfinished rounds and individual final picks preserve the remaining pick order', async () => {
  assert.equal(await reorder([5, 2, 3, 2], 3), null);
  assert.equal(await reorder([5, 4, 5, 4], 3), null);
  assert.equal(await reorder([5, 0, 0, 0], 1), null);
});
