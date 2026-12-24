// Columbia engineering and manual shots. The match authorizes the shooter and fixes their
// profile at battle start. A single mutable magazine may serve multiple 联防 fields.
import { PROJECT_RATES as RATE } from '../../shared/columbiaProjects.js';
import {
  APHRIS, MAGALLAN, ATTACK_ROUND_SECONDS, attackRoundPercent, columbiaHitTiles, isColumbiaRound, supportDamage,
} from '../../shared/columbiaAmmo.js';
import { COLUMBIA_BOND as BOND } from '../../shared/columbiaRoster.js';
import { Unit } from './units.js';
import { COLS, bodyInKeys, directMods, gainLayers, passiveBuff } from './content/support/index.js';

const level = n => Number.isFinite(n) && n > 0 ? n : 0;
const present = u => u.alive && u.deployed && !u.hidden && !u.removed;

// Engineering belongs to the recipient, even when the donor fights elsewhere. Apply at
// creation so a reserve, hand switch or redeployment gets the same modifiers exactly once.
export function applyEngineering(battle, unit, engineering) {
  const e = engineering;
  const mods = directMods({
    hp: level(e.hp) * (RATE.hp / 100), atk: level(e.atk) * (RATE.atk / 100), def: level(e.def) * (RATE.def / 100),
  }, {
    redeployMul: Math.max(0, 1 + level(e.redeploy) * (RATE.redeploy / 100)),
    spRecoveryFlat: level(e.sp) * RATE.sp, aspd: level(e.aspd) * RATE.aspd,
  });
  // Attack- and hurt-charging skills do not consume spRecoveryFlat. Give them only the
  // engineering component each second while preserving their charge events and SP locks.
  const onTick = mods.spRecoveryFlat ? ({ unit: u, dt }) => {
    if (present(u) && (u.skill?.spType === 'attack' || u.skill?.spType === 'hurt')) {
      u.skill.gainSp(mods.spRecoveryFlat * dt, 'time');
    }
  } : null;
  passiveBuff(battle, unit, 'bond:columbia:engineering', mods, { onTick });
}

/** Only a six-member board supplies a profile. Never store spent shots in the input spec. */
export function createColumbiaGun(playerId, profile) {
  if (!profile || !Number.isSafeInteger(profile.capacity) || profile.capacity < 0) return null;
  return { playerId, profile: { ...profile }, ammo: profile.capacity };
}

/** The original field's magazine, also usable by the same shooter on another 联防 field. */
export function columbiaGun(battle, playerId) {
  const ps = battle.getPlayer(playerId);
  if (!ps?.input?.columbia?.profile || ps.unitedExit) return null;
  return ps.columbiaGun ??= createColumbiaGun(playerId, ps.input.columbia.profile);
}

function eligible(battle, playerId, gun) {
  if (!gun || gun.playerId !== playerId || battle.finished || battle.getPlayer(playerId)?.unitedExit) return false;
  return battle.kind === 'unite' || gun === columbiaGun(battle, playerId);
}

// Only the potency follows permanent layer gains. Never refill a live magazine, change an
// existing buff, or borrow a defender's layers for an external helper's shot.
function shotProfile(battle, gun) {
  const p = gun.profile;
  if (battle.kind === 'unite') return p;
  const layers = battle.getPlayer(gun.playerId)?.bonds?.[BOND]?.layers ?? p.layers;
  return layers === p.layers ? p : { ...p, layers, damage: supportDamage(layers, p.rosmontis) };
}

/** Owner-only display. Free uses go first and are included in both ammo and capacity. */
export function columbiaSnapshot(battle, playerId, gun = columbiaGun(battle, playerId)) {
  if (!eligible(battle, playerId, gun)) return null;
  const { ammo } = gun;
  const profile = shotProfile(battle, gun);
  return { ...profile, ammo, free: Math.max(0, profile.free - (profile.capacity - ammo)) };
}

// [ASSUMED] As with named statuses, overlapping rounds refresh the same effect, keeping
// the strongest rate until it expires. A new shot cannot postpone the next healing tick.
function healingRound(battle, target, rate) {
  const effect = battle.addBuff(target, {
    key: 'bond:columbia:healing', duration: 5, interval: 1, refresh: 'extend', data: [],
    onTick({ unit, buff }) {
      const amount = Math.max(...buff.data.map(x => x.rate)) * unit.s.maxHp;
      // A percentage of the recipient's max HP, even for operators that reject ordinary
      // healing. The engine still enforces absolute no-HP-recovery effects.
      battle.heal({ source: null, target: unit, amount, mode: 'regen', self: true });
      buff.data = buff.data.filter(x => --x.ticks > 0);
    },
  });
  effect.data.push({ rate, ticks: 5 });
}

