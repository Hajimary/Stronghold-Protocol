// Pending offers belong to one seat in one match. Do not put them on shop or
// the player: neither the current row nor a reconnect should expose the plan.
import { PHASE } from '../../shared/constants.js';
import { LAST_KNIGHT, isKnight } from '../../shared/lastKnight.js';
import { chessOffer } from './knightShop.js';
import { setShopRange, shopRange } from './shopRange.js';
import { OK, fail } from './match/common.js';

const plans = new WeakMap();

export function canEditShop(ps) {
  const { m } = ps;
  return ps.alive && !ps.isBot && !ps.left && !m.disposed && !m.ended && !m.emergencyFrozen
    && m.phase !== PHASE.RESULT && !m.bondChoiceOpen();
}

// Both saving and dealing use the actual seat's current pool. Displaying an
// offer reserves no copies, just like a normal roll.
function choices(ps, catalogue = false) {
  const { m, gd, shop } = ps;
  const knight = ps.bandId === LAST_KNIGHT;
  // The range editor can plan ahead through level-ups and stock shortages.
  // Include the external market for knights, never in the one-shot picker.
  const level = catalogue ? ps.maxShopLevel : shop.level;
  const range = shopRange(ps);
  const chess = m.pool.eligibleIds({
    player: ps, maxTier: level, ignoreCounts: catalogue,
    extra: catalogue ? ps.diyStock?.entries : knight ? null : ps.diyRollEntries(),
    filter: id => {
      const rec = gd.chess(id);
      return rec && !m.chessExcluded(rec, ps) && (catalogue || !knight || isKnight(rec));
    },
  });
  // Keep previously selected knights removable after they are bought.
  const ids = new Set(chess);
  if (catalogue && range?.chess) for (const id of range.chess) ids.add(id);
  const items = [];
  for (let tier = 1; tier <= level; tier++) {
    for (const id of gd.shopItemsByTier[tier] || []) {
      if (catalogue || m.itemPool.canGain(id)) items.push(id);
    }
  }
  return { chess: ids, items: new Set(items), knight };
}

// The dispatch centre may grow between saving and refreshing. Item indices
// are relative to the first item slot, never to the old row's total width.
function slotsFor(plan, layout) {
  return Array.from({ length: layout.chess + layout.item }, (_, i) =>
    (i < layout.chess ? plan?.chess[i] : plan?.items[i - layout.chess]) ?? null);
}

function storePlan(ps, slots, boundary) {
  if (slots.some(Boolean)) plans.set(ps, { chess: slots.slice(0, boundary), items: slots.slice(boundary) });
  else plans.delete(ps);
}

export function inspectShop(ps) {
  if (!canEditShop(ps)) return null;
  const { gd, shop: { level, refreshSeq, frozen } } = ps;
  const layout = gd.shopSlots(level);
  const pool = choices(ps);
  // A plan stays visible and cancellable while a teammate holds the last copy.
  const slots = slotsFor(plans.get(ps), layout);
  const unavailable = slots.map((id, i) => {
    const operator = i < layout.chess;
    if (!id || (operator ? pool.chess : pool.items).has(id)) return null;
    return (operator ? gd.chess(id) : gd.item(id))?.name || id;
  });
  const range = shopRange(ps);
  const all = choices(ps, true);
  const chess = Array.from(all.chess, id => {
    const rec = ps.fieldRecord(gd.chess(id));
    const offer = chessOffer(ps, id);
    return { id, name: rec.name || id, charId: rec.charId, tier: gd.tierOf(id),
      price: offer.basePrice, currency: offer.currency || 'funds' };
  });
  const items = Array.from(all.items, id => {
    const rec = gd.item(id);
    return { id, name: rec.name || id, iconId: rec.iconId, trapId: rec.trapId,
      tier: rec.tier, price: gd.itemPrice(id), currency: 'funds' };
  });
  return { level, refreshSeq, frozen, layout, knight: pool.knight, slots, unavailable,
    chess: chess.filter(row => pool.chess.has(row.id)), items: items.filter(row => pool.items.has(row.id)),
    range: { chess: [...(range?.chess || [])], items: [...(range?.items || [])] },
    rangeChoices: { chess, items } };
}

