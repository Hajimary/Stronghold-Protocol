// 野鬃【最后的骑士】. Simulate the dash itself, including its moving range origin and
// occupancy. The separate skill animation is cosmetic and never casts the equipped skill.
import { TICK } from '../../constants.js';
import { hypot } from '../../detmath.js';
import { canTargetEnemy } from '../../targeting.js';

function open(b, u, row, col) {
  return b.grid.groundPassable(row, col) && b.grid.canStand(row, col)
    && b.onOwnBoard(u.player, row, col) && !b.isReservedTile(row, col);
}

export function charge(b, u, three) {
  const [dr, dc] = u.fwd;
  const { x, y, deploySeq } = u;
  let steps = 0;
  while (steps < 3 && open(b, u, y + dr * (steps + 1), x + dc * (steps + 1))) steps++; // loop-cap: 3
  if (!steps) return;

  // [ASSUMED] Reserve the first snapshot interval and a render frame so a full
  // half second of motion remains visible at normal and double speed.
  const frames = Math.max(steps, Math.ceil(0.65 * b.combatSpeed / TICK));
  const t = frames * TICK;
  const busy = b.addBuff(u, { key: 'knight:rushing', flags: { noBlock: true, disarm: true }, duration: t + TICK });
  b.releaseBlocked(u);
  b.fx('dash', { x, y, tx: x + dc * steps, ty: y + dr * steps, id: u.id, start: b.time, t,
    knightCharge: true, seconds: t / b.combatSpeed, simulated: true });
  const hit = new Set(), dragged = new Set();
  let frame = 0;
  const current = () => u.alive && u.deployed && u.deploySeq === deploySeq;
  function finish() {
    b.off(tick);
    b.removeBuff(u, busy);
    if (u.deploySeq === deploySeq) u.moving = false;
  }
  const tick = b.on('tick', () => {
    if (!current()) return finish();
    const dist = steps * ++frame / frames;
    const nx = x + dc * dist, ny = y + dr * dist;
    const r = Math.round(ny), c = Math.round(nx);
    // Another player action can fill a tile between deployment and contact.
    if ((r !== u.tileR || c !== u.tileC) && (!open(b, u, r, c) || !b.relocate(u, r, c))) {
      u.x = u.tileC;
      u.y = u.tileR;
      follow();
      return finish();
    }
    u.x = nx;
    u.y = ny;
    u.moving = true;
    // Check the occupied forward tile every tick, including late spawns. Never
    // preselect the entire lane. Large bodies use the normal range collision rules.
    if (r !== y || c !== x) for (const e of b.unitsInGrid(u, [[0, 0]])) {
      if (hit.has(e) || !canTargetEnemy(u, e, { groundOnly: true })) continue;
      const ahead = dc * (e.x - nx) + dr * (e.y - ny);
      if (!e.hitArea && frame < frames && ahead > 0.1) continue;
      hit.add(e);
      const pull = !e.isBoss && e.def.rank !== 'BOSS' && e.s.massLevel <= (three ? 4 : 3);
      b.dealDamage({ source: u, target: e, amount: u.s.atk * 5, type: 'phys', tags: ['knight:charge'] });
      if (e.alive) {
        b.addBuff(e, { key: 'knight:charge', duration: 3, mods: { defPct: three ? -0.15 : -0.1 }, source: u });
        if (pull) dragged.add(e);
      }
      if (!current()) return finish();
    }
    follow();
    if (frame >= frames) finish();
  }, { owner: u, priority: 100 });

  function follow() {
    for (const e of dragged) {
      if (!b._displaceable(e) || !e.deployed || e.hidden) { dragged.delete(e); continue; }
      const dx = u.x - e.x, dy = u.y - e.y;
      b.displace(e, { x: dx, y: dy }, hypot(dx, dy), { continuous: true });
      if (frame < frames) b._unbalance(e, 2 * TICK);
    }
  }
}
