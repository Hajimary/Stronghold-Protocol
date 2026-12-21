// Mid-battle advancement keeps the live unit, skill clock, statuses, and installed hooks.
// Only confirmed bounty kills reach this function. Settlement separately commits that log.
import { refreshKnightSecond } from './lastKnightSecond.js';
import { isKnight, knightStars } from '../../../../shared/lastKnight.js';
import { refreshKnightFirst } from './lastKnightFirst.js';
import { promoteLiveKnight } from './knightElite.js';
import { unitInfo } from '../../snapshot.js';

export function awardKnightStar(b, u) {
  if (u?.kind !== 'op' || !Number.isInteger(u.knightStars) || !isKnight(u.def.raw)) return;
  const card = u.player?.knightCards?.get(u.uid);
  if (!card) return;
  const previous = u.knightStars;
  u.knightKills = (u.knightKills || 0) + 1;
  const rank = knightStars(u.knightKills);
  if (rank > previous) {
    if (rank === 2 && !u.def.golden) promoteLiveKnight(b, u, card);
    u.knightStars = rank;
    refreshKnightFirst(b, u, previous);
    refreshKnightSecond(b, u, previous);
  }
  // The open card also needs progress *between* promotions. Send the absolute count,
  // just as on spawn/reconnect, without restarting any rank hooks or polling snapshots.
  b._ev(['knightRank', unitInfo(u)]);
}
