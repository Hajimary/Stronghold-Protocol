// 团结一心: adapt the season's enemy records to mobile, player-owned tokens. Only the
// attack mechanics are mirrored; enemy-camp targeting and commander orders never run.
import { UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE } from '../../../../shared/united.js';
import { ATTACK_ANIM_TIME, ENEMY_COLLIDER_RADIUS, MOVE_SCALE } from '../../constants.js';
import { hitRect } from '../../body.js';
import { hypot } from '../../detmath.js';
import { canTargetEnemy } from '../../targeting.js';
import { SHELL_SPLASH_RADIUS, zone } from '../enemies/helpers.js';
import { SALT_CANNON } from '../saltCannon.js';

// Same explosion rules as the enemy kits in enemies/dot.js and enemies/fly.js.
const FIRE_RADIUS_SCALE = 1.5;
const SHELL_FLIGHT = 3, SHELL_RADIUS = 1.2;

function artilleryImpact(bb) {
  const radius = bb['ProjectileBoomRange.attack@projectile_range'] * FIRE_RADIUS_SCALE;
  const life = bb['ProjectileBoomRange.attack@projectile_life_time'];
  const amount = bb['ProjectileBoomRange.attack@value'];
  return (battle, u, victim, ctx) => {
    if (ctx.kind !== 'main' || victim.side !== 'enemy') return;
    // The projectile already hit the primary target. The normal unfiltered splash
    // would hit aircraft and the salt cannon, so choose secondary victims here.
    const { x, y } = victim;
    battle.fx('explode', { x, y, r: SHELL_SPLASH_RADIUS, kind: 'shell' });
    for (const target of battle.foesInRadius(x, y, SHELL_SPLASH_RADIUS, true)) {
      if (target === victim || !canTargetEnemy(u, target, u.profile)) continue;
      battle.dealDamage({ source: u, target, amount: u.s.atk * u.s.atkScaleMul, type: 'phys',
        attackId: ctx.attackId, isAttack: true, isSplash: true, tags: ['splash'] });
    }
    zone(battle, { x, y, r: radius, life, id: u.id, kind: 'burning',
      pick: (cx, cy, r) => battle.foesInColliderRadius(cx, cy, r).filter((e) => canTargetEnemy(u, e, u.profile)),
      tick(targets) {
        for (const target of targets) battle.dealDamage({ source: u, target, amount, type: 'arts', tags: ['burning'] });
      },
    });
  };
}

function launchShell(battle, u, victim, ctx) {
  if (ctx.kind !== 'main' || victim.side !== 'enemy') return;
  // Snapshot at launch. The shell survives its shooter and hits the marked point
  // even if the original target has moved or died. Keep attribution for 乌萨斯.
  const { x, y } = victim;
  const amount = u.s.atk * u.s.atkScaleMul;
  battle.fx('bombardShell', { x, y, id: u.id, r: SHELL_RADIUS, t: SHELL_FLIGHT });
  battle.after(SHELL_FLIGHT, () => {
    battle.fx('bombard', { x, y, r: SHELL_RADIUS, kind: 'emppnt' });
    for (const target of battle.foesInColliderRadius(x, y, SHELL_RADIUS)) {
      if (!canTargetEnemy(u, target, u.profile)) continue;
      battle.dealDamage({ source: null, credit: u, target, amount, type: 'phys',
        attackId: ctx.attackId, isAttack: true, tags: ['shell'] });
    }
  });
}

export function reinforcementOptions(battle, id) {
  const guard = id === UNITED_GUARD, drone = id === UNITED_DRONE;
  if (!guard && !drone && id !== UNITED_ARTILLERY) return null;
  const raw = battle.data.getEnemy(id)?.raw;
  if (!raw?.stats) return null;
  const stats = raw.stats, bb = raw.talents.bb;
  // [ASSUMED] The enemy shieldguard's 0 is "only while blocked". Give the friendly
  // version the same melee reach as a miner, including against an unblockable boss.
  const radius = guard ? 1 : stats.rangeRadius;
  const attack = guard ? 'melee' : 'ranged';
  return {
    def: {
      ...raw, profession: guard ? 'DEFENDER' : 'SNIPER', attackKind: attack, dmgType: 'phys', canHitFly: drone,
      // Radial acquisition only. Do not fall back to player devices in the tile grid.
      rangeGrid: [], immunities: stats.immunities,
      stats: { ...stats, cost: 0, blockCnt: drone ? 0 : stats.blockCnt, tauntLevel: stats.tauntLevel + (bb['taunt.taunt_level'] ?? 0) },
    },
    stats: { moveSpeed: stats.moveSpeed, rangeRadius: radius },
    kit: {
      trait: {
        attack, dmgType: 'phys', canHitFly: drone, groundOnly: !drone, attackRangeRadius: radius,
        skipEnemy: (e) => e.defId === SALT_CANNON, canAttack: (_b, u) => !u.s.flags.fear,
        projectile: id === UNITED_ARTILLERY ? 'lob' : 'none',
        ...(drone ? { hitsFn: () => 0, onEachHit: launchShell } : {}),
        ...(id === UNITED_ARTILLERY ? { onEachHit: artilleryImpact(bb) } : {}),
      },
      install(b, u) {
        u.motion = drone ? 'FLY' : 'GROUND';
        if (drone) b.on('deploy', ({ unit }) => { if (unit === u) u.ground = false; }, { owner: u });
      },
    },
  };
}

/** A flying pursuer ignores terrain. Stop as soon as the same collider used by
 * radial target acquisition is in range, even for a huge, off-centre boss. */
export function advanceDrone(battle, u, dt) {
  u.moving = false;
  if (!u.alive || !u.deployed || !u.canAct || u.s.flags.noMove || u.s.flags.fear
    || u.s.moveSpeed <= 0 || battle.time - u.lastAttackAt < ATTACK_ANIM_TIME - 1e-9) return;
  let nearest = Infinity, vx = 0, vy = 0;
  const focus = u.profile.pursuitTarget?.(u);
  for (const e of focus ? [focus] : battle.enemies) {
    if (!canTargetEnemy(u, e, u.profile)) continue;
    const rect = hitRect(e);
    const dx = (rect ? Math.max(rect.x0, Math.min(u.x, rect.x1)) : e.x) - u.x;
    const dy = (rect ? Math.max(rect.y0, Math.min(u.y, rect.y1)) : e.y) - u.y;
    const distance = hypot(dx, dy);
    const gap = distance - u.profile.attackRangeRadius - (rect ? 0 : ENEMY_COLLIDER_RADIUS);
    if (gap <= 1e-9) return;
    if (gap < nearest) { nearest = gap; vx = dx / distance; vy = dy / distance; }
  }
  if (nearest === Infinity) return;
  const step = Math.min(nearest, u.s.moveSpeed * MOVE_SCALE * dt);
  u.x += vx * step;
  u.y += vy * step;
  u.moving = true;
  const r = Math.round(u.y), c = Math.round(u.x);
  if (u.tileR !== r || u.tileC !== c) {
    u.tileR = r;
    u.tileC = c;
    battle.refreshRange(u);
  }
}
