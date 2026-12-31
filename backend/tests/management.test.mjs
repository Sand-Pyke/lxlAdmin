import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { sourceLoader } from './helpers/load-source.mjs';

const require = createRequire(import.meta.url);
const { NextRequest } = require('next/server');
const bcrypt = require('bcryptjs');
const secret = 'isolated-management-test-secret-only-0000000000000000';
process.env.ADMIN_SESSION_SECRET = secret;
process.env.NODE_ENV = 'test';
const users = [
  { id: 1, username: 'core', isAdmin: true, isCoreAdmin: true },
  { id: 2, username: 'reviewer', isAdmin: true, isSecondaryAdmin: true },
  { id: 3, username: 'admin', isAdmin: true },
  { id: 53, username: 'player', isAdmin: false },
].map((user) => ({
  status: 'APPROVED',
  isCoreAdmin: false,
  isSecondaryAdmin: false,
  ...user,
  passwordHash: bcrypt.hashSync('fixture-only', 4),
}));
function database() {
  const writes = [];
  return {
    writes,
    user: {
      findUnique: async ({ where }) =>
        users.find((user) => (where.id ? user.id === where.id : user.username === where.username)),
      update: async (input) => {
        writes.push(['user', input]);
        return {};
      },
    },
    playerProfile: {
      upsert: async (input) => {
        writes.push(['profile', input]);
        return {};
      },
    },
    matchSignup: {
      updateMany: async (input) => {
        writes.push(['signup', input]);
        return {};
      },
    },
    emailChallenge: { deleteMany: async (input) => writes.push(['codes', input]) },
    recoveryEmail: { deleteMany: async (input) => writes.push(['email', input]) },
    async $transaction(queries) {
      return typeof queries === 'function' ? queries(this) : Promise.all(queries);
    },
  };
}
function token(id, namespace = 'lxl-admin', expires = Date.now() + 60000) {
  const key = createHmac('sha256', secret).update(`${namespace}:session`).digest();
  const payload = `${id}.${expires}`;
  return `${payload}.${createHmac('sha256', key).update(payload).digest('base64url')}`;
}
function request(id, namespace = 'lxl-admin') {
  return new NextRequest('https://admin.example/api/admin/permissions', {
    headers: { cookie: `lxl_admin_session=${token(id, namespace)}` },
  });
}

test('management login rejects ordinary users and issues independent administrator cookies', async () => {
  const auth = sourceLoader(database())('server/auth.ts');
  for (const username of ['core', 'reviewer', 'admin', 'player']) {
    const response = await auth.signIn(
      new NextRequest('https://admin.example/api/login', {
        method: 'POST',
        body: JSON.stringify({ username, password: 'fixture-only' }),
      }),
    );
    assert.equal(response.status, username === 'player' ? 403 : 200);
    const cookie = response.headers.get('set-cookie');
    if (username === 'player') assert.equal(cookie, null);
    else {
      assert.match(cookie, /^lxl_admin_session=/);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /Secure/i);
    }
  }
});

test('database-backed role checks reject non-core admins and user-service sessions', async () => {
  const auth = sourceLoader(database())('server/auth.ts');
  assert.equal((await auth.requireCoreAdmin(request(1))).response, null);
  for (const id of [2, 3, 53])
    assert.equal((await auth.requireCoreAdmin(request(id))).response.status, 403);
  assert.equal(await auth.getSessionUser(request(1, 'lol-champion')), null);
  const oldCookie = new NextRequest('https://admin.example/api/current_user', {
    headers: { cookie: `lxl_session=${token(1)}` },
  });
  assert.equal(await auth.getSessionUser(oldCookie), null);
});

test('Diamond+ writes through the migrated service and updates profile and signup snapshots', async () => {
  const db = database();
  const admin = sourceLoader(db)('server/admin.ts');
  await admin.setUserRank(53, '钻石+', 2);
  assert.equal(db.writes.find(([kind]) => kind === 'profile')[1].update.rank, '钻石+');
  assert.equal(db.writes.find(([kind]) => kind === 'signup')[1].data.rankAtSignup, '钻石+');
  assert.equal(db.writes.find(([kind]) => kind === 'user')[1].data.pendingRank, '');
  db.writes.length = 0;
  await assert.rejects(admin.setUserRank(53, '钻石+', 3), (error) => error.status === 403);
  await assert.rejects(admin.setUserRank(53, 'invented-rank', 1), (error) => error.status === 400);
  assert.equal(db.writes.length, 0);
});

test('deleting a match is denied in the domain layer before any mutation for actors below secondary admin', async () => {
  const db = database();
  const admin = sourceLoader(db)('server/admin.ts');
  for (const actor of [undefined, 3, 53]) {
    await assert.rejects(admin.deleteMatch(1, actor), (error) => error.status === 403);
  }
  assert.equal(db.writes.length, 0);
});

test('CSRF and token checks reject forged, expired and foreign writes', async () => {
  const load = sourceLoader(database());
  const { validManagementToken } = load('lib/session-token.ts');
  assert.equal(await validManagementToken(token(1), secret), true);
  assert.equal(await validManagementToken(token(1, 'lol-champion'), secret), false);
  assert.equal(await validManagementToken(token(1, 'lxl-admin', Date.now() - 100), secret), false);
  const { middleware } = load('middleware.ts');
  for (const site of ['cross-site', 'same-site']) {
    const response = await middleware(
      new NextRequest('https://admin.example/api/admin/users/rank', {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'sec-fetch-site': site },
      }),
    );
    assert.equal(response.status, 403);
  }
  assert.equal(
    (await middleware(new NextRequest('https://admin.example/api/admin/users'))).status,
    401,
  );
  assert.equal((await middleware(request(1))).headers.get('x-middleware-next'), '1');
});

