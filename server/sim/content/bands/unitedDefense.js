// 团结一心 — a shared reserve for the squad's own blue gate (the shared gate in 联防).
import { MINER, UNITED_GUARD } from '../../../../shared/united.js';
import { COLS } from '../../constants.js';
import { OBSTACLE_COST } from '../../grid.js';
import { canTargetEnemy } from '../../targeting.js';
import { SALT_CANNON } from '../saltCannon.js';

const EPS = 1e-9;

function threats(battle, row, col, nearGate) {
  const result = [];
  for (const enemy of battle.enemies) {
    const end = enemy.route?.legs.at(-1);
    if (end?.r !== row || end.c !== col || enemy.kind !== 'enemy' || enemy.mem.noLeak
      || enemy.defId === SALT_CANNON || !canTargetEnemy(null, enemy, null)) continue;
    // A nearby enemy may still have to take a long detour or cross a portal.
    // Use the same live, checkpoint-aware route as normal combat targeting.
    const distance = battle.remainingDistance(enemy);
    if (distance > 5 + EPS) continue;
    const r = Math.round(enemy.y), c = Math.round(enemy.x);
    if (!battle.grid.groundPassable(r, c)) continue;
    nearGate.add(enemy);
    if (!enemy.blockedBy) result.push({ target: enemy, distance, r, c });
  }
  return result.sort((a, b) => a.distance - b.distance || a.target.spawnSeq - b.target.spawnSeq);
}

// Compare the walk to the next cell centre plus the remaining four-way route. This
// distinguishes members of the single-file column while they still share a tile.
function walkDistance(unit, field, target) {
  const k = unit.tileR * COLS + unit.tileC;
  const d = field.dist[k];
  if (d < 0 || d >= OBSTACLE_COST) return Infinity; // miners cannot pass through crates
  if (!d) return Math.abs(unit.x - target.x) + Math.abs(unit.y - target.y);
  const next = field.parent[k];
  return d - 1 + Math.abs(unit.x - next % COLS) + Math.abs(unit.y - ((next / COLS) | 0));
}

function canDefend(u) {
  return (u.defId === MINER || u.defId === UNITED_GUARD) && u.canAct && !u.blocking.length
    && u.s.moveSpeed > 0 && !u.s.flags.noMove && !u.s.flags.fear;
}

export function createUnitedDefense(battle, [row, col], miners) {
  const assigned = new Set(), nearGate = new Set(), free = new Set();
  return function refreshDefense() {
    nearGate.clear();
    const incoming = threats(battle, row, col, nearGate);
    free.clear();
    if (incoming.length) for (const u of miners) if (canDefend(u)) free.add(u);
    const available = free.size;
    let quota = 0;
    // At most one pass per free defender. Each threat gets its nearest reachable
    // responder before a second is sent to the same threat. The gate has ONE quota.
    for (let pass = 0; pass < available && free.size; pass++) {
      const before = free.size;
      for (const threat of incoming) {
        if (threat.unreachable) continue;
        const { target, r, c } = threat;
        // Grid caches fields per tile and invalidates them when obstacles change.
        const field = threat.field ??= battle.grid.flowField(r, c);
        let best = null, shortest = Infinity;
        for (const u of free) {
          const d = walkDistance(u, field, target);
          // [ASSUMED] Avoid swapping two responders on every frame around a tile boundary.
          const score = d - (u.mem.unitedDefense?.target === target ? 0.25 : 0);
          if (score < shortest) { best = u; shortest = score; }
        }
        if (!best) { threat.unreachable = true; continue; }
        if (!quota) {
          const d = threat.distance;
          const fifths = d <= 1 + EPS ? 4 : d <= 2 + EPS ? 3 : d <= 3 + EPS ? 2 : 1;
          quota = Math.ceil(available * fifths / 5);
        }
        free.delete(best);
        assigned.add(best);
        const old = best.mem.unitedDefense;
        if (old?.target !== target || old.field !== field) best.mem.unitedDefense = { target, field };
        if (assigned.size === quota) break;
      }
      if (assigned.size === quota || free.size === before) break;
    }
    for (const u of miners) {
      if (u.defId !== MINER && u.defId !== UNITED_GUARD) continue;
      if (!assigned.has(u)) u.mem.unitedDefense = null;
      // Keep the rest of the column marching if there are other enemy lines.
      u.mem.unitedNearGate = nearGate;
    }
    assigned.clear();
  };
}
