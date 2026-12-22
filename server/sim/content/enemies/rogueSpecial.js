// IS effects depending on more than a normal attack. Never simulate an absent map
// object, a hidden phase or an elemental gauge that the engine does not implement.
import { isHpLoss, periodicDamage } from '../../attack.js';
import { enemyStealthed } from '../../targeting.js';
import { areaAllies, auraBuff, BOOM_RADIUS, castSlot, elem, hurt, nthOf } from './helpers.js';
import { deathBoom, skill } from './archetypes.js';

function explosion(b, e, radius, amount, type, element = null, elemental = 0) {
  b.fx('explode', { x: e.x, y: e.y, id: e.id, r: radius, kind: 'deathBoom' });
  for (const u of areaAllies(b, e, e.x, e.y, radius)) {
    hurt(b, e, u, amount, type);
    if (element && u.alive) elem(b, e, u, element, elemental);
  }
}

function blasts({ family: f, add, bb, sk, sil }) {
  // [ASSUMED] Use the engine's death-blast radius when the skill has no radius field.
  if (['csbln', 'bmbmot', 'shorsm', 'vtzepl', 'eslime', 'cbterm', 'spslme', 'dybgzd', 'ltlntc', 'duspfr'].includes(f)) {
    const scale = bb['boom.atk_scale'] ?? bb['Boom.atk_scale'] ?? sk.DeadBoom?.bb.atk_scale;
    const type = f === 'shorsm' ? 'true' : ['bmbmot', 'vtzepl', 'cbterm'].includes(f) ? 'phys' : 'arts';
    const radius = bb['boom.projectile_range'] ?? BOOM_RADIUS;
    if (scale > 0) add('死亡爆炸' + (f === 'csbln' ? '与神经损伤' : f === 'bmbmot' ? '与侵蚀损伤' : ''), () => {
      const canSilence = sil('死亡') || sil('被摧毁');
      if (!['csbln', 'bmbmot', 'vtzepl', 'ltlntc'].includes(f)) {
        return deathBoom({ scale, type, r: radius, sil: canSilence, noAir: false });
      }
      return {
        sil: canSilence,
        death(c, b, e) {
          if (c.reason !== 'killed') return;
          const element = f === 'csbln' ? 'neural' : f === 'bmbmot' ? 'erosion' : null;
          explosion(b, e, radius, e.s.atk * scale, type, element,
            (bb['boom.ep_damage_ratio'] ?? bb['Boom.ep_damage_ratio'] ?? 0) * e.s.atk);
          if (f === 'ltlntc' || f === 'vtzepl') {
            for (const v of b.enemiesInRadius(e.x, e.y, radius)) if (v !== e) hurt(b, e, v, e.s.atk * scale, type);
          }
        },
      };
    });
  }
  if (f === 'bomscr' || f === 'cnvpcar') add('阻挡自爆与灼燃损伤', () => ({
    sil: sil('爆炸'),
    blocked(c, b, e, a) {
      if (a.fired) return;
      a.fired = true;
      const amount = bb['boom.attack@s2mode_boom_atk'] ?? bb['killed.atk_scale'] * e.s.atk;
      const burn = bb['boom.attack@s2mode_ep_fire_damage'] ?? bb['killed.ep_damage_ratio'] * e.s.atk;
      explosion(b, e, BOOM_RADIUS, amount, 'arts', 'burn', burn);
      b.kill(e);
    },
  }));
  if (f === 'dsurch' && sk.Stab && bb['damage_trigger.hp_ratio'] > 0) add('每损失一定生命触发法伤和神经损伤', ab => ({
    taken(c, b, e, a) {
      const s = ab.sk.Stab;
      const crossed = Math.floor((1 - e.hpRatio + 1e-9) / bb['damage_trigger.hp_ratio']);
      // Each original HP threshold can trigger at most once, even on chained injury hooks.
      const times = Math.min(7, crossed - (a.triggers ?? 0));
      if (times <= 0) return;
      a.triggers = crossed;
      for (let i = 0; i < times && e.alive; i++) {
        castSlot(b, e, s);
        explosion(b, e, BOOM_RADIUS, e.s.atk * s.bb.atk_scale, 'arts', 'neural', e.s.atk * s.bb.ep_damage_ratio);
      }
    },
  }));
}

