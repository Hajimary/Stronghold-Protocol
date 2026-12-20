// A moderator subscribes to a single live match on an authenticated lobby socket.
// Never a room member: no roster entry, peer link, matchmaking, handover, seat
// grace period or replay. The match's ordinary spectator supplies the read-only
// board and the display replica (including the existing funds redaction).
import { ERR } from '../shared/constants.js';
import { sendSession } from './net.js';
import { resetStateDelta } from './stateTransport.js';

const VIEWS = new Set(['m.public', 'm.field', 'm.emote', 'm.ticker', 'm.result', 'b.start', 'b.end', 'b.pool', 'b.snap', 'b.ev']);
const OK = Object.freeze({ ok: true });
const denied = Object.freeze({ error: ERR.SPECTATOR });

export class AdminObservers {
  constructor(lobby) {
    this.lobby = lobby;
    this.bySession = new WeakMap();
    this.byRoom = new WeakMap();
  }

  has(session) { return this.bySession.has(session); }

  open(room, session, allowed) {
    const { playerId } = session;
    if (session.roomCode || this.has(session) || room.seatOf(playerId) || room.spectatorOf(playerId)) {
      return { error: 'WRONG_PHASE' };
    }
    if (typeof room.match?.addSpectator !== 'function') return { error: 'STALE_MATCH' };
    const sub = { room, session, allowed, match: room.match, matchNo: room.matchCount };
    if (!this.byRoom.has(room)) this.byRoom.set(room, new Map());
    this.byRoom.get(room).set(playerId, sub);
    this.bySession.set(session, sub);
    // No session.roomCode transition here. A previous view's delta chain must
    // not be carried into a different match, including one with the same code.
    resetStateDelta(session.ws);
    this.audit(sub, 'start');
    this.resend(sub);
    return OK;
  }

  audit({ room, session, matchNo }, event) {
    this.lobby.log.info?.(`[admin-observe ${room.code}] ${JSON.stringify({ actor: session.name, matchNo, event })}`);
  }

  // Check on delivery as well as on requests. An expired or replaced login may
  // otherwise keep receiving data without sending a single further command.
  valid(sub) {
    const { session, room } = sub;
    if (this.bySession.get(session) !== sub) return false;
    if (sub.allowed() && !session.roomCode && !room.disposed && room.match === sub.match) return true;
    this.stop(session, 'expired');
    return false;
  }

  stop(session, event) {
    const sub = this.bySession.get(session);
    if (!sub) return;
    const { room, match } = sub;
    this.bySession.delete(session);
    this.byRoom.get(room).delete(session.playerId);
    this.lobby.clearResync(session.playerId);
    if (room.match === match) this.lobby.callMatch(room, 'removeSpectator', session.playerId);
    this.audit(sub, event);
  }

  end(room) {
    const observers = this.byRoom.get(room);
    if (!observers) return;
    for (const sub of observers.values()) {
      this.stop(sub.session, 'ended');
      if (sub.allowed()) sendSession(sub.session, { t: 'room.closed', reason: 'ended' });
    }
    this.byRoom.delete(room);
  }

  sendState(sub) {
    const state = sub.room.toState(this.lobby.now());
    delete state.aiTakeoverEnabled;
    delete state.aiTakeoverVotes;
    sendSession(sub.session, { ...state, adminObserverId: sub.session.playerId });
  }

  updateRoom(room) {
    for (const sub of this.byRoom.get(room)?.values() ?? []) if (this.valid(sub)) this.sendState(sub);
  }

  resend(sub) {
    if (!this.valid(sub)) return;
    sub.session.resyncAt = this.lobby.now();
    this.sendState(sub);
    this.lobby.callMatch(sub.room, 'addSpectator', sub.session.playerId);
  }

  resync(session) {
    const sub = this.bySession.get(session);
    if (sub) this.lobby.queueEvent(sub.room, () => this.resend(sub));
  }

  // Only the actual Match's spectator frames are eligible. Never forward a
  // private player view, a rehearsal job or an authoritative battle.
  deliver(sub, match, msg, encoded) {
    if (sub.match !== match || !this.valid(sub) || !VIEWS.has(msg.t)) return false;
    if (msg.t === 'b.start' && (msg.authoritative || !msg.watch)) return false;
    return sendSession(sub.session, msg, encoded);
  }

  unicast(room, match, playerId, msg, encoded) {
    const sub = this.byRoom.get(room)?.get(playerId);
    return sub ? this.deliver(sub, match, msg, encoded) : null;
  }

  broadcast(room, match, msg, encoded) {
    const observers = this.byRoom.get(room);
    if (observers) for (const sub of observers.values()) this.deliver(sub, match, msg, encoded);
  }

  handle(session, msg) {
    const sub = this.bySession.get(session);
    if (!sub || !this.valid(sub)) return denied;
    switch (msg.t) {
      case 'room.leave':
      case 'g.leave':
        this.stop(session, 'leave');
        return OK;
      case 'state.resync':
        this.lobby.resync(session, true);
        return OK;
      case 'room.contentReady': // Content is for this viewer alone. No seat to update.
        return OK;
      case 'g.watch':
        return this.lobby.serial(sub.room, () => this.valid(sub)
          ? this.lobby.forwardMatch(sub.room, session.playerId, msg, { reconcile: false }) : denied);
      default:
        return denied;
    }
  }
}
