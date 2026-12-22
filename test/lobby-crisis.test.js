// 危机降临 uses five authenticated room seats and the real version worker, but only four guard boards.
import { describe, test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.js';
import { ERR } from '../shared/constants.js';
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
    for (let i = 0; i < 3; i++) await request(host, { t: 'room.addBot' });
    await request(host, { t: 'room.start' }, ERR.NOT_READY);
    await request(host, { t: 'room.addBot' });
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

  for (const count of [2, 5]) test(`matchmaking: ${count} humans, one human commander, four defenders`, async () => {
    const people = [];
    for (let i = 0; i < count; i++) {
      const c = await connect('Player' + i);
      people.push(c);
      await request(c, crisis);
      const room = await c.waitFor('room.state');
      await request(c, { t: 'room.contentReady', cs: room.content.cs });
      await request(c, { t: 'room.matchmaking', enabled: true });
      if (i === 3) await people[0].waitFor('room.state', s => s.matchmaking && s.seats.filter(Boolean).length === 4 && !s.inMatch);
    }
    const [host, guest] = people;
    if (count < 5) {
      await request(host, { t: 'room.matchStart', agree: true });
      const vote = await guest.waitFor('room.state', s => s.matchmaking?.vote);
      await request(guest, { t: 'room.matchStart', agree: true, until: vote.matchmaking.vote.until });
    }
    const state = await host.waitFor('room.state', s => s.inMatch);
    const pub = await host.waitFor('m.public', () => true, 30000);
    assert.ok(people.some(person => person.id === pub.crisis.playerId));
    assert.equal(pub.crisis.playerId, state.seats[4].playerId);
    assert.equal(state.seats.filter(s => s.isBot).length, 5 - count);
    assert.deepEqual(pub.players.map(p => p.playerId), state.seats.slice(0, 4).map(s => s.playerId));
    assert.equal(new Set(state.seats.map(s => s.playerId)).size, 5);
  });
});
