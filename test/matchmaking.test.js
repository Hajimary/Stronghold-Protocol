// Matchmaking goes through the same message schema, lobby and room broadcasts as live clients.
// Only the clock and the match itself are fakes. No sleep or running game is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lobby } from '../server/lobby.js';
import { SessionRegistry } from '../server/net.js';
import { validateC2S } from '../shared/protocol.js';
import { ERR, modeIdFor } from '../shared/constants.js';

function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_800_000_000_000 });
  const registry = new SessionRegistry();
  const started = [];
  class Match {
    constructor(opts) { this.opts = opts; }
    start() { started.push(this.opts); }
    dispose() {}
  }
  const lobby = new Lobby({ registry, getData: () => ({}), MatchClass: Match, now: () => Date.now(), ...options });
  t.after(() => lobby.shutdown());

  function player(name) {
    const s = registry.create(name);
    s.connected = true;
    s.frames = [];
    s.ws = { readyState: 1, send: (data) => s.frames.push(JSON.parse(data)) };
    return s;
  }

  function send(s, msg, error) {
    assert.equal(validateC2S(msg), null, JSON.stringify(msg));
    const reply = lobby.onMessage(s, msg);
    if (error) assert.equal(reply.error, error, JSON.stringify({ msg, reply }));
    else assert.equal(reply.ok, true, JSON.stringify({ msg, reply }));
  }

  function create(host, others = [], fields = {}) {
    send(host, { t: 'room.create', mode: 'coop', ...fields });
    for (const s of others) send(s, { t: 'room.join', code: host.roomCode });
    return lobby.roomOf(host);
  }

  return { lobby, started, player, create, send };
}

const state = (s) => s.frames.findLast((m) => m.t === 'room.state');
const queue = (enabled = true) => ({ t: 'room.matchmaking', enabled });
const propose = { t: 'room.matchStart', agree: true };
const answer = (until, agree = true) => ({ t: 'room.matchStart', agree, until });

