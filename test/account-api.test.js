import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { createAccounts } from '../server/accounts.js';
import { createAccountApi } from '../server/http/accounts.js';
import { createRequestHandler } from '../server/http/routes.js';
import { createSessionStack, attachWebSocket } from '../server/http/websocket.js';
import { createIdentity } from '../public/js/net.js';
import { getData, getVersionData } from '../server/data.js';
import { createCrisisBalance } from '../server/crisisBalance.js';
import { versionById } from '../shared/versions.js';
import { buildResult } from '../server/match/results.js';
import { buildRecord, recordToResult } from '../public/js/ui/stats.js';
import { TestClient } from './helpers/wsClient.js';

const password = 'example-password';
const profile = { name: 'aki', email: 'aki@example.org', password };
const log = { info() {}, warn() {}, error: console.error };

async function fixture(t, data = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-test-'));
  const file = join(dir, 'users.json');
  const owner = await createAccounts({ file }).register({ name: 'Owner', email: 'owner@example.org', password });
  const accounts = createAccounts({ file, adminIds: [owner.id] });
  const { network, lobby, registry } = createSessionStack({}, { data, log });
  const balanceOpts = { file: file + '.crisis.json', publicDir: dir, versions: {
    ids: ['act3autochess@V3_1', 'act3autochess@V3_1_1'], entry: versionById, data: getVersionData,
  } };
  const crisisBalance = createCrisisBalance(balanceOpts);
  network.accounts = createAccountApi({ accounts, network, lobby, crisisBalance });
  const server = createServer(createRequestHandler({ health: { network, lobby, registry }, log }));
  const wss = attachWebSocket(server, { network, log });
  t.after(async () => {
    lobby.shutdown();
    network.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function request(path, body, cookie = '', extra = {}) {
    const response = await fetch(origin + '/api/account/' + path, {
      method: body === null ? 'GET' : 'POST',
      headers: { cookie, origin, 'Content-Type': 'application/json', ...extra },
      body: body === null ? undefined : JSON.stringify(body),
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const set = response.headers.get('set-cookie');
    if (set) assert.match(set, /HttpOnly; SameSite=Strict/);
    return { status: response.status, cookie: set?.split(';')[0], ...await response.json() };
  }
  const socket = async (cookie = '') => {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { origin, headers: { cookie } });
    await once(ws, 'open');
    return ws;
  };
  return { request, socket, owner, origin, lobby, balanceOpts, crisisBalance };
}

function send(ws, msg) {
  ws.send(JSON.stringify(msg));
}

async function hello(ws, name, token) {
  send(ws, { t: 'hello', name, token });
  const [frame] = await once(ws, 'message');
  const result = JSON.parse(frame);
  assert.equal(result.t, 'welcome');
  return result;
}

test('account routes reject cross-site requests and anonymous hello, allow same-account recovery only', async (t) => {
  const { request, socket, origin } = await fixture(t);
  assert.equal((await request('register', profile, '', { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await request('register', profile, '', { 'content-type': 'text/plain' })).status, 400);
  assert.equal((await request('register', { payload: 'a'.repeat(5000) })).status, 413);
  const cross = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { origin: 'https://elsewhere.example' });
  assert.match((await once(cross, 'error'))[0].message, /403/);
  const before = await socket();
  const { user, cookie } = await request('register', { ...profile, admin: true });
  assert.equal(user.admin, false);
  assert.deepEqual((await request('session', null, cookie)).user, user);
  assert.equal((await request('session', null)).user, null);
  send(before, { t: 'hello', name: profile.name });
  assert.equal((await once(before, 'close'))[0], 4003);
  const player = await socket(cookie);
  const first = await hello(player, profile.name);
  send(player, { t: 'hello', name: 'Owner' });
  assert.equal((await once(player, 'close'))[0], 4003);
  const second = await request('login', { identifier: 'owner', password });
  const other = await hello(await socket(second.cookie), 'Owner', first.token);
  assert.notEqual(other.playerId, first.playerId);
  assert.equal(other.resumed, false);
  const recovered = await socket(cookie);
  assert.equal((await hello(recovered, profile.name, first.token)).resumed, true);
  const closed = once(recovered, 'close');
  assert.equal((await request('logout', {}, cookie)).status, 200);
  assert.equal((await closed)[0], 4003);
  assert.equal((await request('session', null, cookie)).user, null);
});

test('admin operations revoke all devices, protect admins and route room actions to the lobby', async (t) => {
  const { request, socket, owner } = await fixture(t);
  const { user, cookie } = await request('register', profile);
  const admin = (await request('login', { identifier: owner.email, password })).cookie;
  const target = { id: user.id };
  assert.equal((await request('admin/users', null)).status, 401);
  for (const action of ['users', 'rooms', 'ban', 'unban', 'disconnect', 'kick', 'disband', 'match']) {
    assert.equal((await request('admin/' + action, ['users', 'rooms'].includes(action) ? null : target, cookie)).status, 403);
  }
  assert.equal((await request('admin/ban', { id: owner.id }, admin)).status, 403);
  const player = await socket(cookie);
  const { playerId } = await hello(player, user.name);
  const directory = (await request('admin/users', null, admin)).users;
  assert.deepEqual(directory.find((u) => u.id === user.id), { ...user, email: profile.email, banned: false, online: true });
  send(player, { t: 'room.create', mode: 'coop' });
  await once(player, 'message');
  const [room] = (await request('admin/rooms', null, admin)).rooms;
  assert.equal((await request('admin/disband', { code: room.code }, admin)).status, 404);
  assert.equal((await request('admin/kick', { code: room.code, playerId }, admin)).status, 200);
  assert.deepEqual((await request('admin/rooms', null, admin)).rooms, []);
  const adminWs = await socket(admin);
  await hello(adminWs, owner.name);
  send(adminWs, { t: 'room.create', mode: 'solo' });
  await once(adminWs, 'message');
  const [solo] = (await request('admin/rooms', null, admin)).rooms;
  assert.equal((await request('admin/disband', { code: solo.code, roomId: solo.roomId }, admin)).status, 200);
  assert.deepEqual((await request('admin/rooms', null, admin)).rooms, []);
  const credentials = { identifier: profile.email, password };
  const another = await request('login', credentials);
  const closed = once(player, 'close');
  assert.equal((await request('admin/disconnect', target, admin)).status, 200);
  assert.equal((await closed)[0], 4003);
  for (const token of [cookie, another.cookie]) assert.equal((await request('session', null, token)).user, null);
  const again = await request('login', credentials);
  assert.equal(again.status, 200);
  assert.equal((await request('admin/ban', target, admin)).status, 200);
  assert.equal((await request('session', null, again.cookie)).user, null);
  assert.equal((await request('login', credentials)).error, 'BANNED');
  assert.equal((await request('admin/unban', target, admin)).status, 200);
  assert.equal((await request('login', credentials)).status, 200);
});

test('only an authenticated admin can change their own display alias, never their login', async (t) => {
  const { request, socket, owner } = await fixture(t);
  const player = await request('register', profile);
  const credentials = { identifier: owner.name, password };
  const admin = await request('login', credentials);
  const write = (body, cookie = admin.cookie) => request('admin/alias', body, cookie);
  const body = { alias: 'Moon' };
  assert.equal((await write(body, '')).status, 401);
  assert.equal((await write(body, player.cookie)).status, 403);
  assert.equal((await write({ ...body, id: player.user.id })).status, 400);
  assert.equal((await write({ alias: null })).error, 'INVALID_ALIAS');
  assert.equal((await write({ alias: 'AKI' })).error, 'ALIAS_TAKEN');
  assert.deepEqual((await write(body)).user, { ...admin.user, ...body });
  assert.deepEqual((await request('login', credentials)).user, { ...admin.user, ...body });
  const directory = (await request('admin/users', null, admin.cookie)).users;
  assert.deepEqual(directory.map(u => u.name), [owner.name, profile.name]);
  assert.deepEqual((await request('session', null, player.cookie)).user, player.user);
  const ws = await socket(admin.cookie);
  send(ws, { t: 'hello', name: 'Moon' });
  assert.equal((await once(ws, 'close'))[0], 4003);
  assert.deepEqual((await write({ alias: '' })).user, admin.user);
});

test('room alias survives role changes, reconnect, match and history, and refreshes only on new entry', async (t) => {
  const { request, socket, owner, lobby } = await fixture(t, getData({ log }));
  const { cookie } = await request('register', profile);
  const login = () => request('login', { identifier: owner.email, password });
  const first = await login();
  const other = await login();
  const change = async (alias) => {
    const saved = await request('admin/alias', { alias }, other.cookie);
    assert.equal(saved.status, 200);
    assert.deepEqual((await request('session', null, first.cookie)).user, saved.user);
  };
  const ok = async (client, msg) => assert.equal((await client.request(msg)).t, 'ok', msg.t);
  const host = new TestClient(await socket(cookie));
  const hostId = (await host.hello(profile.name)).playerId;
  const admin = new TestClient(await socket(first.cookie));
  const { playerId, token } = await admin.hello(owner.name);
  await change('夜猫');
  await ok(host, { t: 'room.create', mode: 'coop' });
  const { code } = await host.waitFor('room.state');
  await ok(admin, { t: 'room.spectate', code });
  const observed = await host.waitFor('room.state', s => s.spectators.length === 1);
  assert.equal(observed.spectators[0].name, '夜猫');
  await change('晨星');
  await ok(admin, { t: 'room.join', code });
  await ok(admin, { t: 'room.spectate', code });
  await admin.close();
  const back = new TestClient(await socket(first.cookie));
  const welcome = await back.hello(owner.name, token);
  assert.equal(welcome.resumed, true);
  assert.equal(welcome.name, owner.name);
  assert.equal((await back.waitFor('room.state')).spectators[0].name, '夜猫');
  await ok(back, { t: 'room.leave' });
  await ok(back, { t: 'room.join', code });
  await change('');
  await ok(back, { t: 'room.ready', ready: true });
  await ok(host, { t: 'room.start' });
  const nameOf = r => r.players.find(p => p.playerId === playerId).name;
  assert.equal(nameOf(await host.waitFor('m.public')), '晨星');
  assert.equal(JSON.stringify(host.log).includes(owner.name), false);
  const result = buildResult(lobby.rooms.get(code).match, { victory: false });
  assert.equal(nameOf(result), '晨星');
  for (const myId of [hostId, playerId]) {
    assert.equal(nameOf(recordToResult(buildRecord(result, { myId }))), '晨星');
  }
  await ok(back, { t: 'room.leave' });
  await ok(back, { t: 'room.create', mode: 'solo' });
  assert.equal((await back.waitFor('room.state', s => s.mode === 'solo')).seats[0].name, owner.name);
});

test('browser seat caches are namespaced by account', async () => {
  const values = new Map();
  const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
  const make = (accountId) => createIdentity({ local: storage, session: storage, channel: null, accountId });
  const first = make('a');
  first.saveToken('seat-token');
  first.rememberMatch({ code: 'ABCD', name: 'user' });
  assert.equal(await make('b').init(), null);
  assert.deepEqual(make('b').recoverable(), []);
  assert.equal(await make('a').init(), 'seat-token');
});

async function liveEditorFixture(t) {
  const { request, socket, owner, lobby } = await fixture(t);
  const admin = (await request('login', { identifier: owner.email, password })).cookie;
  const { user, cookie } = await request('register', profile);
  const ws = await socket(cookie);
  const { playerId } = await hello(ws, user.name);
  send(ws, { t: 'room.create', mode: 'solo' });
  await once(ws, 'message');
  const room = [...lobby.rooms.values()][0];
  const calls = [];
  room.matchCount = 2;
  room.match = {
    hosted: true,
    async adminMatch(pid, req) {
      calls.push([pid, req]);
      if (['bounty', 'followers', 'shop'].includes(req.section) && req.op) return { ok: true, phase: 'PREP', round: 4, revision: 9 };
      return req.op ? { error: 'STALE_PIECE' } : { ok: true, phase: 'PREP', round: 4, revision: 8 };
    },
    dispose() {},
  };
  const [{ code, roomId, matchNo }] = (await request('admin/rooms', null, admin)).rooms;
  assert.equal(matchNo, 2);
  const body = { code, roomId, playerId, matchNo };
  const edit = (extra = {}) => request('admin/match', { ...body, ...extra }, admin);
  return { request, owner, lobby, admin, cookie, playerId, room, calls, body, edit };
}

for (const section of ['bounty', 'followers', 'shop']) test(section + ' drafts route only authenticated admin requests to the current match', async (t) => {
  const { request, owner, cookie, playerId, room, calls, body, edit } = await liveEditorFixture(t);
  const read = { section };
  const change = { ...read, phase: 'PREP', round: 4, revision: 8,
    op: section === 'bounty' ? { kind: section, round: 9, slots: [null, 'enemyeffect_4_1', null, null, null, null] }
      : section === 'shop' ? { kind: section, level: 1, refreshSeq: 7, slots: [null, 'chess_char_1_04_a', null, null] }
      : { kind: section, round: 5, slots: ['band_dance', null] } };
  for (const action of [read, change]) {
    assert.equal((await request('admin/match', { ...body, ...action }, cookie)).status, 403);
  }
  assert.equal((await edit({ section: 'unknown' })).status, 400);
  assert.equal((await edit({ ...change, roomId: 'old' })).status, 409);
  assert.equal((await edit({ ...change, matchNo: 1 })).status, 409);
  assert.equal(calls.length, 0);
  assert.equal((await edit(read)).revision, 8);
  assert.equal((await edit(change)).revision, 9);
  assert.deepEqual(calls, [[playerId, { actor: owner.name, ...read }], [playerId, { actor: owner.name, ...change }]]);
  room.match = null;
});

test('only an authenticated administrator can send a room boss total to the selected match host', async t => {
  const { request, owner, cookie, playerId, room, calls, body, edit } = await liveEditorFixture(t);
  const change = { section: 'wave', phase: 'PREP', round: 13, revision: 8,
    op: { kind: 'wave', action: 'bossHp', scope: 'room', hp: 12345678 } };
  assert.equal((await request('admin/match', { ...body, ...change }, cookie)).status, 403);
  assert.equal((await edit({ ...change, roomId: 'previous' })).status, 409);
  assert.equal((await edit(change)).error, 'STALE_PIECE');
  assert.deepEqual(calls, [[playerId, { actor: owner.name, ...change }]]);
  room.match = null;
});

test('live editor checks role, origin, instance, human seat and session on the room queue', async (t) => {
  const { request, owner, lobby, admin, cookie, playerId, room, calls, body, edit } = await liveEditorFixture(t);
  assert.equal((await request('admin/match', body)).status, 401);
  assert.equal((await request('admin/match', body, cookie)).status, 403);
  assert.equal((await request('admin/match', body, admin, { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await edit({ actor: 'spoofed' })).status, 400);
  assert.equal((await edit({ roomId: 'old' })).status, 409);
  assert.equal((await edit({ matchNo: 1 })).status, 409);
  assert.equal((await edit({ playerId: 'spectator' })).status, 404);
  assert.equal(calls.length, 0);
  assert.equal((await edit()).revision, 8);
  assert.deepEqual(calls[0], [playerId, { actor: owner.name }]);
  const op = { kind: 'remove', uid: 9, id: 'old' };
  const change = { phase: 'PREP', round: 4, revision: 8, op };
  assert.equal((await edit(change)).error, 'STALE_PIECE');
  assert.deepEqual(calls[1], [playerId, { actor: owner.name, ...change }]);
  assert.equal((await edit({ section: 'wave' })).revision, 8);
  assert.deepEqual(calls[2], [playerId, { actor: owner.name, section: 'wave' }]);
  const rows = Array.from({ length: 60 }, (_, time) => ({
    enemyKey: 'enemy_1000_gopro_2', count: 2, time, interval: 1, routeIndex: 0,
  }));
  const batch = { ...change, section: 'wave', op: { kind: 'wave', scope: 'room', action: 'save', rows } };
  assert.ok(Buffer.byteLength(JSON.stringify(batch)) > 4096);
  assert.equal((await edit(batch)).error, 'STALE_PIECE');
  assert.deepEqual(calls[3], [playerId, { actor: owner.name, ...batch }]);
  // Force a logout between admission and the match-host call.
  let release;
  const barrier = lobby.serial(room, () => new Promise(resolve => { release = resolve; }));
  const pending = edit(change);
  try {
    for (let n = 0; room.queue.pending < 2 && n < 100; n++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(room.queue.pending, 2);
    assert.equal((await request('logout', {}, admin)).status, 200);
  } finally { release(); }
  await barrier;
  assert.equal((await pending).status, 401);
  assert.equal(calls.length, 4);
  room.match = null;
});

test('old prices for stationary enemies stay dormant across crisis editor saves', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sp-crisis-legacy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'crisis.json');
  const versions = { ids: ['act3autochess@V3_1', 'act3autochess@V3_1_1'], entry: versionById, data: getVersionData };
  const enemies = { '圣徒像': { price: 1 }, '未装配刀片': { limit: 10 }, '风遁宗师': { unlock: 9 } };
  writeFileSync(file, JSON.stringify({ version: 1, revision: 2, config: { budgets: {}, lossRate: 1, bountyRate: 1, enemies } }));
  const editor = createCrisisBalance({ file, publicDir: dir, versions });
  const view = editor.view();
  assert.ok(!view.enemies.some(e => ['圣徒像', '未装配刀片'].includes(e.name)));
  assert.deepEqual(view.config.enemies, { '风遁宗师': { unlock: 9 } });
  assert.throws(() => editor.save({ revision: 2, config: { ...view.config, enemies } }), { code: 'INVALID_EDIT' });
  view.config.budgets[8] = 40;
  const saved = editor.save({ revision: 2, config: view.config });
  assert.deepEqual(saved.config, view.config);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).config.enemies, enemies);
});

test('crisis balance requires the admin, validates all overrides, and snapshots only at the next match', async t => {
  const { request, balanceOpts, crisisBalance } = await fixture(t);
  const url = 'admin/crisis';
  const save = url + '/save';
  const admin = (await request('login', { identifier: 'owner', password })).cookie;
  const user = (await request('register', profile)).cookie;
  assert.equal((await request(url, null)).status, 401);
  assert.equal((await request(url, null, user)).status, 403);
  assert.equal((await request(save, {}, user)).status, 403);
  assert.equal((await request(save, {}, admin, { origin: 'https://elsewhere.example' })).status, 403);
  const { enemies, typeNames, config, revision } = await request(url, null, admin);
  assert.equal(Object.keys(typeNames).length, 9);
  assert.equal(new Set(enemies.map(e => e.name)).size, enemies.length);
  assert.ok(enemies.filter(e => e.themes.length).length > 800);
  assert.ok(enemies.some(e => e.types.length));
  assert.ok(!enemies.some(e => e.rank === 'BOSS'));
  const cannon = enemies.find(e => e.name === '集团军重型火炮');
  assert.equal(cannon.defaultPrice, 6);
  assert.equal(cannon.defaultLimit, 1);
  const variants = enemies.find(e => e.name === '普通囚犯').defaultVariants;
  assert.deepEqual(variants.map(e => e.price).sort(), [1, 2]);
  assert.ok(variants.every(e => e.limit === null));
  assert.deepEqual(config.enemies, {}); // Computed defaults never turn into persisted overrides.
  assert.equal(config.lossRate, 1);
  const previous = crisisBalance.snapshot();
  const name = '空值体（鸭）';
  const rules = { budgets: { 1: 0, 14: 321 }, lossRate: 1.25, bountyRate: 0,
    enemies: { [name]: { unlock: 9, limit: 3, price: 2 } } };
  for (const part of [{ budgets: { 0: 10 } }, { budgets: { 15: 10 } }, { budgets: { 7: 501 } },
    { lossRate: -1 }, { bountyRate: 0.001 }, { other: 1 }, { enemies: { fake: { price: 2 } } },
    ...[{ price: 0 }, { price: '1' }, { unlock: 15 }, { limit: 61 }, { limit: 1.2 }, { atk: 9 }]
      .map(row => ({ enemies: { [name]: row } }))]) {
    const res = await request(save, { revision, config: { ...rules, ...part } }, admin);
    assert.equal(res.error, 'INVALID_EDIT');
  }
  const result = await request(save, { revision, config: rules }, admin);
  assert.deepEqual(result.config, rules);
  assert.equal(result.revision, revision + 1);
  assert.equal((await request(save, { revision, config }, admin)).error, 'STALE_CONFIG');
  assert.deepEqual(previous, config);
  assert.deepEqual(createCrisisBalance(balanceOpts).snapshot(), rules);
  const large = { ...rules, enemies: Object.fromEntries(enemies.map(e => [e.name, { price: 5, limit: 0 }])) };
  const update = await request(save, { revision: revision + 1, config: large }, admin);
  assert.deepEqual(update.config, large);
  assert.deepEqual((await request(save, { revision: revision + 2, config }, admin)).config, config);
});
