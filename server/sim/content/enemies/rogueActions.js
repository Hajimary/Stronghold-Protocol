// Ability groups shared by variants of an explicitly selected IS enemy. All ranges in
// tiles. [ASSUMED] For splash attacks without a radius use the native shell radius.
import { isHpLoss } from '../../attack.js';
import { areaAllies, auraBuff, BOOM_RADIUS, castSlot, elem, hurt, nthOf, SHELL_SPLASH_RADIUS, unbalancedNow } from './helpers.js';
import { blinkForward, skill, splashAttack } from './archetypes.js';

function volleys({ family: f, add, bb, sil }) {
  if (f === 'pshark' || f === 'csppt') add('自身周围物理溅射', () => ({
    hitOut(c, b, e) {
      if (!c.dmg.isAttack) return;
      const radius = e.base.rangeRadius || BOOM_RADIUS;
      const amount = e.s.atk * (bb['1.attack@damage_atk_scale'] ?? 1);
      for (const u of areaAllies(b, e, e.x, e.y, radius)) {
        if (u !== c.target) hurt(b, e, u, amount, 'phys', { tags: ['splash'] });
      }
    },
  }));
  if (f === 'mprein' || f === 'muwiz') add('目标周围溅射', () =>
    splashAttack({ unblocked: false, radius: SHELL_SPLASH_RADIUS }));
  if (f === 'ltmage') add('束流外溅射', () =>
    splashAttack({ unblocked: false, radius: SHELL_SPLASH_RADIUS, scale: bb['AOEDamage.atk_scale'] }));
  if (f === 'dyfire' || f === 'dyswrd') {
    const burn = f === 'dyfire';
    const scale = bb['Boom.attack@atk_scale'] ?? bb['\nBoom.attack@atk_scale'];
    add(burn ? '接近自毁、法术与灼燃损伤' : '接近自毁、物理伤害', () => ({
      before(c, b, e) {
        const target = c.targets[0];
        if (!target?.alive) return;
        hurt(b, e, target, e.s.atk * scale, burn ? 'arts' : 'phys');
        if (burn) elem(b, e, target, 'burn', e.s.atk * bb['Boom.attack@ep_damage_ratio']);
        b.kill(e);
      },
    }));
  }
  if (f === 'merrpg' || f === 'dubmb') {
    const first = f === 'merrpg';
    add(first ? '首发强化榴弹、随后加速转近战' : '蓄力溅射', ab => {
      const s = ab.sk.PowerAttack;
      const scale = bb['Combat.attack@atk_scale'] ?? 1;
      const blast = splashAttack({ scale, unblocked: false, radius: SHELL_SPLASH_RADIUS });
      return {
        sil: sil('溅射'),
        before(c, b, e, a) {
          a.n = (a.n ?? 0) + 1;
          a.splash = first ? a.n === 1 : a.n % nthOf(s) === 0;
          if (s && a.splash) castSlot(b, e, s);
          e.profile.atkScale = a.splash ? scale : 1;
        },
        hitOut: blast.hitOut,
        attack(c, b, e, a) {
          if (!first || a.n !== 1) return;
          e.profile.melee = true;
          b.addBuff(e, { key: 'is:unloaded', mods: { moveMul: bb['MoveSpeedUp.move_speed'] } });
        },
      };
    });
  }
  if (f === 'ltmob') add('束流外附加法术伤害', () => ({
    // No 重整束流 tiles on this battlefield.
    dealt(c, b, e) { hurt(b, e, c.target, e.s.atk * bb['ExAtk.atk_scale'], 'arts'); },
  }));
  if (f === 'duswrd') add('蓄力五连斩', ({ sk: { MultiAttack: s } }) => ({
    before(c, b, e, a) {
      a.n = (a.n ?? 0) + 1;
      a.charged = a.n % nthOf(s) === 0;
      if (a.charged) castSlot(b, e, s);
      e.profile.atkScale = a.charged ? s.bb.atk_scale : 1;
    },
    dealt(c, b, e, a) {
      if (!a.charged) return;
      for (let i = 1; i < 5 && e.alive && c.target.alive; i++) {
        hurt(b, e, c.target, e.s.atk * s.bb.atk_scale, c.dmg.type, { canDodge: true });
      }
    },
  }));
  if (f === 'wdgyht') add('蓄力向检查点闪现', ({ sk: { blink: s } }) => ({
    attack(c, b, e, a) {
      a.n = (a.n ?? 0) + 1;
      if (a.n % nthOf(s) || !e.route?.pts?.length) return;
      castSlot(b, e, s);
      blinkForward(b, e, s.bb.dist);
    },
  }));
  if (f === 'dsbskr') add('阻挡增伤与连击叠攻', () => ({
    hitOut(c, b, e) { if (c.dmg.isAttack && e.blockedBy === c.target) c.dmg.amount *= bb['Combat.atk_scale']; },
    dealt(c, b, e, a) {
      if (!(c.amount > 0)) return;
      b.addBuff(e, { key: 'is:frenzy', refresh: 'stack', maxStacks: bb['AtkUp.max_stack_cnt'], mods: { atkPct: bb['AtkUp.atk'] } });
      a.decay = b.time + e.s.interval + bb['AtkUp.dsbskr_atk_reduce.interval'];
    },
    tick(b, e, a) {
      if (a.decay == null || b.time < a.decay) return;
      const buff = e.findBuff('is:frenzy');
      if (!buff || buff.stacks <= 1) {
        a.decay = null;
        if (buff) b.removeBuff(e, buff);
      } else {
        buff.stacks--;
        e.markDirty();
        a.decay += bb['AtkUp.dsbskr_atk_reduce.interval'];
      }
    },
  }));
}