test('matchmaking and immediate starts validate booleans and vote deadlines', () => {
  for (const [t, field] of [['room.matchmaking', 'enabled'], ['room.matchStart', 'agree']]) {
    for (const value of [true, false]) assert.equal(validateC2S({ t, [field]: value }), null);
    for (const value of [undefined, null, 'false', 1]) assert.ok(validateC2S({ t, [field]: value }));
  }
  assert.equal(validateC2S(answer(Date.now())), null);
  for (const value of [null, '1000', 0, 3.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.ok(validateC2S(answer(value)));
});

test('only the host can queue, and a waiting room locks manual changes until cancellation', (t) => {
  const { create, player, send } = setup(t);
  const [host, guest, other] = ['Host', 'Guest', 'Other'].map(player);
  const room = create(host, [guest]);
  const outsider = create(other);
  assert.ok(!Object.hasOwn(state(guest), 'matchmaking'));
  send(guest, queue(), ERR.NOT_HOST);
  send(host, queue());
  const waiting = { since: Date.now(), vote: null };
  assert.deepEqual(state(guest).matchmaking, waiting);
  send(guest, { t: 'room.join', code: room.code });
  send(guest, { t: 'room.spectate', code: room.code }, ERR.WRONG_PHASE);
  send(guest, queue(false), ERR.NOT_HOST);
  for (const msg of [
    { t: 'room.start' }, { t: 'room.addBot' }, { t: 'room.kick', seat: 1, playerId: guest.playerId },
    { t: 'room.setDifficulty', difficulty: 'HARD' }, { t: 'room.setMode', modeId: modeIdFor('coop', 'HARD') },
    { t: 'room.setAiPicksLast', on: true }, { t: 'room.setAiTakeover', on: true },
    { t: 'room.setPlugins', plugins: [] }, { t: 'room.proposeVersion', version: 'act3autochess@V3_1_1' },
  ]) send(host, msg, ERR.WRONG_PHASE);
  send(guest, { t: 'room.ready', ready: true }, ERR.WRONG_PHASE);
  for (const action of ['room.join', 'room.spectate']) send(other, { t: action, code: room.code }, ERR.WRONG_PHASE);
  assert.equal(other.roomCode, outsider.code);
  assert.deepEqual(state(host).matchmaking, waiting);
  send(guest, propose);
  send(host, queue(false));
  assert.ok(!Object.hasOwn(state(guest), 'matchmaking'));
  send(host, { t: 'room.setDifficulty', difficulty: 'HARD' });
  send(guest, { t: 'room.ready', ready: true });
  send(host, { t: 'room.start' });
  assert.equal(state(guest).inMatch, true);
});

test('solo, test, plugin, AI and spectator rooms cannot enter public matchmaking', (t) => {
  const cs = 'a'.repeat(64);
  const { create, player, send } = setup(t, {
    options: { testMode: '1', testHost: '127.0.0.1' },
    content: { cs },
    plugins: { resolve: () => ({ ok: true, set: { cs, plugins: [{ id: 'custom' }] } }) },
  });
  const host = player('Host');
  for (const fields of [{ mode: 'solo' }, { test: true }, { plugins: [{ id: 'custom' }] }]) {
    create(host, [], fields);
    send(host, queue(), ERR.BAD_TARGET);
  }
  create(host);
  send(host, { t: 'room.addBot' });
  send(host, queue(), ERR.BAD_TARGET);
  const room = create(host);
  send(player('Viewer'), { t: 'room.spectate', code: room.code });
  send(host, queue(), ERR.BAD_TARGET);
  assert.ok(!Object.hasOwn(state(host), 'matchmaking'));
});

test('different difficulties, AI rules and versions do not mix; version seats must load their content', (t) => {
  const version = 'act3autochess@V3_1_1';
  const cs = 'b'.repeat(64);
  const { lobby, create, player, send, started } = setup(t, {
    versions: {
      isEnabled: () => true, offered: () => ['FUNNY'], data: () => ({}),
      content: () => ({ cs, vanilla: true, version, plugins: [] }),
    },
  });
  const [base, hard, last, takeover, third, guest] = ['Base', 'Hard', 'Last', 'Takeover', 'Third', 'Guest'].map(player);
  create(base);
  create(hard, [], { difficulty: 'HARD' });
  create(last);
  send(last, { t: 'room.setAiPicksLast', on: true });
  create(takeover);
  send(takeover, { t: 'room.setAiTakeover', on: true });
  create(third, [guest], { version });
  for (const host of [base, hard, last, takeover]) send(host, queue());
  send(third, { t: 'room.contentReady', cs });
  send(third, queue(), ERR.CONTENT_NOT_READY);
  send(guest, { t: 'room.contentReady', cs });
  send(third, queue());
  assert.equal(lobby.rooms.size, 5);
  assert.equal(started.length, 0);
  for (const host of [base, hard, last, takeover, third]) assert.ok(state(host).matchmaking);

  const [peer, partner] = ['Peer', 'Partner'].map(player);
  create(peer, [partner], { version });
  for (const s of [peer, partner]) send(s, { t: 'room.contentReady', cs });
  send(peer, queue());
  assert.equal(started.length, 1);
  assert.equal(started[0].version, version);
  assert.equal(started[0].cs, cs);
  assert.equal(state(partner).seats.every((s) => s.content === 'ready'), true);
});

test('oldest compatible room with space takes an entire party; four humans start exactly once', (t) => {
  const { lobby, create, player, send, started } = setup(t);
  const [a, b, c, d, e, f, g, h] = Array.from('ABCDEFGH', player);
  const newer = create(d, [e]); // Created first, queued second.
  const older = create(a, [b, c]);
  send(a, queue());
  t.mock.timers.tick(100);
  send(d, queue());
  assert.equal(lobby.rooms.size, 2);
  assert.equal(e.roomCode, newer.code);
  assert.equal(started.length, 0);

  create(f);
  send(f, queue());
  assert.equal(started.length, 1);
  assert.equal(started[0].roomCode, older.code);
  assert.equal(started[0].hostId, a.playerId);
  assert.deepEqual(started[0].seats.map((s) => s.playerId), [a, b, c, f].map((s) => s.playerId));
  const party = create(g, [h]);
  send(g, queue());
  assert.equal(lobby.rooms.has(party.code), false);
  assert.equal(lobby.rooms.size, 2);
  assert.equal(started.length, 2);
  assert.equal(started[1].roomCode, newer.code);
  assert.deepEqual(started[1].seats.map((s) => s.playerId), [d, e, g, h].map((s) => s.playerId));
  for (const s of [a, b, c, d, e, f, g, h]) {
    assert.equal(state(s).code, s.roomCode);
    assert.equal(state(s).inMatch, true);
    assert.ok(!Object.hasOwn(state(s), 'matchmaking'));
    assert.ok(!s.frames.some((m) => m.t === 'room.closed'));
  }
});

test('an already full party starts on opting in, regardless of ordinary ready flags', (t) => {
  const { create, player, send, started } = setup(t);
  const [host, ...others] = Array.from('ABCD', player);
  create(host, others);
  send(host, queue());
  assert.equal(started.length, 1);
  assert.equal(started[0].seats.length, 4);
  assert.ok(started[0].seats.every((s) => !s.isBot));
  started[0].onEnd({});
  assert.equal(state(host).inMatch, false);
  assert.ok(!Object.hasOwn(state(host), 'matchmaking'));
});

test('any player can propose, but every current player must agree and only once', (t) => {
  const { create, player, send, started } = setup(t);
  const [host, guest, other] = Array.from('ABC', player);
  create(host, [guest]);
  send(host, queue());
  const since = Date.now();
  send(guest, propose);
  const old = state(host).matchmaking.vote.until;
  t.mock.timers.tick(100);
  create(other);
  send(other, queue());
  assert.deepEqual(state(other).matchmaking, { since, vote: null });
  send(host, answer(old), ERR.BAD_TARGET);
  send(guest, propose);
  const until = Date.now() + 15_000;
  const vote = { by: guest.playerId, until, yes: [guest.playerId] };
  assert.deepEqual(state(host).matchmaking, { since, vote });
  send(other, propose, ERR.BAD_TARGET);
  send(other, answer(old), ERR.BAD_TARGET);
  send(host, answer(until));
  send(host, answer(until));
  assert.deepEqual(new Set(state(other).matchmaking.vote.yes), new Set([guest.playerId, host.playerId]));
  assert.equal(state(other).matchmaking.vote.yes.length, 2);
  assert.equal(started.length, 0);
  send(other, answer(until));
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].seats.map((s) => s.playerId), [host, guest, other].map((s) => s.playerId));
  assert.ok(!Object.hasOwn(state(guest), 'matchmaking'));
});

