import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceLoader } from './helpers/load-source.mjs';

process.env.ADMIN_SESSION_SECRET = 'isolated-eight-team-market-test-secret';

test('a resolved semifinal can open a round-two market while quarterfinals are still live', async () => {
  const id = 42;
  const quarterfinalScore = (teamOneId, teamTwoId) => ({ teamOneId, teamTwoId, scoreOne: 2, scoreTwo: 0 });
  const match = {
    id, name: '八队赛', status: 'LIVE', bo: '八队模式', currentRound: 1,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    scores: [quarterfinalScore(1, 2), quarterfinalScore(4, 3), quarterfinalScore(5, 6)],
  };
  const teams = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1, matchId: id, name: `队伍 ${index + 1}`,
    signups: ['TOP', 'JUG', 'MID', 'ADC', 'SUP'].map((teamPosition) => ({
      teamId: index + 1, teamPosition, isWaitlisted: false,
    })),
  }));
  const created = [];
  const savedScores = [];
  const settlementQueries = [];
  let locked = false;
  const db = {
    match: { findMany: async () => [match], findUnique: async () => match },
    matchRound: { findMany: async () => [] },
    matchScore: {
      findMany: async () => match.scores.map((score) => ({ ...score, roundNo: 1 })),
      findFirst: async () => null,
      findUnique: async () => null,
      create: async ({ data }) => savedScores.push(data),
    },
    matchMarket: {
      findFirst: async ({ where }) => created.find((market) =>
        market.matchRoundNo === where.matchRoundNo &&
        market.teamOneId === where.teamOneId && market.teamTwoId === where.teamTwoId,
      ) ?? null,
      findMany: async ({ where }) => {
        settlementQueries.push(where);
        return [];
      },
      create: async ({ data }) => {
        assert.equal(locked, true);
        created.push(data);
        return { id: 9 };
      },
    },
    marketOutcome: { createMany: async () => {} },
    team: {
      findMany: async () => teams,
      findUnique: async ({ where }) => teams.find((team) => team.id === where.id),
    },
    teamSeasonMatch: { findMany: async () => [] },
    $queryRaw: async () => { locked = true; },
    $transaction: async (run) => {
      locked = false;
      return run(db);
    },
  };
  const load = sourceLoader(db);
  const { boForRound } = load('lib/admin-options.ts');
  assert.deepEqual([1, 2, 3].map((round) => boForRound(match.bo, round)), ['BO3', 'BO1', 'BO3']);
  const { openMarket, listOpenableMatches } = load('server/betting.ts');
  const { setScore } = load('server/roster.ts');
  const { regular: [candidate] } = await listOpenableMatches();
  assert.deepEqual(
    candidate.pairings.filter(({ roundNo }) => roundNo === 2).map(
      ({ teamOneId, teamTwoId }) => [teamOneId, teamTwoId],
    ),
    [[1, 4]],
  );
  await assert.rejects(openMarket({ matchId: id, teamOneId: 5, teamTwoId: 7 }), /该对阵不存在/);
  await openMarket({ matchId: id, teamOneId: 4, teamTwoId: 1 });
  assert.equal(created.length, 1);
  assert.deepEqual(
    [created[0].matchRoundNo, created[0].teamOneId, created[0].teamTwoId],
    [2, 1, 4],
  );
  await assert.rejects(
    setScore({ matchId: id, roundNo: 1, teamOneId: 1, teamTwoId: 2, scoreOne: 0, scoreTwo: 2 }),
    /不能更改该首轮对阵的胜方/,
  );
  await assert.rejects(
    setScore({ matchId: id, roundNo: 2, teamOneId: 5, teamTwoId: 7, scoreOne: 1, scoreTwo: 0 }),
    /该半决赛对阵尚未确定/,
  );
  await assert.rejects(
    setScore({ matchId: id, roundNo: 2, teamOneId: 1, teamTwoId: 4, scoreOne: 2, scoreTwo: 0 }),
    /BO1/,
  );
  const earlyScore = {
    matchId: id, roundNo: 2, teamOneId: 1, teamTwoId: 4, scoreOne: 1, scoreTwo: 0,
  };
  await setScore(earlyScore);
  assert.deepEqual(savedScores, [earlyScore]);
  assert.deepEqual(settlementQueries[0].AND[1].OR, [{ matchRoundNo: 2 }]);
  assert.equal(match.currentRound, 1);
});
