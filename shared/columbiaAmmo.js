// Development protocol. The match supplies the owner's board at battle start and permanent
// Columbia layers only. This JSON profile travels with the field, including to a remote helper.
export const MAGALLAN = 'char_248_mgllan';
export const APHRIS = 'char_4229_aphris';

export const ATTACK_ROUND_SECONDS = 10;
export const ATTACK_ROUND_BASE_PERCENT = 30;
export const ATTACK_ROUND_PERCENT_PER_LAYER = 2.5;
export const isColumbiaRound = kind => Number.isInteger(kind) && kind >= 1 && kind <= 5;

/** The shooter's permanent stacks at impact drive both the aiming hint and the battle buff. */
export function attackRoundPercent(layers) {
  return ATTACK_ROUND_BASE_PERCENT + ATTACK_ROUND_PERCENT_PER_LAYER * layers;
}

/** A tile rule in absolute field coordinates. All five rounds hit the full 3×3 area clipped to the field. */
export function columbiaHitTiles(rect, row, col) {
  const tiles = [];
  for (let r = Math.max(rect.r0, row - 1); r <= Math.min(rect.r1, row + 1); ++r) {
    for (let c = Math.max(rect.c0, col - 1); c <= Math.min(rect.c1, col + 1); ++c) {
      tiles.push([r, c]);
    }
  }
  return tiles;
}

export const SUPPORT_BASE_DAMAGE = 2000;
export const SUPPORT_PERCENT_PER_LAYER = 35;
export const SUPPORT_DAMAGE_PER_LAYER = SUPPORT_BASE_DAMAGE * SUPPORT_PERCENT_PER_LAYER / 100;
export const supportBonusPercent = (rosmontisRank = 0) => 5 * rosmontisRank;

/** The strongest Rosmontis preserves the former 5% / 10% increase on the new total. */
export function supportDamage(layers, rosmontisRank = 0) {
  return (SUPPORT_BASE_DAMAGE + SUPPORT_DAMAGE_PER_LAYER * layers) * (100 + supportBonusPercent(rosmontisRank)) / 100;
}

/** Duplicate operators grant their strongest upgrade once. `capacity` includes the free shots. */
export function columbiaAmmo(layers, operators = []) {
  layers = Number.isFinite(layers) ? Math.max(0, Math.floor(layers)) : 0;
  const ranks = new Map();
  for (const op of operators) {
    const id = op?.standInFor || op?.charId;
    if (id) ranks.set(id, Math.max(ranks.get(id) || 0, op.isGolden || op.golden ? 2 : 1));
  }
  const saria = ranks.get('char_202_demkni') || 0;
  const rosmontis = ranks.get('char_391_rosmon') || 0;
  // Only six-member boards get a profile. The opening shot belongs to the magazine, not a roster change.
  const count = 1 + Math.floor(layers / 100);
  const free = ranks.get('char_249_mlyss') || 0;
  return {
    layers, capacity: count + free, free,
    heal: [0.05, 0.07, 0.10][ranks.get('char_1031_slent2') || 0],
    slow: 0.5,
    slowDuration: 5,
    bind: ranks.has('char_4048_doroth') ? 1 : 0,
    weaken: [0.3, 0.4, 0.5][saria],
    weakenDuration: 5 + (saria === 2 ? 2 : 0) + (ranks.has('char_134_ifrit') ? 2 : 0),
    rosmontis, damage: supportDamage(layers, rosmontis),
    magallan: 2 * (ranks.get(MAGALLAN) || 0),
    aphris: ranks.get(APHRIS) || 0,
  };
}
