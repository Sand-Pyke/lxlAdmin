import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MANAGER,
  room,
  lanes,
  lane,
  ready,
  maximum,
  operate,
  bid,
  advance,
  captains,
  balance,
  members,
  get,
  available,
  replaceAutoPick,
  publicRoom,
} from '../src/lib/auction.ts';

const last = (n) => n - 1;
test('全位置混抽，每轮按实际抽中位置判断队伍能否竞价', () => {
  const r = setup(8);
  const [a, b] = captains(r);
  for (const role of ['ADC', 'JUG', 'ADC']) {
    const list = available(r);
    assert.deepEqual(new Set(list.map((p) => p.role)), new Set(lanes));
    const i = list.findIndex((p) => p.role === role);
    operate(r, 'start', 100, (n) => {
      assert.equal(n, list.length);
      return i;
    });
    assert.equal(lane(r), role);
    if (r.lot === 3) {
      assert.equal(maximum(r, a.id), 0);
      assert.throws(() => bid(r, a.id, r.lot, 10, r.opens, last));
      assert.equal(maximum(r, b.id), 60);
    } else {
      bid(r, a.id, r.lot, 15, r.opens, last);
      operate(r, 'sell', r.opens, last);
    }
  }
});

test('未抽中选手资料、历史出价、其他队消费不进入公开快照', () => {
  const r = setup(6);
  const [a, b] = captains(r);
  Object.assign(r.players[0], { name: '未上拍', intro: '私密报名宣言', avatar: 'private.png' });
  r.history.push('内部操作记录');
  const before = publicRoom(r, 0);
  assert.doesNotMatch(JSON.stringify(before), /未上拍|私密报名宣言|private.png|内部操作记录/);
  assert.equal(available(before).length, available(r).length);
  operate(r, 'start', 0, () => 0);
  bid(r, a.id, r.lot, 29, r.opens, last);
  const active = publicRoom(r, b.id);
  assert.equal(get(active, r.active).name, '未上拍');
  assert.equal(active.bids.at(-1).amount, 29);
  operate(r, 'sell', r.opens, last);
  for (const viewer of [0, b.id]) {
    const view = publicRoom(r, viewer);
    assert.equal(view.bids.length, 0);
    assert.equal(view.deals[0].amount, 0);
  }
  assert.equal(balance(publicRoom(r, a.id), a.id), 71);
  assert.equal(r.deals[0].amount, 29);
});

test('开赛前只换同路未入队选手，保留价格、流拍记录和对阵', () => {
  const r = setup(8);
  const teams = captains(r);
  const swap = (d, id) => replaceAutoPick(r, d.team, d.id, id, 99, 100);
  assert.throws(() => swap({ team: teams[0].id, id: 1 }, 2));
  while (lane(r)) {
    operate(r, 'start', 100, last);
    if (!r.active) continue;
    const t = teams.find((t) => maximum(r, t.id));
    if (lane(r) === 'TOP' && t !== teams[7]) {
      bid(r, t.id, r.lot, 10, r.opens, last);
      operate(r, 'sell', r.opens, last);
    } else advance(r, r.end, last);
  }
  const original = structuredClone(r);
  const free = (role) =>
    r.players.find((p) => p.role === role && !r.deals.some((d) => d.team && d.id === p.id)).id;
  const sold = r.deals.find((d) => d.kind === '成交');
  assert.throws(() => swap(sold, free('TOP')));
  for (const kind of ['补位', '保底']) {
    const d = r.deals.find((d) => d.kind === kind);
    const old = d.id,
      role = get(r, old).role,
      next = free(role);
    assert.throws(() => swap(d, free(role === 'MID' ? 'JUG' : 'MID')));
    assert.throws(() =>
      swap(d, r.deals.find((x) => x.team && x.id !== old && get(r, x.id).role === role).id),
    );
    swap(d, next);
    assert.equal(d.id, next);
    assert.equal(d.amount, 10);
    swap(d, old);
  }
  assert.deepEqual(r.deals, original.deals);
  assert.deepEqual(r.order, original.order);
  operate(r, 'finish', 200, last);
  assert.throws(() =>
    swap(
      r.deals.find((d) => d.kind === '补位'),
      free('JUG'),
    ),
  );
});
function setup(size, extra = 2) {
  let id = 0;
  const players = lanes.flatMap((role) =>
    Array.from({ length: size + extra }, () => ({ id: ++id, role, intro: '五个字介绍' })),
  );
  for (let i = 1; i <= size; i++)
    players.push({
      id: ++id,
      role: MANAGER,
      intro: '',
      team: '队伍' + i,
      logo: 'logo',
      teamId: i,
    });
  return room('竞拍', size, MANAGER, players);
}

test('队长必须全部建队，各路至少满足席位数', () => {
  const r = setup(6);
  assert.ok(ready(r));
  captains(r)[0].teamId = 0;
  assert.ok(!ready(r));
  assert.ok(!ready(setup(8, -1)));
  assert.ok(ready(setup(8, 0)));
});

for (const size of [6, 8])
  for (const pass of [true, false]) {
    test(size + ' 队超额报名，' + (pass ? '全部流拍按分路随机补位' : '满员停止、保留底价'), () => {
      const r = setup(size);
      const first = captains(r)[0].id;
      assert.equal(balance(r, first), 100);
      for (let lot = 0; lane(r); lot++) {
        assert.ok(lot < 70);
        const next = available(r).at(-1);
        operate(r, 'start', 100000 * lot, last);
        if (!r.active) continue;
        assert.equal(r.active, next.id);
        if (pass) advance(r, r.end, last);
        else {
          const c = captains(r).find((t) => maximum(r, t.id) > 0);
          const amount = maximum(r, c.id);
          assert.equal(amount, [60, 10, 10, 10, 10][members(r, c.id).length]);
          bid(r, c.id, r.lot, amount, r.opens, last);
          if (r.active) operate(r, 'sell', r.opens, last);
        }
      }
      assert.equal(r.order.length, size);
      assert.equal(r.lot, pass ? (size + 3) * 5 : size * 5);
      assert.equal(new Set(r.deals.filter((d) => d.team).map((d) => d.id)).size, size * 5);
      for (const t of captains(r)) {
        assert.equal(balance(r, t.id), pass ? 50 : 0);
        assert.deepEqual(
          new Set(members(r, t.id).map((d) => get(r, d.id).role)),
          new Set(lanes),
        );
      }
      const lastRole = get(r, r.deals.at(-1).id).role;
      operate(r, 'undo', 9000000, last);
      assert.equal(lane(r), lastRole);
      assert.equal(r.order.length, 0);
    });
  }
