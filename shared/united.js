// Personal strategy state. No shared boss LP or simulated deaths can consume the one rescue.
export const UNITED = 'band_united';
export const MINER = 'enemy_3010_mcreep';
export const UNITED_CAP = 10;
export const UNITED_LP = 30;

export function minerCount(lp) {
  const life = Math.max(1, Math.min(UNITED_LP, Math.trunc(lp)));
  return 5 + 3 * (UNITED_LP - life);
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
