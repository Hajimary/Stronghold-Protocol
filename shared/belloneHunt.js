// Hunt targets have the ordinary Wolf Lord kit, but only this personal spawn counts for the strategy.
import { BELLONE } from './bellone.js';

export const WOLF_LORD = 'enemy_1535_wlfmster';
export const HUNT_TAG = 'belloneHunt';

export function huntStartRound(gd) {
  if (gd.difficulty === 'TRAINING') return Infinity;
  return gd.difficulty === 'FAST' || gd.modeId === 'mode_single_funny' ? 5 : 10;
}

export function huntDue(ps, gd, round) {
  return ps.bandId === BELLONE && !ps.belloneHunted && round >= huntStartRound(gd) && round < gd.bossRound;
}

export function isHuntTarget(unit) {
  return unit.tag === HUNT_TAG && (unit.defId ?? unit.enemyKey) === WOLF_LORD;
}

export function isWolfBounty(card) {
  return card.enemyKey === WOLF_LORD || (Array.isArray(card.adds) && card.adds.some(a => a?.enemyKey === WOLF_LORD));
}