test('one account cannot occupy two matched seats, including across separate logins', (t) => {
  const { lobby, create, player, send } = setup(t);
  const [first, second] = ['First', 'Second'].map(player);
  first.accountId = 'shared-account';
  second.accountId = first.accountId;
  create(first, [second]);
  send(first, queue(), ERR.BAD_TARGET);
  create(second);
  send(first, queue());
  send(second, queue());
  assert.equal(lobby.rooms.size, 2);
  assert.notEqual(first.roomCode, second.roomCode);
  for (const s of [first, second]) assert.ok(state(s).matchmaking);
});

test('a vote from an absorbed party cannot accept or decline a same-millisecond replacement', (t) => {
  const { create, player, send, started } = setup(t);
  const [a, b, c, d] = Array.from('ABCD', player);
  // The duplicate account keeps the two parties apart until A leaves.
  a.accountId = 'shared-account';
  c.accountId = a.accountId;
  const older = create(a, [b]);
  create(c, [d]);
  send(a, queue());
  send(c, queue());
  send(c, propose);
  const stale = state(d).matchmaking.vote.until;
  send(a, { t: 'room.leave' });
  assert.equal(d.roomCode, older.code);
  assert.equal(state(d).matchmaking.vote, null);
  send(b, propose);
  const replacement = state(d).matchmaking.vote;
  assert.notEqual(replacement.until, stale);
  send(d, answer(stale), ERR.BAD_TARGET);
  send(d, answer(stale, false), ERR.BAD_TARGET);
  assert.deepEqual(state(b).matchmaking.vote, replacement);
  assert.equal(started.length, 0);
});

