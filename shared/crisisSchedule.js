// Real seconds on the commander's shared timeline. All active fields replay the same
// purchases, regardless of gate, batch, flight or species. No scripted spawns here.
export const CRISIS_SPAWN_GAP = 2;

// Earliest available starts in every gap. Packing from the left leaves the maximum
// number of legal slots, even around manually chosen fractional seconds. A conflict
// between existing orders returns null, while a valid full timeline returns [].
export function crisisFreeSlots(rows, timeLimit) {
  // Third-season matches run at 30 simulation ticks per game second, at 2x speed.
  // A later spawn would first be processed at timeout, even if JS rounds its time below 120.
  const lastTick = timeLimit - 1 / 60 + 1e-10;
  const occupied = [];
  const max = Math.ceil(timeLimit / CRISIS_SPAWN_GAP);
  for (const { count, time, interval } of rows) {
    if (!Number.isSafeInteger(count) || count < 1 || occupied.length + count > max
      || !Number.isFinite(time) || time < 0 || !Number.isFinite(interval)
      || interval < 0 || (count > 1 && interval < CRISIS_SPAWN_GAP)
      || time + (count - 1) * interval > lastTick) return null;
    for (let i = 0; i < count; i++) occupied.push(time + i * interval);
  }
  occupied.sort((a, b) => a - b);
  const slots = [];
  let next = 0;
  // Permit only floating-point roundoff when two decimal starts are exactly 2 s apart.
  for (const t of occupied) {
    if (t < next - 1e-10) return null;
    while (next + CRISIS_SPAWN_GAP <= t + 1e-10) {
      slots.push(next);
      next += CRISIS_SPAWN_GAP;
    }
    next = t + CRISIS_SPAWN_GAP;
  }
  for (; next <= lastTick; next += CRISIS_SPAWN_GAP) slots.push(next);
  return slots;
}
