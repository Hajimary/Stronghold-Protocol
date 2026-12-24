import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, PHASE } from '../shared/constants.js';
import { Match } from '../server/match/Match.js';
import { MatchProxy } from '../server/match/host/proxy.js';
import { VirtualScheduler } from '../server/match/scheduler.js';

const actor = 'Moderator';
const bond = { kind: 'bond', id: 'a', layers: 5 };
const request = { actor, phase: PHASE.PREP, round: 1, revision: 0, op: bond };

function fixture(t, testRoom = false) {
  const messages = [];
  const audit = [];
  const scheduler = new VirtualScheduler();
  const m = new Match({
    scheduler, seed: 123, roomCode: 'TEST', matchNo: 1, mode: 'coop', difficulty: 'HARD',
    test: testRoom, hostId: 'host', clientCombat: true,
    data: { bonds: { a: { name: 'A', activeCount: 1 } } },
    seats: ['host', 'guest'].map((playerId, seat) => ({ playerId, seat, name: playerId, connected: true })),
    spectators: ['viewer'],
    send: (id, frame) => messages.push({ id, ...frame }),
    broadcast: frame => messages.push(frame),
    log: { info: line => audit.push(line), warn() {}, error() {} },
    onEnd() {},
  });
  t.after(() => { m.dispose(); scheduler.dispose(); });
  m.round = 1;
  m.enterPrep();
  return { m, messages, audit, guest: m.players.get('guest') };
}

test('a prep edit updates private and public views without a player toast and keeps the audit record', t => {
  const { m, messages, audit, guest } = fixture(t);
  const before = m.adminMatch('guest', { actor });
  assert.equal(before.mode, 'now');
  assert.equal(before.revision, 0);
  messages.length = 0;
  const view = m.adminMatch('guest', request);
  assert.equal(view.ok, true);
  assert.equal(view.revision, 1);
  assert.equal(view.bonds[0].layers, 5);
  assert.equal(before.bonds[0].layers, 0);
  assert.equal(guest.layers.a, 5);
  assert.equal(m.players.get('host').layers.a, undefined);
  assert.equal(messages.find(x => x.t === 'm.private' && x.id === 'guest').bonds[0].layers, 5);
  assert.equal(messages.find(x => x.t === 'm.public').players.find(p => p.playerId === 'guest').bonds[0].layers, 5);
  assert.deepEqual(messages.filter(x => x.t === 'm.toast'), []);
  assert.doesNotMatch(JSON.stringify(messages), /Moderator/);
  assert.ok(audit.some(line => line.includes('[admin-edit TEST]') && line.includes(actor)));
  assert.equal(m.errorCount, 0);
});

test('a revision is shared by the whole match and stale screens cannot reapply an edit', t => {
  const { m } = fixture(t);
  assert.equal(m.adminMatch('host', { ...request, phase: PHASE.COMBAT }).error, 'STALE_MATCH');
  assert.equal(m.adminMatch('host', { ...request, round: 2 }).error, 'STALE_MATCH');
  assert.equal(m.adminMatch('host', { ...request, revision: undefined }).error, 'STALE_PIECE');
  assert.equal(m.adminMatch('host', request).revision, 1);
  assert.equal(m.adminMatch('host', request).error, 'STALE_PIECE');
  assert.equal(m.adminMatch('guest', request).error, 'STALE_PIECE');
  assert.equal(m.adminMatch('guest', { ...request, revision: 1 }).revision, 2);
  assert.equal(fixture(t).m.adminMatch('host', { actor }).revision, 0);
  m.dispose();
  assert.equal(m.adminMatch('guest', { actor }).error, 'STALE_MATCH');
});

test('only an accepted edit may restart a live field, even when the phase and round remain unchanged', t => {
  const { m, messages } = fixture(t);
  m.wave = { timeLimit: 60, spawns: [], routes: [] };
  m.startCombat();
  const edit = { ...request, phase: PHASE.COMBAT };
  const [host, guest] = m.fields;
  assert.equal(m.adminMatch('guest', { actor }).mode, 'restart');
  assert.equal(m.adminMatch('guest', request).error, 'STALE_MATCH');
  assert.equal(m.adminMatch('guest', { ...edit, op: { ...bond, layers: -1 } }).error, 'INVALID_EDIT');
  assert.equal(m.fields[1], guest);
  messages.length = 0;
  assert.equal(m.adminMatch('guest', edit).revision, 1);
  const restart = m.fields[1];
  assert.notEqual(restart.battleId, guest.battleId);
  assert.equal(restart.spec.players[0].bonds.a.layers, 5);
  assert.equal(m.adminMatch('guest', edit).error, 'STALE_PIECE');
  assert.equal(m.adminMatch('host', edit).error, 'STALE_PIECE');
  assert.equal(m.fields[0], host);
  assert.equal(m.fields[1], restart);
  assert.equal(messages.filter(x => x.t === 'b.end').length, 1);
  assert.deepEqual(messages.filter(x => x.t === 'm.toast'), []);
  assert.equal(m.errorCount, 0);
});

test('an exception after an edit reports failure, flushes the actual state and prevents a stale retry', t => {
  const { m, guest, messages } = fixture(t);
  const add = guest.addLayers.bind(guest);
  guest.addLayers = (...args) => { add(...args); throw new Error('interrupted effect'); };
  assert.equal(m.adminMatch('guest', request).error, 'EDIT_FAILED');
  assert.equal(m.errorCount, 1);
  assert.equal(guest.layers.a, 5);
  assert.equal(messages.find(x => x.t === 'm.private' && x.id === 'guest').bonds[0].layers, 5);
  assert.equal(m.adminMatch('guest', request).error, 'STALE_PIECE');
});

