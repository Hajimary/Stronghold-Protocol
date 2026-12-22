// Abilities that do not require the original stage's controllers or victory scripts.
// Use the deployed level's blackboard, not another form's parameters from a shared page.
import { cleanseAbnormal } from '../kits/shared/tier6.js';
import { rogueFaith } from './rogueFaith.js';
import { hypot } from '../../detmath.js';
import { isHpLoss } from '../../attack.js';
import {
  areaAllies, areaAlliesInTiles, auraBuff, byPriority, fieldAllies, hurt, lpLoss, nthOf, spawnChildren, targetsNear, watchDeaths,
} from './helpers.js';
import {
  blinkForward, deathBoom, enemyAura, ep, lowHpBuff, maxTargets, nthAttackPower, nthAttackStatus, onHitStatus, reborn, skill, unblockable,
} from './archetypes.js';

const globalAttack = () => ({ spawn(b, e) { e.base.rangeRadius = 99; e.profile.melee = false; } });
const healRatio = (b, e, ratio) => b.heal({ source: e, target: e, amount: e.s.maxHp * ratio, self: true });
const cold = (b, e, u, duration) => b.applyStatus(u, 'cold', { duration, source: e });
const coldStrike = duration => onHitStatus('cold', duration);
const iceBonus = scale => ({ hitOut(c) {
  if (c.dmg.isAttack && c.target?.s.flags.freeze) c.dmg.amount *= scale;
} });

function lock({ t, sk }) {
  const shield = sk.shield;
  const key = 'is:lockBarrier';
  // The shield refresh interval and the summon interval are separate clocks.
  return [globalAttack(), unblockable(), {
    spawn(b, e) { b.addBuff(e, { key: 'is:lockBody', flags: { noMove: true, noDisplace: true } }); },
    iv: 1,
    tick(b, e) { healRatio(b, e, t['hprecovery.hp_recovery_per_sec_by_max_hp_ratio']); },
    taken(c, b, e, a) {
      if (!e.alive || isHpLoss(c.dmg) || !c.source || c.source.side !== 'ally') return;
      a.hits = (a.hits || 0) + 1;
      if (a.hits === t['aoetrigger.warning_stack_cnt']) b.fx('telegraph', { id: e.id, x: e.x, y: e.y, kind: 'lock' });
      if (a.hits < t['aoetrigger.stack_cnt']) return;
      a.hits = 0;
      for (const u of fieldAllies(b, e)) hurt(b, e, u, e.s.atk * t['aoe.atk_scale'], 'arts');
    },
  }, skill(shield, (b, e) => {
    b.addBuff(e, { key, shield: e.s.maxHp * shield.bb.hp_ratio, flags: { disarm: true }, visible: true,
      refresh: 'replace', observeInjury: c => {
        if (!(c.buff.shield > 0)) b.removeBuff(e, key);
      } });
  }, { cond: (b, e) => !e.findBuff(key) }), {
    iv: 0.2, tick(b, e) {
      if (!e.findBuff(key)) return;
      for (const u of b.enemies) if (u !== e && u.alive) {
        auraBuff(b, u, 'is:lockSpeed', 0.2, { moveMul: t['movespeedup.move_speed'] });
      }
    },
  }, skill(sk.Doom, (b, e) => lpLoss(b, -sk.Doom.bb.value, 'lockDoom', e))];
}

function howl({ sk }) {
  const s = sk.Multi;
  return [{
    spawn(b, e) {
      e.profile.blockFree = true;
      e.profile.targetOrder = (x, y) => y.s.blockCnt - x.s.blockCnt;
    },
  }, skill(s, (b, e) => {
    const near = areaAllies(b, e, e.x, e.y, e.base.rangeRadius);
    if (near.length) {
      const amount = e.s.atk * s.bb.atk_scale_range / near.length;
      for (const u of near) hurt(b, e, u, amount);
    } else {
      for (const u of fieldAllies(b, e)) {
        hurt(b, e, u, e.s.atk * s.bb.atk_scale);
        if (u.alive) b.applyStatus(u, 'stun', { duration: s.bb.stun, source: e });
      }
    }
  })];
}

