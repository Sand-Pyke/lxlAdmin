import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

test('战队赛三局只计一次荣誉，跨赛季独立计数，手工名次仍按原规则统计', async () => {
  const source = readFileSync(new URL('../src/server/records.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source + '\nexport { manualPlacementEntries, periodContext };', {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const game = { userId: 1, matchId: null, seasonMatchId: 121, teamRank: 1, result: 'win',
    kills: 2, deaths: 1, assists: 3, champion: 'A', position: 'TOP' };
  const games = [game, game, game];
  const members = [
    { userId: 1, team: { seasonId: 6, finalRank: 1 } },
    { userId: 1, team: { seasonId: 6, finalRank: 1 } },
    { userId: 2, team: { seasonId: 6, finalRank: 2 } },
    { userId: 1, team: { seasonId: 4, finalRank: 2 } },
  ];
  const prisma = {
    match: { findMany: async () => [] },
    matchGameRecord: { findMany: async ({ where }) => {
      assert.equal(where.seasonMatchId, null);
      return [];
    } },
    teamSeasonMatch: { findMany: async () => [
      { id: 122, seasonId: 6, scheduledAt: new Date('2027-01-10') },
    ] },
    teamSeasonMember: { findMany: async ({ where }) => {
      assert.equal(where.team.season.status, 'FINISHED');
      const ids = where.team.seasonId?.in;
      return members.filter(m => !ids || ids.includes(m.team.seasonId));
    } },
  };
  const api = {};
  new Function('exports', 'require', outputText)(api, () => ({ prisma }));
  const totals = await api.placementCounts();
  assert.deepEqual(totals.get(1), { champion: 1, runnerup: 1 });
  const period = await api.periodContext({ startAt: new Date('2027-01-01'), endAt: new Date('2027-02-01') });
  assert.deepEqual(period.placements.get(1), { champion: 1, runnerup: 0 });
  assert.deepEqual(period.placements.get(2), { champion: 0, runnerup: 1 });
  const stats = api.summarize(games, 0, period.placements.get(1));
  assert.deepEqual([stats.games, stats.wins, stats.kda, stats.teamChampion, stats.points], [3, 3, 5, 1, 60]);
  assert.equal(api.summarize(games).teamChampion, 0);
  const free = { ...game, seasonMatchId: null };
  const regular = { ...free, matchId: 9, teamRank: 2 };
  assert.deepEqual(api.manualPlacementEntries([
    ...games, { ...game, teamRank: 2 }, free, regular, regular, { ...regular, matchId: 10 },
  ], new Set([10])), [{ userId: 1, rank: 1 }, { userId: 1, rank: 2 }]);
});
