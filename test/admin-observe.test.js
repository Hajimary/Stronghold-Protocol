// Real authenticated HTTP requests and WebSocket frames, including a third-season match host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccounts } from '../server/accounts.js';
import { startServer } from '../server/index.js';
import { TestClient } from './helpers/wsClient.js';

const THIRD = 'act3autochess@V3_1_1';
const SLOW = 20000;
const password = 'example-password';

async function ok(client, msg) {
  const reply = await client.request(msg, SLOW);
  assert.equal(reply.t, 'ok', JSON.stringify(reply));
}

async function fixture(t, { coop = false, hosted = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-observe-'));
  const file = join(dir, 'users.json');
  const clients = [];
  let srv;
  t.after(async () => {
    await Promise.all(clients.map(client => client.terminate()));
    await srv?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const admin = await createAccounts({ file }).register({ name: 'Observer', email: 'admin@example.org', password });
  srv = await startServer({
    port: 0, host: '127.0.0.1', quiet: true, assetIndex: false, studio: false, seedFn: () => 69,
    accounts: { file, adminIds: [admin.id] }, maxSpectators: 1, versions: { enabled: ['act2autochess', THIRD] },
  });
  const { lobby } = srv;
  const origin = srv.url;
  async function api(action, body, cookie = '', from = origin) {
    const res = await fetch(origin + '/api/account/' + action, {
      method: body === null ? 'GET' : 'POST', headers: { origin: from, cookie, 'Content-Type': 'application/json' },
      body: body === null ? undefined : JSON.stringify(body),
    });
    return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0], ...await res.json() };
  }
  async function connect(name, cookie, token) {
    const c = await TestClient.connect(origin.replace('http:', 'ws:') + '/ws', { wsOptions: { origin, headers: { cookie } } });
    clients.push(c);
    const welcome = await c.hello(name, token);
    return Object.assign(c, { id: welcome.playerId, token: welcome.token, cookie });
  }
  const login = async () => (await api('login', { identifier: admin.name, password })).cookie;
  const player = async name => connect(name, (await api('register', { name, email: name + '@example.org', password })).cookie);
  const owner = await connect(admin.name, await login());
  const host = await player('Host');
  // Hold the co-op test room in PREP to check both boards and the transition into combat.
  if (coop) { lobby.testMode = 'local'; lobby.setTestHost('127.0.0.1'); }
  await ok(host, { t: 'room.create', mode: coop ? 'coop' : 'solo', ...(coop ? { test: true } : {}), ...(hosted ? { version: THIRD } : {}) });
  const { code, content } = await host.waitFor('room.state');
  const room = lobby.getRoom(code);
  let guest, viewer;
  if (coop) {
    guest = await player('Guest');
    viewer = await player('Viewer');
    await ok(guest, { t: 'room.join', code, testAck: true });
    await ok(guest, { t: 'room.ready', ready: true });
    await ok(viewer, { t: 'room.spectate', code, testAck: true });
  }
  if (hosted) await ok(host, { t: 'room.contentReady', cs: content.cs });
  await ok(host, { t: 'room.start' });
  await host.waitFor('m.public', m => m.phase === 'INFO_CHECK', SLOW);
  const [entry] = (await api('admin/rooms', null, owner.cookie)).rooms;
  const body = { code, roomId: entry.roomId, matchNo: entry.matchNo, playerId: owner.id };
  const observe = (overrides = {}, cookie = owner.cookie, from = origin) =>
    api('admin/observe', { ...body, ...overrides }, cookie, from);
  return { lobby, room, host, guest, viewer, owner, api, observe, connect, login, entry };
}

test('only the admin login bound to this socket can observe this particular match', async t => {
  const { owner, host, room, observe, login, api, lobby } = await fixture(t);
  assert.equal((await observe({}, '')).status, 401);
  assert.equal((await observe({}, host.cookie)).status, 403);
  assert.equal((await observe({}, owner.cookie, 'https://elsewhere.example')).status, 403);
  assert.equal((await observe({ actor: 'Observer' })).status, 400);
  assert.equal((await observe({ playerId: host.id })).status, 403);
  assert.equal((await observe({}, await login())).status, 403, 'another login to the same account');
  assert.equal((await observe({ roomId: 'old' })).status, 409);
  assert.equal((await observe({ matchNo: 2 })).status, 409);
  assert.equal(room.match.spectators.size, 0);
  // Recheck the login on the room queue. A logout may have overtaken the request.
  let release;
  const barrier = lobby.serial(room, () => new Promise(resolve => { release = resolve; }));
  const pending = observe();
  try {
    for (let i = 0; room.queue.pending < 2 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(room.queue.pending, 2);
    assert.equal((await api('logout', {}, owner.cookie)).status, 200);
  } finally { release(); }
  await barrier;
  assert.equal((await pending).status, 403);
  assert.equal(room.match.spectators.size, 0);
});

test('an admin can follow either board with a full spectator bench, without announcing or controlling the game', async t => {
  const { owner, host, guest, viewer, room, lobby, api, observe, entry } = await fixture(t, { coop: true });
  await ok(host, { t: 'g.test', cmd: 'timers', args: { on: false } });
  await ok(host, { t: 'g.infoReady' });
  await ok(guest, { t: 'g.infoReady' });
  await host.waitFor('m.public', m => m.phase === 'BAND_DRAFT');
  for (const name of ['battleCheck', 'advance', 'prep']) await ok(host, { t: 'g.test', cmd: 'phase', args: { name } });
  const members = [host, guest, viewer];
  for (const c of members) {
    await c.waitFor('m.public', m => m.phase === 'PREP');
    c.clearInbox();
  }
  const before = room.toState();
  assert.equal((await observe()).ok, true);
  const state = await owner.waitFor('room.state');
  assert.equal(state.adminObserverId, owner.id);
  assert.deepEqual(state.spectators, before.spectators);
  assert.equal(state.spectators.length, 1);
  assert.deepEqual(room.toState(), before);
  assert.equal(lobby.stats().spectators, 1);
  assert.deepEqual((await api('admin/rooms', null, owner.cookie)).rooms, [entry]);
  await owner.waitFor('m.public', m => m.phase === 'PREP');
  await ok(owner, { t: 'state.resync' });
  assert.equal((await owner.waitFor('room.state', () => true, SLOW)).adminObserverId, owner.id);
  await owner.waitFor('m.public', m => m.phase === 'PREP', SLOW);
  for (const target of [host, guest]) {
    owner.clearInbox();
    const fieldId = 'n:' + target.id;
    await ok(owner, { t: 'g.watch', fieldId });
    await owner.waitFor('m.field', f => f.fieldId === fieldId && f.prep);
  }
  for (const msg of [
    { t: 'g.ready', ready: true }, { t: 'g.buy', slot: 0 }, { t: 'g.test', cmd: 'lp', args: { value: 50 } },
    { t: 'b.progress', battleId: 'field', gt: 1, killed: 0, total: 1 },
  ]) assert.equal((await owner.request(msg)).code, 'SPECTATOR', msg.t);
  await ok(owner, { t: 'room.leave' });
  assert.ok(!room.match.spectators.has(owner.id) && !room.match.watchers.has(owner.id));
  assert.equal(room.match.watchPref.has(owner.id), false);
  for (const c of members) {
    await c.request({ t: 'ping', c: 1 });
    assert.ok(!c.inbox.some(f => ['room.state', 'm.toast', 'm.ticker', 'room.closed'].includes(f.t)));
    assert.ok(!JSON.stringify(c.inbox).includes(owner.id));
  }
  assert.equal((await observe()).ok, true);
  await ok(host, { t: 'g.test', cmd: 'phase', args: { name: 'combat' } });
  const start = await owner.waitFor('b.start', b => b.kind === 'normal', SLOW);
  assert.equal(start.watch, true);
  assert.equal(start.authoritative, false);
  assert.ok(start.spec.players.every(p => p.playerId !== owner.id && !Object.hasOwn(p.contentInfo || {}, 'funds')));
  const nextField = 'n:' + (start.fieldId === 'n:' + host.id ? guest.id : host.id);
  await ok(owner, { t: 'g.watch', fieldId: nextField });
  const switched = await owner.waitFor('b.start', b => b.fieldId === nextField, SLOW);
  assert.equal(switched.authoritative, false);
  assert.equal(switched.watch, true);
  assert.ok(!owner.log.some(f => ['m.private', 'm.unitStats'].includes(f.t)));
  await ok(owner, { t: 'g.leave' });
  assert.ok(!room.match.spectators.has(owner.id) && !room.match.watchers.has(owner.id));
  assert.equal(room.match.watchPref.has(owner.id), false);
  assert.equal(room.spectators[0].playerId, viewer.id);
});

test('a private view of a solo version-host match ends when that room closes', async t => {
  const { owner, host, room, lobby, observe } = await fixture(t, { hosted: true });
  assert.equal(room.match.hosted, true);
  assert.equal((await observe()).ok, true);
  const state = await owner.waitFor('room.state');
  assert.equal(state.version, THIRD);
  assert.equal(state.adminObserverId, owner.id);
  assert.deepEqual(state.spectators, []);
  await ok(owner, { t: 'room.contentReady', cs: state.content.cs });
  await owner.waitFor('m.public', m => m.phase === 'INFO_CHECK', SLOW);
  await ok(host, { t: 'g.infoReady' });
  await owner.waitFor('m.public', m => m.phase === 'BAND_DRAFT', SLOW);
  await ok(host, { t: 'g.leave' });
  await owner.waitFor('room.closed', () => true, SLOW);
  assert.equal(lobby.getRoom(room.code), null);
  assert.equal((await observe()).status, 409);
  await ok(owner, { t: 'room.create', mode: 'solo' });
  assert.equal((await owner.waitFor('room.state')).hostId, owner.id);
});

test('socket replacement and disconnection cannot carry or retain an admin view', async t => {
  const { owner, lobby, room, observe, connect } = await fixture(t);
  assert.equal((await observe()).ok, true);
  await owner.waitFor('m.public');
  const replacement = await connect('Observer', owner.cookie, owner.token);
  assert.equal(replacement.id, owner.id);
  await replacement.request({ t: 'ping', c: 1 });
  assert.ok(!replacement.log.some(f => f.t === 'room.state' || f.t === 'm.public'));
  assert.equal(room.match.spectators.size, 0);
  assert.equal((await observe()).ok, true);
  await replacement.waitFor('m.public');
  const disconnected = once(lobby.registry.byId(owner.id).ws, 'close');
  await replacement.close();
  await disconnected;
  assert.equal(room.match.spectators.size, 0);
  assert.equal(room.match.watchers.size, 0);
});

test('an observer cannot abandon a seat by watching or follow an old link into another game', async t => {
  const { owner, room, lobby, host, observe } = await fixture(t);
  await ok(owner, { t: 'room.create', mode: 'solo' });
  const own = await owner.waitFor('room.state');
  assert.equal((await observe()).status, 409);
  assert.equal(lobby.getRoom(own.code).hostId, owner.id);
  await ok(owner, { t: 'room.leave' });
  assert.equal((await observe()).ok, true);
  await owner.waitFor('m.public');
  room.match.finish({ victory: false });
  await owner.waitFor('room.closed');
  assert.equal(room.match, null);
  assert.ok(!room.replay?.pending.has(owner.id));
  owner.clearInbox();
  await ok(host, { t: 'room.start' });
  assert.equal((await observe()).status, 409);
  await owner.request({ t: 'ping', c: 1 });
  assert.ok(!owner.inbox.some(f => f.t === 'room.state' || f.t === 'm.public'));
  assert.equal((await observe({ matchNo: room.matchCount })).ok, true);
  await owner.waitFor('m.public', m => m.phase === 'INFO_CHECK');
});