function frost({ t, sk }, family) {
  const blast = sk.ArcticBlast;
  const ice = sk.IceBurst;
  const list = [];
  let second = false;
  if (blast) list.push(skill(blast, (b, e) => {
    for (const u of areaAllies(b, e, e.x, e.y, blast.bb.range_radius)) {
      hurt(b, e, u, e.s.atk * blast.bb.atk_scale, 'arts');
      if (u.alive) b.addBuff(u, { key: 'is:arctic', duration: blast.bb.duration, mods: { aspd: blast.bb.attack_speed } });
    }
  }));
  if (ice) {
    list.push(coldStrike(t['attackfreeze.freeze']));
    for (const [s, form] of [[ice, false], [sk['IceBurst[Reborn]'], true]]) {
      if (!s) continue;
      list.push(skill(s, (b, e) => {
        // PRTS: 寒灾 2.6 tiles, 冬痕 2 / 3.3 tiles. Only 冬痕 doubles against frozen units.
        const radius = family === 'flwitch' ? 2.6 : form ? 3.3 : 2;
        b.fx('explode', { x: e.x, y: e.y, kind: 'ice', r: radius });
        for (const u of areaAllies(b, e, e.x, e.y, radius)) {
          const bonus = u.s.flags.freeze ? (s.bb['frstar2_s.atk_scale'] ?? 1) : 1;
          hurt(b, e, u, e.s.atk * s.bb.atk_scale * bonus, 'arts');
          if (u.alive) cold(b, e, u, s.bb.freeze);
        }
      }, { cond: () => second === form }));
    }
  }
  if (family !== 'flwitch') list.push(reborn({
    dur: t['reborn.duration'], invincible: t['reborn.reborn_invincible.duration'] ?? 0,
    onReborn(b, e) {
      second = true;
      b.addBuff(e, { key: 'is:iceRebirth', persist: true, mods: { atkPct: t['reborn.atk'] } });
    },
  }));
  return list;
}

function icePair({ t }, family) {
  // The surviving sibling inherits the other's passive exactly once.
  let inherited = false;
  const frost = coldStrike(t['combat.attack@freeze']);
  const crush = iceBonus(t['damagescaletofrozen.atk_scale']);
  const ranged = family === 'csicer';
  return [ranged ? frost : crush, {
    spawn: watchDeaths,
    otherDeath(c, b, e) {
      if (inherited || c.unit?.def.raw?.sourceKey?.split('_')[2] !== (ranged ? 'csicem' : 'csicer')) return;
      inherited = true;
      b.addBuff(e, { key: 'is:icePair', mods: { aspd: t['triggerrage.attack_speed'], moveMul: 1 + t['triggerrage.move_speed'] } });
    },
    dealt(c, b, e) { if (inherited && !ranged && c.target.alive) cold(b, e, c.target, t['combat.attack@freeze']); },
    hitOut(c) { if (inherited && ranged) crush.hitOut(c); },
  }];
}

function playwright({ sk, t }) {
  const rage = e => e.hpRatio < t['rage.hp_ratio'];
  return [globalAttack(), unblockable(), {
    taken(c, b, e, a) {
      if (rage(e) && !a.active && e.alive) {
        a.active = true;
        b.addBuff(e, { key: 'is:writer', mods: { defPct: t['rage.def'], resFlat: e.base.res * t['rage.magic_resistance'] } });
      }
    },
    hitOut(c, b, e) {
      if (e.findBuff('is:writer')) c.dmg.mul *= t['rage.damage_scale'];
      if (!c.dmg.isAttack) return;
      const u = c.target;
      for (const v of areaAlliesInTiles(b, e, u.tileR, u.tileC, 'plus', 1)) {
        if (v !== u) hurt(b, e, v, e.s.atk, 'arts');
      }
    },
  }, ...[sk.aoe, sk['aoe[rage]']].map((s, i) => skill(s, (b, e) => {
    for (const u of fieldAllies(b, e)) hurt(b, e, u, e.s.atk * s.bb.atk_scale, 'arts');
  }, { cond: (b, e) => !!e.findBuff('is:writer') === Boolean(i) }))];
}

