// Ephemeral 危机降临 audio. A room may run several matches on the same sockets, and a
// session may move to a new socket mid-match. Subscriptions belong to just one of each.
import { MAX_SEATS, PHASE } from '../shared/constants.js';
import { VOICE_BUFFER_BYTES } from '../shared/teamVoice.js';
import { sendRaw } from './net.js';

/** Only the match's public view supplies the active id, including in a version host. */
export function syncTeamVoice(ctx, view) {
  const id = view.crisis?.id;
  if (!id || view.phase === PHASE.RESULT) ctx.voice = null;
  else if (ctx.voice?.id !== id) ctx.voice = { id, listeners: new WeakMap() };
}

// P5 is the commander even if the host migrated. Empty seats and AI are allowed at
// any of P1–P4. A knocked-out human still occupies a guard seat until they leave.
function guard(lobby, room, seat) {
  if (!seat || seat.seat >= MAX_SEATS || seat.isBot || seat.left || !seat.connected) return null;
  const s = lobby.registry.byId(seat.playerId);
  if (!s?.connected || s.roomCode !== room.code || s.ws?.readyState !== 1 || lobby.adminObservers.has(s)) return null;
  return s;
}

/** Never enter a worker, public broadcast, observer feed, or replay. Stale frames are silently dropped. */
export function relayTeamVoice(lobby, session, msg) {
  const room = lobby.rooms.get(session.roomCode);
  if (!room || room.disposed || room.mode !== 'coop' || room.difficulty !== 'CRISIS') return;
  const ctx = room.matchCtx;
  if (!room.match || !ctx?.live || ctx.ended || ctx.match !== room.match || ctx.voice?.id !== msg.matchId) return;
  if (guard(lobby, room, room.seatOf(session.playerId)) !== session) return;

  const { listeners } = ctx.voice;
  if (msg.t === 'voice.listen') {
    if (msg.enabled) listeners.set(session.ws, session.playerId);
    else listeners.delete(session.ws);
    return;
  }
  if (listeners.get(session.ws) !== session.playerId) return;
  const data = JSON.stringify({ t: 'voice.frame', matchId: ctx.voice.id, from: session.playerId, audio: msg.audio });
  for (let i = 0; i < MAX_SEATS; i++) {
    const peer = guard(lobby, room, room.seats[i]);
    if (!peer || peer === session || listeners.get(peer.ws) !== peer.playerId) continue;
    if (peer.ws.bufferedAmount < VOICE_BUFFER_BYTES) sendRaw(peer.ws, data, { droppable: true });
  }
}
