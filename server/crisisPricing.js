// [ASSUMED] Initial crisis shop scale, calibrated on the two third-season pools.
// Fixed cutoffs keep unrelated offers stable when a ban, theme or version changes.
// Evaluate the actual form, before Abyss growth / commander upgrades. No changes
// to the codex power, the original wave's budget, or an enemy's battle record.
const cutoffs = [8500, 13500, 20000, 30000, 45000];

// Check each body before merging names. A stationary prop cannot follow a commander route,
// even with speed upgrades. Use the same movement fallback as normalizeEnemy.
export function isCrisisTroop({ rank, stats }) {
  return (rank === 'NORMAL' || rank === 'ELITE') && (stats.moveSpeed ?? stats.spd ?? 1) > 0;
}

// Exceptional mechanics not represented by the four panel stats. Values are
// [minimum base tier, stock per round]. Use the same name as the editor so
// different training sources and a later theme cannot supply additional stock.
const exceptions = new Map([
  ['集团军重型火炮', [6, 1]], // long-range splash with lingering fire
  ['冰原猎人队长', [6, 1]],
  ['终曲合声', [6, 1]], // 150k HP, classified as NORMAL
  ['残党乐团管乐家', [5, 1]], // charging attack and extended stun
  ['巫王乐团管乐家', [6, 1]],
  ['萨卡兹哨兵', [5, 1]], // global buffs from each alarm
  ['萨卡兹哨兵组长', [6, 1]],
  ['假想敌：镜膜', [6, 2]], // temporary HP and resistance from refraction
  ['圣堂射手', [5, 2]],
  ['精锐圣堂射手', [6, 2]],
  ['战场深视炮手', [5, 2]],
  ['深池弩炮队长', [5, 2]],
  ['伦蒂尼姆城防自行炮', [5, 2]],
  ['高准度伦蒂尼姆城防自行炮', [6, 2]],
  ['萨卡兹枯朽吞噬者', [5, 2]], // each can remove a blocker
  ['萨卡兹枯朽吸纳者', [5, 2]],
  ['似兽', [5, 2]],
]);

function stockLimit(maxHp, atk, def, res) {
  // Exclude non-attacking props with giant HP bars from the HP/ATK rule.
  if (maxHp >= 90000 && atk >= 1500) return 1;
  if ((maxHp >= 50000 && atk >= 1500) || atk >= 3000 || (def >= 3000 && res >= 80)) return 2;
  return null;
}

export function defaultCrisisOffer({ name, rank, stats: { maxHp, atk, def, res } }) {
  const score = maxHp + 10 * atk + 8 * def + 120 * res;
  let tier = 1;
  while (tier <= cutoffs.length && score >= cutoffs[tier - 1]) tier++;
  let limit = stockLimit(maxHp, atk, def, res);
  const exception = exceptions.get(name.trim());
  if (exception) {
    const [minimum, cap] = exception;
    tier = Math.max(tier, minimum);
    limit = Math.min(cap, limit ?? cap);
  }
  return { price: tier + (rank === 'ELITE' ? 3 : 0), limit };
}
