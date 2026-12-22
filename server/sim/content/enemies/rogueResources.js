// Independent IS abilities that maintain a resource or temporary attachment. The state
// belongs to the live unit, never the frozen field record or another copy in the wave.
import { bodyInRange } from '../../body.js';
import { castSlot, SHELL_SPLASH_RADIUS } from './helpers.js';
import { skill, splashAttack } from './archetypes.js';

const OVERLOAD = 'is:overload';
function addEnergy(b, e, amount) {
  const cell = e.mem.rogueEnergy;
  if (!cell || !e.alive || e.hidden || e.findBuff(OVERLOAD)) return;
  cell.value = Math.max(0, cell.value + amount);
  if (cell.value < cell.cap) return;
  cell.value = 0;
  b.addBuff(e, { key: OVERLOAD, duration: cell.duration, mods: cell.mods, visible: true });
}

function energy({ family: f, add, bb, sk, sil }) {
  if (f === 'eslime' && bb['Boom.add_count'] > 0) add('死亡时全场补充能量', () => ({
    sil: sil('死亡'),
    death(c, b) {
      if (c.reason === 'killed') for (const o of b.aliveEnemies()) addEnergy(b, o, bb['Boom.add_count']);
    },
  }));
  const cap = bb['blacksteel_energy.max_stack_cnt'];
  if (!(cap > 0 && bb['over_energy.duration'] > 0)) return;
  add('能量满' + cap + '时过载提升攻速、双防', () => ({
    spawn(b, e) {
      e.mem.rogueEnergy = {
        cap, value: bb['blacksteel_energy.init_stack_cnt'] ?? 0, duration: bb['over_energy.duration'],
        mods: { aspd: bb['over_energy.attack_speed'], defPct: bb['over_energy.def'], resFlat: bb['over_energy.magic_resistance'] },
      };
    },
  }));
  if (sk.AddEnergy) add('周期停步、范围供能', ab => {
    const s = ab.sk.AddEnergy;
    return skill(s, (b, e) => {
      b.addBuff(e, {
        key: 'is:energize', flags: { noMove: true }, duration: s.bb.duration, interval: s.bb.interval,
        onTick() {
          if (!e.alive || e.hidden) return;
          for (const o of b.enemiesInRadius(e.x, e.y, s.bb.range_radius)) addEnergy(b, o, s.bb.add_count);
        },
      });
    });
  });
  if (bb['steal_energy.interval'] > 0) add('周期夺取周围地面敌人能量', () => ({
    iv: bb['steal_energy.interval'],
    tick(b, e) {
      if (e.findBuff(OVERLOAD)) return;
      for (const o of b.enemiesInRadius(e.x, e.y, bb['steal_energy.range_radius'])) {
        if (o === e || o.isFlying || o.hidden || !o.mem.rogueEnergy) continue;
        const gain = Math.min(o.mem.rogueEnergy.value, bb['steal_energy.steal_count']);
        if (gain > 0) {
          addEnergy(b, o, -gain);
          addEnergy(b, e, gain);
          if (e.findBuff(OVERLOAD)) break;
        }
      }
    },
  }));
  if (bb['dec_energy.interval'] > 0) add('定时流失能量', () => ({
    iv: bb['dec_energy.interval'],
    tick(b, e) { addEnergy(b, e, bb['dec_energy.dec_count']); },
  }));
  if (f === 'ekulsr') add('未被阻挡时发射榴弹', () => splashAttack({ radius: SHELL_SPLASH_RADIUS }));
}