test('administrator access does not extend the host, player, spectator or test command interfaces', t => {
  const { m, guest } = fixture(t);
  assert.equal(m.adminMatch('viewer', { actor }).error, 'NOT_FOUND');
  assert.equal(m.adminMatch('guest', { ...request, actor: '' }).error, 'INVALID_EDIT');
  assert.equal(m.adminMatch('guest', { ...request, method: 'finish' }).error, 'INVALID_EDIT');
  assert.equal(m.adminMatch('guest', { ...request, op: { ...bond, bonus: 10 } }).error, 'INVALID_EDIT');
  assert.equal(m.handle('host', { t: 'g.adminMatch', ...request }).error, ERR.BAD_MSG);
  const testCmd = { t: 'g.test', cmd: 'bond', args: { id: 'a', layers: 5 } };
  assert.equal(m.handle('host', testCmd).error, ERR.TEST_FORBIDDEN);
  assert.equal(guest.layers.a, undefined);
  guest.isBot = true;
  assert.equal(m.adminMatch('guest', request).error, 'NOT_FOUND');
  guest.isBot = false;
  guest.left = true;
  assert.equal(m.adminMatch('guest', request).error, 'NOT_FOUND');
  const testMatch = fixture(t, true).m;
  assert.equal(testMatch.handle('guest', testCmd).error, ERR.NOT_HOST);
  assert.equal(testMatch.adminMatch('guest', request).ok, true);
  assert.equal(testMatch.testReplayable, false);
  assert.equal(testMatch.handle('guest', testCmd).error, ERR.NOT_HOST);
});

test('ready, autoplay, eliminated, frozen and transitional states cannot mutate a seat', t => {
  const { m, guest } = fixture(t);
  function readOnly() {
    assert.equal(m.adminMatch('guest', { actor }).mode, 'read');
    assert.equal(m.adminMatch('guest', { ...request, phase: m.phase }).error, 'WRONG_PHASE');
    assert.equal(guest.layers.a, undefined);
  }
  for (const flag of ['ready', 'autoplay', 'alive']) {
    const saved = guest[flag];
    guest[flag] = !saved;
    readOnly();
    guest[flag] = saved;
  }
  m.emergencyFrozen = true;
  readOnly();
  m.emergencyFrozen = false;
  m.fields = [{ live: true, kind: 'normal', players: ['guest'] }];
  readOnly();
  m.fields = [];
  for (const phase of [PHASE.INFO_CHECK, PHASE.SP_DRAFT, PHASE.ROUND_START, PHASE.SETTLE]) {
    m.phase = phase;
    readOnly();
  }
});

test('version and plugin hosts forward only an explicit adminMatch RPC and preserve its reply', async t => {
  const { m } = fixture(t);
  const sent = [];
  const proxy = new MatchProxy({ host: { post: frame => sent.push(frame) }, matchId: 'game', opts: {} });
  const promise = proxy.adminMatch('guest', request);
  const [call] = sent;
  assert.equal(call.method, 'adminMatch');
  assert.deepEqual(call.args, ['guest', request]);
  const result = m.adminMatch(...call.args);
  proxy.deliver(JSON.parse(JSON.stringify({ type: 'reply', matchId: 'game', id: call.id, result })));
  assert.deepEqual(await promise, result);
  proxy.dispose();
  assert.equal((await proxy.adminMatch('guest', request)).error, ERR.WRONG_PHASE);
});

// Exercise the default room's own records (including the regulation draw), the
// real simulator and both transports. No synthetic player accounts are needed.
for (const clientCombat of [false, true]) {
  test('replacing one regulation field keeps the other field and settles once (' + (clientCombat ? 'client' : 'server') + ')', async t => {
    const { getVersionData } = await import('../server/data.js');
    const { LOBBY_DEFAULT_VERSION } = await import('../shared/versions.js');
    const { makeMatch } = await import('./match/harness.js');
    const h = makeMatch({
      data: getVersionData(LOBBY_DEFAULT_VERSION), humans: 2, modeId: 'mode_multi_normal',
      clientCombat, clients: false, instant: false, spectators: ['watcher'],
    }).start().runToPhase(PHASE.COMBAT);
    const m = h.m;
    t.after(() => m.dispose());
    const [first, other] = m.fields;
    const original = m.runner;
    const pid = 'p_0';
    const before = m.adminMatch(pid, { actor });
    const id = before.bonds.find(b => !b.disabled && b.stackable).id;
    const answer = m.adminMatch(pid, { actor, round: before.round, phase: before.phase, revision: before.revision,
      op: { kind: 'bond', id, layers: 18 } });
    assert.equal(answer.ok, true);
    assert.equal(h.ps(pid).layers[id], 18);
    assert.equal(m.fields[1], other);
    assert.notEqual(m.fields[0], first);
    if (clientCombat) {
      const newId = m.fields[0].battleId;
      assert.equal(h.lastTo('watcher', 'b.start').battleId, newId);
      assert.equal(h.lastTo(pid, 'b.start').restarted, true);
      assert.equal(first.deadlineTimer, null);
      m._onResult(h.ps(pid), { battleId: first.battleId, result: {} });
      assert.equal(m.fields[0].result, null);
      assert.equal(m.verifyStats.rejected, 0);
    } else {
      assert.equal(original.stopped, true);
      assert.equal(h.lastTo('watcher', 'm.field').battleId, m.fields[0].battleId);
    }
    let settlements = 0;
    const settle = m.settle.bind(m);
    m.settle = (...args) => { settlements++; return settle(...args); };
    h.invariants();
    h.runToPhase(PHASE.SETTLE);
    assert.equal(settlements, 1);
    assert.equal(m.errorCount, 0);
    assert.equal(m.adminMatch(pid, { actor }).mode, 'read');
  });
}