test('media paths cannot escape the configured asset root', () => {
  const { safeAssetPath } = sourceLoader(database())('lib/storage-paths.ts');
  for (const segments of [
    ['..', '.env'],
    ['rank', '..'],
    ['.env'],
    ['rank/../../.env'],
    ['rank\\secret'],
  ])
    assert.equal(safeAssetPath('/assets', segments), null);
  assert.ok(safeAssetPath('/assets', ['rank', 'Diamond.png']));
});

test('新建卡片背景校验用户端支持的样式并保存佩戴效果', async () => {
  const rows = [];
  const shop = sourceLoader({ shopItem: { create: async ({ data }) => {
    rows.push(data);
    return { id: rows.length };
  } } })('server/shop.ts');
  const { CARD_BACKGROUNDS } = await import('../../src/api/card-backgrounds.ts');
  const body = { category: 'CARD_BACKGROUND', name: '选手卡', price: 150 };
  for (const { value } of CARD_BACKGROUNDS) {
    await shop.adminCreateShopItem({ ...body, effectValue: value });
    assert.equal(rows.at(-1).effectType, 'DECORATION');
    assert.deepEqual(JSON.parse(rows.at(-1).effectJson), { type: 'card_background', value });
  }
  await assert.rejects(shop.adminCreateShopItem(body), /卡片背景样式/);
  await assert.rejects(shop.adminCreateShopItem({ ...body, effectValue: 'invalid' }), /卡片背景样式/);
  assert.equal(rows.length, 10);
  const image = '/assets/shop-icons/s12_123456.jpg';
  await shop.adminCreateShopItem({ ...body, effectValue: image });
  assert.equal(rows.at(-1).icon, image);
  assert.deepEqual(JSON.parse(rows.at(-1).effectJson), { type: 'card_background', value: image });
  for (const value of ['https://invalid.test/bg.jpg', image + '.html', '/assets/shop-icons/../s1_2.png'])
    await assert.rejects(shop.adminCreateShopItem({ ...body, effectValue: value }), /卡片背景样式/);
});

test('management shop listing reads shared data without bootstrap or legacy repairs', async () => {
  const existing = [{ id: 7, name: 'existing item' }];
  const db = { shopItem: { findMany: async () => existing } };
  const shop = sourceLoader(db)('server/shop.ts');
  assert.deepEqual(await shop.adminListShopItems(), existing);
});

test('only core can reset a password, revoke sessions and optionally unlink email', async () => {
  const db = database();
  const admin = sourceLoader(db)('server/admin.ts');
  for (const actor of [2, 3, 53])
    await assert.rejects(admin.resetUserPassword(53, actor, true), (e) => e.status === 403);
  assert.equal(db.writes.length, 0);
  await admin.resetUserPassword(53, 1);
  assert.deepEqual(
    db.writes.map(([kind]) => kind),
    ['user', 'codes'],
  );
  assert.deepEqual(db.writes[0][1].data.sessionVersion, { increment: 1 });
  db.writes.length = 0;
  await admin.resetUserPassword(53, 1, true);
  assert.deepEqual(db.writes.slice(1), [
    ['codes', { where: { userId: 53 } }],
    ['email', { where: { userId: 53 } }],
  ]);
});

test('大屏按整场读取有效装扮，隔离其他人库存和损坏效果', async () => {
  const owner = {
    id: 9, avatarFrame: 'gold', avatarFrameInventoryId: null,
    title: '射手', titleInventoryId: 2, nameplateInventoryId: 3, cardBackgroundInventoryId: 4,
  };
  const row = (id, category, type, value) => ({
    id, userId: 9, item: { category, icon: '', effectJson: JSON.stringify({ type, value }) },
  });
  let queries = 0;
  const { draftCosmetics } = sourceLoader({
    user: { findMany: async () => [owner, { ...owner, id: 10, avatarFrame: '' }] },
    userInventory: { findMany: async ({ where }) => {
      queries++;
      assert.equal(where.status, 'UNUSED');
      assert.equal(where.item.deleted, false);
      assert.equal(where.AND[0].OR[0].expiresAt, null);
      assert.ok(where.AND[0].OR[1].expiresAt.gt instanceof Date);
      return [
        row(1, 'AVATAR_FRAME', 'avatar_frame', 'gold'),
        row(2, 'TITLE', 'title', '射手'),
        row(3, 'NAMEPLATE', 'nameplate', 'champion'),
        row(4, 'CARD_BACKGROUND', 'card_background', 'city'),
        row(5, 'TITLE', 'title', '未佩戴'),
        { id: 6, userId: 10, item: { effectJson: '{' } },
      ];
    } },
  })('server/draft-cosmetics.ts');
  const result = await draftCosmetics([9, 10]);
  assert.equal(queries, 1);
  assert.equal(result.has(10), false);
  assert.deepEqual(result.get(9), {
    title: { text: '射手', icon: '', background: '' },
    frame: 'gold', card: 'city', plate: '/assets/nameplates/champion.svg',
  });
});