function alertAndStandby({ family: f, add, bb, sk }) {
  if (f === 'dbskar' || f === 'dmgswd' || f === 'dslntc') {
    const reap = f === 'dslntc';
    const hold = bb[reap ? 'sleepwalking.unmove_duration' : 'revive.unmove_duration'];
    add(reap ? '受伤苏醒、持续失血与神经损伤' : '待命与临战', () => ({
      spawn(b, e) {
        e.profile.noAttack = true;
        if (hold > 0) b.addBuff(e, { key: 'is:standby', duration: hold, flags: { noMove: true } });
        e.mem.isAlert = () => {
          delete e.mem.isAlert;
          e.profile.noAttack = false;
          b.removeBuff(e, 'is:standby');
          b.addBuff(e, { key: 'is:alert', mods: { moveMul: bb['revive.move_speed'] } });
        };
        if (f === 'dbskar') e.profile.maxTargets = 2;
      },
      taken(c, b, e) { if (c.amount > 0) e.mem.isAlert?.(); },
      iv: bb['scream.interval'] ?? 1,
      tick(b, e) {
        if (!reap || e.mem.isAlert || e.hidden) return;
        for (const u of areaAllies(b, e, e.x, e.y, BOOM_RADIUS)) elem(b, e, u, 'neural', e.s.atk * bb['scream.ep_damage_ratio']);
        b.dealHPLose({ source: null, target: e, amount: e.s.maxHp * bb['revive.hp_ratio'] });
      },
    }));
  }
  if (f === 'dscout' && sk.Awake) add('受伤警报、全场强化并唤醒待命单位', ab => ({
    taken(c, b, e, a) {
      if (!e.alive || a.fired || e.hpRatio > bb['warn.hp_ratio']) return;
      a.fired = true;
      const s = ab.sk.Awake;
      castSlot(b, e, s);
      for (const o of b.aliveEnemies()) {
        o.mem.isAlert?.();
        b.addBuff(o, { key: 'is:alarm:' + e.id, mods: { atkPct: s.bb.atk, defPct: s.bb.def } });
      }
    },
  }));
}

function support({ family: f, bb, sk, add }) {
  if (f === 'hlsprt' && sk.RangeHeal) add('定时群体治疗', ab => skill(ab.sk.RangeHeal, (b, e, a) => {
    const s = a.sk.bb;
    const injured = b.enemiesInRadius(e.x, e.y, s.range_radius).filter(o => o.hpRatio < 1);
    injured.sort((u, v) => u.hpRatio - v.hpRatio || u.id - v.id);
    for (const target of injured.slice(0, s.max_target)) b.heal({ source: e, target, amount: e.s.atk * s.heal_scale });
  }));
  if (f === 'hlsttu') add('周围敌人每秒获得屏障', () => ({
    iv: bb['CircleShield.interval'],
    tick(b, e) {
      for (const o of b.enemiesInRadius(e.x, e.y, bb['CircleShield.range_radius'])) {
        const held = o.findBuff('is:shrine')?.shield ?? 0;
        const cap = o.s.maxHp * bb['CircleShield.shield_max_rate'];
        if (held < cap) b.addBuff(o, { key: 'is:shrine', shield: Math.min(cap, held + o.s.maxHp * bb['CircleShield.shield_add_rate']) });
      }
    },
  }));
  if (f === 'defspd') add('防御与回复光环', () => ({
    iv: 0.25, sil: true,
    tick(b, e) {
      for (const o of b.enemiesInRadius(e.x, e.y, e.base.rangeRadius)) {
        if (o !== e) auraBuff(b, o, 'is:anvil', 0.25, { defFlat: bb['DefAndHpRecoveryUp.def'], hpRegen: bb['DefAndHpRecoveryUp.hp_recovery_per_sec'] });
      }
    },
  }));
  if (f === 'vofwiz') add('防御提升、全场攻速光环', () => ({
    spawn(b, e) { b.addBuff(e, { key: 'is:confined', mods: { defFlat: bb['confinement.def'] } }); },
    iv: 0.25,
    tick(b, e) {
      for (const o of b.aliveEnemies()) if (o !== e) auraBuff(b, o, 'is:morale', 0.25, { aspd: bb['atkspeedup.attack_speed'] });
    },
  }));
  if (f === 'sotidp') add('全场攻击防御强化', () => ({
    iv: 0.25,
    tick(b) {
      for (const o of b.aliveEnemies()) auraBuff(b, o, 'is:strength', 0.25, { atkPct: bb['strength.atk'], defFlat: bb['strength.def'] });
    },
  }));
  if (['sotisc', 'sotisp', 'soticn', 'sotiab'].includes(f)) add('响应传令兵强化', () => ({
    iv: 0.25,
    tick(b, e) {
      if (e.findBuff('is:strength')) auraBuff(b, e, 'is:strengthExtra', 0.25, {
        moveMul: 1 + (bb['strength.move_speed'] ?? 0), atkPct: bb['strength.atk'] ?? 0,
        aspd: bb['strength.attack_speed'] ?? 0, maxTargets: f === 'sotisp' ? 1 : 0,
      });
    },
  }));
}