function reduceDef(amount) {
  return { dealt(c, b) {
    if (c.target.alive) b.addBuff(c.target, { key: 'is:defDown', refresh: 'stack', maxStacks: 999, mods: { defFlat: amount } });
  } };
}
function multiAttack(n) {
  return { dealt(c, b, e) {
    const count = n(e);
    for (let i = 1; i < count && c.target.alive; i++) {
      hurt(b, e, c.target, e.s.atk, c.dmg.type, { canDodge: true, isSkill: false });
    }
  } };
}


function bow({ sk }, arts) {
  const s = sk.CriticalHit;
  // Do not give the standalone handbook body a stage-specific invulnerability timer.
  return [unblockable(), skill(s, (b, e) => {
    const [u] = byPriority(e, targetsNear(b, e, e.base.rangeRadius));
    if (u) hurt(b, e, u, e.s.atk * s.bb.atk_scale, arts ? 'arts' : 'phys', { canDodge: true });
  }, { turn: { atk: true } })];
}

function wind({ t, sk }) {
  const s = sk.WindMove;
  return [skill(s, (b, e) => {
    b.addBuff(e, { key: 'is:wind', duration: backed(b, e) ? s.bb.lb_duration : s.bb.duration, flags: { unblockable: true },
      mods: { moveMul: 1 + s.bb.move_speed }, interval: t['WindDamage.interval'],
      onTick: () => {
        for (const u of areaAllies(b, e, e.x, e.y, t['WindDamage.range_radius'])) {
          hurt(b, e, u, e.s.atk * t['WindDamage.atk_scale']);
        }
      } });
  }, { cond: (b, e) => !!e.blockedBy })];
}

function patriot({ t }) {
  return [
    enemyAura(99, 'is:strength', { atkPct: t['strength.atk'], defFlat: t['strength.def'] }, false),
    { spawn(b, e) {
      b.addBuff(e, { key: 'is:march', persist: true, mods: { atkPct: t['shield.atk'], defPct: t['shield.def'],
        resFlat: e.base.res * t['shield.magic_resistance'], taunt: t['taunt.taunt_level'] } });
    } },
    multiAttack(e => e.findBuff('is:march') ? 4 : 1),
    reborn({ dur: t['reborn.duration'], invincible: t['reborn.patrt_t_state_2[reborn_invincible].duration'],
      onKo(b, e) { b.removeBuff(e, 'is:march'); },
      onReborn(b, e) {
        e.profile.melee = false;
        e.base.rangeRadius = Math.max(e.base.rangeRadius, e.def.raw.stats.rawRangeRadius);
      } }),
  ];
}

function summons(record, ab) {
  const id = ab.tS['SummonMark.enemy_key'];
  const child = record.rogueChildren?.find(c => typeof c === 'string' ? c === id : c.sourceKey === id);
  const key = typeof child === 'string' ? child : child?.key;
  const s = ab.sk.Summon;
  const spawn = (b, e) => {
    const room = ab.t['SummonMark.limit_amount'] - b.enemies.filter(o => o.alive && o.defId === key).length;
    if (key && room > 0) spawnChildren(b, e, key, Math.min(s.bb.cnt, room));
  };
  return {
    attack(c, b, e, a) {
      a.times = (a.times || 0) + 1;
      if (a.times % nthOf(s) === 0) spawn(b, e);
    },
    taken(c, b, e, a) {
      if (!e.alive || isHpLoss(c.dmg)) return;
      a.hits = (a.hits || 0) + 1;
      if (a.hits % ab.t['SummonMark.damage_counter'] === 0) spawn(b, e);
    },
  };
}