function ammo({ family: f, add, bb, sk, record }) {
  const sp = record.spData;
  if (f === 'hlsnip' && sp?.maxSp === 1 && sk.Sniping && sk.AddBullet) add('单发狙击、原地装弹', ab => {
    const shot = ab.sk.Sniping, reload = ab.sk.AddBullet;
    return {
      spawn(b, e, a) {
        e.profile.noAttack = true;
        a.ready = b.time + shot.icd;
      },
      tick(b, e, a) {
        if (a.loadAt != null && b.time >= a.loadAt - 1e-9) {
          a.loadAt = null;
          castSlot(b, e, reload);
          b.addBuff(e, { key: 'is:reload', flags: { noMove: true }, duration: reload.bb.duration });
          a.ready = b.time + reload.bb.duration;
        }
        if (a.ready != null && b.time >= a.ready - 1e-9) {
          e.profile.noAttack = false;
          a.ready = null;
        }
      },
      attack(c, b, e, a) {
        castSlot(b, e, shot);
        e.profile.noAttack = true;
        a.loadAt = b.time + shot.bb.delay_add_bullet;
      },
    };
  });
  if (f === 'frtuna' && sp?.maxSp > 0 && bb['Reload.interval'] > 0) add('携弹高速射击、空弹近战与定时装填', ab => {
    const charge = ab.sk.Charge;
    const arm = (b, e, a, n) => {
      a.rounds = n;
      e.profile.melee = n <= 0;
      if (n > 0) b.addBuff(e, { key: 'is:loaded', mods: { aspd: bb['frtuna_fire_t.attack_speed'] } });
      else b.removeBuff(e, 'is:loaded');
    };
    return {
      spawn(b, e, a) { arm(b, e, a, sp.initSp); },
      attack(c, b, e, a) {
        if (a.rounds <= 0) return;
        castSlot(b, e, ab.sk.Fire);
        if (--a.rounds === 0) arm(b, e, a, 0);
      },
      iv: bb['Reload.interval'],
      tick(b, e, a) {
        if (a.rounds >= sp.maxSp) return;
        castSlot(b, e, charge);
        b.addBuff(e, {
          key: 'is:charge', duration: charge.bb.duration, interval: charge.bb.interval, flags: { disarm: true },
          onTick() { if (e.alive) arm(b, e, a, Math.min(sp.maxSp, a.rounds + 1)); },
        });
      },
    };
  });
}

function devour({ family: f, add, bb, sk }) {
  if (!sk.Devour || !['nhkodo', 'dyrnge'].includes(f)) return;
  const flying = f === 'dyrnge';
  add(flying ? '首次阻挡吞噬、悬浮并减防，死亡释放' : '首次阻挡吞噬、强化防御并减速，死亡释放', ab => ({
    blocked(c, b, e, a) {
      const u = c.blocker;
      if (a.held || !u?.alive || u.kind !== 'op' || u.s.flags.isolated) return;
      a.held = u;
      castSlot(b, e, ab.sk.Devour);
      // Leave the operator on its own tile and suppress actions and targeting through
      // the existing exile flags. Only that operator is protected until released.
      b.releaseBlocked(u);
      b.addBuff(u, { key: 'is:held:' + e.id, flags: { exile: true, noBlock: true, noMove: true,
        isolated: true, untargetable: true, invulnerable: true, noSp: true, noHeal: true } });
      b.addBuff(e, { key: 'is:devour',
        mods: flying ? { defFlat: bb['Fly.def'] } : { defFlat: bb['Stronger.def'], moveMul: 1 + bb['Stronger.move_speed'] },
        flags: flying ? { float: true, unblockable: true, noDisplace: true } : null });
    },
    death(c, b, e, a) {
      if (a.held) b.removeBuff(a.held, 'is:held:' + e.id);
    },
  }));
}

export function rogueResources(ctx) {
  const { family, add, bb } = ctx;
  energy(ctx);
  ammo(ctx);
  devour(ctx);
  if (family === 'ftxjl' && bb['growth.time'] > 0) add('攻击范围外持续提升攻击与生命上限', () => ({
    tick(b, e, a, dt) {
      const duration = bb['growth.time'];
      if (a.elapsed >= duration || e.blockedBy || b.allies().some(u => !u.hidden && bodyInRange(e, u.rangeKeySet))) return;
      a.elapsed = Math.min(duration, (a.elapsed ?? 0) + dt);
      const fraction = a.elapsed / duration;
      // [ASSUMED] Linear growth while outside every allied attack grid, stopping at the original maximum.
      const mods = { hpPct: fraction * bb['growth.add_max_hp_ratio'], atkPct: fraction * bb['growth.add_atk_ratio'] };
      const growth = e.findBuff('is:growth');
      if (growth) { growth.mods = mods; e.markDirty(); }
      else b.addBuff(e, { key: 'is:growth', mods });
    },
  }));
}
