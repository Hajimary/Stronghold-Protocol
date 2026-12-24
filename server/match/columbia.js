// Columbia's permanent research ledger. Progress is earned from positive changes to permanent
// layers, never from the temporary combat display. Previews and private views are read-only.
import { COLUMBIA_BOND as BOND } from '../../shared/columbiaRoster.js';
import { APHRIS, columbiaAmmo } from '../../shared/columbiaAmmo.js';
import { PROJECT_CAPS, isProject } from '../../shared/columbiaProjects.js';
import { ERR } from '../../shared/constants.js';
import { OK, fail } from './player/common.js';

const MECHANIST = 'char_4230_mcnist';
const NASTI = 'char_4212_nasti';
const MOUNTAIN = 'char_264_f12yin';
const SCHWARZ = 'char_340_shwaz';
const TEXAS = 'char_1028_texas2';
const layersOf = ps => ps.layers[BOND] || 0;
const enabled = ps => ps.alive && ps.bonds[BOND]?.active;
const team = m => m.order.filter(p => p.alive);
const notifyTeam = m => { for (const player of team(m)) m.markPrivate(player); };

function deployed(ps) {
  const ops = [];
  for (const piece of ps.board.values()) {
    if (piece.kind === 'chess') ops.push(ps.gd.chess(piece.id));
  }
  return ops;
}

function rank(ops, id) {
  let r = 0;
  for (const op of ops) if (op?.charId === id) r = Math.max(r, op.isGolden ? 2 : 1);
  return r;
}

function multipliers(ps) {
  const ops = deployed(ps);
  const tank = 1 + rank(ops, MOUNTAIN) * 0.25;
  return { hp: tank, def: tank, sp: 1, atk: rank(ops, SCHWARZ) ? 1.2 : 1,
    aspd: rank(ops, APHRIS) ? 1.2 : 1, redeploy: rank(ops, TEXAS) ? 1.2 : 1 };
}

// Integer thirds of a percent keep the unfinished fraction on promotion. This avoids re-pricing
// all previously earned layers at the new rate. One same-name source, even across a 3:1 merge.
function updateSource(state, name, owned, progress) {
  if (!owned) { delete state[name]; return; }
  const prev = state[name];
  state[name] = (prev ?? 0) + (prev == null ? 0 : progress);
}

function bonus(state) {
  return { mechanist: Math.floor((state.mechanist || 0) / 300), nasti: Math.floor((state.nasti || 0) / 300) };
}

function budget(state) {
  const extra = bonus(state);
  return Math.floor(state.layers / 50) + extra.mechanist + extra.nasti;
}

export function syncColumbia(ps) {
  if (!ps.bonds[BOND] || ps.m.players?.get(ps.playerId) !== ps) return;
  if (!ps.alive) {
    // Reclaim investments into an eliminated seat as well as the seat's own grants.
    delete ps.columbia;
    for (const p of team(ps.m)) if (p.columbia) {
      p.columbia.spent = p.columbia.spent.filter(x => x.playerId !== ps.playerId);
    }
    notifyTeam(ps.m);
    return;
  }
  const layers = layersOf(ps);
  const state = ps.columbia ??= { layers, spent: [] };
  const gained = Math.max(0, layers - state.layers);
  state.layers = layers;
  let mech = 0, nasti = false;
  // Order does not matter. Avoid sorting the board on every shop and placement change.
  ps.someChess(piece => {
    const op = ps.gd.chess(piece.id);
    if (op?.charId === MECHANIST) mech = Math.max(mech, op.isGolden ? 2 : 1);
    if (op?.charId === NASTI) nasti = true;
    return nasti && mech === 2;
  });
  updateSource(state, 'mechanist', mech, gained * (mech === 2 ? 3 : 2));
  updateSource(state, 'nasti', nasti, gained * 3);
  // Removing the last copy first uses up unspent points, then unwinds newest investments.
  // Retain the exact order even across different projects and target seats.
  if (state.spent.length) {
    state.spent.length = Math.min(state.spent.length, budget(state));
    const rates = enabled(ps) ? multipliers(ps) : null;
    const key = JSON.stringify([state.spent.length, rates]);
    if (key !== state.key) notifyTeam(ps.m);
    state.key = key;
  }
}

function totals(m) {
  const levels = Object.create(null);
  const effective = Object.create(null);
  for (const p of team(m)) {
    if (!p.columbia?.spent.length) continue;
    const rates = enabled(p) && multipliers(p);
    for (const { playerId: id, project: k } of p.columbia.spent) {
      const row = levels[id] ??= {};
      row[k] = (row[k] || 0) + 1;
      if (!rates) continue;
      const grant = effective[id] ??= {};
      grant[k] = Math.round(((grant[k] || 0) + rates[k]) * 100) / 100;
    }
  }
  return { levels, effective };
}

export function engineer(ps, { playerId, project, delta }) {
  const gate = ps._gate();
  if (gate) return gate;
  const state = ps.columbia;
  if (!state || !isProject(project) || !ps.m.players.get(playerId)?.alive || (delta !== 1 && delta !== -1)) return fail(ERR.BAD_TARGET);
  if (delta === 1) {
    if (!enabled(ps) || state.spent.length >= budget(state)) return fail(ERR.BAD_TARGET);
    if ((totals(ps.m).levels[playerId]?.[project] || 0) >= PROJECT_CAPS[project]) return fail(ERR.MAX_LEVEL);
    state.spent.push({ playerId, project });
  } else {
    const i = state.spent.findLastIndex(x => x.playerId === playerId && x.project === project);
    if (i < 0) return fail(ERR.BAD_TARGET);
    state.spent.splice(i, 1);
  }
  notifyTeam(ps.m);
  return OK;
}

export function columbiaView(ps) {
  const state = ps.columbia;
  if (!state) return null;
  const allocations = Object.create(null);
  for (const { playerId: id, project: k } of state.spent) {
    const row = allocations[id] ??= {};
    row[k] = (row[k] || 0) + 1;
  }
  return { active: enabled(ps), points: budget(state), spent: state.spent.length, allocations,
    layers: state.layers, bonus: bonus(state), caps: PROJECT_CAPS, ...totals(ps.m) };
}

export function ammoProfile(ps, reached = false) {
  const b = (reached ? ps.bondsView() : ps.bonds)[BOND];
  if (b?.tier < 2 || !b?.active) return null;
  return columbiaAmmo(b.layers, deployed(ps));
}

export function columbiaInput(ps, reached) {
  if (!ps.gd.bond(BOND)) return null;
  const engineering = totals(ps.m).effective[ps.playerId];
  const profile = ammoProfile(ps, reached);
  return engineering || profile ? { engineering, profile } : null;
}

// Live aim cannot be reproduced by a client-run field. Switch at a phase boundary, never in
// the middle of a wave (including when a team first crosses 100 layers just before 联防).
export function useColumbiaServer(m, reached = false) {
  if (m.clientCombat && m.order.some(p => p.alive && !p.isBot && ammoProfile(p, reached)?.capacity > 0)) {
    m.clientCombat = false;
  }
}
