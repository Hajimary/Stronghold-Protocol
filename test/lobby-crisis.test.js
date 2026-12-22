// 危机降临 reserves P5 for the commander. Only occupied guard seats become boards in the real worker.
import { describe, test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.js';
import { ERR } from '../shared/constants.js';
import { VOICE_SAMPLES } from '../shared/teamVoice.js';
import { DEFAULT_VERSION } from '../shared/versions.js';
import { connectAs } from './helpers/wsClient.js';

const UPPER = 'act3autochess@V3_1';
const LOWER = 'act3autochess@V3_1_1';
const crisis = { t: 'room.create', mode: 'coop', version: LOWER, difficulty: 'CRISIS' };

describe('危机降临 (real lobby and version host)', () => {
  let server;
  const clients = [];
  before(async () => {
    server = await startServer({ port: 0, host: '127.0.0.1', quiet: true,
      versions: { enabled: [DEFAULT_VERSION, UPPER, LOWER] } });
  });
  afterEach(async () => { await Promise.all(clients.splice(0).map(c => c.close())); });
  after(async () => { await server?.close(); });
  async function connect(name, token) {
    const { client, welcome } = await connectAs(`ws://127.0.0.1:${server.port}/ws`, name, token);
    clients.push(client);
    return Object.assign(client, { id: welcome.playerId, token: welcome.token });
  }
  async function request(client, message, error) {
    const result = await client.request(message, 10000);
    assert.equal(result.t, error ? 'error' : 'ok', JSON.stringify(result));
    if (error) assert.equal(result.code, error);
  }

  test('third-season coop only, only a human at P5, four guards including AI, lossless downgrade', async () => {
    const host = await connect('Commander');
    await request(host, { ...crisis, mode: 'solo' }, ERR.BAD_TARGET);
    await request(host, { ...crisis, version: DEFAULT_VERSION }, ERR.BAD_TARGET);
    await request(host, { ...crisis, version: UPPER });
    const room = await host.waitFor('room.state');
    assert.equal(room.seats.length, 5);
    await request(host, { t: 'room.contentReady', cs: room.content.cs });
    assert.equal(room.seats[4].playerId, host.id);
    await request(host, { t: 'room.start' }, ERR.NOT_READY);
    for (let i = 0; i < 4; i++) await request(host, { t: 'room.addBot' });
    await request(host, { t: 'room.addBot' }, ERR.ROOM_FULL);
    const full = await host.waitFor('room.state', s => s.seats.every(Boolean));
    assert.equal(full.seats[4].playerId, host.id);
    assert.ok(full.seats.slice(0, 4).every(s => s.isBot));
    await request(host, { t: 'room.setDifficulty', difficulty: 'NORMAL' }, ERR.ROOM_FULL);
    await request(host, { t: 'room.proposeVersion', version: DEFAULT_VERSION }, ERR.ROOM_FULL);
    await request(host, { t: 'room.removeBot', seat: 2 });
    await request(host, { t: 'room.setDifficulty', difficulty: 'ABYSS' });
    const normal = await host.waitFor('room.state', s => s.difficulty === 'ABYSS');
    assert.equal(normal.seats.length, 4);
    assert.equal(normal.seats[2].seat, 2);
    assert.equal(normal.seats[2].playerId, host.id);
    await request(host, { t: 'room.setDifficulty', difficulty: 'CRISIS' });
    await request(host, { t: 'room.proposeVersion', version: DEFAULT_VERSION });
    const earlier = await host.waitFor('room.state', s => !s.version);
    assert.equal(earlier.difficulty, 'ABYSS');
    assert.equal(earlier.seats.length, 4);
    assert.equal(earlier.seats[2].playerId, host.id);
  });

  for (const version of [UPPER, LOWER]) test(version + ' private 1v1 starts only once the guard is ready, with three empty seats', async () => {
    const host = await connect('Host');
    const guard = await connect('Guard');
    await request(host, { ...crisis, version });
    const room = await host.waitFor('room.state');
    await request(host, { t: 'room.contentReady', cs: room.content.cs });
    await request(guard, { t: 'room.join', code: room.code });
    await request(guard, { t: 'room.contentReady', cs: room.content.cs });
    await request(host, { t: 'room.start' }, ERR.NOT_READY);
    await request(guard, { t: 'room.ready', ready: true });
    await request(host, { t: 'room.start' });
    const state = await host.waitFor('room.state', s => s.inMatch);
    assert.deepEqual(state.seats.map(s => s?.playerId ?? null), [guard.id, null, null, null, host.id]);
    const pub = await guard.waitFor('m.public', p => p.crisis?.turn === 1, 30000);
    assert.deepEqual(pub.players.map(p => p.playerId), [guard.id]);
    assert.deepEqual(pub.crisis.voters, [guard.id]);
    const { id: matchId, options } = pub.crisis;
    await request(guard, { t: 'g.crisis', op: { matchId, action: 'ban', turn: 1, kind: 'types', id: options.types[0] } });
    const next = await host.waitFor('m.public', p => p.crisis?.turn === 2);
    assert.deepEqual(next.crisis.voters, [host.id]);
  });

  test('a host can start with only the AI they added, even with a gap at P1', async () => {
    const host = await connect('Host');
    await request(host, crisis);
    const room = await host.waitFor('room.state');
    await request(host, { t: 'room.contentReady', cs: room.content.cs });
    await request(host, { t: 'room.addBot' });
    await request(host, { t: 'room.addBot' });
    await request(host, { t: 'room.removeBot', seat: 0 });
    await request(host, { t: 'room.start' });
    const pub = await host.waitFor('m.public', p => p.crisis?.turn === 2, 30000);
    assert.deepEqual(pub.players.map(p => [p.seat, p.isBot]), [[1, true]]);
    assert.equal(pub.crisis.playerId, host.id);
  });

  test('team voice is private to subscribed guard sockets during the live ban vote', async () => {
    const [host, a, b, c, d, viewer] = await Promise.all(['Commander', 'A', 'B', 'C', 'D', 'Viewer'].map(n => connect(n)));
    await request(host, crisis);
    const { code, content } = await host.waitFor('room.state');
    for (const guard of [a, b, c, d]) await request(guard, { t: 'room.join', code });
    await request(viewer, { t: 'room.spectate', code });
    for (const person of [host, a, b, c, d, viewer]) await request(person, { t: 'room.contentReady', cs: content.cs });
    for (const person of [a, b, c, d]) await request(person, { t: 'room.ready', ready: true });
    await request(host, { t: 'room.start' });
    const { crisis: { id: matchId, options } } = await a.waitFor('m.public', p => p.crisis?.turn === 1, 30000);
    const listen = (client, enabled = true) => request(client, { t: 'voice.listen', matchId, enabled });
    const audio = Buffer.alloc(VOICE_SAMPLES, 123).toString('base64');
    const voice = { t: 'voice.frame', matchId, audio };
    const frames = client => client.log.filter(m => m.t === 'voice.frame');
    // A pong fences earlier writes on this socket. Check non-delivery without timing sleeps.
    const flush = async client => assert.equal((await client.request({ t: 'ping', c: 1 })).t, 'pong');
    const speak = async (client, extra) => {
      client.send({ ...voice, ...extra, rid: null });
      await flush(client);
    };
    await Promise.all([host, viewer, a, b, c].map(client => listen(client)));
    await speak(viewer);
    await speak(host);
    await speak(d); // not listening yet
    await speak(a, { matchId: matchId + '-old' });
    await listen(d);
    await speak(a, { from: host.id, to: viewer.id });
    await Promise.all([host, viewer, a, b, c, d].map(flush));
    for (const peer of [b, c, d]) assert.deepEqual(frames(peer), [{ ...voice, from: a.id }]);
    for (const other of [host, viewer, a]) assert.deepEqual(frames(other), []);

    const back = await connect('B', b.token);
    await back.waitFor('m.public', p => p.crisis?.id === matchId);
    await listen(c, false);
    await request(d, { t: 'room.leave' });
    await speak(a);
    await speak(back);
    await speak(c);
    await speak(d);
    await listen(back);
    await speak(back);
    await speak(a);
    await request(a, { t: 'g.crisis', op: { action: 'ban', matchId, turn: 1, kind: 'types', id: options.types[0] } });
    await Promise.all([host, viewer, a, back, c, d].map(flush));
    assert.deepEqual(frames(a), [{ ...voice, from: b.id }]);
    assert.deepEqual(frames(back), [{ ...voice, from: a.id }]);
    assert.deepEqual([host, viewer, c, d].map(s => frames(s).length), [0, 0, 1, 1]);
  });

  test('private game: the host is P5, only guards play boards, reconnection and host migration', async () => {
    const people = await Promise.all(['Host', 'Guard', 'Second', 'Third', 'Fourth'].map(name => connect(name)));
    const [host, guard, , , last] = people;
    await request(host, { ...crisis, difficulty: 'ABYSS' });
    await request(host, { t: 'room.setDifficulty', difficulty: 'CRISIS' });
    const room = await host.waitFor('room.state', s => s.difficulty === 'CRISIS');
    assert.equal(room.seats[4].playerId, host.id);
    const join = { t: 'room.join', code: room.code };
    for (const person of people.slice(1)) await request(person, join);
    await request(host, { t: 'room.kick', seat: 3, playerId: last.id });
    assert.equal((await last.waitFor('room.closed')).reason, 'kicked');
    await request(last, join);
    for (const person of people) await request(person, { t: 'room.contentReady', cs: room.content.cs });
    const state = await host.waitFor('room.state', s => s.seats.every(x => x?.content === 'ready'));
    assert.deepEqual(state.seats.map(s => s.seat), [0, 1, 2, 3, 4]);
    assert.equal(state.spectators.length, 0);
    await request(host, { t: 'room.start' }, ERR.NOT_READY);
    for (const person of people.slice(1)) await request(person, { t: 'room.ready', ready: true });
    await request(host, { t: 'room.start' });
    const pub = await host.waitFor('m.public', () => true, 30000);
    assert.equal(pub.difficulty, 'CRISIS');
    assert.equal(pub.crisis.playerId, host.id);
    assert.equal(pub.crisis.step, 'ban');
    assert.deepEqual(pub.players.map(p => p.playerId), people.slice(1).map(p => p.id));
    await host.terminate();
    await guard.waitFor('m.public', m => m.crisis?.connected === false, 5000);
    const back = await connect('Host', host.token);
    const resumed = await back.waitFor('room.state', s => s.inMatch);
    assert.equal(resumed.seats[4].playerId, host.id);
    const sync = await back.waitFor('m.public', m => m.crisis?.connected, 5000);
    assert.equal(sync.crisis.playerId, back.id);
    const { id: matchId, options } = sync.crisis;
    const vote = (turn, kind, index) => ({ t: 'g.crisis', op: { matchId, action: 'ban', turn, kind, id: options[kind][index] } });
    assert.equal(sync.crisis.side, 'defense');
    await request(back, vote(1, 'core', 0), ERR.WRONG_PHASE);
    for (let i = 0; i < 10; i++) {
      const turn = i * 2 + 1;
      const kind = i < 5 ? 'types' : 'bosses';
      const defend = vote(turn, kind, i % 5);
      await request(guard, defend);
      if (i === 0) {
        const waiting = await back.waitFor('m.public', m => m.crisis?.submitted?.includes(guard.id));
        assert.deepEqual(waiting.crisis.history, []);
        assert.ok(!Object.hasOwn(waiting.crisis, 'votes'));
      }
      await Promise.all(people.slice(2).map(person => request(person, defend)));
      const next = await back.waitFor('m.public', msg => msg.crisis?.turn === turn + 1);
      assert.equal(next.crisis.side, 'attack');
      assert.deepEqual(next.crisis.history.at(-1), { kind, id: defend.op.id });
      await request(back, vote(turn + 1, i < 5 ? 'core' : 'addon', i % 5));
      if (i < 9) await guard.waitFor('m.public', msg => msg.crisis?.turn === turn + 2);
    }
    const brief = await guard.waitFor('m.public', p => p.crisis?.step === 'play');
    assert.equal(brief.bossId, null);
    assert.ok(brief.bannedChess.length);
    assert.deepEqual(brief.factions, options.types.slice(5));
    assert.deepEqual(new Set(brief.disabledBonds), new Set([...options.core.slice(0, 5), ...options.addon.slice(0, 5)]));
    assert.equal(brief.hiddenRound, null);
    assert.equal(brief.combatMode, 'server');
    guard.clearInbox();
    await request(back, { t: 'g.leave' });
    await guard.waitFor('room.state', s => !s.inMatch && s.hostId === guard.id && s.seats[4]?.playerId === guard.id, 5000);
  });

  for (const count of [2, 3, 4, 5]) test(`matchmaking: ${count} humans, one random commander, no automatic AI`, async () => {
    const people = [];
    for (let i = 0; i < count; i++) {
      const c = await connect('Player' + i);
      people.push(c);
      await request(c, crisis);
      const room = await c.waitFor('room.state');
      await request(c, { t: 'room.contentReady', cs: room.content.cs });
      await request(c, { t: 'room.matchmaking', enabled: true });
      if (i === 0) await request(c, { t: 'room.matchStart', agree: true }, ERR.NOT_READY);
      if (i === 3) await people[0].waitFor('room.state', s => s.matchmaking && s.seats.filter(Boolean).length === 4 && !s.inMatch);
    }
    const [host, guest] = people;
    if (count < 5) {
      await request(host, { t: 'room.matchStart', agree: true });
      const vote = await guest.waitFor('room.state', s => s.matchmaking?.vote);
      for (const person of people.slice(1)) {
        await request(person, { t: 'room.matchStart', agree: true, until: vote.matchmaking.vote.until });
      }
    }
    const state = await host.waitFor('room.state', s => s.inMatch);
    const pub = await host.waitFor('m.public', () => true, 30000);
    assert.ok(people.some(person => person.id === pub.crisis.playerId));
    assert.equal(pub.crisis.playerId, state.seats[4].playerId);
    assert.equal(state.seats.filter(s => s?.isBot).length, 0);
    assert.equal(state.seats.filter(Boolean).length, count);
    assert.deepEqual(pub.players.map(p => p.playerId), state.seats.slice(0, 4).filter(Boolean).map(s => s.playerId));
    assert.deepEqual(new Set(state.seats.filter(Boolean).map(s => s.playerId)), new Set(people.map(p => p.id)));
  });
});
