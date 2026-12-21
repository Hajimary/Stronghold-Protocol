import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { createAccounts } from '../server/accounts.js';
import { createAccountApi } from '../server/http/accounts.js';
import { createRequestHandler } from '../server/http/routes.js';
import { createSessionStack, attachWebSocket } from '../server/http/websocket.js';
import { createIdentity } from '../public/js/net.js';

const password = 'example-password';
const profile = { name: 'aki', email: 'aki@example.org', password };
const log = { info() {}, warn() {}, error: console.error };

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-test-'));
  const file = join(dir, 'users.json');
  const owner = await createAccounts({ file }).register({ name: 'Owner', email: 'owner@example.org', password });
  const accounts = createAccounts({ file, adminIds: [owner.id] });
  const { network, lobby, registry } = createSessionStack({}, { data: {}, log });
  network.accounts = createAccountApi({ accounts, network, lobby });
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
  return { request, socket, owner, origin, lobby };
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
      if (req.section === 'bounty' && req.op) return { ok: true, phase: 'PREP', round: 4, revision: 9 };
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

test('bounty drafts route only authenticated admin requests to the current match', async (t) => {
  const { request, owner, cookie, playerId, room, calls, body, edit } = await liveEditorFixture(t);
  const read = { section: 'bounty' };
  const change = { ...read, phase: 'PREP', round: 4, revision: 8,
    op: { kind: 'bounty', round: 9, slots: [null, 'enemyeffect_4_1', null, null, null, null] } };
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
