// Whole-party matchmaking lives in the lobby process. A team keeps its room until it
// fits an older one. The queue contains Room objects, never reusable alliance codes.
import { ERR, hasCrisisTeams } from '../shared/constants.js';

const VOTE_MS = 15_000;
const OK = Object.freeze({ ok: true });
const fail = error => ({ error });

export function searchState(room) {
  const { since, vote } = room.matchmaking;
  return { since, vote: vote ? { by: vote.by, until: vote.until, yes: [...vote.yes] } : null };
}

function clearVote(room) {
  if (!room.matchmaking?.vote) return;
  clearTimeout(room.matchmaking.vote.timer);
  room.matchmaking.vote = null;
}

/** Called before publishing a changed roster, a disconnect, a start, or a room disposal. */
export function cancelSearch(lobby, room) {
  clearVote(room);
  lobby.matchmakingQueue.delete(room);
  room.matchmaking = null;
}

// Re-check membership immediately before a transfer or start. Never transfer a
// disconnected session, a page still loading its content, or two seats of one account.
function eligibility(lobby, room, accounts = new Set()) {
  if (room.disposed || lobby.rooms.get(room.code) !== room) return ERR.NOT_IN_ROOM;
  if (room.match) return ERR.ROOM_STARTED;
  if (room.versionVote) return ERR.VERSION_VOTE;
  if (room.queue.pending) return ERR.WRONG_PHASE;
  const c = room.content;
  if (room.mode !== 'coop' || room.test || room.modded || c?.plugins?.length || c?.vs || c?.trusted
    || c?.rules || c?.modeId || room.spectators.length || !room.seatOf(room.hostId)) return ERR.BAD_TARGET;
  for (const seat of room.seats) {
    if (!seat) continue;
    if (seat.isBot || seat.left) return ERR.BAD_TARGET;
    const session = lobby.registry.byId(seat.playerId);
    if (!seat.connected || !session?.connected || session.roomCode !== room.code) return ERR.NOT_READY;
    if (room.needsContent && seat.content !== 'ready') return ERR.CONTENT_NOT_READY;
    if (session.accountId != null) {
      if (accounts.has(session.accountId)) return ERR.BAD_TARGET;
      accounts.add(session.accountId);
    }
  }
  return null;
}

function sameRules(a, b) {
  return a.version === b.version && a.difficulty === b.difficulty && a.modeId === b.modeId
    && a.content?.cs === b.content?.cs && a.aiPicksLast === b.aiPicksLast
    && a.aiTakeoverEnabled === b.aiTakeoverEnabled;
}

// The normal start path retains the host's rate limit, version host, match number,
// replay and lifecycle checks. Only this start substitutes consent for manual readiness.
function start(lobby, room) {
  cancelSearch(lobby, room);
  const seats = room.activeHumans();
  const ready = seats.map(s => s.ready);
  for (const seat of seats) seat.ready = true;
  const result = lobby.start(lobby.registry.byId(room.hostId), true);
  if (result.error) {
    // A full room that cannot start must be able to retry, leave, or change settings.
    seats.forEach((s, i) => { s.ready = ready[i]; });
    lobby.broadcastState(room);
  }
  return result;
}

/** Move all seats in one synchronous turn, retaining checked settings and content reports.
 * No leave/join broadcasts or room.closed between the old and the new room.state. */
function merge(lobby, target, source) {
  clearVote(target);
  cancelSearch(lobby, source);
  target.lastMatchVoteUntil = Math.max(target.lastMatchVoteUntil, source.lastMatchVoteUntil);
  for (const seat of source.activeHumans()) {
    source.seats[seat.seat] = null;
    seat.seat = target.freeSeat();
    target.seats[seat.seat] = seat;
    lobby.registry.byId(seat.playerId).roomCode = target.code;
  }
  // A ready flag from before a team change is not agreement to a later manual start.
  for (const seat of target.activeHumans()) seat.ready = false;
  lobby.disposeRoom(source, 'empty');
}