function gain(battle, pid, source, amount, cap, id) {
  if (battle.kind === 'unite' || !amount) return;
  // One budget per player and trait, including duplicate copies and after redeployments.
  gainLayers(battle, { playerId: pid, bonds: BOND, n: amount, reason: 'garrison', source,
    cap, capKey: `columbia:${pid}:${id}` });
}

function gravityRound(battle, targets, pid, profile) {
  for (const e of targets) {
    battle.applyStatus(e, 'slow', { duration: profile.slowDuration, value: profile.slow });
    if (profile.bind) battle.applyStatus(e, 'bind', { duration: profile.bind });
  }
  if (targets.length && profile.magallan && battle.kind !== 'unite') {
    const op = battle.getPlayer(pid).units.find(u => u.kind === 'op' && u.def.charId === MAGALLAN);
    gain(battle, pid, op, profile.magallan, profile.magallan * 5, MAGALLAN);
  }
}

function supportRound(battle, targets, pid, profile) {
  // No operator is attacking. Credit the owner (boss pool and bounties) without attributing
  // these kills to an arbitrary operator or applying their offensive modifiers.
  const credit = new Unit({ id: 0, side: 'ally', kind: 'device', ownerId: pid, defId: 'columbiaShot' });
  credit.alive = false;
  const aphris = profile.aphris && battle.kind !== 'unite'
    ? battle.getPlayer(pid).units.filter(u => u.kind === 'op' && u.def.charId === APHRIS)
    : [];
  // Only final deaths by a direct shot count. A phase change can cancel a kill. The live
  // range includes the relay turns and the skill's extensions, unlike the printed grid.
  let direct = null;
  const hook = aphris.length && battle.on('death', ({ unit, reason, killer }) => {
    if (unit !== direct || reason !== 'killed' || killer !== credit) return;
    let best = null;
    for (const u of aphris) {
      if (present(u) && u.rangeKeySet && bodyInKeys(unit, u.rangeKeySet) && (!best || u.def.golden)) best = u;
    }
    if (best) gain(battle, pid, best, best.def.golden ? 2 : 1, profile.aphris * 10, APHRIS);
  });
  try {
    for (const e of targets) {
      direct = e;
      battle.dealDamage({ source: null, credit, target: e, type: 'true', amount: profile.damage,
        attackType: 'SPLASH', tags: ['bond:columbia'] });
    }
  } finally {
    if (hook) battle.off(hook);
  }
  const owner = battle.getPlayer(pid);
  if (owner) owner.columbiaKills = (owner.columbiaKills || 0) + credit.stats.kills;
}

/** Absolute field coordinates. A valid empty tile still spends one use. */
export function fireColumbia(battle, playerId, { kind, row, col } = {}, gun = columbiaGun(battle, playerId)) {
  if (!battle.started || !eligible(battle, playerId, gun) || !(gun.ammo > 0)
      || !isColumbiaRound(kind) || !Number.isInteger(row) || !Number.isInteger(col)
      || !battle.grid.inRect(row, col)) return false;
  const keys = new Set(columbiaHitTiles(battle.rect, row, col).map(([r, c]) => r * COLS + c));
  const p = shotProfile(battle, gun);
  gun.ammo--;
  battle.fx('columbia', { x: col, y: row, kind, playerId });
  if (kind === 1 || kind === 5) {
    for (const u of battle.allyUnits) {
      if (u.kind !== 'op' || !present(u) || !bodyInKeys(u, keys)) continue;
      if (kind === 1) healingRound(battle, u, p.heal);
      else {
        battle.applyStrongest(u, 'bond:columbia:attack', {
          duration: ATTACK_ROUND_SECONDS, betweenTicks: true, value: attackRoundPercent(p.layers) / 100,
          mods: atk => directMods({ atk }),
        });
        // A streamed battle keeps showing the actual ATK after the bonus expires.
        u.mem.columbiaAttackReadout = true;
      }
    }
  } else {
    // Snapshot targets before settling damage. A split or summon on death is not a second hit.
    const targets = battle.enemies.filter(e => e.kind === 'enemy' && present(e)
      && bodyInKeys(e, keys) && !(e.s.flags.invulnerable && e.s.flags.untargetable));
    if (kind === 2) gravityRound(battle, targets, playerId, p);
    if (kind === 3) for (const e of targets) {
      battle.applyStrongest(e, 'bond:columbia:weaken', {
        duration: p.weakenDuration, value: p.weaken, mods: v => ({ defMul: 1 - v, resMul: 1 - v }),
      });
    }
    if (kind === 4) supportRound(battle, targets, playerId, p);
  }
  return true;
}
