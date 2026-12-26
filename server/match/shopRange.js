// A shop range is private to the current PlayerState. In particular, it must
// never filter shared stock, gifts, promotion offers or other seats' shops.
const ranges = new WeakMap();

export function shopRange(ps) {
  return ranges.get(ps);
}

export function setShopRange(ps, { chess, items }) {
  if (!chess.length && !items.length) ranges.delete(ps);
  else ranges.set(ps, {
    chess: chess.length ? new Set(chess) : null,
    items: items.length ? new Set(items) : null,
  });
}

// Check availability without drawing. An empty intersection with the current
// market falls back to the original roll, without consuming another RNG value.
// A special preference (e.g. an alliance) cannot displace an in-stock pick.
export function shopChessRange(ps, market = null) {
  const allowed = ranges.get(ps)?.chess;
  if (allowed) for (const id of allowed) {
    const e = ps.poolOf(id).entries.get(id);
    if (e?.left > 0 && e.tier <= ps.shop.level && (e.shopLevel ?? 0) <= ps.shop.level
        && !ps.m.chessExcluded(ps.gd.chess(id), ps) && (!market || market(id))) return allowed;
  }
  return null;
}

export function shopChessFilter(ps, filter = null) {
  const allowed = shopChessRange(ps);
  if (!allowed) return filter;
  return id => allowed.has(id) && (!filter || filter(id));
}

export function shopItemRange(ps) {
  const allowed = ranges.get(ps)?.items;
  if (allowed) for (const id of allowed) {
    if (ps.gd.item(id).tier <= ps.shop.level && ps.m.itemPool.canGain(id)) return allowed;
  }
  return null;
}
