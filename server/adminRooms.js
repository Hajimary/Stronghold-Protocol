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
    ...(room.match ? { matchNo: room.matchCount } : {}),
    players: [
      ...room.activeHumans().map(({ playerId, name }) => ({ playerId, name, spectator: false, host: playerId === room.hostId })),
      ...room.spectators.map(({ playerId, name }) => ({ playerId, name, spectator: true, host: false })),
    ],
  }));
}

// An admin can be outside the target room. Never route this through a player's
// WebSocket or trust a name, role, host flag or command method from the browser.
// Both the local Match and the versioned match host implement the same request.
export async function manageMatch(lobby, body, authorize) {
  const { code, roomId, matchNo, playerId, phase, round, revision, op } = body;
  if (typeof code !== 'string' || typeof roomId !== 'string' || typeof playerId !== 'string'
      || !Number.isSafeInteger(matchNo) || matchNo < 1
      || (op !== undefined && (!op || typeof op !== 'object' || Array.isArray(op)
        || typeof phase !== 'string' || !Number.isSafeInteger(round) || !Number.isSafeInteger(revision)))
      || Object.keys(body).some(k => !['code', 'roomId', 'matchNo', 'playerId', 'phase', 'round', 'revision', 'op'].includes(k))) {
    return { error: 'INVALID_EDIT' };
  }
  const result = await inRoom(lobby, code, async (room) => {
    // Waiting for a hosted match's preceding operation can outlive sign-out.
    const actor = authorize();
    if (!actor) return { error: 'UNAUTHORIZED' };
    const match = room.match;
    if (roomIds.get(room) !== roomId || !match || room.matchCount !== matchNo) return { error: 'STALE_MATCH' };
    if (!room.activeHumans().some((s) => s.playerId === playerId)) return { error: 'NOT_FOUND' };
    const request = op !== undefined ? { actor, phase, round, revision, op } : { actor };
    const answer = await lobby.callMatch(room, 'adminMatch', playerId, request);
    if (room.disposed || room.match !== match || room.matchCount !== matchNo) return { error: 'STALE_MATCH' };
    return answer ?? { error: 'EDIT_FAILED' };
  });
  return result || { error: 'STALE_MATCH' };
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