function machinist({ t, sk }) {
  const key = 'is:machineShield';
  const shield = (b, e, amount) => b.addBuff(e, {
    key, refresh: 'replace', shield: amount, shieldType: ['arts', 'phys'], visible: true,
  });
  return [{
    spawn(b, e) { shield(b, e, t['Shield.dynamic']); },
    iv: 0.2,
    tick(b, e) {
      for (const u of b.aliveEnemies()) if (u !== e && u.def.tags?.includes('machine')) {
        auraBuff(b, u, 'is:machineAtk', 0.2, { atkPct: t['Aura.atk'] });
      }
      if (e.findBuff(key)?.shield > 0) for (const u of b.enemiesInRadius(e.x, e.y, e.base.rangeRadius)) {
        if (u !== e) auraBuff(b, u, 'is:machineHidden', 0.2, null, { stealth: true });
      }
    },
  }, skill(sk.RefreshShield, (b, e) => shield(b, e, sk.RefreshShield.bb.dynamic))];
}

function hostileMedic({ t }) {
  return [{
    tick(b, e) {
      if (e.atkCd > 0 || e.hidden || e.s.flags.stun || e.s.flags.disarm || e.s.flags.freeze) return;
      const targets = b.enemiesInRadius(e.x, e.y, e.base.rangeRadius).filter(u => !u.bossPool && u.hp < u.s.maxHp);
      if (!targets.length) return;
      targets.sort((a, b) => a.hpRatio - b.hpRatio || a.id - b.id);
      for (const u of targets.slice(0, 3)) b.heal({ source: e, target: u, amount: e.s.atk });
      e.atkCd = e.s.interval;
    },
  }, {
    iv: 0.5, tick(b) {
      for (const u of b.aliveEnemies()) if (u.base.hpRecoveryPerSec > 0) {
        auraBuff(b, u, 'is:medicAura', 0.5, { hpRegen: u.base.hpRecoveryPerSec * t['healaura.hp_recovery_per_sec'] });
      }
    },
  }];
}

function guardVulnerability({ t }) {
  return {
    tick(b, e) {
      if (!e.blockedBy) return;
      const mul = backed(b, e) ? t['1.lb_damage_scale'] : t['1.damage_scale'];
      for (const u of [e, e.blockedBy]) {
        auraBuff(b, u, 'is:spearWeak', 0.04, { physTakenMul: mul, artsTakenMul: mul });
      }
    }, iv: 0.04,
  };
}

function focus({ t }) {
  const key = 'is:focus';
  return {
    spawn(b, e) { e.profile.dmgType = 'arts'; },
    attack(c, b, e, a) {
      const target = c.targets[0];
      if (!target) return;
      if (target !== a.target || target.deploySeq !== a.seq) b.removeBuff(e, key);
      a.target = target;
      a.seq = target.deploySeq;
      b.addBuff(e, { key, refresh: 'stack', duration: t['Funnel_common.attack@duration'],
        maxStacks: t['Funnel_common.attack@max_stack_cnt'], mods: { aspd: t['Funnel_common.attack@attack_speed'] } });
    },
  };
}