function editRange(ps, next) {
  if (!next || typeof next !== 'object' || Array.isArray(next)
      || Object.keys(next).some(k => k !== 'chess' && k !== 'items')) return fail('INVALID_EDIT');
  const all = choices(ps, true);
  for (const key of ['chess', 'items']) {
    const ids = next[key];
    if (!Array.isArray(ids) || ids.length > all[key].size || new Set(ids).size !== ids.length) return fail('INVALID_EDIT');
    for (const id of ids) if (!all[key].has(id)) return fail('INVALID_EDIT');
  }
  // An administrator's one-time pin is an explicit exception to the range.
  setShopRange(ps, next);
  return OK;
}

export function editShop(ps, op) {
  if (!canEditShop(ps)) return fail('WRONG_PHASE');
  const { level, refreshSeq } = ps.shop;
  const layout = ps.gd.shopSlots(level);
  if (op?.kind !== 'shop') return fail('INVALID_EDIT');
  const isRange = Object.hasOwn(op, 'range');
  if ((!isRange && !Array.isArray(op.slots))
      || Object.keys(op).some(k => !['kind', 'level', 'refreshSeq', isRange ? 'range' : 'slots'].includes(k))) return fail('INVALID_EDIT');
  if (op.level !== level || op.refreshSeq !== refreshSeq) return fail('STALE_PIECE');
  if (isRange) return editRange(ps, op.range);
  if (op.slots.length !== layout.chess + layout.item) return fail('INVALID_EDIT');
  const pool = choices(ps);
  for (const [i, id] of op.slots.entries()) {
    if (id === null) continue;
    const chess = i < layout.chess;
    if (typeof id !== 'string' || !(chess ? pool.chess : pool.items).has(id)) return fail('INVALID_EDIT');
    if (chess && pool.knight) pool.chess.delete(id);
  }
  storePlan(ps, op.slots, layout.chess);
  return OK;
}

// Work on the finished row. The ordinary roll and its effects keep their RNG
// sequence, prices and charges. A locked card retained across a round boundary
// defers only its own fixed position. The whole shop can be locked even when a
// sold slot is being refilled, so use the roll's fresh indices here.
export function applyShopPlan(ps, fresh = null) {
  const plan = plans.get(ps);
  if (!plan) return;
  const { slots, layout } = ps.shop;
  const pool = choices(ps);
  const pending = slotsFor(plan, layout);
  for (const [i, id] of pending.entries()) {
    if (id === null || (fresh && !fresh.has(i))) continue;
    pending[i] = null;
    const current = slots[i];
    const frozen = current?.frozen ?? ps.shop.frozen;
    if (i >= layout.chess) {
      if (!pool.items.has(id)) continue;
      // 灵巧 can set the price of this equipment slot to zero on refresh.
      const basePrice = current?.kind === 'item' && current.basePrice !== ps.gd.itemPrice(current.id)
        ? current.basePrice : ps.gd.itemPrice(id);
      slots[i] = { kind: 'item', id, basePrice, frozen, sold: false };
    } else if (pool.chess.has(id)) {
      if (pool.knight) {
        // A knight may appear only once. Move a random copy rather than
        // duplicating it, even when the displaced slot has fallback equipment.
        const other = slots.findIndex(s => s?.kind === 'chess' && s.id === id && !s.sold);
        if (other >= 0) {
          if (fresh && !fresh.has(other)) { pending[i] = id; continue; }
          slots[other] = current;
        }
      }
      slots[i] = chessOffer(ps, id, ps.gd.chessPrice(id), frozen);
    }
  }
  storePlan(ps, pending, layout.chess);
}
