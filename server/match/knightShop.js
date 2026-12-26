// Personal recruitment and exchange for 最后的骑士. The server decides the currency of every offer.
import { ERR } from '../../shared/constants.js';
import { KNIGHT_EXCHANGE, LAST_KNIGHT, isKnight } from '../../shared/lastKnight.js';
import { OK, fail } from './player/common.js';
import { shopChessRange } from './shopRange.js';

/** Currency conversions are transfers. They must not fire purchase or spending effects. */
export function knightShopAction(ps, action) {
  if (ps.bandId !== LAST_KNIGHT) return fail(ERR.BAD_TARGET);
  const gate = ps._gate();
  if (gate) return gate;
  const balance = ps.renown || 0;
  if (action === 'external') return ps.refresh({ external: true });
  if (action === 'renown') {
    if (ps.funds < 1) return fail(ERR.NO_FUNDS);
    ps.funds--;
    ps.renown = balance + 1;
  } else if (action === 'funds') {
    if (balance < KNIGHT_EXCHANGE) return fail(ERR.NO_FUNDS);
    ps.renown = balance - KNIGHT_EXCHANGE;
    ps.funds++;
  } else return fail(ERR.BAD_TARGET);
  ps.dirty();
  return OK;
}

export function renownSlot(ps, slot) {
  return ps.bandId === LAST_KNIGHT && slot?.kind === 'chess' && isKnight(ps.gd.chess(slot.id));
}

/** A bot budgets only the funds still required after spending its saved renown. */
export function fundsNeeded(ps, slot) {
  const price = ps.priceOf(slot);
  return renownSlot(ps, slot) ? Math.max(0, price - (ps.renown || 0)) : price;
}

/** A shop-rewriting effect must keep the row's market, price and one-copy rule. */
export function allowsKnightOffer(ps, id, index, external) {
  const rec = ps.gd.chess(id);
  if (!rec || isKnight(rec) === external || rec.isGolden) return false;
  return external || !ps.shop.slots.some((slot, i) => i !== index && slot?.kind === 'chess' && !slot.sold && slot.id === id);
}

export function chessOffer(ps, id, price = ps.gd.chessPrice(id), frozen = false) {
  const slot = { kind: 'chess', id, basePrice: price, frozen, sold: false };
  if (renownSlot(ps, slot)) {
    slot.basePrice *= 2;
    slot.currency = 'renown';
  }
  return slot;
}

/** A free grant can claim a knight still visible in a shop or promotion offer. */
export function retireKnightOffers(ps, base) {
  const matches = s => s?.kind === 'chess' && !s.sold && ps.gd.baseIdOf(s.id) === base;
  for (const slot of ps.shop.slots) if (matches(slot)) slot.sold = true;
  for (const offer of ps.offers) {
    for (const slot of offer.slots) if (matches(slot)) slot.sold = true;
  }
  ps.offers = ps.offers.filter(o => o.slots.some(s => !s.sold));
}

/** Reserve the already frozen offers first so that even an earlier vacant slot cannot duplicate a later card.
 * A spare equipment slot keeps its original position when the dispatch centre gains a level. */
export function knightOffers(ps, before, size, keepFrozen, external, fresh) {
  const { gd, shop, m } = ps;
  const seen = new Set();
  const result = Array.from({ length: size }, (_, i) => {
    const s = before[i];
    if (!keepFrozen || !s?.frozen || s.sold) return null;
    if (s.kind === 'chess') {
      const rec = gd.chess(s.id);
      if (!rec || m.chessExcluded(rec, ps)) return null;
      if (isKnight(rec)) seen.add(gd.baseIdOf(s.id));
    }
    return { ...s };
  });
  for (let i = 0; i < size; i++) {
    if (result[i]) continue;
    fresh.add(i);
    const market = id => external ? !isKnight(gd.chess(id)) : isKnight(gd.chess(id)) && !seen.has(id);
    const allowed = shopChessRange(ps, market);
    const id = m.pool.roll(m.rngShop, {
      player: ps,
      maxTier: shop.level,
      extra: external ? ps.diyRollEntries() : null,
      filter: allowed ? id => allowed.has(id) && market(id) : market,
    });
    if (!id) {
      result[i] = ps._rollItemSlot();
      continue;
    }
    if (!external) seen.add(id);
    result[i] = chessOffer(ps, id);
  }
  return result;
}