// PRTS /w/梅菲斯特，“歌者” describes the lifecycle. This stage has its own
// dust damage, stack cap, dormancy timer and recovery. Each stack expires independently.
function singer({ t, sk }) {
  const poison = sk.Poison.bb;
  let phase = 1, lost = 0, wakeAt = Infinity;
  const expiries = [];
  const sleep = reborn({
    dur: t['reborn.duration'], invincible: t['reborn.smephi_t_state_2[reborn_invincible].duration'],
    onKo() { phase = 0; },
    onReborn(b, e) {
      phase = 2;
      wakeAt = b.time + t['reborn.smephi_suicide_after_buff.duration'];
      b.addBuff(e, { key: 'is:sleep', flags: { disarm: true, noMove: true }, mods: {
        defFlat: t['shield.def'], resFlat: t['shield.magic_resistance'], hpRegen: t['reborn.smephi_heal[sheild].value'],
      } });
    },
  });
  function wake(b, e) {
    phase = 0;
    const dur = sk['smephi_state_3[recover]'].bb.duration;
    const revive = reborn({ dur, invincible: dur, hpRatio: Math.max(t['reborn.min_hp_ratio'], e.hpRatio),
      onReborn(b, e) {
        phase = 3;
        lost = 0;
        b.addBuff(e, { key: 'is:rage', mods: { atkPct: t['reborn.smephi_t_state_3[reborn].atk'] } });
      },
    });
    b.removeBuff(e, 'is:sleep');
    return revive.killed(null, b, e, {});
  }
  return [unblockable(), maxTargets(2), {
    spawn(b, e) { e.profile.dmgType = 'arts'; },
    killed(c, b, e) {
      if (phase === 1) return sleep.killed(c, b, e, {});
      if (phase === 2) return wake(b, e);
      return false;
    },
    taken(c, b, e) {
      if (phase !== 1 && phase !== 3) return;
      const ratio = phase === 1 ? t['poison_trigger_giver.hp_ratio'] : t['reborn.smephi_t[poison].hp_ratio'];
      const duration = phase === 1 ? t['poison_trigger_giver.smephi_poison_trigger.duration']
        : t['reborn.smephi_t[poison].smephi_poison_trigger.duration'];
      lost += Math.min(1, c.amount / e.s.maxHp);
      while (lost >= ratio - 1e-9) {
        lost -= ratio;
        if (expiries.length === poison.max_stack_cnt) expiries.shift();
        expiries.push(b.time + duration);
      }
    },
    iv: 0.2,
    tick(b, e) {
      if (phase === 2 && b.time >= wakeAt - 1e-8) wake(b, e);
      if (phase !== 1 && phase !== 3) return;
      const p = phase === 1 ? 'rage_aura.' : 'rage_aura_state_3.';
      for (const u of b.aliveEnemies()) if (u.def.tags?.includes('mutant')) {
        auraBuff(b, u, 'is:hostAura', 0.2, { atkPct: t[p + 'atk'], aspd: t[p + 'attack_speed'] });
      }
    },
  }, {
    iv: t['poison_trigger_giver.smephi_poison_trigger.interval'],
    tick(b) {
      while (expiries.length && expiries[0] < b.time - 1e-8) expiries.shift();
      if (expiries.length) for (const u of b.allies()) {
        if (!u.hidden) hurt(b, null, u, poison.damage * expiries.length, 'true', { ignoreSelect: true });
      }
    },
  }];
}

// Only the independently deployable first form. Energy is released as distinct
// arts hits, so each goes through resistance and shields in turn.
function casterCharge({ t }) {
  return {
    charges: 0, readyAt: 0,
    spawn(b, e) { e.profile.dmgType = 'arts'; },
    tick(b, e, a) {
      if (a.charges === t['M0ChargeAttack.times'] || e.atkCd > 0 || b.time < a.readyAt || e.hidden ||
        e.s.flags.stun || e.s.flags.freeze || e.s.flags.disarm || e.blockedBy || targetsNear(b, e, e.base.rangeRadius).length) return;
      a.charges++;
      a.readyAt = b.time + t['M0ChargeAttack.cooldown'];
      e.atkCd = e.s.interval;
    },
    hitIn(c, b, e, a) {
      if (c.dmg.type === 'phys' || c.dmg.type === 'arts') c.dmg.mul *= 1 - a.charges * t['Resistance.damage_resistance'];
    },
    attack(c, b, e, a) {
      const u = c.targets[0];
      if (!u) return;
      const count = a.charges;
      a.charges = 0;
      for (let i = 0; i < count && u.alive; i++) hurt(b, e, u, e.s.atk, 'arts', { canDodge: true, isSkill: false });
    },
  };
}

