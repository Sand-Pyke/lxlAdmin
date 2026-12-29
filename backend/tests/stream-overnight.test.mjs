import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

function load(file, deps = {}, extra = '') {
  const source = readFileSync(new URL('../src/server/' + file + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source + extra, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, (id) => deps[id] ?? {});
  return api;
}

test('跨夜决赛在北京时间次日 00:22 录分可领 100 币，06:00 后不再追溯', async (t) => {
  const now = new Date('2026-12-30T00:22:14+08:00');
  const scheduledAt = new Date('2026-12-29T19:30:00+08:00');
  t.mock.timers.enable({ apis: ['Date'], now: +now });
  const live = load('live-streams');
  const ledger = [];
  const deps = {
    '@/server/live-streams': live,
    '@/server/points': { applyLedger: async (_, id, amount) => ledger.push([id, amount]) },
    '@/lib/admin-options': load('../lib/admin-options'),
  };
  const rewards = load('stream-rewards', deps);
  deps['@/server/stream-rewards'] = rewards;
  const roster = load('roster', deps, '\nexport { rewardRegularStreamRound };');
  const tx = {
    matchSignup: { findMany: async () => [{ userId: 96 }, { userId: 97 }, { userId: 98 }] },
    matchRound: { findMany: async () => [{ teamOneId: 737, teamTwoId: 736 }] },
    liveStreamRoom: { findMany: async () => [
      { userId: 96, mode: 'AUTO', manualDay: null },
      { userId: 96, mode: 'AUTO', manualDay: null },
      { userId: 97, mode: 'OFFLINE', manualDay: '2026-12-29' },
      { userId: 98, mode: 'OFFLINE', manualDay: '2026-12-30' },
    ] },
    liveStreamReward: { createManyAndReturn: async ({ data }) => data },
  };
  const settle = () => roster.rewardRegularStreamRound(
    tx, { id: 128, status: 'LIVE', date: scheduledAt, currentRound: 3, bo: '八队模式', roundFormats: [] },
    { teamOneId: 737, teamTwoId: 736, roundNo: 3, scoreOne: 1, scoreTwo: 2 }, false,
  );
  await settle();
  assert.deepEqual(ledger, [[96, 100]]);
  t.mock.timers.setTime(+new Date('2026-12-30T06:00:00+08:00'));
  await settle();
  assert.equal(ledger.length, 1);
});
