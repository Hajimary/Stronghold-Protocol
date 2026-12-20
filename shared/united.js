// Personal strategy state. The ordinary rescue and the last stand share a single use.
export const UNITED = 'band_united';
export const MINER = 'enemy_3010_mcreep';
export const UNITED_GUARD = 'enemy_1081_sotisd';
export const UNITED_ARTILLERY = 'enemy_10122_uacann_2';
export const UNITED_DRONE = 'enemy_1112_emppnt_2';

export function isGuerrilla(id) {
  return id === MINER || id === UNITED_GUARD || id === UNITED_ARTILLERY || id === UNITED_DRONE;
}

export const UNITED_CAP = 10;
export const UNITED_LP = 30;
export const UNITED_STAND_SECONDS = 234;

export function minerCount(lp) {
  const life = Math.max(1, Math.min(UNITED_LP, Math.trunc(lp)));
  return 5 + 2 * (UNITED_LP - life);
}

// Percentage points from the same preparation roster for the progress panel and battle input.
export function minerBonuses(lowTier) {
  return { atkPct: lowTier * 6, hpPct: lowTier * 10 };
}

export function unitedLowTier(ps) {
  let count = 0;
  for (const p of [...ps.board.values(), ...ps.hand]) {
    if (p?.kind !== 'chess') continue;
    const tier = ps.gd.chess(p.id)?.tier;
    if (tier >= 1 && tier <= 3) count++;
  }
  return count;
}

export function unitedLoss(ps, loss) {
  return ps.bandId === UNITED && !ps.unitedSaved && ps.lp > 0 && loss >= ps.lp ? ps.lp - 1 : loss;
}

export function applyUnitedLoss(ps, loss) {
  const cost = unitedLoss(ps, loss);
  if (cost !== loss) ps.unitedSaved = true;
  return cost;
}
