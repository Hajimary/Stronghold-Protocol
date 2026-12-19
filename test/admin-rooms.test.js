import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionRegistry } from '../server/net.js';
import { Lobby } from '../server/lobby.js';
import { listRooms, kickPlayer, disbandRoom } from '../server/adminRooms.js';

function setup(t) {
  const registry = new SessionRegistry();
  const events = [];
  class Match {
    start() {}
    onLeave(id) { events.push(['left', id]); }
    setHost(id) { events.push(['host', id]); }
    removeSpectator(id) { events.push(['spectator', id]); }
    dispose() { events.push(['dispose']); }
  }
  const lobby = new Lobby({ registry, getData: () => ({}), MatchClass: Match, options: { roomCode: 'ABCD' } });
  t.after(() => lobby.shutdown());
  const [host, guest, viewer] = ['Host', 'Guest', 'Viewer'].map((name) => {
    const s = registry.create(name);
    s.connected = true;
    s.frames = [];
    s.ws = { readyState: 1, send: (data) => s.frames.push(JSON.parse(data)) };
    return s;
  });
  assert.equal(lobby.create(host, { mode: 'coop' }).ok, true);
  const code = host.roomCode;
  assert.equal(lobby.join(guest, { code }).ok, true);
  assert.equal(lobby.spectate(viewer, { code }).ok, true);
  return { lobby, room: lobby.rooms.get(code), code, host, guest, viewer, events };
}

test('admin list exposes human seats only and ignores stale or AI targets', async (t) => {
  const { lobby, room, code, host, guest, viewer } = setup(t);
  lobby.addBot(host);
  const [{ roomId }] = listRooms(lobby);
  assert.equal(typeof roomId, 'string');
  assert.deepEqual(listRooms(lobby), [{ roomId, code, mode: 'coop', inMatch: false, players: [
    { playerId: host.playerId, name: host.name, spectator: false, host: true },
    { playerId: guest.playerId, name: guest.name, spectator: false, host: false },
    { playerId: viewer.playerId, name: viewer.name, spectator: true, host: false },
  ] }]);
  assert.equal(await kickPlayer(lobby, code, room.seats[2].playerId), false);
  assert.equal(await kickPlayer(lobby, 'ZZZZ', host.playerId), false);
  guest.connected = false;
  lobby.onDisconnect(guest);
  assert.equal(await kickPlayer(lobby, code, guest.playerId), true);
  assert.equal(guest.roomCode, null);
  assert.equal(guest.notice, 'kicked');
  assert.equal(room.seatOf(guest.playerId), null);
  assert.equal(lobby.graceTimers.size, 0);
  assert.equal(await kickPlayer(lobby, code, guest.playerId), false);
  assert.equal(await kickPlayer(lobby, code, host.playerId), true);
  assert.equal(lobby.rooms.size, 0);
  assert.equal(viewer.roomCode, null);
});

test('admin kicks during matches migrate the host and notify players and spectators', async (t) => {
  const { lobby, room, code, host, guest, viewer, events } = setup(t);
  lobby.ready(guest, { ready: true });
  assert.equal(lobby.start(host).ok, true);
  assert.equal(await kickPlayer(lobby, code, host.playerId), true);
  assert.equal(room.hostId, guest.playerId);
  assert.equal(room.seatOf(host.playerId).left, true);
  assert.equal(listRooms(lobby)[0].players.length, 2);
  assert.equal(await kickPlayer(lobby, code, viewer.playerId), true);
  const [{ roomId }] = listRooms(lobby);
  assert.equal(await disbandRoom(lobby, code), false);
  assert.equal(await disbandRoom(lobby, code, roomId), true);
  assert.equal(await disbandRoom(lobby, code, roomId), false);
  assert.deepEqual(events, [['left', host.playerId], ['host', guest.playerId], ['spectator', viewer.playerId], ['dispose']]);
  for (const s of [host, guest, viewer]) {
    assert.equal(s.roomCode, null);
    assert.deepEqual(s.frames.at(-1), { t: 'room.closed', reason: 'kicked' });
  }
});

test('queued admin command cannot disband a replacement room with the same key', async (t) => {
  const { lobby, room, code, host } = setup(t);
  const [{ roomId }] = listRooms(lobby);
  const pending = lobby.serial(room, async () => {
    await Promise.resolve();
    lobby.disposeRoom(room, 'kicked');
    assert.equal(lobby.create(host, { mode: 'solo' }).ok, true);
  });
  const result = disbandRoom(lobby, code, roomId);
  await pending;
  assert.equal(await result, false);
  assert.notEqual(listRooms(lobby)[0].roomId, roomId);
  assert.equal(await disbandRoom(lobby, code, roomId), false);
  assert.equal(lobby.rooms.get(code).mode, 'solo');
});