function findTeam(lobby, room) {
  const accounts = new Set();
  const error = eligibility(lobby, room, accounts);
  if (error) {
    if (room.matchmaking) {
      cancelSearch(lobby, room);
      lobby.broadcastState(room);
    }
    return fail(error);
  }
  if (!room.matchmaking) {
    lobby.dropReplay(room, room.hostId);
    room.matchmaking = { since: lobby.now(), vote: null };
    lobby.matchmakingQueue.add(room);
  }
  const free = room.seats.length - room.activeHumans().length;
  if (!free) return start(lobby, room);
  // Usually this room joined last. After a departure it can be the older
  // compatible room, in which case its code, host and queue position survive.
  let older = false;
  for (const other of lobby.matchmakingQueue) {
    if (other === room) { older = true; continue; }
    if (!sameRules(room, other) || other.activeHumans().length > free
      || eligibility(lobby, other, new Set(accounts))) continue;
    const target = older ? room : other;
    merge(lobby, target, older ? other : room);
    if (target.freeSeat() < 0) return start(lobby, target);
    lobby.broadcastState(target);
    return OK;
  }
  lobby.broadcastState(room);
  return OK;
}

export function searchAfterLeave(lobby, room) {
  clearVote(room);
  return findTeam(lobby, room);
}

export function setSearch(lobby, session, { enabled }) {
  const room = lobby.roomOf(session);
  if (!room) return fail(ERR.NOT_IN_ROOM);
  if (room.spectatorOf(session.playerId)) return fail(ERR.SPECTATOR);
  if (room.hostId !== session.playerId) return fail(ERR.NOT_HOST);
  if (room.match) return fail(ERR.ROOM_STARTED);
  if (typeof enabled !== 'boolean') return fail(ERR.BAD_MSG);
  if (!!room.matchmaking === enabled) return OK;
  if (!enabled) {
    cancelSearch(lobby, room);
    lobby.broadcastState(room);
    return OK;
  }
  return findTeam(lobby, room);
}

export function voteToStart(lobby, session, { agree, until }) {
  const room = lobby.roomOf(session);
  if (!room) return fail(ERR.NOT_IN_ROOM);
  const id = session.playerId;
  if (room.spectatorOf(id)) return fail(ERR.SPECTATOR);
  if (room.match) return fail(ERR.ROOM_STARTED);
  if (!room.matchmaking) return fail(ERR.WRONG_PHASE);
  if (typeof agree !== 'boolean') return fail(ERR.BAD_MSG);
  const error = eligibility(lobby, room);
  if (error) return fail(error);
  // A lone commander can keep searching, but cannot vote an empty defending side into a match.
  if (room.difficulty === 'CRISIS' && !hasCrisisTeams(room.seats)) return fail(ERR.NOT_READY);
  const now = lobby.now();
  let vote = room.matchmaking.vote;
  if (vote && now >= vote.until) {
    clearVote(room);
    lobby.broadcastState(room);
    vote = null;
  }
  if (vote) {
    if (until === undefined && agree && id === vote.by) return OK;
    if (until !== vote.until) return fail(ERR.BAD_TARGET);
    if (agree && vote.yes.has(id)) return OK;
  } else {
    if (until !== undefined || !agree) return fail(ERR.BAD_TARGET);
    // The deadline doubles as the vote ID. A merge or an immediate retry in the
    // same millisecond must not let an old answer approve the next roster.
    room.lastMatchVoteUntil = Math.max(now + VOTE_MS, room.lastMatchVoteUntil + 1);
    vote = { by: id, until: room.lastMatchVoteUntil, yes: new Set(), timer: null };
    room.matchmaking.vote = vote;
    vote.timer = setTimeout(() => {
      if (room.matchmaking?.vote !== vote) return;
      clearVote(room);
      lobby.broadcastState(room);
    }, vote.until - now);
    vote.timer.unref?.();
  }
  lobby.dropReplay(room, id);
  if (!agree) clearVote(room);
  else {
    vote.yes.add(id);
    if (room.activeHumans().every(s => vote.yes.has(s.playerId))) return start(lobby, room);
  }
  lobby.broadcastState(room);
  return OK;
}
