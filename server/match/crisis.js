// 危机降临. Only seated defenders have a PlayerState. The commander watches via the field
// transport, with a separate authenticated command surface. No additional simulation authority.
import { ERR, MAX_SEATS, PHASE } from '../../shared/constants.js';
import { createRng, deriveSeed } from '../sim/rng.js';
import { OK, fail } from './match/common.js';
import { editCrisisWave, crisisWaveView, finalizeCrisisWave, restoreCrisisWave } from './crisisWave.js';

const BAN_SECONDS = 20;
const PER_KIND = 5;
const BAN_TURNS = 4 * PER_KIND;
const sides = { defense: ['bosses', 'types'], attack: ['core', 'addon'] };
const banSide = c => c.turn % 2 ? 'defense' : 'attack';

export function initCrisis(m, seat, matchNo = 1) {
  if (!seat) return;
  const { gd } = m;
  if (m.mode !== 'coop' || m.modeId !== 'mode_multi_abyss' || gd.config.season !== 'act3autochess'
      || !seat.playerId || seat.isBot || m.players.has(seat.playerId)
      || !m.order.length || m.order.length > MAX_SEATS
      || m.order.some((p, i) => !Number.isInteger(p.seat) || p.seat < 0 || p.seat >= MAX_SEATS
        || (i > 0 && p.seat === m.order[i - 1].seat))) {
    throw new RangeError('Invalid crisis room');
  }
  const bonds = gd.bondIds.filter(b => gd.bond(b)?.weight > 0 && !gd.modeInactiveBonds.has(b));
  const options = {
    core: bonds.filter(id => gd.bond(id).isCore),
    addon: bonds.filter(id => !gd.bond(id).isCore),
    bosses: gd.bossWeights().map(([id]) => id).filter(id => !gd.boss(id).hidden),
    types: Object.keys(gd.factions.types),
  };
  if (Object.values(options).some(ids => ids.length <= PER_KIND)) throw new RangeError('Incomplete crisis roster');
  // Per-match copies only. The official mode and its frozen round definitions remain untouched.
  const rounds = Object.fromEntries(Object.entries(gd.mode.rounds).map(([r, cfg]) =>
    [r, { ...cfg, prepTime: 80, combatTimeLimit: 120, levelMaxPlayTime: 120 }]));
  gd.mode = { ...gd.mode, rounds, hiddenRound: null };
  m.clientCombat = false;
  m.loneHuman = false;
  m._spectator(seat.playerId);
  m.crisis = {
    id: `crisis-${m.roomCode}-${matchNo}`, playerId: seat.playerId, name: seat.name, connected: seat.connected !== false,
    balance: seat.balance,
    step: 'ban', turn: 1, options, votes: new Map(), history: [],
    bans: { core: [], addon: [], bosses: [], types: [] }, allowedTypes: [], ready: false,
  };
  m.hiddenBossId = m.bossId = null;
  m.factions = [];
  m.bondChoice = null;
  m._rebuildDraftPool([]);
}

export function openBans(m) {
  m.phase = PHASE.INFO_CHECK;
  openTurn(m);
}

const humanGuard = ps => !ps.left && !ps.isBot;

// A new hand also removes the previous ballot from the defenders' private delta bases.
function markBan(m) {
  m.markPublic();
  for (const ps of m.order) if (humanGuard(ps) && ps.connected) m.markPrivate(ps);
}

function voters(m) {
  const c = m.crisis;
  if (banSide(c) === 'attack') return c.connected ? [c.playerId] : [];
  return m.order.filter(ps => humanGuard(ps) && ps.connected).map(ps => ps.playerId);
}

function choices(c) {
  return sides[banSide(c)].flatMap(kind => c.bans[kind].length >= PER_KIND ? []
    : c.options[kind].filter(id => !c.bans[kind].includes(id)).map(id => ({ kind, id })));
}

function openTurn(m) {
  const c = m.crisis;
  const turn = c.turn;
  // All AI defenders act immediately. A missing human can still reconnect within the clock.
  if (banSide(c) === 'defense' && !m.order.some(humanGuard)) return finishTurn(m, turn);
  m.setDeadline(BAN_SECONDS, () => finishTurn(m, turn));
  markBan(m);
}

// Count across both open categories. Candidate order is independent of message arrival,
// and resolving ties or an empty ballot consumes none of the draft, wave or shop streams.
function finishTurn(m, turn) {
  const c = m.crisis;
  if (c.step !== 'ban' || turn !== c.turn || m.ended) return;
  const votes = [...c.votes.values()];
  const available = choices(c);
  const score = ({ kind, id }) => votes.filter(v => v.kind === kind && v.id === id).length;
  const high = Math.max(...available.map(score));
  const pick = createRng(deriveSeed(m.seed, 'crisis:ban:' + turn)).pick(available.filter(p => score(p) === high));
  // Older public snapshots (including state-delta bases) must keep their original arrays.
  c.history = [...c.history, pick];
  c.bans = { ...c.bans, [pick.kind]: [...c.bans[pick.kind], pick.id] };
  c.votes.clear();
  if (turn < BAN_TURNS) {
    c.turn++;
    return openTurn(m);
  }
  c.allowedTypes = c.options.types.filter(id => !c.bans.types.includes(id));
  c.bosses = c.options.bosses.filter(id => !c.bans.bosses.includes(id));
  m.factions = [...c.allowedTypes];
  const off = [...c.bans.core, ...c.bans.addon].sort();
  m._rebuildDraftPool(off);
  for (const p of m.order) p.recompute();
  c.step = 'play';
  m.setupRevision++;
  m.enterInfoCheck();
}