test('declining or waiting 15 seconds ends only the vote, without losing queue priority', (t) => {
  const { create, player, send, started } = setup(t);
  const [a, b] = Array.from('AB', player);
  create(a, [b]);
  send(a, queue());
  const waiting = state(a).matchmaking;
  send(a, propose);
  const first = state(b).matchmaking.vote.until;
  t.mock.timers.tick(500);
  send(b, answer(first, false));
  assert.deepEqual(state(a).matchmaking, waiting);
  send(b, propose);
  const second = state(a).matchmaking.vote.until;
  send(a, answer(first), ERR.BAD_TARGET);
  t.mock.timers.tick(14_999);
  assert.equal(state(a).matchmaking.vote.until, second);
  t.mock.timers.tick(1);
  assert.deepEqual(state(a).matchmaking, waiting);
  assert.deepEqual(state(b).matchmaking, waiting);
  send(a, answer(second), ERR.BAD_TARGET);
  assert.equal(started.length, 0);
});

test('leaving for another room invalidates votes and transfers host; one human can then start without AI', (t) => {
  const { create, player, send, started } = setup(t);
  const [host, guest, other] = Array.from('ABC', player);
  const original = create(host, [guest]);
  const target = create(other);
  send(host, queue());
  const waiting = state(guest).matchmaking;
  send(host, propose);
  const until = state(guest).matchmaking.vote.until;
  send(host, { t: 'room.join', code: target.code });
  assert.equal(host.roomCode, target.code);
  assert.equal(guest.roomCode, original.code);
  assert.equal(state(guest).hostId, guest.playerId);
  assert.deepEqual(state(guest).matchmaking, waiting);
  send(guest, answer(until), ERR.BAD_TARGET);
  send(guest, propose);
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].seats.map((s) => s.playerId), [guest.playerId]);
  assert.equal(state(host).inMatch, false);
});

test('a departure rechecks the remaining team against other waiting rooms without splitting either team', (t) => {
  const { lobby, create, player, send, started } = setup(t);
  const [a, b, c, d, e] = Array.from('ABCDE', player);
  const older = create(a, [b, c]);
  create(d, [e]);
  send(a, queue());
  t.mock.timers.tick(1);
  send(d, queue());
  send(d, propose);
  send(c, { t: 'room.leave' });
  assert.equal(c.roomCode, null);
  assert.equal(lobby.rooms.size, 1);
  assert.equal(started.length, 1);
  assert.equal(started[0].roomCode, older.code);
  assert.deepEqual(started[0].seats.map((s) => s.playerId), [a, b, d, e].map((s) => s.playerId));
  t.mock.timers.tick(15_000);
  assert.equal(state(e).inMatch, true);
});

test('a disconnected member stops queuing but retains the seat; reconnect never resumes a stale vote', (t) => {
  const { lobby, create, player, send, started } = setup(t);
  const [host, guest, other] = Array.from('ABC', player);
  const room = create(host, [guest]);
  send(host, queue());
  send(guest, propose);
  guest.connected = false;
  lobby.onDisconnect(guest);
  assert.ok(!Object.hasOwn(state(host), 'matchmaking'));
  assert.equal(guest.roomCode, room.code);
  send(host, queue(), ERR.NOT_READY);
  create(other);
  send(other, queue());
  t.mock.timers.tick(15_000);
  guest.connected = true;
  lobby.onHello(guest, { resumed: true, repeat: false });
  assert.ok(!Object.hasOwn(state(guest), 'matchmaking'));
  assert.notEqual(guest.roomCode, other.roomCode);
  assert.equal(state(guest).seats[1].connected, true);
  assert.equal(lobby.graceTimers.size, 0);
  assert.equal(started.length, 0);
});

test('automatic starts respect match limits and restore ready flags on failure', (t) => {
  const { create, player, send, started } = setup(t, { options: { maxMatchesPerAddr: 1 } });
  const [active, host, b, c, d] = Array.from('ABCDE', player);
  active.limitKey = 'same-network';
  host.limitKey = active.limitKey;
  create(active, [], { mode: 'solo' });
  send(active, { t: 'room.start' });
  create(host, [b, c, d]);
  send(b, { t: 'room.ready', ready: true });
  const before = state(host).seats;
  send(host, queue(), ERR.RATE);
  assert.equal(started.length, 1);
  assert.equal(state(d).inMatch, false);
  assert.deepEqual(state(d).seats, before);
  assert.ok(!Object.hasOwn(state(host), 'matchmaking'));
});
