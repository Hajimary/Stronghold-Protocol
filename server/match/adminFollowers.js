// Private to a human seat in this Match. During the shared draft, the upcoming PREP
// and the following round can both have a plan. Neither belongs in player snapshots.
import { PHASE } from '../../shared/constants.js';
import { commandDraftPool, paramsOf } from './commandDraftPool.js';
import { OK, fail } from './match/common.js';

const plans = new WeakMap();

export function canEditFollowers(ps) {
  const { m, gd } = ps;
  if (m.disposed || m.ended || m.emergencyFrozen || m.phase === PHASE.RESULT || !ps.alive || ps.isBot || ps.left) return false;
  const band = gd.band(ps.bandId);
  if (!band?.skills?.length || !band.buffs?.some(b =>
    b.key === 'gain_band_skill_from_pool_in_prep' && paramsOf(b).choice_event === 'skill_change_2')) return false;
  const round = m.round + 1;
  return round <= (m.hiddenBossId && gd.hiddenRound ? gd.hiddenRound : gd.bossRound) && !!gd.roundCfg(round);
}

function preview(ps) {
  return commandDraftPool(ps, { round: ps.m.round + 1, phase: PHASE.PREP });
}

export function inspectFollowers(ps) {
  if (!canEditFollowers(ps)) return null;
  const round = ps.m.round + 1;
  const pool = preview(ps);
  const saved = plans.get(ps)?.get(round) ?? [null, null];
  const slots = saved.map(id => pool.has(id) ? id : null);
  const candidates = Array.from(pool, ([id, row]) => {
    const band = ps.gd.band(id);
    return { id, bandId: id, name: band.name, effectId: row.effectId, type: row.type, cost: row.cost,
      desc: row.desc, descRaw: row.descRaw, bandDescRaw: band.descRaw };
  });
  return { round, slots, candidates };
}

export function editFollowers(ps, op) {
  if (!canEditFollowers(ps)) return fail('WRONG_PHASE');
  if (op?.kind !== 'followers' || op.round !== ps.m.round + 1 || !Array.isArray(op.slots) || op.slots.length !== 2
      || Object.keys(op).some(k => !['kind', 'round', 'slots'].includes(k))) return fail('INVALID_EDIT');
  const { round, slots } = op;
  const pool = preview(ps);
  const used = new Set();
  for (const id of slots) {
    if (id === null) continue;
    const row = pool.get(id);
    if (!row || used.has(row.effectId)) return fail('INVALID_EDIT');
    used.add(row.effectId);
  }
  if (!used.size) plans.get(ps)?.delete(round);
  else {
    if (!plans.has(ps)) plans.set(ps, new Map());
    plans.get(ps).set(round, slots.slice());
  }
  return OK;
}

// Modify only the opening strategy's freshly dealt pair. Keep the original shuffle
// and the chosen chain's actual, newly unlocked row. An ineligible slot stays random.
export function applyFollowerPlan(ps, draft) {
  const pending = plans.get(ps);
  const slots = pending?.get(ps.m.round);
  if (!slots || draft.choiceId !== 'skill_change_2') return;
  pending.delete(ps.m.round);
  const pool = commandDraftPool(ps);
  const { cards } = draft;
  for (const [i, id] of slots.entries()) {
    const row = pool.get(id);
    if (!row || i >= cards.length) continue;
    // If the random slot drew the fixed card, give it the displaced card instead.
    const other = cards.indexOf(row.effectId);
    if (other >= 0) cards[other] = cards[i];
    cards[i] = row.effectId;
  }
}
