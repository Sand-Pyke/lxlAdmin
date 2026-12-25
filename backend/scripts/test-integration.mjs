// Real API + real PostgreSQL in an isolated temporary cluster. Never uses DATABASE_URL.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const binary =
  process.env.PG_BIN_DIR ||
  (process.platform === 'win32'
    ? 'C:/Program Files/PostgreSQL/18/bin'
    : '/usr/lib/postgresql/18/bin');
const executable = (name) => path.join(binary, name + (process.platform === 'win32' ? '.exe' : ''));
if (!fs.existsSync(executable('initdb')))
  throw new Error('Set PG_BIN_DIR to a PostgreSQL installation with initdb and pg_ctl');
const output = path.resolve(root, '../output');
fs.mkdirSync(output, { recursive: true });
const temporary = fs.mkdtempSync(path.join(output, 'admin-api-fixture-'));
const cluster = path.join(temporary, 'postgres');
const assets = path.join(temporary, 'assets');
fs.mkdirSync(path.join(assets, 'music'), { recursive: true });
fs.writeFileSync(path.join(assets, 'music/fixture.mp3'), Buffer.from('0123456789'));
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
const dbPort = await freePort();
const apiPort = await freePort();
const databaseUrl = `postgresql://lxl_fixture@127.0.0.1:${dbPort}/postgres?connect_timeout=2&pool_timeout=2`;
const env = {
  ...process.env,
  DATABASE_URL: databaseUrl,
  ADMIN_SESSION_SECRET: randomBytes(48).toString('hex'),
  ASSET_DIR: assets,
  UPLOAD_DIR: path.join(temporary, 'uploads'),
  NODE_ENV: 'production',
  NEXT_TELEMETRY_DISABLED: '1',
};
for (const key of Object.keys(env)) if (key.startsWith('OSS_')) delete env[key];
const log = fs.openSync(path.join(temporary, 'api.log'), 'a');
function run(command, args, options = {}) {
  // File descriptors avoid inherited-pipe hangs when pg_ctl starts PostgreSQL on Windows.
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    stdio: ['ignore', log, log],
    ...options,
  });
  if (result.status !== 0)
    throw new Error(
      `${path.basename(command)} failed: ${result.error || ''}\n${fs.readFileSync(path.join(temporary, 'api.log'), 'utf8').slice(-5000)}`,
    );
}
let databaseRunning = false;
let service;
const db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
const base = `http://127.0.0.1:${apiPort}`;
async function call(route, { cookie, method = 'GET', body, headers = {} } = {}) {
  const multipart = body instanceof FormData;
  return fetch(base + route, {
    method,
    headers: {
      'x-forwarded-host': 'admin.fixture',
      'x-forwarded-proto': 'https',
      ...(cookie ? { cookie } : {}),
      ...(body
        ? {
            ...(!multipart ? { 'content-type': 'application/json' } : {}),
            origin: 'https://admin.fixture',
            'sec-fetch-site': 'same-origin',
          }
        : {}),
      ...headers,
    },
    ...(body ? { body: multipart ? body : JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
}
async function post(route, cookie, body) {
  const response = await call(route, { cookie, method: 'POST', body });
  const json = await response.json();
  assert.equal(response.status, 200, `${route}: ${JSON.stringify(json)}`);
  return json;
}
try {
  run(executable('initdb'), [
    '-D',
    cluster,
    '-U',
    'lxl_fixture',
    '-A',
    'trust',
    '-E',
    'UTF8',
    '--locale=C',
    '--no-sync',
  ]);
  run(executable('pg_ctl'), [
    '-D',
    cluster,
    '-l',
    path.join(temporary, 'postgres.log'),
    '-o',
    `-p ${dbPort} -h 127.0.0.1`,
    '-w',
    'start',
  ]);
  databaseRunning = true;
  run(process.execPath, [
    'node_modules/prisma/build/index.js',
    'db',
    'push',
    '--schema',
    'prisma/schema.prisma',
    '--skip-generate',
  ]);
  const passwordHash = await bcrypt.hash('fixture-only', 4);
  const actors = {};
  for (const [username, role] of [
    ['core', 'core'],
    ['reviewer', 'secondary'],
    ['admin', 'admin'],
    ['player', 'user'],
  ]) {
    actors[username] = await db.user.create({
      data: {
        username,
        passwordHash,
        isAdmin: role !== 'user',
        isSecondaryAdmin: role === 'secondary',
        isCoreAdmin: role === 'core',
      },
    });
  }
  const target = await db.user.create({
    data: {
      username: 'target',
      passwordHash,
      status: 'PENDING',
      profile: { create: { name: 'Fixture player', gameName: 'Fixture#1234', rank: '钻石' } },
    },
  });
  service = spawn(
    process.execPath,
    [
      'node_modules/next/dist/bin/next',
      'start',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(apiPort),
    ],
    { cwd: root, env, stdio: ['ignore', log, log] },
  );
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (service.exitCode !== null)
      throw new Error(
        `Backend exited: ${fs.readFileSync(path.join(temporary, 'api.log'), 'utf8')}`,
      );
    try {
      if ((await call('/healthz')).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, 'Backend did not start');
  assert.equal((await call('/api/health')).status, 200);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'migration-manifest.json'), 'utf8'));
  const publicRoutes = ['/api/login', '/api/logout', '/api/current_user', '/api/health'];
  for (const route of manifest.routes) {
    const pathname = '/' + route.replace(/\[[^\]]+\]/g, '1');
    if (!publicRoutes.includes(pathname))
      assert.equal((await call(pathname)).status, 401, pathname);
  }
  console.log(`PASS anonymous access denied across ${manifest.routes.length} migrated route paths`);
  const cookies = {};
  for (const username of ['core', 'reviewer', 'admin', 'player']) {
    const response = await call('/api/login', {
      method: 'POST',
      body: { username, password: 'fixture-only' },
    });
    assert.equal(response.status, username === 'player' ? 403 : 200);
    if (username === 'player') assert.equal(response.headers.get('set-cookie'), null);
    else {
      const cookie = response.headers.get('set-cookie');
      assert.match(cookie, /^__Host-lxl_admin_session=/);
      assert.match(cookie, /Secure/i);
      assert.match(cookie, /HttpOnly/i);
      cookies[username] = cookie.split(';')[0];
      const permissions = await (
        await call('/api/admin/permissions', { cookie: cookies[username] })
      ).json();
      assert.equal(permissions.username, username);
    }
  }
  const moderationPath = '/api/admin/community/rules';
  for (const cookie of [cookies.admin, cookies.reviewer]) {
    assert.equal((await call(moderationPath,{cookie})).status,403);
    assert.equal((await call(moderationPath+'?logs=1',{cookie})).status,403);
    assert.equal((await call(moderationPath,{cookie, method:'POST', body:{op:'test',text:'正常'}})).status,403);
  }
  const rule = {op:'save',category:'其他',action:'BLOCK',phrases:'示例词'};
  await post(moderationPath,cookies.core,{...rule,phrases:'示例词\n示例詞\n样本词'});
  const rules=await (await call(moderationPath,{cookie:cookies.core})).json();
  assert.equal(rules.total,2);
  const ruleId=rules.items.find(item=>item.phrase===rule.phrases).id;
  const preview=async()=> (await post(moderationPath,cookies.core,{op:'test',text:'示 例.詞'})).result.action;
  assert.equal(await preview(),'BLOCK');
  await post(moderationPath,cookies.core,{...rule,id:ruleId,action:'MASK'});
  assert.equal(await preview(),'MASK');
  await post(moderationPath,cookies.core,{op:'delete',id:ruleId});
  assert.equal(await preview(),'PASS');
  assert.equal((await (await call(moderationPath+'?logs=1',{cookie:cookies.core})).json()).total,0);
  console.log('PASS core-only moderation rule import, preview, edit, delete and event logs');
  console.log('PASS administrator login, independent secure cookies and permission snapshots');
  assert.equal(
    (await call('/api/admin/team/move', {
      method: 'POST',
      cookie: cookies.core,
      body: { signId: 1, direction: 'up' },
    })).status,
    404,
  );
  await post('/api/admin/users/status', cookies.core, { userId: target.id, status: 'APPROVED' });
  const newRegistration = {
    username: 'pending_registration',
    passwordHash,
    status: 'PENDING',
    registrationPending: true,
    profile: { create: { name: 'Pending registration', gameName: 'Pending#1234' } },
  };
  const pendingRegistration = await db.user.create({ data: newRegistration });
  await post('/api/admin/users/status', cookies.admin, {
    userId: pendingRegistration.id,
    status: 'REJECTED',
    expectedStatus: 'PENDING',
  });
  assert.equal(await db.user.findUnique({ where: { id: pendingRegistration.id } }), null);
  assert.equal(
    await db.playerProfile.findUnique({ where: { userId: pendingRegistration.id } }),
    null,
  );
  const reusedRegistration = await db.user.create({ data: newRegistration });
  await post('/api/admin/users/batch-approve', cookies.admin, {
    userIds: [reusedRegistration.id],
  });
  const staleReject = await call('/api/admin/users/status', {
    method: 'POST',
    cookie: cookies.admin,
    body: { userId: reusedRegistration.id, status: 'REJECTED', expectedStatus: 'PENDING' },
  });
  assert.equal(staleReject.status, 409);
  assert.deepEqual(
    await db.user.findUnique({
      where: { id: reusedRegistration.id },
      select: { status: true, registrationPending: true },
    }),
    { status: 'APPROVED', registrationPending: false },
  );
  await db.user.update({
    where: { id: reusedRegistration.id },
    data: { status: 'PENDING', pendingRank: '钻石' },
  });
  await post('/api/admin/users/status', cookies.admin, {
    userId: reusedRegistration.id,
    status: 'REJECTED',
    expectedStatus: 'PENDING',
  });
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: reusedRegistration.id } })).status,
    'REJECTED',
  );
  assert.ok(await db.playerProfile.findUnique({ where: { userId: reusedRegistration.id } }));
  console.log('PASS rejecting registrations releases identifiers and preserves existing accounts');
  const match = await post('/api/admin/match/create', cookies.admin, {
    name: 'Isolated migration fixture',
    bo: 'BO3',
    use_fee: false,
  });
  await db.matchSignup.create({
    data: { userId: target.id, matchId: match.id, rankAtSignup: '钻石' },
  });
  const deniedRank = await call('/api/admin/users/rank', {
    method: 'POST',
    cookie: cookies.admin,
    body: { userId: target.id, rank: '钻石+' },
  });
  assert.equal(deniedRank.status, 403);
  await post('/api/admin/users/rank', cookies.reviewer, { userId: target.id, rank: '钻石+' });
  assert.equal((await db.playerProfile.findUnique({ where: { userId: target.id } })).rank, '钻石+');
  assert.equal(
    (await db.matchSignup.findFirst({ where: { userId: target.id } })).rankAtSignup,
    '钻石+',
  );
  const waiting = await db.matchSignup.create({
    data: { userId: actors.player.id, matchId: match.id, isWaitlisted: true },
  });
  const draftResponse = await call(`/api/admin/pick/${match.id}?live=1`, { cookie: cookies.core });
  assert.equal(draftResponse.status, 200);
  const draft = await draftResponse.json();
  assert.deepEqual(
    draft.board.signs.map((sign) => sign.user_id),
    [target.id],
  );
  assert.equal(draft.signs.find((sign) => sign.id === waiting.id)?.is_waitlisted, true);
  const draftWithStats = await call(`/api/admin/pick/${match.id}`, { cookie: cookies.core });
  assert.equal(draftWithStats.status, 200);
  assert.equal((await draftWithStats.json()).leaderboard_ready, true);
  await post(`/api/admin/match/set_fee/${match.id}`, cookies.core, { useFee: true });
  assert.equal((await db.match.findUnique({ where: { id: match.id } })).useFee, true);

  const customBody = {
    name: 'Custom tournament fixture',
    bo: '自定义赛事',
    custom_team_count: 6,
    round_formats: ['BO5', 'BO1', 'BO3'],
    min_signup_rank: '钻石',
    use_fee: false,
  };
  const rankLimits = { min_signup_rank: '钻石', max_signup_rank: '大师' };
  assert.equal(
    (await call('/api/admin/match/create', {
      method: 'POST',
      cookie: cookies.admin,
      body: { name: 'Invalid rank range', bo: 'BO3', ...rankLimits, max_signup_rank: '黄金' },
    })).status,
    400,
  );
  const { id: rankedId } = await post('/api/admin/match/create', cookies.admin, {
    name: 'Rank-limited BO3',
    bo: 'BO3',
    ...rankLimits,
  });
  const rankedRoute = `/api/admin/match/update/${rankedId}`;
  await post(rankedRoute, cookies.admin, { max_signup_rank: '钻石+' });
  const ranked = await db.match.findUniqueOrThrow({ where: { id: rankedId } });
  assert.equal(ranked.minSignupRank, '钻石');
  assert.equal(ranked.maxSignupRank, '钻石+');
  await db.matchSignup.create({ data: { userId: target.id, matchId: rankedId, rankAtSignup: '钻石+' } });
  assert.equal(
    (await call(rankedRoute, {
      method: 'POST',
      cookie: cookies.admin,
      body: { max_signup_rank: '钻石' },
    })).status,
    400,
  );
  await post(rankedRoute, cookies.admin, { max_signup_rank: '' });
  assert.equal((await db.match.findUniqueOrThrow({ where: { id: rankedId } })).maxSignupRank, '');
  console.log('PASS regular BO3 rank limits, partial updates, and existing signup protection');
  const invalidCustom = await call('/api/admin/match/create', {
    method: 'POST',
    cookie: cookies.admin,
    body: { ...customBody, round_formats: ['BO5'] },
  });
  assert.equal(invalidCustom.status, 400);
  const { id: editId } = await post('/api/admin/match/create', cookies.admin, {
    name: 'Editable BO3',
    bo: 'BO3',
  });
  const editRoute = `/api/admin/match/update/${editId}`;
  const edited = { ...customBody, name: 'Edited from BO3', date: '2026-11-26T19:30:00+08:00' };
  const rejected = await call(editRoute, {
    method: 'POST',
    cookie: cookies.admin,
    body: { ...edited, round_formats: ['BO5'] },
  });
  assert.equal(rejected.status, 400);
  assert.equal((await db.match.findUnique({ where: { id: editId } })).name, 'Editable BO3');
  await post(editRoute, cookies.admin, edited);
  const editedMatch = await db.match.findUniqueOrThrow({ where: { id: editId } });
  assert.equal(editedMatch.name, edited.name);
  assert.equal(editedMatch.bo, customBody.bo);
  assert.equal(editedMatch.date.toISOString(), '2026-11-26T11:30:00.000Z');
  assert.deepEqual(editedMatch.roundFormats, customBody.round_formats);
  const { id: customId } = await post('/api/admin/match/create', cookies.admin, customBody);
  const passwordRoute = `/api/admin/match/update/${customId}`;
  await post(passwordRoute, cookies.admin, { signup_password: 'fixture-invite' });
  const protectedMatch = await db.match.findUniqueOrThrow({ where: { id: customId } });
  assert.ok(await bcrypt.compare('fixture-invite', protectedMatch.signupPasswordHash));
  const protectedBoard = await (
    await call(`/api/admin/teams/${customId}`, { cookie: cookies.admin })
  ).json();
  assert.equal(protectedBoard.match.signup_password_required, true);
  assert.ok(!JSON.stringify(protectedBoard).includes(protectedMatch.signupPasswordHash));
  await post(passwordRoute, cookies.admin, { signup_password: null });
  assert.equal(
    (await db.match.findUniqueOrThrow({ where: { id: customId } })).signupPasswordHash,
    null,
  );
  const customFormatRoute = `/api/admin/match/set_bo/${customId}`;
  await post(customFormatRoute, cookies.admin, { ...customBody, custom_team_count: 8 });
  assert.equal((await db.match.findUnique({ where: { id: customId } })).customTeamCount, 8);
  await post(customFormatRoute, cookies.admin, customBody);
  const board = await (
    await call(`/api/admin/teams/${customId}`, { cookie: cookies.admin })
  ).json();
  assert.equal(board.match.custom_team_count, 6);
  assert.equal(board.match.total_rounds, 3);
  assert.deepEqual(board.match.round_formats, customBody.round_formats);
  assert.equal(board.match.allow_item_cards, true);
  assert.equal(board.match.min_signup_rank, '钻石');
  const incomplete = await call(`/api/admin/match/finish_pick/${customId}`, {
    method: 'POST',
    cookie: cookies.core,
    body: {},
  });
  assert.equal(incomplete.status, 400);
  const names = Array.from({ length: 6 }, (_, index) => `Custom ${index}`);
  const batchRoute = `/api/admin/pick/${customId}/teams`;
  assert.equal((await call(batchRoute, { method: 'POST', body: { names } })).status, 401);
  await post('/api/admin/team/create', cookies.core, { matchId: customId, name: names[0] });
  const oversizedBatch = await call(batchRoute, {
    method: 'POST',
    cookie: cookies.admin,
    body: { names: [...names, 'Extra team'] },
  });
  assert.equal(oversizedBatch.status, 400);
  assert.equal(await db.team.count({ where: { matchId: customId } }), 1);
  const [batch, retriedBatch] = await Promise.all(
    [names, names.map((name) => name.toLowerCase())].map((selection) =>
      post(batchRoute, cookies.admin, { names: selection }),
    ),
  );
  assert.equal(batch.teamCount, 6);
  assert.deepEqual(
    batch.teams.map((team) => team.id),
    retriedBatch.teams.map((team) => team.id),
  );
  const customTeams = await db.team.findMany({
    where: { matchId: customId },
    orderBy: { sortOrder: 'asc' },
  });
  assert.equal(customTeams.length, 6);
  assert.deepEqual(
    customTeams.map((team) => team.sortOrder),
    [1, 2, 3, 4, 5, 6],
  );
  assert.equal((await db.match.findUniqueOrThrow({ where: { id: customId } })).teamCount, 6);
  const extraTeam = await call('/api/admin/team/create', {
    method: 'POST',
    cookie: cookies.core,
    body: { matchId: customId, name: 'Extra custom team' },
  });
  assert.equal(extraTeam.status, 400);
  const positions = ['TOP', 'JUG', 'MID', 'ADC', 'SUP'];
  const players = await db.user.createManyAndReturn({
    data: Array.from({ length: 30 }, (_, index) => ({
      username: `custom-player-${index}`,
      passwordHash,
    })),
  });
  await db.matchSignup.createMany({
    data: players.map((user, index) => ({
      matchId: customId,
      userId: user.id,
      teamId: customTeams[Math.floor(index / 5)].id,
      mainPosition: positions[index % 5],
      teamPosition: positions[index % 5],
      rankAtSignup: '钻石',
    })),
  });
  const reserved = await db.heroProtectionCard.create({
    data: { ownerId: players[0].id, awardType: 'SHOP' },
  });
  await db.matchHeroProtection.create({
    data: {
      matchId: customId,
      teamId: customTeams[0].id,
      ownerId: players[0].id,
      cardId: reserved.id,
      heroName: '安妮',
    },
  });
  const consumed = await db.heroProtectionCard.create({
    data: {
      ownerId: players[1].id,
      awardType: 'SHOP',
      usedMatchId: customId,
      consumedAt: new Date(),
    },
  });
  const disable = { ...customBody, allow_item_cards: false };
  const blocked = await call(`/api/admin/match/update/${customId}`, {
    method: 'POST',
    cookie: cookies.admin,
    body: { ...disable, name: 'Rejected name' },
  });
  assert.equal(blocked.status, 400);
  assert.match((await blocked.json()).msg, /已有道具卡使用记录/);
  assert.equal(
    (await db.match.findUniqueOrThrow({ where: { id: customId } })).name,
    customBody.name,
  );
  assert.equal(await db.matchHeroProtection.count({ where: { matchId: customId } }), 1);
  await db.heroProtectionCard.delete({ where: { id: consumed.id } });
  await post(customFormatRoute, cookies.admin, disable);
  await post(customFormatRoute, cookies.admin, customBody);
  assert.equal((await db.match.findUnique({ where: { id: customId } })).allowItemCards, false);
  assert.equal(await db.matchHeroProtection.count({ where: { matchId: customId } }), 0);
  assert.equal(
    (await db.heroProtectionCard.findUnique({ where: { id: reserved.id } })).consumedAt,
    null,
  );
  await post(`/api/admin/match/finish_pick/${customId}`, cookies.core, {});
  for (let index = 0; index < 6; index += 2) {
    const body = {
      matchId: customId,
      roundNo: 1,
      teamOneId: customTeams[index].id,
      teamTwoId: customTeams[index + 1].id,
      scoreOne: 3,
      scoreTwo: 1,
    };
    await post('/api/admin/match/score', cookies.core, body);
  }
  const noWildcard = await call(`/api/admin/match/round/end/${customId}`, {
    method: 'POST',
    cookie: cookies.core,
    body: { roundNo: 1 },
  });
  assert.equal(noWildcard.status, 400);
  await post(`/api/admin/match/round/end/${customId}`, cookies.core, {
    roundNo: 1,
    wildcardTeamId: customTeams[1].id,
  });
  const semi = await db.matchRound.findMany({ where: { matchId: customId, roundNo: 2 } });
  assert.equal(semi.length, 2);
  const wrongScore = await call('/api/admin/match/score', {
    method: 'POST',
    cookie: cookies.core,
    body: {
      matchId: customId,
      roundNo: 2,
      teamOneId: semi[0].teamOneId,
      teamTwoId: semi[0].teamTwoId,
      scoreOne: 3,
      scoreTwo: 1,
    },
  });
  assert.equal(wrongScore.status, 400);
  console.log(
    'PASS custom tournament validation, team capacity, round formats and six-team wildcard',
  );

  const { id: bo5Id } = await post('/api/admin/match/create', cookies.admin, {
    name: 'Regular BO5 fixture',
    bo: 'BO5',
  });
  const startBo5 = `/api/admin/match/finish_pick/${bo5Id}`;
  assert.equal(
    (await call(startBo5, { method: 'POST', cookie: cookies.core, body: {} })).status,
    400,
  );
  const { teams: bo5Teams } = await post(`/api/admin/pick/${bo5Id}/teams`, cookies.admin, {
    names: ['BO5 Alpha', 'BO5 Beta'],
  });
  await db.matchSignup.createMany({
    data: bo5Teams.flatMap((team, index) =>
      positions.map((position, slot) => ({
        matchId: bo5Id,
        userId: players[index * positions.length + slot].id,
        teamId: team.id,
        mainPosition: position,
        teamPosition: position,
      })),
    ),
  });
  await post(startBo5, cookies.core, {});
  const bo5Score = {
    matchId: bo5Id,
    roundNo: 1,
    teamOneId: bo5Teams[0].id,
    teamTwoId: bo5Teams[1].id,
    scoreOne: 3,
    scoreTwo: 2,
  };
  const tooShort = await call('/api/admin/match/score', {
    method: 'POST',
    cookie: cookies.core,
    body: { ...bo5Score, scoreOne: 2, scoreTwo: 1 },
  });
  assert.equal(tooShort.status, 400);
  await post('/api/admin/match/score', cookies.core, bo5Score);
  await post(`/api/admin/match/round/end/${bo5Id}`, cookies.core, { roundNo: 1 });
  const finishedBo5 = await db.match.findUniqueOrThrow({ where: { id: bo5Id } });
  assert.equal(finishedBo5.status, 'FINISHED');
  assert.equal(finishedBo5.championTeamId, bo5Teams[0].id);
  console.log('PASS regular BO5 creation, two-team lineup, score and championship');

  const { id: balancedId } = await post('/api/admin/match/create', cookies.admin, {
    name: 'Balanced draft fixture',
    bo: 'BO3',
  });
  const balancedTeams = await db.team.createManyAndReturn({
    data: Array.from({ length: 4 }, (_, index) => ({
      matchId: balancedId,
      name: `Balanced ${index}`,
    })),
  });
  const adc = ['王者', '大师', '钻石', '翡翠'];
  const support = ['黄金', '钻石', '大师', '大师+'];
  const balancedPlayers = await db.user.createManyAndReturn({
    data: Array.from({ length: 20 }, (_, index) => ({
      username: `balance-player-${index}`,
      passwordHash,
    })),
  });
  {
    const groupMatch = await post('/api/admin/match/create', cookies.admin, {
      name: 'Regroup',
      bo: 'BO3',
      captain_position: 'ADC',
      min_signup_rank: '黄金',
    });
    const groupPath = '/api/admin/match/regroup/' + groupMatch.id;
    const original = await db.matchSignup.createManyAndReturn({
      data: balancedPlayers.slice(0, 6).map((player, i) => ({
        matchId: groupMatch.id,
        userId: player.id,
        mainPosition: i === 1 ? 'ADC' : 'TOP',
        rankAtSignup: i % 2 ? '钻石+' : '钻石',
        isWaitlisted: i === 5,
        captainTeamName: i === 1 ? 'Team A' : '',
        captainTeamLogo: i === 1 ? '/test.svg' : '',
        isCaptain: i === 1,
        createdAt: new Date(1700000000000 + i * 1000),
      })),
    });
    const groupCard = await db.shopItem.create({
      data: {
        code: 'group-test-card',
        name: '降费卡测试',
        price: 50,
        effectType: 'FEE_REDUCTION_CARD',
      },
    });
    const captainUser = balancedPlayers[1].id;
    const groupInventory = await db.userInventory.create({
      data: { itemId: groupCard.id, userId: captainUser, status: 'USED' },
    });
    await db.matchFeeCardUse.create({
      data: { userId: captainUser, inventoryId: groupInventory.id, matchId: groupMatch.id },
    });
    await db.matchSignup.update({
      where: { userId_matchId: { userId: captainUser, matchId: groupMatch.id } },
      data: { feeCardInventoryId: groupInventory.id },
    });
    const split = { mode: 'split', highRank: '钻石+', name: 'Low', secondName: 'High' };
    const planned = await post(groupPath, cookies.admin, split);
    assert.deepEqual(
      planned.groups.map((g) => [g.minSignupRank, g.maxSignupRank, g.formal]),
      [
        ['黄金', '钻石', 3],
        ['钻石+', '', 3],
      ],
    );
    assert.equal(await db.match.count({ where: { name: 'High' } }), 0);
    await db.matchSignup.update({
      where: { id: original[0].id },
      data: { declaration: 'changed' },
    });
    const rejectedGroup = async (body, cookie = cookies.admin) =>
      (await call(groupPath, { method: 'POST', cookie, body })).status;
    assert.equal(await rejectedGroup({ ...split, token: planned.token }), 400);
    const confirmed = await post(groupPath, cookies.admin, split);
    const { newId } = await post(groupPath, cookies.admin, { ...split, token: confirmed.token });
    assert.equal(await db.matchSignup.count({ where: { matchId: newId, isWaitlisted: false } }), 3);
    assert.equal(await db.team.count({ where: { matchId: newId, name: 'Team A' } }), 1);
    const cardMatch = async () =>
      (
        await db.matchFeeCardUse.findUniqueOrThrow({
          where: { inventoryId: groupInventory.id },
        })
      ).matchId;
    assert.equal(await cardMatch(), newId);
    const merge = { mode: 'merge', otherId: newId, name: 'Combined' };
    assert.equal(await rejectedGroup(merge), 403);
    const duplicate = await db.matchSignup.create({
      data: { userId: balancedPlayers[0].id, matchId: newId },
    });
    assert.equal(await rejectedGroup(merge, cookies.core), 400);
    await db.matchSignup.delete({ where: { id: duplicate.id } });
    const mergedPlan = await post(groupPath, cookies.core, merge);
    assert.equal(mergedPlan.groups[0].waitlisted, 1);
    await post(groupPath, cookies.core, { ...merge, token: mergedPlan.token });
    assert.equal(await db.match.findUnique({ where: { id: newId } }), null);
    const combined = await db.match.findUniqueOrThrow({ where: { id: groupMatch.id } });
    assert.equal(await cardMatch(), combined.id);
    assert.deepEqual(
      [combined.minSignupRank, combined.maxSignupRank, combined.playerCount],
      ['黄金', '', 6],
    );
    const afterMerge = await db.matchSignup.findMany({
      where: { matchId: combined.id },
      orderBy: { createdAt: 'asc' },
    });
    assert.deepEqual(
      afterMerge.map((s) => s.id),
      original.sort((a, b) => a.createdAt - b.createdAt).map((s) => s.id),
    );
    assert.equal(afterMerge[5].isWaitlisted, true);
    assert.equal(
      (await db.team.findUniqueOrThrow({ where: { id: afterMerge[1].teamId } })).matchId,
      combined.id,
    );
    await db.match.update({ where: { id: combined.id }, data: { status: 'LIVE' } });
    assert.equal(await rejectedGroup(split), 400);
    await db.match.delete({ where: { id: combined.id } });
    console.log(
      'PASS rank split, stale preview, permission checks, captain settings, merge and waitlist',
    );
  }
  const balancedSignups = await db.matchSignup.createManyAndReturn({
    data: balancedPlayers.map((player, index) => {
      const team = Math.floor(index / 5);
      const slot = index % 5;
      const assigned = slot < 3 && index !== 2;
      return {
        matchId: balancedId,
        userId: player.id,
        mainPosition: positions[slot],
        rankAtSignup: ['王者', '黄金', '黄金', adc[team], support[team]][slot],
        teamId: assigned ? balancedTeams[team].id : null,
        teamPosition: assigned ? positions[slot] : '',
        positionOrder: assigned ? slot + 1 : 0,
        isCaptain: slot === 0,
      };
    }),
  });
  const balancedBody = {
    matchId: balancedId,
    balancedDraft: true,
    draftTeamIds: balancedTeams.map((team) => team.id),
  };
  const autoRoute = '/api/admin/team/auto_assign';
  assert.equal(
    (await call(autoRoute, { method: 'POST', cookie: cookies.admin, body: balancedBody })).status,
    400,
  );
  const assignRoute = '/api/admin/team/assign';
  const pick = await post(assignRoute, cookies.admin, {
    ...balancedBody,
    signId: balancedSignups[2].id,
    teamId: balancedTeams[0].id,
    teamPosition: 'MID',
  });
  assert.equal(pick.draftPick.signId, balancedSignups[2].id);
  assert.equal(pick.draftPick.teamId, balancedTeams[0].id);
  assert.equal(pick.draftPick.teamPosition, 'MID');
  assert.equal(pick.draftPick.playerCount, 3);
  assert.equal(pick.draftOrderUpdated, true);
  assert.equal(pick.draftPick.orders.length, 4);
  const fourthPick = await call(assignRoute, {
    method: 'POST',
    cookie: cookies.admin,
    body: {
      ...balancedBody,
      signId: balancedSignups[3].id,
      teamId: balancedTeams[0].id,
      teamPosition: 'ADC',
    },
  });
  assert.equal(fourthPick.status, 400);
  const missing = balancedSignups[3];
  await db.matchSignup.update({ where: { id: missing.id }, data: { isWaitlisted: true } });
  assert.equal(
    (await call(autoRoute, { method: 'POST', cookie: cookies.admin, body: balancedBody })).status,
    400,
  );
  assert.equal(
    await db.matchSignup.count({ where: { matchId: balancedId, teamId: { not: null } } }),
    12,
  );
  await db.matchSignup.update({ where: { id: missing.id }, data: { isWaitlisted: false } });
  const completed = await post(autoRoute, cookies.admin, balancedBody);
  assert.equal(completed.assigned, 8);
  assert.match(completed.msg, /最大差 0 分/);
  const balancedBoard = await (
    await call(`/api/admin/teams/${balancedId}`, { cookie: cookies.admin })
  ).json();
  assert.deepEqual(
    balancedBoard.teams.map((team) => [team.player_count, team.used_fee]),
    Array.from({ length: 4 }, () => [5, 21]),
  );
  for (const [index, signup] of balancedSignups.entries()) {
    if (index % 5 >= 3) continue;
    const assigned = balancedBoard.signs.find((sign) => sign.id === signup.id);
    assert.equal(assigned.team_id, balancedTeams[Math.floor(index / 5)].id);
    assert.equal(assigned.team_pos, positions[index % 5]);
  }
  assert.equal((await post(autoRoute, cookies.admin, balancedBody)).assigned, 0);
  console.log(
    'PASS draft 2.0 preserves manual picks, rejects incomplete plans and balances all final teams',
  );
  const season = await post('/api/admin/season/create', cookies.core, { name: 'Fixture season' });
  const seasonId = season.id;
  await db.teamSeason.update({ where: { id: seasonId }, data: { status: 'DRAFTING' } });
  const first = await post('/api/admin/season/team/create', cookies.core, {
    seasonId,
    name: 'Fixture A',
  });
  const second = await post('/api/admin/season/team/create', cookies.core, {
    seasonId,
    name: 'Fixture B',
  });
  await post('/api/admin/season/team/update', cookies.core, {
    teamId: first.id,
    name: 'Fixture A',
    abbr: 'A',
  });
  await db.teamSeasonSignup.createMany({
    data: [target.id, actors.player.id].map((userId) => ({
      seasonId,
      userId,
      mainPosition: 'TOP',
    })),
  });
  await post('/api/admin/season/member/assign', cookies.core, {
    seasonId,
    teamId: first.id,
    userId: target.id,
    role: 'STARTER',
    position: 'TOP',
  });
  await post('/api/admin/season/member/assign', cookies.core, {
    seasonId,
    teamId: first.id,
    userId: actors.player.id,
    role: 'SUB',
    position: 'TOP',
  });
  const planned = await db.teamSeasonMatch.create({
    data: { seasonId, scheduledAt: new Date(), teamOneId: first.id, teamTwoId: second.id },
  });
  await post('/api/admin/season/match/lineup', cookies.core, {
    matchId: planned.id,
    substitutions: [
      { teamId: first.id, starterUserId: target.id, substituteUserId: actors.player.id },
    ],
  });
  assert.equal(await db.teamSeasonMatchSubstitution.count({ where: { matchId: planned.id } }), 1);
  await post('/api/admin/season/match/lineup', cookies.core, {
    matchId: planned.id,
    substitutions: [],
  });
  assert.equal(await db.teamSeasonMatchSubstitution.count({ where: { matchId: planned.id } }), 0);
  await post('/api/admin/season/member/remove', cookies.core, {
    seasonId,
    userId: actors.player.id,
  });
  assert.equal(await db.teamSeasonMember.count({ where: { teamId: first.id } }), 1);

  const comment = await db.communityComment.create({ data: { content: 'Fixture post' } });
  const video = await db.video.create({
    data: {
      title: 'Fixture video',
      objectKey: 'videos/v123_abcd.mp4',
      mimeType: 'video/mp4',
      size: 10,
    },
  });
  for (const route of ['/api/admin/videos', '/api/admin/community']) {
    assert.equal((await call(route)).status, 401);
  }
  const videos = await call('/api/admin/videos?pageSize=1', { cookie: cookies.admin });
  assert.equal(videos.status, 200);
  assert.equal((await videos.json()).videos[0].id, video.id);
  const moderation = { id: comment.id, action: 'pinned', enabled: true };
  for (const cookie of [cookies.admin, cookies.reviewer]) {
    assert.equal((await call('/api/admin/community', { cookie })).status, 403);
    assert.equal(
      (await call('/api/admin/community', { cookie, method: 'POST', body: moderation })).status,
      403,
    );
    assert.equal(
      (await call(`/api/admin/community/${comment.id}`, { cookie, method: 'DELETE' })).status,
      403,
    );
  }
  await post('/api/admin/community', cookies.core, moderation);
  const posts = await call('/api/admin/community?pageSize=1', { cookie: cookies.core });
  assert.equal(posts.status, 200);
  assert.equal((await posts.json()).posts[0].id, comment.id);
  assert.equal(
    (await call(`/api/admin/community/${comment.id}`, { cookie: cookies.core, method: 'DELETE' }))
      .status,
    200,
  );
  assert.equal(await db.communityComment.count(), 0);
  console.log(
    'PASS season roster and substitution reset, fee setting, video list and community moderation',
  );
  const deleteRoute = `/api/admin/match/delete/${match.id}`;
  assert.ok(
    (
      await (await call('/api/admin/permissions', { cookie: cookies.reviewer })).json()
    ).permissions.includes('matches.delete'),
  );
  assert.equal(
    (await call(deleteRoute, { method: 'POST', cookie: cookies.admin, body: {} })).status,
    403,
  );
  for (const status of ['LIVE', 'FINISHED']) {
    await db.match.update({ where: { id: match.id }, data: { status } });
    for (const role of ['reviewer', 'core']) {
      assert.equal(
        (await call(deleteRoute, { method: 'POST', cookie: cookies[role], body: {} })).status,
        400,
      );
      assert.ok(await db.match.findUnique({ where: { id: match.id } }));
    }
  }
  await db.match.update({ where: { id: match.id }, data: { status: 'CREATED' } });
  await post(deleteRoute, cookies.reviewer, {});
  assert.equal(await db.match.findUnique({ where: { id: match.id } }), null);
  console.log(
    'PASS real approval, Diamond+ synchronization and secondary admin draft match deletion',
  );
  for (const route of ['/api/admin/shop', '/api/admin/markets']) {
    assert.equal((await call(route, { cookie: cookies.core })).status, 200);
    assert.equal((await call(route, { cookie: cookies.admin })).status, 403);
  }
  const nameplate = await db.shopItem.create({
    data: {
      code: 'career_background_solar-crown',
      name: '日冕王冠',
      category: 'CAREER_BACKGROUND',
      icon: '/assets/career-backgrounds/solar-crown.svg',
      effectJson: '{"type":"career_background","value":"solar-crown"}',
      price: 150,
      enabled: false,
    },
  });
  const nameplateRoute = `/api/admin/shop/${nameplate.id}`;
  await post(nameplateRoute, cookies.core, { price: 120 });
  await post(nameplateRoute, cookies.core, {
    price: 100,
    icon: nameplate.icon,
    effectValue: 'custom',
  });
  assert.deepEqual(
    await db.shopItem.findUniqueOrThrow({
      where: { id: nameplate.id },
      select: { price: true, icon: true, effectJson: true, enabled: true },
    }),
    { price: 100, icon: nameplate.icon, effectJson: nameplate.effectJson, enabled: false },
  );
  console.log('PASS repricing a career background preserves its preset SVG and listing status');
  const { item_id: titleId } = await post('/api/admin/shop/create', cookies.core, {
    category: 'TITLE', name: '测试称号', price: 120, icon: '/assets/title-effects/astral-seal.svg',
    titleBackground: '#123',
  });
  const titleItem = await db.shopItem.findUniqueOrThrow({ where: { id: titleId } });
  assert.equal(JSON.parse(titleItem.effectJson).background, '#112233');
  const archivedTitle = await db.shopItem.create({ data: {
    code: 'archived_title', groupCode: titleItem.groupCode, name: titleItem.name,
    category: 'TITLE', price: 200, deleted: true, effectJson: titleItem.effectJson,
  } });
  const ownedTitle = await db.userInventory.create({ data: { itemId: archivedTitle.id, userId: target.id } });
  const form = new FormData();
  form.set('file', new Blob([
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" fill="gold"/></svg>',
  ], { type: 'image/svg+xml' }), 'title.svg');
  const uploaded = await fetch(`${base}/api/admin/shop/upload-icon`, {
    method: 'POST', body: form,
    headers: { cookie: cookies.core, 'x-forwarded-host': 'admin.fixture', 'x-forwarded-proto': 'https', origin: 'https://admin.fixture' },
  });
  const titleIcon = await uploaded.json();
  assert.equal(uploaded.status, 200, JSON.stringify(titleIcon));
  assert.equal((await call(titleIcon.url)).headers.get('content-type'), 'image/svg+xml');
  await post(`/api/admin/shop/${titleId}`, cookies.core, { icon: titleIcon.url });
  assert.equal((await db.shopItem.findUniqueOrThrow({ where: { id: titleId } })).icon, titleIcon.url);
  const updatedTitle = await db.userInventory.findUniqueOrThrow({ where: { id: ownedTitle.id }, include: { item: true } });
  assert.equal(updatedTitle.item.icon, titleIcon.url);
  assert.equal(updatedTitle.item.price, 200);
  assert.equal(updatedTitle.item.deleted, true);
  await post(`/api/admin/shop/${titleId}`, cookies.core, { titleBackground: '#78DADC', effectValue: '新版测试称号' });
  await post(`/api/admin/shop/${titleId}`, cookies.core, { effectValue: '保留配色的称号', price: 140 });
  assert.deepEqual(JSON.parse((await db.shopItem.findUniqueOrThrow({ where: { id: titleId } })).effectJson), {
    type: 'title', value: '保留配色的称号', background: '#78dadc',
  });
  assert.deepEqual(JSON.parse((await db.shopItem.findUniqueOrThrow({ where: { id: archivedTitle.id } })).effectJson), {
    type: 'title', value: '测试称号', background: '#78dadc',
  });
  assert.equal((await call(`/api/admin/shop/${titleId}`, {
    cookie: cookies.core, method: 'POST', body: { titleBackground: 'url(https://example.org)' },
  })).status, 400);
  await post(`/api/admin/shop/${titleId}`, cookies.core, { titleBackground: '' });
  assert.equal(JSON.parse((await db.shopItem.findUniqueOrThrow({ where: { id: archivedTitle.id } })).effectJson).background, '');
  console.log('PASS grouped title background changes and resets preserve other variant effects');
  console.log('PASS uploading a title icon updates the storefront and previously purchased archived variants');
  assert.equal(
    (
      await call('/api/admin/points/recharge', {
        method: 'POST',
        cookie: cookies.admin,
        body: { userId: target.id, amount: 50 },
      })
    ).status,
    403,
  );
  const recharge = await post('/api/admin/points/recharge', cookies.core, {
    userId: target.id,
    amount: 50,
    note: 'Isolated migration verification',
  });
  assert.equal(recharge.balance, 50);
  const giftItem = await db.shopItem.create({
    data: {
      code: 'fixture_event_gift',
      name: '赛事纪念称号',
      category: 'TITLE',
      price: 500,
      durationDays: 7,
      stock: 2,
      effectJson: JSON.stringify({ type: 'title', value: '赛事纪念' }),
    },
  });
  const giftPath = '/api/admin/points/gift';
  const giftBody = { userId: target.id, itemId: giftItem.id, note: '冬季赛 MVP' };
  const sendGift = (cookie) => call(giftPath, { method: 'POST', cookie, body: giftBody });
  assert.equal((await sendGift(cookies.admin)).status, 403);
  const gift = await post(giftPath, cookies.core, giftBody);
  assert.equal(gift.user_id, target.id);
  assert.equal(gift.item_id, giftItem.id);
  const giftOrder = await db.shopOrder.findUniqueOrThrow({ where: { id: gift.order_id } });
  assert.equal(giftOrder.price, 0);
  assert.equal(giftOrder.originalPrice, 500);
  const awarded = await db.userInventory.findFirstOrThrow({
    where: { userId: target.id, itemId: giftItem.id, orderId: gift.order_id },
  });
  assert.equal(awarded.expiresAt.toISOString(), gift.expires_at);
  assert.ok(Math.abs(awarded.expiresAt.getTime() - Date.now() - 7 * 86400000) < 60000);
  assert.equal((await sendGift(cookies.core)).status, 400);
  assert.equal((await db.shopItem.findUniqueOrThrow({ where: { id: giftItem.id } })).stock, 1);
  assert.equal((await db.pointWallet.findUniqueOrThrow({ where: { userId: target.id } })).balance, 50);
  const notices = await db.userNotification.findMany({
    where: { userId: target.id, type: 'PRIZE_GRANT', title: '赛事礼品到账' },
  });
  assert.equal(notices.length, 1);
  assert.match(notices[0].content, /赛事纪念称号.*冬季赛 MVP/);
  assert.equal(await db.pointTransaction.count({ where: { userId: target.id } }), 1);
  assert.equal(
    await db.userNotification.count({ where: { userId: target.id, type: 'POINT_RECHARGE' } }),
    1,
  );
  const sponsor = await post('/api/admin/sponsors', cookies.core, {
    userId: target.id,
    amount: 12.5,
  });
  const sponsorRoute = `/api/admin/sponsors/${sponsor.id}`;
  const readSponsors = async (path, cookie) => (await call(path, { cookie })).json();
  const publicSponsor = async () =>
    (await readSponsors('/api/sponsors', cookies.admin)).sponsors.find(
      (row) => row.id === sponsor.id,
    );
  assert.equal((await publicSponsor()).isAnonymous, false);
  assert.equal((await call('/api/admin/sponsors', { cookie: cookies.admin })).status, 403);
  assert.equal(
    (
      await call(sponsorRoute, {
        method: 'POST',
        cookie: cookies.admin,
        body: { isAnonymous: true },
      })
    ).status,
    403,
  );
  await post(sponsorRoute, cookies.core, { isAnonymous: true });
  assert.deepEqual(await publicSponsor(), {
    id: sponsor.id,
    amount: 12.5,
    name: '匿名用户',
    isAnonymous: true,
  });
  const adminSponsor = (await readSponsors('/api/admin/sponsors', cookies.core)).sponsors.find(
    (row) => row.id === sponsor.id,
  );
  assert.equal(adminSponsor.userId, target.id);
  assert.equal(adminSponsor.isAnonymous, true);
  await post(sponsorRoute, cookies.core, { amount: 20 });
  assert.equal((await publicSponsor()).isAnonymous, true);
  await post(sponsorRoute, cookies.core, { isAnonymous: false });
  assert.equal((await publicSponsor()).userId, target.id);
  assert.equal((await publicSponsor()).amount, 20);
  assert.equal(
    (
      await call(`/api/admin/sponsors/${sponsor.id}`, {
        method: 'DELETE',
        cookie: cookies.core,
        headers: { origin: 'https://admin.fixture' },
      })
    ).status,
    200,
  );
  console.log(
    'PASS core-only shop/markets and transactional recharge ledger/notification, sponsor CRUD',
  );
  const poolMatch = await db.match.create({
    data: { name: 'Pool fixture', status: 'LIVE', bo: 'BO3' },
  });
  const [poolTeamOne, poolTeamTwo] = await db.team.createManyAndReturn({
    data: [
      { matchId: poolMatch.id, name: 'Pool A', sortOrder: 1 },
      { matchId: poolMatch.id, name: 'Pool B', sortOrder: 2 },
    ],
  });
  const opening = { matchId: poolMatch.id, teamOneId: poolTeamOne.id, teamTwoId: poolTeamTwo.id };
  const { market_id: poolId } = await post('/api/admin/markets/open', cookies.core, opening);
  const { market_id: oneSidedId } = await post('/api/admin/markets/open', cookies.core, {
    ...opening,
    roundNo: 1,
  });
  const freshPool = await db.matchMarket.findUniqueOrThrow({ where: { id: poolId } });
  assert.equal(freshPool.pricingMode, 'POOL');
  assert.equal(freshPool.maxStake, 500);
  assert.equal(freshPool.perUserCap, 500);
  const poolOutcomes = await db.marketOutcome.findMany({
    where: { marketId: poolId },
    orderBy: { outcomeKey: 'asc' },
  });
  const [poolBettorA, poolBettorB, poolBettorC, poolBettorD] = await db.user.createManyAndReturn({
    data: ['poolA', 'poolB', 'poolC', 'poolD'].map((username) => ({ username, passwordHash })),
  });
  function addPoolBet(marketId, outcomeId, userId, stake) {
    return db.bet.create({
      data: { marketId, outcomeId, userId, stake, oddsAtBet: 1, potentialPayout: stake },
    });
  }
  await addPoolBet(poolId, poolOutcomes[0].id, poolBettorA.id, 100);
  await addPoolBet(poolId, poolOutcomes[1].id, poolBettorB.id, 100);
  const poolDetail = `/api/admin/markets/${poolId}/bets`;
  const readPool = async () => (await call(poolDetail, { cookie: cookies.core })).json();
  assert.deepEqual(
    (await readPool()).outcomes.map((o) => o.odds),
    [1.9, 1.9],
  );
  await addPoolBet(poolId, poolOutcomes[0].id, poolBettorC.id, 400);
  assert.deepEqual(
    (await readPool()).outcomes.map((o) => o.odds),
    [1.18, 5.5],
  );
  await post(`/api/admin/markets/${poolId}/close`, cookies.core, {});
  assert.equal((await readPool()).market.status, 'CLOSED');
  assert.deepEqual(
    (await readPool()).bets.map((o) => o.potential_payout),
    [472, 550, 118],
  );
  await post(`/api/admin/markets/${poolId}/settle`, cookies.core, { winnerKey: 'TEAM_ONE_WIN' });
  assert.equal(
    (await db.pointWallet.findUniqueOrThrow({ where: { userId: poolBettorC.id } })).balance,
    472,
  );
  const oneSided = await db.marketOutcome.findFirstOrThrow({ where: { marketId: oneSidedId } });
  await addPoolBet(oneSidedId, oneSided.id, poolBettorB.id, 500);
  await db.matchMarket.update({ where: { id: oneSidedId }, data: { bettingCloseAt: new Date(0) } });
  const closeByDeadline = await call(`/api/admin/markets/${oneSidedId}/bets`, {
    cookie: cookies.core,
  });
  const refunded = await closeByDeadline.json();
  assert.equal(refunded.market.status, 'VOID');
  assert.equal(refunded.market.voidReason, 'NO_OPPOSITION');
  assert.equal(refunded.bets[0].settled_payout, 500);
  assert.equal(
    (await db.pointWallet.findUniqueOrThrow({ where: { userId: poolBettorB.id } })).balance,
    500,
  );
  await call('/api/admin/markets/' + oneSidedId + '/bets', { cookie: cookies.core });
  assert.equal(
    await db.pointTransaction.count({
      where: { userId: poolBettorB.id, refId: oneSidedId, type: 'BET_REFUND' },
    }),
    1,
  );
  for (const [roundNo, reason, stake] of [
    [2, 'INSUFFICIENT_POOL', 49],
    [3, 'ODDS_LIMIT', 50],
  ]) {
    const { market_id: guardedId } = await post('/api/admin/markets/open', cookies.core, {
      ...opening,
      roundNo,
    });
    const [first, second] = await db.marketOutcome.findMany({
      where: { marketId: guardedId },
      orderBy: { outcomeKey: 'asc' },
    });
    await addPoolBet(guardedId, first.id, poolBettorA.id, 500);
    await addPoolBet(guardedId, second.id, poolBettorB.id, stake);
    if (reason === 'ODDS_LIMIT') {
      await addPoolBet(guardedId, first.id, poolBettorC.id, 500);
      await addPoolBet(guardedId, first.id, poolBettorD.id, 100);
    }
    const closeResult = await post(`/api/admin/markets/${guardedId}/close`, cookies.core, {});
    assert.equal(closeResult.voided, true);
    assert.equal(
      (await db.matchMarket.findUniqueOrThrow({ where: { id: guardedId } })).voidReason,
      reason,
    );
    const refunds = await db.bet.findMany({ where: { marketId: guardedId } });
    assert.ok(refunds.every((bet) => bet.status === 'REFUNDED' && bet.settledPayout === bet.stake));
  }
  console.log(
    'PASS pool odds freeze at close and refund when either side is too small or the quote exceeds the cap',
  );
  const final = await db.match.create({
    data: { name: 'Fixture final', status: 'LIVE', bo: 'BO1', prizePoolJson: '{"1":100,"2":60}' },
  });
  const [finalOne, finalTwo] = await db.team.createManyAndReturn({
    data: [
      { matchId: final.id, name: 'Final A', sortOrder: 1 },
      { matchId: final.id, name: 'Final B', sortOrder: 2 },
    ],
  });
  const finalists = [
    { matchId: final.id, teamId: finalOne.id, userId: target.id },
    { matchId: final.id, teamId: finalTwo.id, userId: actors.player.id },
  ];
  await db.matchSignup.createMany({ data: finalists });
  await db.matchGameRecord.createMany({
    data: finalists.map((sign, index) => ({
      ...sign,
      champion: 'Fixture',
      result: index === 0 ? 'win' : 'lose',
    })),
  });
  const market = {
    matchId: final.id,
    matchRoundNo: 1,
    teamOneId: finalOne.id,
    teamTwoId: finalTwo.id,
    bettingCloseAt: new Date(),
  };
  const seriesMarket = await db.matchMarket.create({ data: market });
  const unplayedMarket = await db.matchMarket.create({
    data: { ...market, marketKind: 'GAME_WIN', roundNo: 2 },
  });
  const win = await db.marketOutcome.create({
    data: { marketId: seriesMarket.id, outcomeKey: 'TEAM_ONE_WIN', label: 'Final A' },
  });
  const loss = await db.marketOutcome.create({
    data: { marketId: seriesMarket.id, outcomeKey: 'TEAM_TWO_WIN', label: 'Final B' },
  });
  const refund = await db.marketOutcome.create({
    data: { marketId: unplayedMarket.id, outcomeKey: 'TEAM_ONE_WIN' },
  });
  await db.bet.createMany({
    data: [
      {
        marketId: seriesMarket.id,
        outcomeId: win.id,
        userId: target.id,
        stake: 15,
        potentialPayout: 30,
      },
      {
        marketId: seriesMarket.id,
        outcomeId: win.id,
        userId: target.id,
        stake: 25,
        potentialPayout: 50,
      },
      {
        marketId: seriesMarket.id,
        outcomeId: loss.id,
        userId: actors.player.id,
        stake: 10,
        potentialPayout: 20,
      },
      {
        marketId: unplayedMarket.id,
        outcomeId: refund.id,
        userId: target.id,
        stake: 15,
        potentialPayout: 30,
      },
      {
        marketId: unplayedMarket.id,
        outcomeId: refund.id,
        userId: target.id,
        stake: 25,
        potentialPayout: 50,
      },
    ].map((bet) => ({ ...bet, oddsAtBet: 2 })),
  });
  const score = {
    matchId: final.id,
    roundNo: 1,
    teamOneId: finalOne.id,
    teamTwoId: finalTwo.id,
    scoreOne: 1,
    scoreTwo: 0,
  };
  await db.pointWallet.update({
    where: { userId: target.id },
    data: { balance: 2147483647 },
  });
  const failedScore = await call('/api/admin/match/score', {
    method: 'POST',
    cookie: cookies.core,
    body: score,
  });
  assert.equal(failedScore.status, 500);
  assert.equal(await db.matchScore.count({ where: { matchId: final.id } }), 0);
  assert.equal(await db.bet.count({ where: { marketId: seriesMarket.id, status: 'OPEN' } }), 3);
  assert.equal(await db.pointTransaction.count({ where: { userId: target.id } }), 1);
  await db.pointWallet.update({ where: { userId: target.id }, data: { balance: 50 } });
  await post('/api/admin/match/score', cookies.core, score);
  await post('/api/admin/match/score', cookies.core, score);
  const settled = await db.bet.findMany({
    where: { marketId: { in: [seriesMarket.id, unplayedMarket.id] } },
    orderBy: { id: 'asc' },
  });
  assert.deepEqual(
    settled.map((bet) => [bet.status, bet.settledPayout]),
    [
      ['WON', 30],
      ['WON', 50],
      ['LOST', 0],
      ['REFUNDED', 15],
      ['REFUNDED', 25],
    ],
  );
  assert.equal(
    await db.userNotification.count({
      where: { type: 'BET_RESULT', userId: { in: finalists.map((sign) => sign.userId) } },
    }),
    3,
  );
  const ended = await post(`/api/admin/match/round/end/${final.id}`, cookies.core, { roundNo: 1 });
  assert.equal(ended.finished, true);
  assert.equal(ended.warning, undefined);
  assert.equal(
    (await db.match.findUniqueOrThrow({ where: { id: final.id } })).prizeDistributed,
    true,
  );
  await post(`/api/admin/match/round/end/${final.id}`, cookies.core, { roundNo: 1 });
  const ledger = await db.pointTransaction.findMany({
    where: { userId: target.id, type: { in: ['BET_WIN', 'BET_REFUND', 'PRIZE_GRANT'] } },
    orderBy: { id: 'asc' },
  });
  assert.deepEqual(
    ledger.map(({ type, amount, balanceAfter }) => [type, amount, balanceAfter]),
    [
      ['BET_WIN', 30, 80],
      ['BET_WIN', 50, 130],
      ['BET_REFUND', 15, 145],
      ['BET_REFUND', 25, 170],
      ['PRIZE_GRANT', 100, 270],
    ],
  );
  const wallet = await db.pointWallet.findUniqueOrThrow({ where: { userId: target.id } });
  assert.deepEqual([wallet.balance, wallet.totalEarned], [270, 270]);
  assert.equal(
    (await db.pointWallet.findUniqueOrThrow({ where: { userId: actors.player.id } })).balance,
    60,
  );
  assert.equal(
    await db.userNotification.count({ where: { type: 'PRIZE_GRANT', id: { not: notices[0].id } } }),
    2,
  );
  const finalRecords = await db.matchGameRecord.findMany({ where: { matchId: final.id } });
  assert.equal(finalRecords.find((record) => record.teamId === finalOne.id)?.teamRank, 1);
  assert.equal(finalRecords.find((record) => record.teamId === finalTwo.id)?.teamRank, 2);
  console.log(
    'PASS score settlement rollback, repeated payouts for the same wallet, refunds, final ranks and prize idempotency',
  );
  const liveRoomsPath = '/api/admin/live-rooms';
  assert.equal((await call(liveRoomsPath)).status, 401);
  assert.equal((await call(liveRoomsPath, { cookie: cookies.admin })).status, 403);
  const badRoom = await call(liveRoomsPath, {
    method: 'POST',
    cookie: cookies.core,
    body: { userId: actors.player.id, url: 'javascript:throw new Error()' },
  });
  assert.equal(badRoom.status, 400);
  const people = await (await call(liveRoomsPath + '?search=Fixture%231234', { cookie: cookies.core })).json();
  assert.ok(people.users.some((user) => user.id === target.id));

  const streamedMatch = await db.match.create({
    data: { name: 'Livestream fixture', bo: 'BO3', status: 'LIVE', date: new Date(), teamCount: 4 },
  });
  const streamTeams = await db.team.createManyAndReturn({
    data: ['A', 'B', 'C', 'D'].map((name, index) => ({
      matchId: streamedMatch.id, name, sortOrder: index + 1,
    })),
  });
  streamTeams.sort((one, two) => one.sortOrder - two.sortOrder);
  await db.matchSignup.createMany({ data: [
    { matchId: streamedMatch.id, teamId: streamTeams[0].id, userId: actors.player.id },
    { matchId: streamedMatch.id, teamId: streamTeams[2].id, userId: target.id },
  ] });
  for (const [userId, suffix] of [
    [actors.player.id, 'player'], [actors.player.id, 'second-room'], [target.id, 'offline'],
    [actors.admin.id, 'not-playing'],
  ]) {
    await post(liveRoomsPath, cookies.core, { userId, url: `https://live.example/${suffix}` });
  }
  const streamRooms = async () =>
    (await (await call(liveRoomsPath, { cookie: cookies.core })).json()).rooms;
  const configured = await streamRooms();
  assert.equal(configured.filter((room) => room.userId === actors.player.id && room.live).length, 2);
  const offline = configured.find((room) => room.userId === target.id);
  const notPlaying = configured.find((room) => room.userId === actors.admin.id);
  assert.equal(offline.live, true);
  assert.equal(notPlaying.live, false);
  for (const [id, mode] of [[offline.id, 'OFFLINE'], [notPlaying.id, 'LIVE']]) {
    assert.equal((await call(liveRoomsPath, {
      cookie: cookies.core, method: 'PATCH', body: { id, mode },
    })).status, 200);
  }
  const changed = await streamRooms();
  assert.equal(changed.find((room) => room.id === offline.id).live, false);
  assert.equal(changed.find((room) => room.id === notPlaying.id).live, true);

  const saveRoundScore = (roundNo, one, two) => post('/api/admin/match/score', cookies.core, {
    matchId: streamedMatch.id, roundNo, teamOneId: streamTeams[one].id, teamTwoId: streamTeams[two].id,
    scoreOne: 2, scoreTwo: 0,
  });
  await Promise.all([saveRoundScore(1, 0, 1), saveRoundScore(1, 0, 1)]);
  await saveRoundScore(1, 2, 3);
  await post(`/api/admin/match/round/end/${streamedMatch.id}`, cookies.core, { roundNo: 1 });
  await saveRoundScore(2, 0, 2);
  await saveRoundScore(2, 0, 2);
  const rewards = await db.liveStreamReward.findMany({
    where: { source: 'REGULAR', matchId: streamedMatch.id }, orderBy: { roundNo: 'asc' },
  });
  assert.deepEqual(rewards.map(({ userId, roundNo }) => [userId, roundNo]), [
    [actors.player.id, 1], [actors.player.id, 2],
  ]);
  const streamLedger = await db.pointTransaction.findMany({
    where: { type: 'STREAM_REWARD' }, orderBy: { id: 'asc' },
  });
  assert.deepEqual(streamLedger.map(({ userId, amount, balanceAfter }) => [userId, amount, balanceAfter]), [
    [actors.player.id, 200, 260], [actors.player.id, 200, 460],
  ]);
  console.log('PASS live-room permissions, account search, automatic and manual status, and idempotent 200-point round rewards');

  await db.match.update({ where: { id: streamedMatch.id }, data: { status: 'FINISHED' } });
  assert.equal((await call(liveRoomsPath, {
    cookie: cookies.core, method: 'PATCH', body: { id: offline.id, mode: 'AUTO' },
  })).status, 200);
  const streamSeason = await db.teamSeason.create({
    data: { name: 'Livestream season fixture', status: 'POINTS' },
  });
  const seasonOne = await db.teamSeasonTeam.create({
    data: { seasonId: streamSeason.id, name: 'First' },
  });
  const seasonTwo = await db.teamSeasonTeam.create({
    data: { seasonId: streamSeason.id, name: 'Second' },
  });
  await db.teamSeasonMember.createMany({ data: [
    { teamId: seasonOne.id, userId: target.id, role: 'STARTER' },
    { teamId: seasonOne.id, userId: actors.player.id, role: 'SUB' },
  ] });
  const streamedSeries = await db.teamSeasonMatch.create({ data: {
    seasonId: streamSeason.id, teamOneId: seasonOne.id, teamTwoId: seasonTwo.id, scheduledAt: new Date(),
  } });
  await db.teamSeasonMatchSubstitution.create({ data: {
    matchId: streamedSeries.id, teamId: seasonOne.id, starterUserId: target.id,
    substituteUserId: actors.player.id, position: 'TOP',
  } });
  const seasonLive = await streamRooms();
  assert.equal(seasonLive.find((room) => room.id === offline.id).live, false);
  assert.equal(seasonLive.find((room) => room.userId === actors.player.id).live, true);
  await post('/api/admin/season/match/finish', cookies.core, {
    matchId: streamedSeries.id, scoreOne: 2, scoreTwo: 1,
  });
  const seasonRewards = await db.liveStreamReward.findMany({
    where: { source: 'SEASON', matchId: streamedSeries.id },
  });
  assert.deepEqual(seasonRewards.map(({ userId }) => userId), [actors.player.id]);
  assert.equal((await db.pointWallet.findUniqueOrThrow({ where: { userId: actors.player.id } })).balance, 660);
  console.log('PASS season match participation rewards the substitute who played');

  const historyPath = liveRoomsPath + '/rewards';
  assert.equal((await call(historyPath)).status, 401);
  assert.equal((await call(historyPath, { cookie: cookies.admin })).status, 403);
  const readRewards = async (query = '') => {
    const response = await call(historyPath + '?' + query, { cookie: cookies.core });
    assert.equal(response.status, 200);
    return response.json();
  };
  const history = await readRewards();
  assert.deepEqual([history.total, history.people, history.amount], [3, 1, 600]);
  assert.deepEqual(history.records.map((entry) => entry.source), ['SEASON', 'REGULAR', 'REGULAR']);
  assert.equal(history.records[0].matchId, streamedSeries.id);
  assert.equal(history.records[2].id, streamLedger[0].id);
  assert.equal(history.records[2].createdAt, streamLedger[0].createdAt.toISOString());
  assert.equal((await readRewards('source=REGULAR&search=Livestream')).amount, 400);
  assert.equal((await readRewards('search=' + target.id)).total, 0);
  assert.equal((await readRewards('search=' + actors.player.id)).total, 3);
  assert.equal((await readRewards('page=2')).records.length, 0);
  const streamDate = new Date(+streamLedger[0].createdAt + 8 * 3600000).toISOString().slice(0, 10);
  assert.ok((await readRewards('start=' + streamDate + '&end=' + streamDate)).records.some(
    (entry) => entry.id === streamLedger[0].id,
  ));
  assert.equal((await call(historyPath + '?start=2026-02-30', { cookie: cookies.core })).status, 400);
  // 同一北京时间午夜前后的两笔历史流水，即使关联发奖信息缺失仍可查。
  await db.pointTransaction.createMany({
    data: ['2025-01-01T15:59:59.999Z', '2025-01-01T16:00:00.000Z'].map((time, index) => ({
      userId: actors.player.id, type: 'STREAM_REWARD', amount: 100 + index,
      balanceAfter: 0, createdAt: new Date(time), note: '历史直播奖励',
    })),
  });
  const beforeMidnight = await readRewards('start=2025-01-01&end=2025-01-01');
  const afterMidnight = await readRewards('start=2025-01-02&end=2025-01-02');
  assert.deepEqual([beforeMidnight.amount, afterMidnight.amount], [100, 101]);
  assert.equal(beforeMidnight.records[0].source, null);
  console.log('PASS live reward history, access, filters and totals');

  const groupSeason = await db.teamSeason.create({
    data: {
      name: 'Flexible round-robin schedule',
      status: 'DRAFTING',
      scheduleMode: 'ROUND_ROBIN',
      startDate: new Date('2026-12-12T00:00:00+08:00'),
    },
  });
  const groupPositions = ['TOP', 'JUG', 'MID', 'ADC', 'SUP'];
  const groupTeams = await db.teamSeasonTeam.createManyAndReturn({
    data: [1, 2, 3, 4].map((index) => ({
      seasonId: groupSeason.id,
      name: `Group team ${index}`,
      sortOrder: index,
    })),
  });
  const groupMembers = await db.user.createManyAndReturn({
    data: Array.from({ length: 20 }, (_, index) => ({
      username: `group-fixture-${index}`,
      passwordHash,
    })),
  });
  await db.teamSeasonMember.createMany({
    data: groupMembers.map(({ id }, index) => ({
      userId: id,
      teamId: groupTeams[Math.floor(index / groupPositions.length)].id,
      role: index % groupPositions.length === 0 ? 'CAPTAIN' : 'STARTER',
      position: groupPositions[index % groupPositions.length],
    })),
  });
  const setLock = (locked) => post('/api/admin/season/roster/lock', cookies.core, {seasonId:groupSeason.id,locked});
  const generateGroup = () => post('/api/admin/season/schedule/generate', cookies.core, {seasonId:groupSeason.id});
  await assert.rejects(generateGroup, /请先锁定名单/);
  await setLock(true);
  const groupResult = await post('/api/admin/season/schedule/generate', cookies.core, {
    seasonId: groupSeason.id,
  });
  assert.equal(groupResult.count, 6);
  const readGroupMatches = async () =>
    (await (await call(`/api/admin/season/board/${groupSeason.id}`, { cookie: cookies.core })).json())
      .matches;
  const pairs = await readGroupMatches();
  assert.equal(
    new Set(
      pairs.map(({ team_one_id, team_two_id }) => [team_one_id, team_two_id].sort().join('-')),
    ).size,
    6,
  );
  assert.ok(pairs.every((match) => match.bo === 'BO3' && match.round_no === 1));

  const firstGroupMatch = pairs[0];
  const sameTeamMatch = pairs.find(
    (match) =>
      match.id !== firstGroupMatch.id &&
      [match.team_one_id, match.team_two_id].includes(firstGroupMatch.team_one_id),
  );
  const changeKickoff = (matchId, scheduledAt) =>
    post('/api/admin/season/match/reschedule', cookies.core, { matchId, scheduledAt });
  await changeKickoff(firstGroupMatch.id, '2026-12-15 19:00');
  await changeKickoff(sameTeamMatch.id, '2026-12-15 22:00');
  await post('/api/admin/season/reschedule', cookies.core, { seasonId: groupSeason.id });
  const tuesday = (await readGroupMatches()).filter((match) => match.day_of_week === 2);
  assert.deepEqual(tuesday.map((match) => match.scheduled_at), [
    '2026-12-15T11:00:00.000Z',
    '2026-12-15T14:00:00.000Z',
  ]);
  assert.deepEqual(tuesday.map((match) => match.id), [firstGroupMatch.id, sameTeamMatch.id]);

  // A legacy schedule can have both duplicate positions and obsolete round numbers.
  await changeKickoff(sameTeamMatch.id, '2026-12-15 19:00');
  await db.teamSeasonMatch.update({
    where: { id: sameTeamMatch.id },
    data: { scheduleOrder: 0, roundNo: 5 },
  });
  await post('/api/admin/season/match/swap-schedule', cookies.core, {
    seasonId: groupSeason.id,
    sourceMatchId: firstGroupMatch.id,
    targetMatchId: sameTeamMatch.id,
  });
  const swapped = (await readGroupMatches()).filter((match) => match.day_of_week === 2);
  assert.deepEqual(
    swapped.map(({ id, round_no, team_one_id, team_two_id }) => [
      id,
      round_no,
      team_one_id,
      team_two_id,
    ]),
    [
      [sameTeamMatch.id, 5, sameTeamMatch.team_one_id, sameTeamMatch.team_two_id],
      [firstGroupMatch.id, 1, firstGroupMatch.team_one_id, firstGroupMatch.team_two_id],
    ],
  );
  const earlierMatch = pairs[1];
  await post('/api/admin/season/match/swap-schedule', cookies.core, {
    seasonId: groupSeason.id,
    sourceMatchId: firstGroupMatch.id,
    targetMatchId: earlierMatch.id,
  });
  const afterMove = await readGroupMatches();
  assert.equal(
    afterMove.find((match) => match.id === firstGroupMatch.id).scheduled_at,
    earlierMatch.scheduled_at,
  );
  assert.deepEqual(
    afterMove.filter((match) => match.day_of_week === 2).map((match) => match.id),
    [sameTeamMatch.id, earlierMatch.id],
  );
  console.log('PASS round-robin per-match kickoffs, schedule repair and swapping legacy slots');
  await assert.rejects(()=>post('/api/admin/season/member/remove',cookies.core,{seasonId:groupSeason.id,userId:groupMembers[0].id}), /请先解锁/);
  await setLock(false);
  await assert.rejects(()=>post('/api/admin/season/team/delete',cookies.core,{teamId:groupTeams[0].id}), /已有赛程/);
  assert.deepEqual(await readGroupMatches(), afterMove);
  const extra = await post('/api/admin/season/team/create',cookies.core,{seasonId:groupSeason.id,name:'Extra team'});
  for (const [index,position] of groupPositions.entries()) {
    const user = await db.user.create({data:{username:'extra-'+index,passwordHash}});
    await db.teamSeasonMember.create({data:{teamId:extra.id,userId:user.id,position,role:index?'STARTER':'CAPTAIN'}});
  }
  await setLock(true);
  assert.equal((await generateGroup()).count,4);
  const expanded = await readGroupMatches();
  assert.equal(expanded.length,10);
  assert.deepEqual(expanded.slice(0,6),afterMove);
  assert.equal(new Set(expanded.map(m=>[m.team_one_id,m.team_two_id].sort().join('-'))).size,10);
  await setLock(false);
  await setLock(true);
  assert.equal((await generateGroup()).count,0);
  assert.deepEqual(await readGroupMatches(),expanded);
  await db.teamSeasonMatch.update({where:{id:firstGroupMatch.id},data:{status:'FINISHED'}});
  await assert.rejects(()=>setLock(false),/不能解锁/);
  console.log('PASS roster lock, draft recovery and adding a fifth team');
  {
    const swiss = await post('/api/admin/season/create', cookies.core, {
      name: 'Standalone Swiss',
      scheduleMode: 'SWISS',
      startDate: '2026-12-19',
    });
    const swissPost = (path, body = {}) =>
      post('/api/admin/season/' + path, cookies.core, { seasonId: swiss.id, ...body });
    const swissBoard = async () =>
      (await call('/api/admin/season/board/' + swiss.id, { cookie: cookies.core })).json();
    const swissLock = (locked) => swissPost('roster/lock', { locked });
    await assert.rejects(() => swissLock(true), /8 支战队/);
    const swissTeams = [];
    for (let i = 0; i < 8; i++) {
      const team = await swissPost('team/create', { name: 'Swiss ' + i });
      swissTeams.push(team.id);
    }
    await assert.rejects(() => swissPost('team/create', { name: 'Extra' }), /最多 8/);
    await swissLock(true);
    await assert.rejects(() => swissPost('swiss/start'), /队长/);
    await swissLock(false);
    const players = await db.user.createManyAndReturn({
      data: Array.from({ length: 40 }, (_, i) => ({ username: 'swiss-' + i, passwordHash })),
    });
    await db.teamSeasonMember.createMany({
      data: players.map(({ id }, i) => ({
        userId: id,
        teamId: swissTeams[Math.floor(i / 5)],
        role: i % 5 === 0 ? 'CAPTAIN' : 'STARTER',
        position: groupPositions[i % 5],
      })),
    });
    await swissLock(true);
    assert.equal((await swissPost('schedule/generate')).count, 4);
    const firstRound = await swissBoard();
    assert.equal(firstRound.season.status, 'SWISS');
    assert.ok(firstRound.teams.every((t) => t.division === 'APEX'));
    assert.equal(firstRound.swiss_standings.length, 8);
    assert.equal(firstRound.matches[0].scheduled_at, '2026-12-19T11:30:00.000Z');
    await changeKickoff(firstRound.matches[0].id, '2026-12-19 20:30');
    const saved = (await swissBoard()).matches;
    await swissLock(false);
    await assert.rejects(
      () =>
        swissPost('match/finish', {
          matchId: saved[0].id,
          scoreOne: 2,
          scoreTwo: 0,
        }),
      /草稿/,
    );
    await swissLock(true);
    assert.equal((await swissPost('swiss/start')).count, 0);
    assert.deepEqual((await swissBoard()).matches, saved);
    await assert.rejects(() => swissPost('swiss/advance'), /未录入/);
    const finish = (m) =>
      swissPost('match/finish', {
        matchId: m.id,
        scoreOne: m.bo === 'BO3' ? 2 : 3,
        scoreTwo: 0,
      });
    for (let round = 1; round <= 5; round++) {
      const board = await swissBoard();
      const active = board.swiss_standings.filter((t) => t.wins < 3 && t.losses < 3);
      const games = board.matches.filter((m) => m.round_no === round);
      assert.deepEqual(
        games.flatMap((m) => [m.team_one_id, m.team_two_id]).sort(),
        active.map((t) => t.team_id).sort(),
      );
      for (const m of games) {
        assert.equal(m.phase, 'SWISS');
        assert.equal(m.bo, 'BO3');
        assert.equal(m.scheduled_at.slice(0, 10), '2026-12-' + (18 + round));
        await finish(m);
      }
      if (round === 1) await assert.rejects(() => swissLock(false), /不能解锁/);
      if (round < 5) await swissPost('swiss/advance');
    }
    const standings = (await swissBoard()).swiss_standings;
    assert.equal(standings.filter((t) => t.wins === 3).length, 4);
    assert.equal(standings.filter((t) => t.losses === 3).length, 4);
    const [a, b, c, d] = standings.filter((t) => t.wins === 3).map((t) => t.team_id);
    const eliminated = standings.find((t) => t.losses === 3).team_id;
    const pairs = [
      { teamOneId: a, teamTwoId: b },
      { teamOneId: c, teamTwoId: d },
    ];
    await assert.rejects(
      () =>
        swissPost('playoffs', {
          pairs: [pairs[0], { teamOneId: c, teamTwoId: eliminated }],
        }),
      /四强名单/,
    );
    await swissPost('playoffs', { pairs });
    const readSemis = async () =>
      (await swissBoard()).matches.filter((m) => m.stage === 'SEMIFINAL');
    const semis = await readSemis();
    assert.deepEqual(
      semis.map((m) => [m.team_one_id, m.team_two_id]),
      [
        [a, b],
        [c, d],
      ],
    );
    const adjust = (pairs) => swissPost('playoffs', { action: 'adjust', pairs });
    const updated = [
      { matchId: semis[0].id, teamOneId: a, teamTwoId: c },
      { matchId: semis[1].id, teamOneId: b, teamTwoId: d },
    ];
    await assert.rejects(() => adjust([updated[0], { ...updated[1], teamOneId: a }]), /不能重复/);
    await assert.rejects(
      () => adjust([updated[0], { ...updated[1], matchId: semis[0].id }]),
      /不同的半决赛/,
    );
    await assert.rejects(
      () => adjust([updated[0], { ...updated[1], teamOneId: eliminated }]),
      /四强名单/,
    );
    await changeKickoff(semis[0].id, '2027-01-02 18:30');
    const beforePairing = await readSemis();
    await adjust(updated);
    const afterPairing = await readSemis();
    assert.deepEqual(
      afterPairing.map((m) => [m.id, m.scheduled_at]),
      beforePairing.map((m) => [m.id, m.scheduled_at]),
    );
    assert.deepEqual(
      afterPairing.map((m) => [m.team_one_id, m.team_two_id]),
      [
        [a, c],
        [b, d],
      ],
    );
    await finish(afterPairing[0]);
    await assert.rejects(() => adjust(updated), /已开始/);
    await finish(afterPairing[1]);
    await swissPost('final');
    const podium = (await swissBoard()).matches;
    const titleMatch = podium.find((m) => m.stage === 'FINAL');
    assert.deepEqual(new Set([titleMatch.team_one_id, titleMatch.team_two_id]), new Set([a, b]));
    await finish(titleMatch);
    assert.equal((await swissBoard()).season.status, 'PLAYOFFS');
    await finish(podium.find((m) => m.stage === 'THIRD'));
    const ranked = await swissBoard();
    assert.equal(ranked.season.status, 'FINISHED');
    assert.deepEqual(ranked.teams.map((t) => t.final_rank).sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
    console.log('PASS standalone eight-team Swiss, saved draw, five rounds and playoffs');
  }

  const csrf = await call('/api/admin/users/rank', {
    method: 'POST',
    cookie: cookies.core,
    body: { userId: target.id, rank: '黄金' },
    headers: { origin: 'https://evil.fixture', 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(csrf.status, 403);
  assert.equal((await db.playerProfile.findUnique({ where: { userId: target.id } })).rank, '钻石+');
  const audio = await call('/assets/music/fixture.mp3', { headers: { range: 'bytes=2-4' } });
  assert.equal(audio.status, 206);
  assert.equal(await audio.text(), '234');
  const music = await (await call('/api/admin/draft/music', { cookie: cookies.core })).json();
  assert.equal(music.tracks[0].src, '/assets/music/fixture.mp3');
  const upload = new FormData();
  const wav = Buffer.from('RIFF0000WAVE');
  upload.set('file', new Blob([wav], { type: 'audio/wav' }), '选人 BGM.wav');
  const musicPath = '/api/admin/draft/music';
  assert.equal((await call(musicPath, { method: 'POST', body: upload })).status, 401);
  assert.equal(
    (await call(musicPath, { cookie: cookies.core, method: 'POST', body: upload })).status,
    201,
  );
  upload.set('file', new Blob(['invalid audio']), 'invalid.wav');
  assert.equal(
    (await call(musicPath, { cookie: cookies.core, method: 'POST', body: upload })).status,
    400,
  );
  const uploadedMusic = await (await call(musicPath, { cookie: cookies.core })).json();
  assert.deepEqual(uploadedMusic.tracks.map(({ name }) => name), ['fixture', '选人 BGM']);
  const uploadedAudio = await call(uploadedMusic.tracks[1].src, {
    cookie: cookies.core,
    headers: { range: 'bytes=8-11' },
  });
  assert.equal(uploadedAudio.status, 206);
  assert.equal(uploadedAudio.headers.get('content-type'), 'audio/wav');
  assert.equal(await uploadedAudio.text(), 'WAVE');
  const uploadedPath = uploadedMusic.tracks[1].src;
  assert.equal(uploadedMusic.tracks[1].uploaded, true);
  assert.equal((await call(uploadedPath, { method: 'DELETE' })).status, 401);
  assert.equal(
    (await call(`${musicPath}/fixture.mp3`, { cookie: cookies.core, method: 'DELETE' })).status,
    404,
  );
  assert.equal((await call(uploadedPath, { cookie: cookies.core, method: 'DELETE' })).status, 200);
  assert.equal((await call(uploadedPath, { cookie: cookies.core })).status, 404);
  assert.equal((await call(uploadedPath, { cookie: cookies.core, method: 'DELETE' })).status, 200);
  const remainingMusic = await (await call(musicPath, { cookie: cookies.core })).json();
  assert.deepEqual(remainingMusic.tracks, music.tracks);
  await post('/api/logout', cookies.core, {});
  assert.equal((await (await call('/api/current_user')).json()).login, false);
  console.log('PASS CSRF protection, independent music catalogue/range serving and logout');
  fs.writeFileSync(
    path.join(temporary, 'result.json'),
    JSON.stringify(
      { status: 'passed', routeCount: manifest.routes.length, source: manifest.sourceCommit },
      null,
      2,
    ),
  );
  console.log(`Isolated verification complete: ${temporary}`);
} finally {
  if (service && service.exitCode === null) {
    service.kill();
    await new Promise((resolve) => {
      service.once('exit', resolve);
      setTimeout(resolve, 3000);
    });
  }
  await db.$disconnect();
  if (databaseRunning) run(executable('pg_ctl'), ['-D', cluster, '-m', 'fast', '-w', 'stop']);
  fs.closeSync(log);
}