function attrition({ family: f, bb, add }) {
  if (bb['periodic_damage.damage'] > 0) add('每秒损失生命', () => ({
    iv: 1,
    tick(b, e) { b.dealDamage({ source: null, target: e, ...periodicDamage(bb['periodic_damage.damage']) }); },
  }));
  if (f === 'shjagr' || f === 'synut') add(f === 'shjagr' ? '阻挡时持续失血' : '持续失血', () => ({
    iv: bb['block.interval'] ?? 1,
    tick(b, e) {
      if (f === 'shjagr' && !e.blockedBy) return;
      b.dealHPLose({ source: null, target: e, amount: bb['EpDamage.damage'] ?? e.s.maxHp * bb['block.hp_ratio'] });
    },
  }));
  if (f === 'shcolo') add('受击叠加生命流失', () => ({
    taken(c, b, e, a) { if (!isHpLoss(c.dmg)) a.n = (a.n ?? 0) + 1; },
    iv: bb['HpReduce.interval'],
    tick(b, e, a) {
      const n = Math.min(bb['HpReduce.max_stack_cnt'], Math.floor((a.n ?? 0) / bb['HpReduce.attack_time']));
      if (n > 0) b.dealHPLose({ source: null, target: e, amount: bb['HpReduce.damage'] * n });
    },
  }));
  const expires = bb['SelfDestruction.duration'] ?? bb['Suicide.duration'];
  if (expires > 0) add('计时离场', () => ({
    tick(b, e) { if (b.time >= e.deployedAt + expires - 1e-9) b._remove(e, 'expired'); },
  }));
}

/** Rules independent of a specific stage layout. */
export function special(ctx) {
  const { family: f, add, bb, sk } = ctx;
  blasts(ctx);
  alertAndStandby(ctx);
  support(ctx);
  attrition(ctx);
  if (f === 'smwiz') add('停攻加速、攻击重置', () => ({
    tick(b, e, a) {
      const fast = b.time - Math.max(e.deployedAt, e.lastAttackAt ?? 0) >= bb['SpeedUp.duration'];
      if (!!a.fast === fast) return;
      a.fast = fast;
      if (fast) b.addBuff(e, { key: 'is:sprint', mods: { moveMul: 1 + bb['SpeedUp.move_speed'] } });
      else b.removeBuff(e, 'is:sprint');
    },
  }));
  if (f === 'mmjump') add('首次阻挡起飞、落地减防', () => ({
    blocked(c, b, e, a) {
      if (a.fired) return;
      a.fired = true;
      b._unblock(e);
      b.addBuff(e, { key: 'is:jump', flags: { float: true, unblockable: true }, duration: bb['Armor.attack@fly_duration'],
        onRemove() { if (e.alive) b.addBuff(e, { key: 'is:landed', mods: { defFlat: bb['Armor.def'] } }); } });
    },
  }));
  if (f === 'cnvdnc') add('法术与灼燃光环，显形时扩张', () => ({
    iv: 1,
    tick(b, e) {
      const aura = enemyStealthed(e) ? 'aura.' : 'aura2.';
      for (const u of areaAllies(b, e, e.x, e.y, bb[aura + 'range_radius'])) {
        hurt(b, e, u, bb[aura + 'atk_scale'] * e.s.atk, 'arts');
        elem(b, e, u, 'burn', bb[aura + 'ep_damage_ratio'] * e.s.atk);
      }
    },
  }));
  if (f === 'nhapos') add('污染秽蚀', () => ({
    iv: 1,
    tick(b, e) {
      for (const u of b.alliesInRadius(e.x, e.y, bb['PollutedArea.range_Radius'])) {
        if (b.time - (u.mem.pollutedAt ?? -Infinity) < 1 - 1e-6) continue;
        u.mem.pollutedAt = b.time;
        const amount = u.ground ? bb['PollutedArea.Polluted_damage_low'] : bb['PollutedArea.Polluted_damage_high'];
        hurt(b, e, u, amount, 'true', { ignoreSelect: true, tags: ['pollution'] });
      }
    },
  }));
  if (f === 'sotiwz' && sk.Immo) add('周期范围法术伤害', ab => skill(ab.sk.Immo, (b, e, a) => {
    for (const u of areaAllies(b, e, e.x, e.y, e.base.rangeRadius)) hurt(b, e, u, e.s.atk * a.sk.bb.atk_scale, 'arts');
  }));
  if (sk.BloodHit) add('蓄力流血', ({ sk: { BloodHit: s } }) => ({
    sil: true,
    before(c, b, e, a) {
      a.n = (a.n ?? 0) + 1;
      a.power = a.n % nthOf(s) === 0;
      if (a.power) castSlot(b, e, s);
    },
    dealt(c, b, e, a) {
      if (!a.power) return;
      b.addBuff(c.target, {
        key: 'ab:bleed', duration: s.bb.blood_duration, interval: 1, visible: true,
        onTick({ unit }) { b.dealHPLose({ source: e, target: unit, amount: s.bb.blood_value }); },
      });
    },
  }));
}
