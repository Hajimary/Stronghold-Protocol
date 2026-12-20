// Read-only selected-unit HUD metadata (#746); never used by gameplay or golden digests.
import { BOND_TIMERS } from '../../../../shared/bondTimers.js';

/** [ASSUMED] Show stack count + next expiry, rounded UP to 0.1 display seconds (no active 0.0s).
 * Buff timeLeft and the actual player's post-stealth deadline are authoritative, including swaps and redeploy.
 * No duration is inferred from layers, deployment age, client time or a previously received snapshot.
 */
export function bondTimerView(u, time, combatSpeed = 1) {
  if (!u.alive || !u.deployed || u.hidden || u.side !== 'ally') return [];
  const rows = [];
  for (const d of BOND_TIMERS) {
    let count = 0, remaining = Infinity;
    if (d.buffKey) {
      for (const b of u.buffs) {
        if (b.key !== d.buffKey || !Number.isFinite(b.timeLeft) || b.timeLeft <= 1e-9) continue;
        count++;
        remaining = Math.min(remaining, b.timeLeft);
      }
    } else if (d.deadline) {
      remaining = u.mem?.[d.deadline] - time;
      if (remaining > 1e-9) count = 1;
    }
    if (count && Number.isFinite(remaining)) {
      const seconds = d.realSeconds ? remaining / combatSpeed : remaining;
      rows.push({ id: d.id, count, remaining: Math.max(1, Math.ceil((seconds - 1e-9) * 10)) / 10 });
    }
  }
  return rows;
}