function defence({ family: f, add, bb }) {
  // This record's innate tauntLevel already includes the +1 from hit_ad.
  if (f === 'sgmum') add('按伤害类型叠加防御、法抗', () => ({
    taken(c, b, e) {
      if (isHpLoss(c.dmg) || !(c.amount > 0)) return;
      const phys = c.dmg.type === 'phys';
      if (!phys && c.dmg.type !== 'arts') return;
      const n = bb[phys ? 'hit_ap.max_stack_cnt' : 'hit_ad.max_stack_cnt'];
      const mods = phys ? { defFlat: bb['hit_ap.def'] / n } : { resFlat: bb['hit_ad.magic_resistance'] / n };
      b.addBuff(e, { key: 'is:harden:' + c.dmg.type, refresh: 'stack', maxStacks: n, mods });
    },
  }));
  if (f === 'cchmpn') add('阻挡决斗、双方减防', () => ({
    // Require a live, deployed blocker and end the duel immediately when the block
    // breaks. HP loss bypasses injury in the same way as for every other enemy.
    hitIn(c, b, e) {
      const u = e.blockedBy;
      if (u?.alive && u.deployed && u !== c.source && !isHpLoss(c.dmg)) c.dmg.cancel = true;
    },
    tick(b, e, a) {
      const u = e.blockedBy;
      if (a.opponent === u) return;
      const key = 'is:duel:' + e.id;
      if (a.opponent) b.removeBuff(a.opponent, key);
      a.opponent = u;
      if (!u) { b.removeBuff(e, key); return; }
      b.addBuff(e, { key, mods: { defPct: bb['duel.cchmpn_t_buff_self.def'], taunt: bb['duel.cchmpn_t_buff_self.taunt_level'] } });
      b.addBuff(u, { key, mods: { defPct: bb['duel.cchmpn_t_buff_blocker.def'] } });
    },
    death(c, b, e, a) { if (a.opponent) b.removeBuff(a.opponent, 'is:duel:' + e.id); },
  }));
  if (f === 'agporc' || f === 'agball') add(f === 'agporc' ? '浮空失衡后失去护甲' : '浮空失衡后跌倒、减防与范围真伤', () => ({
    spawn(b, e) {
      b.addBuff(e, { key: 'is:mask', mods: { defFlat: bb['DefUp.def'], resFlat: bb['DefUp.magic_resistance'] ?? 0,
        moveMul: bb['DefUp.move_speed'] ?? 1 } });
    },
    tick(b, e, a) {
      if (a.done || !(e.s.flags.levitate || unbalancedNow(b, e))) return;
      a.done = true;
      b.removeBuff(e, 'is:mask');
      if (f === 'agporc') return;
      b.applyStatus(e, 'stun', { duration: bb['FallDownDamage.confused_duration'], source: e });
      for (const o of b.enemiesInRadius(e.x, e.y, bb['FallDownDamage.range_radius'])) {
        if (o !== e) hurt(b, e, o, bb['FallDownDamage.pure_value'], 'true');
      }
    },
  }));
}

