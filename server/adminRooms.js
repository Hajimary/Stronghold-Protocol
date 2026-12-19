// Only the authenticated admin routes call these helpers. Keep session/reconnect
// details and match internals out of the room list.
import { randomUUID } from 'node:crypto';
import { sendSession } from './net.js';

// A fixed --room-code can be reused while the admin is confirming disband.
// Keep the instance ID local to this API, independent of the public room key.
const roomIds = new WeakMap();
function roomIdOf(room) {
  if (!roomIds.has(room)) roomIds.set(room, randomUUID());
  return roomIds.get(room);
}

export function listRooms(lobby) {
  return Array.from(lobby.rooms.values(), (room) => ({
    roomId: roomIdOf(room),
    code: room.code,
    mode: room.mode,
    inMatch: !!room.match,
    players: [
      ...room.activeHumans().map(({ playerId, name }) => ({ playerId, name, spectator: false, host: playerId === room.hostId })),
      ...room.spectators.map(({ playerId, name }) => ({ playerId, name, spectator: true, host: false })),
    ],
  }));
}

// A match host can have an action in flight. Re-check the exact room on its
// queue: by then it may have closed and another room may have taken its code.
function inRoom(lobby, code, action) {
  const room = lobby.rooms.get(code);
  if (!room) return false;
  return lobby.serial(room, () => !room.disposed && lobby.rooms.get(code) === room && action(room));
}

export function kickPlayer(lobby, code, playerId) {
  return inRoom(lobby, code, (room) => {
    const target = lobby.registry.byId(playerId);
    if (!target || target.roomCode !== code) return false;
    if (!room.activeHumans().some((s) => s.playerId === playerId) && !room.spectatorOf(playerId)) return false;

    // Follow Lobby.kick's offline replay contract. removeMember also handles
    // match departures, spectators, host migration and last-player disposal.
    const replay = lobby.replayFor(room, playerId);
    lobby.removeMember(room, playerId);
    if (target.connected) sendSession(target, { t: 'room.closed', reason: 'kicked' });
    else { target.notice = 'kicked'; target.pendingResult = replay; }
    return true;
  });
}

export function disbandRoom(lobby, code, roomId) {
  return inRoom(lobby, code, (room) => {
    if (typeof roomId !== 'string' || roomIds.get(room) !== roomId) return false;
    lobby.disposeRoom(room, 'kicked');
    return true;
  });
}
