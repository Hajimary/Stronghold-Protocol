// 危机降临. Only the four defenders have a PlayerState. The commander watches via the field
// transport, with a separate authenticated command surface. No additional simulation authority.
import { ERR, PHASE } from '../../shared/constants.js';
import { createRng, deriveSeed } from '../sim/rng.js';
import { OK, fail } from './match/common.js';
import { editCrisisWave, crisisWaveView, finalizeCrisisWave, restoreCrisisWave } from './crisisWave.js';

export function initCrisis(m, seat, matchNo = 1) {
  if (!seat) return;
  const { gd } = m;
  if (m.mode !== 'coop' || m.modeId !== 'mode_multi_abyss' || gd.config.season !== 'act3autochess'
      || !seat.playerId || seat.isBot || m.players.has(seat.playerId) || m.order.length !== 4) {
    throw new RangeError('Invalid crisis room');
  }
  const bonds = gd.bondIds.filter(b => gd.bond(b)?.weight > 0 && !gd.modeInactiveBonds.has(b));
  const options = {
    core: bonds.filter(id => gd.bond(id).isCore),
    addon: bonds.filter(id => !gd.bond(id).isCore),
    bosses: gd.bossWeights().map(([id]) => id).filter(id => !gd.boss(id).hidden),
    types: Object.keys(gd.factions.types),
  };
  if (Object.values(options).some(ids => ids.length <= 5)) throw new RangeError('Incomplete crisis roster');
  // Per-match copies only. The official mode and its frozen round definitions remain untouched.
  const rounds = Object.fromEntries(Object.entries(gd.mode.rounds).map(([r, cfg]) =>
    [r, { ...cfg, prepTime: 80, combatTimeLimit: 120, levelMaxPlayTime: 120 }]));
  gd.mode = { ...gd.mode, rounds, hiddenRound: null };
  m.clientCombat = false;
  m.loneHuman = false;
  m._spectator(seat.playerId);
  m.crisis = {
    id: `crisis-${m.roomCode}-${matchNo}`, playerId: seat.playerId, name: seat.name, connected: seat.connected !== false,
    step: 'ban', options, votes: new Map(), bans: null, allowedTypes: [], ready: false,
  };
  m.hiddenBossId = m.bossId = null;
  m.factions = [];
  m.bondChoice = null;
  m._rebuildDraftPool([]);
}

export function openBans(m) {
  m.phase = PHASE.INFO_CHECK;
  m.setDeadline(60, () => resolveBans(m));
  m.markPublic();
  for (const ps of m.order) m.markPrivate(ps);
}

const voters = m => m.order.filter(ps => !ps.left && !ps.isBot).map(ps => ps.playerId);

// Uncast defender ballots abstain. Ties (and missing votes) are broken with a separate seeded
// stream so connection order never changes future shop, combat or draft draws.
function ranked(m, kind, ballots) {
  const ids = [...m.crisis.options[kind]];
  createRng(deriveSeed(m.seed, 'crisis:' + kind)).shuffle(ids);
  const n = id => ballots.filter(v => v[kind].includes(id)).length;
  return ids.sort((a, b) => n(b) - n(a)).slice(0, 5);
}

function resolveBans(m) {
  const c = m.crisis;
  if (c.step !== 'ban' || m.ended) return;
  const attack = c.votes.get(c.playerId);
  const defense = voters(m).map(id => c.votes.get(id)).filter(Boolean);
  c.bans = {
    core: attack?.core ?? ranked(m, 'core', []), addon: attack?.addon ?? ranked(m, 'addon', []),
    bosses: ranked(m, 'bosses', defense), types: ranked(m, 'types', defense),
  };
  c.votes.clear();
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
  return {
    id: c.id, playerId: c.playerId, name: c.name, connected: c.connected, step: c.step, ready: c.ready,
    ...(c.step === 'ban' ? { options: c.options, submitted: [...c.votes.keys()], voters: voters(m) } : {}),
    ...(c.step === 'leader' ? { bosses: c.bosses } : {}), bans: c.bans,
  };
}

// Never broadcast the shopping list, available wallet or drafts to every watcher.
export function sendCommander(m) {
  const c = m.crisis;
  if (!c?.connected || m.ended || m.phase !== PHASE.PREP) return;
  m.sendTo(c.playerId, { t: 'm.crisis', id: c.id, ...crisisWaveView(m) });
}

function ballot(m, id, op) {
  const c = m.crisis;
  if (c.step !== 'ban' || c.votes.has(id)) return fail(ERR.WRONG_PHASE);
  const attack = id === c.playerId;
  if (!attack && !voters(m).includes(id)) return fail(ERR.NOT_IN_ROOM);
  const vote = {};
  for (const k of attack ? ['core', 'addon'] : ['bosses', 'types']) {
    const picks = op[k];
    if (!Array.isArray(picks) || picks.length !== 5 || new Set(picks).size !== 5
        || !picks.every(key => c.options[k].includes(key))) return fail(ERR.BAD_TARGET);
    vote[k] = picks.slice();
  }
  c.votes.set(id, vote);
  m.markPublic();
  if ([...voters(m), c.playerId].every(pid => c.votes.has(pid))) resolveBans(m);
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