const generals = new Map([['dyyrzf', 'dylbgg'], ['dyhlgy', 'dylbgg'], ['dyyrz2', 'dylbg2'], ['dyhlg2', 'dylbg2']]);
const allyFamily = e => e.def.raw?.sourceKey?.split('_')[2];
function backed(b, e) {
  const leader = generals.get(allyFamily(e));
  return b.aliveEnemies().some(u => allyFamily(u) === leader);
}

function firstAid({ t, sk }, family) {
  const party = (b, e) => b.aliveEnemies().filter(u => u === e ||
    (generals.get(allyFamily(u)) === family && !u.findBuff('is:wind')));
  return [{
    hitIn(c, b, e) {
      if (c.dmg.type !== 'phys' && c.dmg.type !== 'arts') return;
      for (const u of party(b, e)) if (u !== e) c.dmg.mul *= 1 - t['GlobalDyBuff.damage_resistance'];
    },
  }, skill(sk.FirstAid, (b, e) => {
    const [u] = party(b, e).sort((a, b) => a.hpRatio - b.hpRatio || a.id - b.id);
    if (!u) return;
    b.heal({ source: e, target: u, amount: e.s.atk * sk.FirstAid.bb.heal_scale, self: u === e });
    cleanseAbnormal(b, u);
  })];
}

// Both Iberian hunters check for an empty magazine on the encounter clock.
// PRTS /w/圣徒卡门 and /w/圣徒伊比利亚: each round takes two seconds to load.
function hunter({ t, sk }, sp) {
  const key = 'is:hunterReload';
  function finish(b, e, a) {
    a.loading = false;
    e.profile.melee = a.rounds === 0;
    b.removeBuff(e, key);
  }
  return {
    spawn(b, e, a) {
      a.rounds = sp.initSp;
      a.check = b.time + t['Reload.interval'];
      e.profile.melee = !a.rounds;
      e.profile.dmgType = 'phys';
    },
    before(c, b, e, a) { e.profile.atkScale = a.rounds ? sk.Fire.bb.atk_scale : 1; },
    attack(c, b, e, a) {
      if (a.rounds && --a.rounds === 0) e.profile.melee = true;
    },
    status(c, b, e, a) {
      if (!a.loading || !['stun', 'sleep', 'freeze', 'levitate'].includes(c.status)) return;
      finish(b, e, a);
      b.applyStatus(e, 'stun', { duration: t['Stun.stun'], source: e });
    },
    tick(b, e, a) {
      if (b.time >= a.check - 1e-8) {
        a.check += t['Reload.interval'];
        if (!a.rounds && !a.loading) {
          a.loading = true;
          a.nextRound = b.time + 2;
          b.addBuff(e, { key, flags: { noMove: true, disarm: true } });
        }
      }
      if (!a.loading || b.time < a.nextRound - 1e-8) return;
      if (++a.rounds === sp.maxSp) finish(b, e, a);
      else a.nextRound += 2;
    },
  };
}