// [ASSUMED] Preserve a cast ballot across socket loss. Permanent departures abstain.
// Remaining online voters need not wait for a disconnected teammate to acknowledge.
export function guardLeftBan(m, ps) {
  const c = m.crisis;
  if (c?.step !== 'ban' || m.phase !== PHASE.INFO_CHECK || m.ended || banSide(c) !== 'defense') return;
  if (ps.left && c.votes.delete(ps.playerId)) markBan(m);
  if ((!m.order.some(humanGuard) || c.votes.size) && voters(m).every(id => c.votes.has(id))) {
    finishTurn(m, c.turn);
  }
}

// The selected leader determines the map, its routes and escort budget. Pause before
// planning that round and keep all 80 seconds of prep available after the decision.
export function openCrisisLeader(m, resume) {
  const c = m.crisis;
  c.step = 'leader';
  c.ready = false;
  c.resume = resume;
  m.phase = PHASE.ROUND_START;
  m.setDeadline(25, () => chooseLeader(m, c.bosses[0]));
  m.markPublic();
}

function chooseLeader(m, bossId) {
  if (m.ended || m.crisis.step !== 'leader') return fail(ERR.WRONG_PHASE);
  if (!m.crisis.bosses.includes(bossId)) return fail(ERR.BAD_TARGET);
  m.bossId = bossId;
  m.crisis.step = 'play';
  const resume = m.crisis.resume;
  m.crisis.resume = null;
  resume();
  return OK;
}

export function publicCrisis(m) {
  const c = m.crisis;
  const eligible = c.step === 'ban' ? voters(m) : null;
  return {
    id: c.id, playerId: c.playerId, name: c.name, connected: c.connected, step: c.step, ready: c.ready,
    ...(eligible ? { turn: c.turn, side: banSide(c), options: c.options, voters: eligible,
      submitted: eligible.filter(id => c.votes.has(id)) } : {}),
    ...(c.step === 'ban' || m.phase === PHASE.INFO_CHECK ? { history: c.history } : {}),
    ...(c.step === 'leader' ? { bosses: c.bosses } : {}), bans: c.bans,
  };
}

// Only the current hand's confirmed ballots. Keep dropped guards' votes here just as
// finishTurn does, even while they are absent from the public list of online voters.
export function privateCrisisBallot(m, ps) {
  const c = m.crisis;
  if (c?.step !== 'ban' || banSide(c) !== 'defense' || m.phase !== PHASE.INFO_CHECK || m.ended
      || m.players.get(ps.playerId) !== ps || !humanGuard(ps) || !ps.connected) return null;
  return { id: c.id, turn: c.turn,
    votes: Array.from(c.votes, ([playerId, { kind, id }]) => ({ playerId, kind, id })) };
}

// Never broadcast the shopping list, available wallet or drafts to every watcher.
export function sendCommander(m) {
  const c = m.crisis;
  if (!c?.connected || m.ended || m.phase !== PHASE.PREP) return;
  m.sendTo(c.playerId, { t: 'm.crisis', id: c.id, ...crisisWaveView(m) });
}

function ballot(m, id, op) {
  const c = m.crisis;
  if (c.step !== 'ban' || m.phase !== PHASE.INFO_CHECK || op.turn !== c.turn || c.votes.has(id)) return fail(ERR.WRONG_PHASE);
  const eligible = voters(m);
  if (!eligible.includes(id)) return fail(ERR.WRONG_PHASE);
  const pick = choices(c).find(p => p.kind === op.kind && p.id === op.id);
  if (!pick) return fail(ERR.BAD_TARGET);
  c.votes.set(id, pick);
  if (eligible.every(pid => c.votes.has(pid))) finishTurn(m, c.turn);
  else markBan(m);
  return OK;
}

export function crisisIntent(m, id, op) {
  const c = m.crisis;
  if (!c || m.ended || m.disposed || !op || op.matchId !== c.id) return fail(ERR.WRONG_PHASE);
  if (op.action === 'ban') {
    if (id === c.playerId ? !c.connected : !m.players.get(id)?.connected) return fail(ERR.NOT_IN_ROOM);
    return ballot(m, id, op);
  }
  if (id !== c.playerId || !c.connected) return fail(ERR.BAD_TARGET);
  if (op.action === 'leader') return chooseLeader(m, op.bossId);
  if (m.phase !== PHASE.PREP || op.round !== m.round || c.step !== 'play') return fail(ERR.WRONG_PHASE);
  if (op.action === 'ready') {
    if (typeof op.ready !== 'boolean') return fail(ERR.BAD_MSG);
    if (op.ready === c.ready) return OK;
    if (op.ready) finalizeCrisisWave(m);
    else restoreCrisisWave(m);
    c.ready = op.ready;
    m.maybeEndPrep();
  } else {
    if (c.ready) return fail(ERR.WRONG_PHASE);
    const res = editCrisisWave(m, op);
    if (!res?.ok) return res || fail(ERR.BAD_TARGET);
  }
  for (const p of m.alivePlayers()) m.markPrivate(p);
  m.markPublic();
  sendCommander(m);
  return OK;
}
