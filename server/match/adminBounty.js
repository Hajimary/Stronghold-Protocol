// Public bounty choices are shared by the match. Never edit a picked contract or the season catalogue.
import { PHASE } from '../../shared/constants.js';
import { bountyCard, bountyBattles, bountyDraftPool } from './choices.js';
import { OK, fail } from './match/common.js';

const plans = new WeakMap();
const poolFor = (m, round) => bountyDraftPool(m.gd, round, c => m.bountyAvailable(c));

function target(m, round) {
  if (m.emergencyFrozen || !m.gd.spRounds().includes(round) || round < m.round) return null;
  const live = round === m.round && m.phase === PHASE.SP_DRAFT && m.sp?.family === 'bounty';
  if (round === m.round && !live && m.phase !== PHASE.ROUND_START) return null;
  const { kind, eligible, size, possible } = poolFor(m, round);
  if (!possible || !eligible.length) return null;
  const byId = new Map(eligible.map(c => [c.effectId, c]));
  const saved = plans.get(m)?.get(round);
  const slots = live ? m.sp.cards.map(c => c.id)
    : Array.from({ length: Math.min(size, byId.size) }, (_, i) => byId.has(saved?.[i]) ? saved[i] : null);
  return { round, pool: kind, live, slots, byId };
}

export function inspectBounties(m) {
  const choices = [];
  for (const r of m.gd.spRounds()) {
    const row = target(m, r);
    if (!row) continue;
    const { byId, ...details } = row;
    const taken = row.slots.map((_, i) => {
      const pid = row.live ? m.sp.taken[i] : null;
      return pid == null ? null : m.players.get(pid)?.name || pid;
    });
    const candidates = Array.from(byId.values(), c => ({
      id: c.effectId, name: c.name, enemyKey: c.enemyKey, enemyName: m.gd.enemy(c.enemyKey).name || c.enemyKey,
      tier: c.tier, coin: c.coin, rounds: bountyBattles(c), count: c.count,
    }));
    choices.push({ ...details, taken, candidates });
  }
  return choices;
}

function asChoice(m, c, idx) {
  return { ...bountyCard(m.gd, c), idx, family: 'bounty' };
}

export function editBounties(m, op) {
  if (!op || op.kind !== 'bounty' || !Number.isSafeInteger(op.round) || !Array.isArray(op.slots)
      || Object.keys(op).some(k => !['kind', 'round', 'slots'].includes(k))) return fail('INVALID_EDIT');
  const row = target(m, op.round);
  if (!row) return fail('WRONG_PHASE');
  const { slots } = op;
  if (slots.length !== row.slots.length) return fail('INVALID_EDIT');
  const used = new Set();
  for (const [i, id] of slots.entries()) {
    if (row.live && m.sp.taken[i] != null && row.slots[i] !== id) return fail('STALE_PIECE');
    if (!row.live && id === null) continue;
    const c = row.byId.get(id);
    if (!c || used.has(c.enemyKey)) return fail('INVALID_EDIT');
    used.add(c.enemyKey);
  }
  if (row.live) {
    // Preserve turn, deadline and every taken slot. A queued click must still refer to the displayed card.
    m.sp.cards = slots.map((id, i) => id === row.slots[i] ? m.sp.cards[i]
      : { ...asChoice(m, row.byId.get(id), i), replaced: true });
    m.markPublic();
  } else if (used.size) {
    if (!plans.has(m)) plans.set(m, new Map());
    plans.get(m).set(op.round, slots.slice());
  } else plans.get(m)?.delete(op.round);
  return OK;
}

// Consume a plan once, even for a shop or supply event. Fill any collisions by moving the
// displaced card to the vacated position. Keep the draft RNG and all unrelated slots intact.
export function applyBountyPlan(m, draft) {
  const pending = plans.get(m);
  const slots = pending?.get(m.round);
  if (!slots) return;
  pending.delete(m.round);
  if (draft?.family !== 'bounty') return;
  // A strategy chosen after the plan was saved may now reserve an enemy for this room.
  const { eligible } = poolFor(m, m.round);
  const byId = new Map(eligible.map(c => [c.effectId, c]));
  const { cards } = draft;
  for (const [i, card] of cards.entries()) {
    const c = byId.get(slots[i]);
    if (!c || c.effectId === card.id) continue;
    const j = cards.findIndex(x => x.enemyKey === c.enemyKey);
    if (j >= 0 && j !== i) cards[j] = { ...card, idx: j };
    cards[i] = asChoice(m, c, i);
  }
}
