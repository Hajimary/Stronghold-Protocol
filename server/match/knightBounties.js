// Personal contracts never change the public draft or consume its random draws.
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { createRng, deriveSeed } from '../sim/rng.js';
import { creditedKillsOf } from '../sim/spec.js';
import { creditKnightKill } from './knightPromotion.js';

// Each contract gets its own slice of the HUD countdown. Reserve the gaps first, then
// jitter within the remaining slices. Whole countdown seconds leave at least 13 on
// the clock at the last spawn. The match uses game seconds in the actual spawn specs.
export function scheduleKnightBounties(gd, round, ps) {
  const contracts = ps.bounties.filter(b => b.knight);
  if (!contracts.length) return ps.bounties;
  const limit = round >= gd.bossRound
    ? (gd.bossLevelTime(round) || gd.bossOvertimeAfterReal) * gd.combatTimeScale
    : gd.combatTimeLimit(round);
  const speed = ps.m.gameSpeed;
  const n = contracts.length;
  const rng = createRng(deriveSeed(ps.m.seed, `knight-spawns:${round}:${ps.seat}`));
  rng.shuffle(contracts);
  const last = Math.floor(limit / speed) - 13;
  const slack = last - 2 * (n - 1);
  const result = ps.bounties.filter(b => !b.knight);
  for (let i = 0; i < n; i++) {
    // Only accelerated test hosts / custom data can make the gap impossible.
    // Keep every contract inside the playable window even on those hosts.
    const at = slack <= 0 ? Math.max(0, last) * i / Math.max(1, n - 1)
      : 1 + i * 2 + Math.floor((i + rng()) * slack / n);
    result.push({ ...contracts[i], knightTime: at * speed });
  }
  return result;
}

export function offerKnightBounties(ps) {
  if (ps.bandId !== LAST_KNIGHT || ps.personalChoice || ps.m.round >= ps.gd.bossRound) return;
  const { m, gd } = ps;
  const pools = Array.from({ length: 6 }, () => []);
  for (const card of gd.choices.cards.bounty) {
    if (card.coin === 0 && card.enemyKey !== 'enemy_1007_slime') continue;
    if (card.draft && card.count === 1 && card.payout === 'kill' && pools[card.coin]
        && gd.enemy(card.enemyKey) && m.bountyAvailable(card)) pools[card.coin].push(card);
  }
  // Both halves have all six pools even with the Wolf Lord reserved for Bellone.
  // A plugin that stripped a tier must not block Ready with an empty offer.
  if (pools.some(pool => !pool.length)) return;
  const rng = createRng(deriveSeed(m.seed, `knight:${m.round}:${ps.seat}`));
  ps.personalChoice = {
    id: `${m.battlePrefix}.choice.${m.nextUid()}`, round: m.round, sourceItemId: null,
    knight: true, cards: pools.map(pool => rng.pick(pool)),
  };
  ps.dirty();
}

export function signKnightBounty(ps, card) {
  if (ps.bandId !== LAST_KNIGHT || !ps.m.bountyAvailable(card)) return null;
  // Only the knight's zero-fund pick is an ordinary enemy. Keep it out of the contract ledger:
  // an Originium Slug added by a different mechanic can still be a genuine bounty.
  if (card.coin === 0) {
    ps.knightSlugs = { enemyKey: card.enemyKey, count: (ps.knightSlugs?.count ?? 0) + 1 };
    return true;
  }
  const id = `bounty:${ps.m.nextUid()}`;
  // Distinguish two contracts for the same enemy.
  // The first reward belongs to the contract. Ordinary kill payouts must not also pay it.
  ps.bounties.push({
    id, knight: true, reward: card.coin, claimed: false, roundsLeft: 99,
    card: { effectId: card.effectId, name: ps.gd.enemy(card.enemyKey).name, enemyKey: card.enemyKey,
      tier: card.tier, count: 1, payout: 'kill', coin: 0, rounds: 99 },
  });
  return true;
}

// Return only the one-off fund reward, for the same pending-funds ledger as ordinary bounties.
export function settleKnightBounties(ps, result, perfect, help = null) {
  if (ps.bandId !== LAST_KNIGHT || !result) return 0;
  let coins = 0;
  let earned = perfect && !result.leaked?.length ? 3 : 0;
  const kills = new Map((result.knightKills || []).map(k => [k.id, k]));
  for (const b of ps.bounties) {
    const kill = kills.get(b.id);
    if (!b.knight || !kill || kill.enemyKey !== b.card.enemyKey) continue;
    if (!b.claimed) {
      coins += b.reward;
      b.claimed = true;
    }
    earned++;
    creditKnightKill(ps, kill.uid);
  }
  if (help) {
    const total = (ps.knightAssist || 0) + creditedKillsOf(help);
    earned += Math.floor(total / 30);
    ps.knightAssist = total % 30;
  }
  ps.renown += earned;
  ps.dirty();
  return coins;
}