// Reading the catalog must not run a spawn, consume RNG or instantiate a battle.
export function rogueLeader(record, ab) {
  const family = record.sourceKey.split('_')[2];
  if (family === 'shadvr') return rogueFaith(record, ab);
  const names = [], list = [];
  function add(name, factory) {
    names.push(name);
    if (ab) list.push(...[factory(ab, family)].flat());
  }
  switch (family) {
    case 'syboy': case 'syboy2':
      if (record.rogueChildren?.length) add('攻击与受击召唤分形', v => summons(record, v));
      break;
    case 'minima': add('机械强化、屏障刷新、屏障范围隐匿', machinist); break;
    case 'syudg': case 'syudg2': add('携弹强化远射、空弹近战、逐发装填与打断晕眩', v => hunter(v, record.spData)); break;
    case 'smephi': add('不可阻挡、双目标法术攻击、毒性粉尘、宿主强化、休眠与狂暴', singer); break;
    case 'skzlwy': add('第一形态蓄能、物理法术减伤与追加法术攻击', casterCharge); break;
    case 'dylbgg': case 'dylbg2': add('侠客联动强化、物理法术减伤、急救与净化', firstAid); break;
    case 'mephi': add('三目标治疗、自然回复强化', hostileMedic); break;
    case 'skzfmf': add('法术普攻、专注叠加攻速', focus); break;
    case 'dyyrzf': case 'dyyrz2': add('阻挡时双方物理法术易伤', guardVulnerability); break;
    case 'skzmst': case 'skmst2': add('死亡爆炸与晕眩', ({ t, sk }) =>
      deathBoom({ type: 'phys', r: sk.Boom.bb.range_radius, scale: t['1.atk_scale'],
        status: { key: 'stun', dur: t['1.boom_duration'] }, sil: false })); break;
    case 'skzcan': add('低血量加速与物理法术减伤', ({ t }) => {
      const scale = 1 - t['2.damage_resistance'];
      return lowHpBuff(t['2.hp_ratio'], { moveMul: 1 + t['2.move_speed'], physTakenMul: scale, artsTakenMul: scale });
    }); break;
    case 'skzfdd': add('远距离物理法术减伤', ({ t }) => ({
      hitIn(c, b, e) {
        if (c.dmg.type !== 'phys' && c.dmg.type !== 'arts') return;
        if (!c.source || hypot(c.source.x - e.x, c.source.y - e.y) > t['Shield_S1.range_radius']) {
          c.dmg.mul *= 1 - t['Shield_S1.damage_resistance'];
        }
      },
    })); break;
    case 'smkght': add('造成伤害叠加攻击和攻速', ({ t }) => ({
      dealt(c, b, e) {
        if (c.amount > 0) b.addBuff(e, { key: 'is:conquest', refresh: 'stack', duration: t['Checker.delay'],
          maxStacks: t['AttackUp.max_stack_cnt'], mods: { aspd: t['AttackUp.attack_speed'], atkPct: t['AttackUp.atk'] } });
      },
    })); break;
    case 'smlion': add('穿过阻挡者并造成法术伤害', ({ sk: { Blink: s } }) =>
      skill(s, (b, e) => {
        const u = e.blockedBy;
        if (u && blinkForward(b, e, s.bb.dist)) hurt(b, e, u, e.s.atk * s.bb.atk_scale, 'arts');
      }, { cond: (b, e) => !!e.blockedBy })); break;
    case 'shchmr': add('攻击减防', ({ t }) => reduceDef(t['DefReduce.def'])); break;
    case 'dycyue': add('闪避非阻挡者的物理法术伤害', ({ t }) => ({
      spawn(b, e) {
        b.addBuff(e, { key: 'is:guardDodge', injury(c) {
          if ((c.type === 'phys' || c.type === 'arts') && (!e.blockedBy || c.source !== e.blockedBy)) c.dodge(t['MasterBlcok.prob']);
        } });
      },
    })); break;
    case 'csdoll': add('全场普攻、自缚、自愈、受击反击、屏障与加速、超时扣血', lock); break;
    case 'cadesd': case 'cadejo':
      add(record.applyWay === 'NONE' ? '痛吼分摊与空场晕眩' : '高阻挡索敌、痛吼分摊与空场晕眩', howl);
      break;
    case 'frstar': add('冰环、降低攻速、重生强化', frost); break;
    case 'frstar2': add('寒冷普攻、冰环、冻结增伤、重生强化', frost); break;
    case 'flwitch': add('寒冷普攻、冰环', frost); break;
    case 'csicer': case 'csicem': add(family === 'csicer' ? '寒冷普攻、双子继承' : '冻结增伤、双子继承', icePair); break;
    case 'cswrtr': add('四格溅射、周期全场攻击、半血强化', playwright); break;
    case 'cshost': add('双目标攻击、神经损伤', ({ t }) =>
      [maxTargets(t['combat.attack@max_target']), ep('neural', t['combat.attack@ep_damage_ratio'])]); break;
    case 'csbot': add('未被阻挡时全场持续法伤', ({ t }) => ({
      iv: 1, tick(b, e) {
        if (!e.blockedBy) for (const u of fieldAllies(b, e)) hurt(b, null, u, t['poison.damage'], 'arts');
      },
    })); break;
    case 'smlead': add('寒冷普攻、寒冷光环', ({ t }) => [coldStrike(t['Attack.attack@freeze']), {
      iv: t['FreezeAura.interval'], tick(b, e) {
        for (const u of areaAllies(b, e, e.x, e.y, t['FreezeAura.range_radius'])) cold(b, e, u, t['FreezeAura.freeze']);
      },
    }]); break;
    case 'smsha2': add('普通攻击施加寒冷', ({ t }) => coldStrike(t['Attack.attack@freeze'])); break;
    case 'smgia2': add('蓄力晕眩', ({ sk: { StunAttack: s } }) => nthAttackStatus(nthOf(s), 'stun', s.bb.stun, false, s)); break;
    case 'symon': case 'symon2': add('侵蚀损伤', ({ t }) => ep('erosion', t['EpDamage.attack@ep_damage_ratio'])); break;
    case 'skdny2': case 'skzdny':
      add('凋亡损伤', ({ t }) => ep('apoptosis', t['1.attack@ep_damage_ratio']));
      if (family === 'skdny2') add('双目标攻击', () => maxTargets(2));
      break;
    case 'skgly2': case 'skzgly':
      if (family === 'skgly2') add('凋亡损伤', ({ t }) => ep('apoptosis', t['EpDamage.attack@ep_damage_ratio']));
      add('蓄力重击', ({ sk: { PowerAttack: s } }) => nthAttackPower(nthOf(s), s.bb.atk_scale, null, 0, s));
      break;
    case 'skzfkl': add('惩五戒五连击', ({ sk: { MultiAttack: s } }) => skill(s, (b, e) => {
      const u = e.blockedBy || byPriority(e, targetsNear(b, e, e.base.rangeRadius))[0];
      for (let i = 0; i < 5 && u?.alive; i++) hurt(b, e, u, e.s.atk * s.bb.atk_scale, 'phys', { canDodge: true });
    }, { turn: { atk: true } })); break;
    case 'shwolf': add('攻击叠加减防', ({ t }) => reduceDef(t['DefReduce.def'])); break;
    case 'xbscp': add('二连击、半血四连击、攻击减防', ({ t }) =>
      [multiAttack(e => e.hpRatio < 0.5 ? 4 : 2), reduceDef(t['DefDown.def'])]); break;
    case 'xbbtl': add('半血时攻击范围内全部目标', () => ({
      tick(b, e) { e.profile.maxTargets = e.hpRatio < 0.5 ? 999 : 1; },
    })); break;
    case 'shcan': add('不可阻挡、受击加速', ({ t }) => [unblockable(), {
      taken(c, b, e) {
        if (!isHpLoss(c.dmg)) b.addBuff(e, { key: 'is:run', duration: t['SpeedUp.duration'],
          mods: { moveMul: 1 + t['SpeedUp.move_speed'] } });
      },
    }]); break;
    case 'faust': case 'flsnip': add('不可阻挡、特殊弩箭', v => bow(v, family === 'flsnip')); break;
    case 'dypry2': case 'dypryg': case 'dyyys2': case 'smedzi': add('双目标攻击', () => maxTargets(2)); break;
    case 'dyhlgy': case 'dyhlg2': add('被阻挡后疾行与范围伤害', wind); break;
    case 'shdbjg': case 'shdbj2': add('被阻挡后闪现', ({ sk: { Blink: s } }) =>
      skill(s, (b, e) => blinkForward(b, e, s.bb.dist), { cond: (b, e) => !!e.blockedBy })); break;
    case 'patrt': add('攻击防御光环、行军姿态、四连击、重生', patriot); break;
  }
  return { names, list };
}