function fieldEffects({ family: f, add, bb }) {
  if (f === 'obsv' || f === 'dusrch') {
    const camou = f === 'dusrch';
    const range = bb['antiinvi.range_radius'] ?? bb['aura.range_radius'];
    add(camou ? '使范围内隐匿和迷彩失效' : '使范围内隐匿失效', () => ({
      iv: 0.2,
      tick(b, e) {
        for (const u of b.alliesInRadius(e.x, e.y, range)) {
          auraBuff(b, u, camou ? 'is:spotlight' : 'is:observe', 0.2, null, { revealStealth: true, revealCamou: camou });
        }
      },
    }));
  }
  if (f === 'byokai') add('死亡时强化全场干员攻速和防御', () => ({
    death(c, b) {
      if (c.reason !== 'killed') return;
      for (const u of b.allies()) b.addBuff(u, {
        key: 'is:moraleDrone', duration: bb['buff.duration'], mods: { aspd: bb['buff.attack_speed'], defPct: bb['buff.def'] },
      });
    },
  }));
  if (f === 'mhshep') add('休憩与受击唤醒附近角兽', () => ({
    spawn(b, e) {
      e.profile.noAttack = true;
      b.addBuff(e, { key: 'is:rest', duration: bb['Revive.unmovable_duration'], flags: { noMove: true } });
      e.mem.wakeHerd = () => {
        delete e.mem.wakeHerd;
        e.profile.noAttack = false;
        b.removeBuff(e, 'is:rest');
        b.addBuff(e, { key: 'is:awake', mods: { moveMul: bb['Revive.move_speed'] } });
      };
    },
    taken(c, b, e) {
      if (!e.mem.wakeHerd || e.hpRatio > bb['Revive.hp_ratio'] || isHpLoss(c.dmg)) return;
      e.mem.wakeHerd();
      // [ASSUMED] Local wake radius follows the native nearby-enemy radius.
      for (const o of b.enemiesInRadius(e.x, e.y, BOOM_RADIUS)) o.mem.wakeHerd?.();
    },
  }));
  if (f === 'adsham') add('周期强化最大生命最高的其他敌人', ab => {
    const pick = (b, e) => b.aliveEnemies().filter(o => o !== e && !o.hidden && !o.findBuff('is:bloodlust'))
      .sort((u, v) => v.s.maxHp - u.s.maxHp || u.id - v.id)[0];
    return skill(ab.sk.buffEnemy, (b, e, a) => {
      const target = pick(b, e);
      if (target) b.addBuff(target, { key: 'is:bloodlust', duration: a.sk.bb.duration,
        mods: { aspd: 100 * (a.sk.bb.attack_speed - 1), moveMul: a.sk.bb.move_speed } });
    }, { cond: (b, e) => !!pick(b, e) });
  });
  if (f === 'trspsb') add('强化周围非领袖地面敌人', () => ({
    iv: 0.25,
    tick(b, e) {
      const mul = 1 - bb['Aura.damage_resistance'];
      for (const o of b.enemiesInRadius(e.x, e.y, e.base.rangeRadius)) {
        if (o === e || o.isFlying || o.def.rank === 'BOSS' || o.findBuff('is:drunk')) continue;
        b.addBuff(o, { key: 'is:drunk', duration: bb['Aura.duration'], mods: {
          aspd: bb['Aura.attack_speed'], moveMul: bb['Aura.move_speed'], physTakenMul: mul, artsTakenMul: mul,
        } });
      }
    },
  }));
  if (f === 'nsheat') add('周围持续灼燃损伤', () => ({
    iv: 1,
    tick(b, e) {
      const r = bb['Damage.range_radius'];
      for (const u of [...areaAllies(b, e, e.x, e.y, r), ...b.enemiesInRadius(e.x, e.y, r)]) {
        if (u !== e) elem(b, e, u, 'burn', e.s.atk * bb['Damage.ep_damage_ratio']);
      }
    },
  }));
  if (f === 'trtrsl') add('受击闪光晕眩', ({ sk: { Shine: s } }) => ({
    taken(c, b, e, a) {
      if (a.fired || !(c.amount > 0 && e.hp > 0) || isHpLoss(c.dmg)) return;
      a.fired = true;
      castSlot(b, e, s);
      for (const u of areaAllies(b, e, e.x, e.y, s.bb.range_radius)) b.applyStatus(u, 'stun', { source: e, duration: s.bb.stun });
    },
  }));
}

export function rogueActions(ctx) {
  volleys(ctx);
  defence(ctx);
  fieldEffects(ctx);
}
