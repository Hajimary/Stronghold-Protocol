// Mechanisms of the independently deployed IS handbook records only. This runs on both
// clients and server. The same rule selection supplies the short *implemented* labels.
// Do not treat arbitrary ability prose or a phase's numeric parameters as a skill.
import { isHpLoss } from '../../attack.js';
import { MAX_ALIVE_ENEMIES } from '../../constants.js';
import { enemyStealthed } from '../../targeting.js';
import {
  areaAlliesInTiles, castSlot, elem, hitCount, hurt, nthOf,
  setHits, spawnChildren as spawnGroup, stayRoute, watchDeaths,
} from './helpers.js';
import {
  artsBarrier, blockWeight, ep, float, frontGuard, faceMove, kitPrisoner, lowHpBuff, maxTargets,
  noAirTargets, nthAttackPower, nthAttackStatus, refraction, resist, selfFear, skill, splashAttack,
  stealth, taunt, unblockable, unbalanced,
} from './archetypes.js';
import { passengerBus } from './passengers.js';
import { REGULATION_KITS } from './regulation.js';
import { SPECIAL_KITS } from './special.js';
import { FLY_KITS } from './fly.js';
import { INVISIBLE_KITS } from './invisible.js';
import { rogueLeader } from './rogueLeaders.js';
import { special } from './rogueSpecial.js';
import { rogueActions } from './rogueActions.js';
import { rogueResources } from './rogueResources.js';
import { setRogueAppearance } from './rogueAppearance.js';

// Only verified families with the same behaviour as a native sibling. Pass the purchased
// variant's blackboards and timers, never the native sibling's stats or enemy identity.
const siblings = {
  hllevi: ['半血恐惧、祈祷邀约', FLY_KITS.enemy_10085_hllevi_2],
  wdkght: ['敌人阵亡叠加攻击与攻速', REGULATION_KITS.enemy_1103_wdkght_2],
  stmgun: ['锁定生命上限最高目标轰炸', SPECIAL_KITS.enemy_1273_stmgun_2],
  mhboar: ['冲撞加速与沿途伤害', REGULATION_KITS.enemy_1309_mhboar_2],
  rkmbst: ['初始屏障、减伤与攻速', SPECIAL_KITS.enemy_10127_rkmbst_2],
  dushdo: ['隐匿与伙友联动', INVISIBLE_KITS.enemy_1175_dushdo_2],
  wdrrl: ['首次攻击溅射', SPECIAL_KITS.enemy_1320_wdrrl_2],
  tgshd: ['受击暴露攻击者', SPECIAL_KITS.enemy_1402_tgshd_2],
  boomer: ['四向爆破、提速减重', REGULATION_KITS.enemy_1405_boomer_2],
};

const countOf = { 2: 2, 两: 2, 三: 3, 四: 4 };
const onSpawn = spawn => ({ spawn });
const give = spec => onSpawn((b, e) => b.addBuff(e, spec));
const standard = type => type === 'phys' || type === 'arts';
const child = (rec, id) => {
  if (!id) return null;
  const item = rec.rogueChildren?.find(c => typeof c === 'string' ? c === id : c.sourceKey === id);
  return typeof item === 'string' ? item : item?.key;
};

/** Called even for old records by the codex; no sim state or random draws. */
export function rogueEffects(record) {
  return record?.rogueTraits === true ? resolve(record, null).names : [];
}

export function rogueKit(ab, e) {
  return resolve(e.def.raw, ab).list;
}

function resolve(record, ab) {
  const names = [], list = [];
  const add = (name, build) => {
    names.push(name);
    if (ab) list.push(...[build(ab)].flat());
  };
  const family = record.sourceKey?.split('_')[2];
  const lines = (record.abilities ?? []).map(v => ({ text: v.text, silence: v.format === 'SILENCE' }));
  const has = text => lines.some(l => l.text === text);
  const sil = part => lines.some(l => l.silence && l.text.includes(part));
  const bb = record.talents?.bb ?? {};
  const sk = Object.fromEntries((record.skills ?? []).map(v => [v.prefabKey, v]));
  const context = { family, record, lines, has, sil, bb, sk, add };
  if (record.rank === 'BOSS') {
    // A sentence under a form heading need not hold through the whole encounter.
    if (family === 'csdoll' && has('同时攻击2个目标')) add('双目标攻击', () => maxTargets(2));
    const extra = rogueLeader(record, ab);
    if (extra?.names) names.push(...extra.names);
    if (ab && extra?.list) list.push(...extra.list);
  } else {
    common(context);
    normalAttacks(context);
    defenses(context);
    special(context);
    rogueActions(context);
    rogueResources(context);
    summons(context);
  }
  return { names, list };
}

function common({ family: f, record, lines, has, add, bb }) {
  const sibling = siblings[f];
  if (sibling?.[1]) add(sibling[0], sibling[1]);
  if (has('近地悬浮')) add('近地悬浮', float);
  if (has('拥有抵抗')) add('抵抗', () => resist());
  if (f !== 'dushdo' && lines.some(l => /^隐匿(?:，|$)/.test(l.text))) add('隐匿', stealth);
  if (lines.some(l => /^(?:无法被阻挡|不可阻挡)(?:，|$)/.test(l.text))) add('不可阻挡', unblockable);
  if (has('只攻击空中的我方单位')) add('仅攻击空中', () => onSpawn((b, e) => { e.profile.canTarget = u => u.isFlying; }));
  if (has('只能攻击地面目标')) add('仅攻击地面', noAirTargets);
  if (has('无法移动') || f === 'hologc') add('无法移动', () => give({ key: 'is:fixed', flags: { noMove: true, selfBound: true } }));
  for (const { text } of lines) {
    const block = /^(?:只能被阻挡数大于等于([234])的单位阻挡|占用([234])阻挡数)/.exec(text);
    if (block) {
      const n = Number(block[1] ?? block[2]);
      add('占用' + n + '阻挡', () => blockWeight(n));
    }
    const multi = /^(?:不可阻挡，)?同时攻击([2两三四])[个名]目标$/.exec(text);
    if (multi) add(multi[1] + '目标攻击', () => maxTargets(countOf[multi[1]]));
  }
  if (f === 'spshld' || f === 'sgbdg') add('嘲讽', () => taunt(bb['taunt.taunt_level'] ?? bb['DeathRattle.taunt_level']));
  if (['durbus', 'ymtro', 'agpbus'].includes(f) && bb['Bus.max_cnt']) add('搭载与释放乘客', ab => passengerBus(ab));
  if (f === 'hltigr') add('半血恐惧', selfFear);
  if (f === 'durokt' && bb['refracting.magic_resistance']) add('折射', () => refraction(bb['refracting.magic_resistance']));
  if (f === 'liiprr' || f === 'lidbox') add('禁锢与解放', kitPrisoner());
  if (f === 'msfpin' || f === 'dyspll') add('按受击次数扣血', () => onSpawn((b, e) => {
    setHits(e, record.stats.maxHp);
    hitCount(b, e, true, f === 'msfpin');
  }));
  if (f === 'krgbow' || f === 'dsexcu') add(f === 'krgbow' ? '优先最低防御' : '优先最低生命比例', () =>
    onSpawn((b, e) => { e.profile.targetOrder = f === 'krgbow' ? (u, v) => u.s.def - v.s.def : (u, v) => u.hpRatio - v.hpRatio; }));
}

// Other targets take splash damage once. Do not feed it back into the normal attack's on-hit effects.
function crossSplash(scale, every) {
  return {
    before(c, b, e, a) {
      a.count = (a.count ?? 0) + 1;
      a.on = !every || a.count % nthOf(every) === 0;
      if (every && a.on) castSlot(b, e, every);
    },
    hitOut(c, b, e, a) {
      if (!a.on || !c.dmg.isAttack) return;
      const t = c.target;
      for (const u of areaAlliesInTiles(b, e, t.tileR, t.tileC, 'plus', 1)) {
        if (u !== t) hurt(b, e, u, e.s.atk * scale, c.dmg.type, { tags: ['splash'] });
      }
    },
  };
}

function normalAttacks({ family: f, add, bb, sk, sil, has }) {
  if (sk.coldattack) add('蓄力寒冷', ({ sk: { coldattack: s } }) =>
    nthAttackStatus(nthOf(s), 'cold', s.bb.freeze, sil('寒冷'), s));
  if (sk.stunattack) add('蓄力晕眩', ({ sk: { stunattack: s } }) =>
    nthAttackStatus(nthOf(s), 'stun', s.bb.stun, sil('晕眩'), s));
  if (sk.boostAtk) add('蓄力强化攻击', ({ sk: { boostAtk: s } }) =>
    ({ ...nthAttackPower(nthOf(s), s.bb.atk_scale, null, 0, s), sil: sil('攻击力提升') }));
  if (['snwolf', 'icebrk', 'krgbsk'].includes(f)) {
    const scale = bb['atkup.atk_scale'] ?? bb['atkup.enemy_krgbsk_t[frozen].atk_scale'];
    if (scale > 0) add('冻结目标增伤', () => ({
      hitOut(c) { if (c.dmg.isAttack && c.target.s.flags.freeze) c.dmg.amount *= scale; },
    }));
  }
  if (f === 'lyacpa') add('远程攻击倍率', () => ({
    hitOut(c, b, e) { if (c.dmg.isAttack && !e.blockedBy) c.dmg.amount *= bb['Passive.attack@ranged.atk_scale']; },
  }));
  if (has('攻击为三连击') || has('三连击')) add('三连击', () => ({
    dealt(c, b, e) {
      for (let i = 0; i < 2 && c.target.alive; i++) hurt(b, e, c.target, e.s.atk, c.dmg.type, { canDodge: true, isSkill: false });
    },
  }));
  if (['mslime', 'ccripr', 'krgmtr'].includes(f)) {
    const defFlat = bb['defdown.def'] ?? bb['DefDown.def'];
    if (defFlat < 0) add('命中降低防御', () => ({
      sil: sil('防御'),
      dealt(c, b) {
        b.addBuff(c.target, { key: 'is:acid:' + defFlat, refresh: 'stack', maxStacks: 1000, mods: { defFlat } });
      },
    }));
  }
  const block = bb['ReduceBlockCnt.block_cnt'] ?? bb['ReduceBlockCnt.normal_block_cnt'];
  if (block < 0 && bb['ReduceBlockCnt.duration'] > 0) add('攻击降低阻挡数', () => ({
    sil: sil('阻挡'),
    dealt(c, b) {
      b.addBuff(c.target, { key: 'is:blockDown', duration: bb['ReduceBlockCnt.duration'], mods: { blockCnt: block } });
    },
  }));
  const drain = bb['vampire.heal_scale'];
  if (drain > 0) add('按造成伤害回血', () => ({
    dealt(c, b, e) {
      if (c.amount > 0 && e.alive) b.heal({ source: e, target: e, amount: c.amount * drain, self: true });
    },
  }));
  if (['aoemag', 'amraoe', 'sheagl', 'bsthmr'].includes(f)) {
    add('十字溅射', () => crossSplash(bb['aoe.attack@bsthmr_range.atk_scale'] ?? 1));
  }
  if (f === 'ltntpt') add('蓄力十字溅射', ab =>
    ({ ...crossSplash(ab.sk.splitAtk.bb.atk_scale, ab.sk.splitAtk), sil: sil('溅射') }));
  if (f === 'mortar' || f === 'scotcn') add('周围八格溅射', () => splashAttack({ unblocked: false, tiles: 1 }));
  if (f === 'sypult' || f === 'flasrt' || f === 'synut') {
    const ratio = bb['EpDamage.attack@ep_damage_ratio'];
    if (ratio > 0) add('侵蚀损伤', () => ep('erosion', ratio));
  }
  if (f === 'flasrt' && sk.PowerAttack) add('蓄力强化攻击', ({ sk: { PowerAttack: s } }) =>
    nthAttackPower(nthOf(s), s.bb.atk_scale, null, 0, s));
  if (f === 'mjcdog') add('神经损伤', () => ep('neural', bb['GetEnmey.attack@ep_damage_ratio']));
  if (f === 'mtrmgc') add('首发灼燃损伤', () => ({
    dealt(c, b, e, a) {
      if (a.fired) return;
      a.fired = true;
      elem(b, e, c.target, 'burn', e.s.atk * bb['shotbuff.attack@headshot_ep_damage_ratio']);
    },
  }));
  if (f === 'cnvbsk') add('显形时攻击、附加灼燃', () => [
    onSpawn((b, e) => { e.profile.canTarget = () => !enemyStealthed(e); }),
    ep('burn', bb['mode.attack@ep_damage_ratio']),
  ]);
  if (f === 'spnshd') add('受击降低来源攻速', () => ({
    taken(c, b) {
      if (c.source?.side !== 'ally' || isHpLoss(c.dmg)) return;
      b.addBuff(c.source, { key: 'reg:spnshdSlow', duration: bb['Summon.duration'], refresh: 'keep', mods: { aspd: bb['Summon.attack_speed'] } });
    },
  }));
}

// Avoid re-rolling dodge in the hit hook. The injury stage owns probability, bypass,
// blocked outcomes and their ordering with other shields, even during silence.
function physEvade(prob, duration, enabled) {
  return {
    key: 'is:dodge', duration,
    injury(c) {
      if (c.type === 'phys' && enabled(c.target)) c.dodge(prob);
    },
  };
}

function guardWhenBlocked(mods) {
  return {
    tick(b, e, a) {
      if (!!e.blockedBy === !!a.guard) return;
      a.guard = !!e.blockedBy;
      if (a.guard) b.addBuff(e, { key: 'is:guard', mods });
      else b.removeBuff(e, 'is:guard');
    },
  };
}

function defenses({ family: f, add, bb }) {
  const prob = bb['Evade.prob'], window = bb['Evade.duration'];
  if (f === 'durman' && prob > 0 && window > 0) add('登场物理闪避', () =>
    give(physEvade(prob, window, target => !target.s.flags.silence)));
  if (f === 'durwar' && prob > 0 && window > 0) add('首次半血物理闪避', () => ({
    sil: true,
    taken(c, b, e, a) {
      if (a.fired || e.hpRatio >= bb['Evade.hp_ratio']) return;
      a.fired = true;
      b.addBuff(e, physEvade(prob, window, target => !target.s.flags.silence));
    },
  }));
  if (f === 'swfmob' && prob > 0) add('未阻挡时物理闪避', () =>
    give(physEvade(prob, undefined, target => !target.blockedBy)));
  if (f === 'mmelee') add('物理闪避', () => give({ key: 'is:dodge', mods: { dodgePhys: bb['PhysicalEvade.prob'] } }));
  if (f === 'plkght' && bb['buff.duration'] > 0) add('登场双防加成', () => give({
    key: 'is:armour', duration: bb['buff.duration'], mods: { defFlat: bb['buff.def'], resFlat: bb['buff.magic_resistance'] },
  }));
  if (f === 'ccsbr' || f === 'ccwitch') add('阻挡时防御提升', () => guardWhenBlocked({ defFlat: bb['Def.def'] }));
  if (f === 'ccwitch') add('近战改为强化物理攻击', () => ({
    hitOut(c, b, e) {
      if (c.dmg.isAttack && c.target === e.blockedBy) {
        c.dmg.type = 'phys';
        c.dmg.amount *= bb['combat.attack@ccwitch_rage_attack.atk_scale'];
      }
    },
  }));
  const cut = bb['DamageReduce.damage_resistance'] ?? bb['Resist.damage_resistance'];
  if (cut > 0 && ['lysytc', 'durplc'].includes(f)) add('未阻挡时物理法术减伤', () => ({
    hitIn(c, b, e) { if (!e.blockedBy && standard(c.dmg.type)) c.dmg.mul *= 1 - cut; },
  }));
  if (f === 'sheagl') add('移动时物理法术减伤', () => ({
    hitIn(c, b, e) { if (e.moving && standard(c.dmg.type)) c.dmg.mul *= 1 - bb['move.damage_resistance']; },
  }));
  if (bb['act38side_scale.damage_resistance'] > 0) add('常态物理法术减伤', () => {
    const mul = 1 - bb['act38side_scale.damage_resistance'];
    return give({ key: 'is:carnival', mods: { physTakenMul: mul, artsTakenMul: mul } });
  });
  if (f === 'mhtrtl' || f === 'mhprpn' || f === 'mhrhcr') {
    const front = f === 'mhrhcr';
    add(front ? '正面减伤' : '背面减伤', () => {
      const guard = frontGuard(bb['Weakness.damage_resistance'], faceMove);
      if (front) return guard;
      // Same facing convention as the native front guard, but with the protected side reversed.
      return { ...guard, hitIn(c, b, e, a) { guard.hitIn(c, b, e, { facing: -a.facing }); } };
    });
  }
  if (f === 'mdhmmr') add('法术屏障及生命攻速加成', () => artsBarrier(bb['shield.dynamic'], {
    whileUp: { aspd: bb['shield.attack_speed'], hpPct: bb['shield.max_hp'] },
  }));
  if (f === 'ymgsld' || f === 'emouse') add(f === 'ymgsld' ? '屏障、失衡破盾与减防' : '屏障加防、破盾加速', () => {
    const fall = f === 'ymgsld';
    return [
      onSpawn((b, e) => {
        if (!fall) b.addBuff(e, { key: 'is:armour', mods: { defFlat: bb['shield.def'] } });
        b.addBuff(e, {
          key: 'is:shield', shield: bb['Shield.dynamic'] ?? bb['shield.dynamic'],
          onRemove() {
            if (!e.alive) return;
            b.removeBuff(e, 'is:armour');
            b.addBuff(e, { key: 'is:broken', mods: fall ? { defPct: bb['DefDesc.def'] } : { moveMul: 1 + bb['speedup.move_speed'] } });
          },
        });
      }),
      fall && unbalanced((b, e) => b.removeBuff(e, 'is:shield')),
    ];
  });
  if (f === 'rkbomb') add('嘲讽、屏障、减伤与法术反击', () => [
    taunt(1),
    onSpawn((b, e) => {
      b.addBuff(e, { key: 'is:mine', mods: { dmgTakenMul: 1 - bb['Shield.damage_resistance'] } });
      b.addBuff(e, { key: 'is:shield', shield: e.s.maxHp * bb['Shield.init_shield_hp_ratio'] });
    }),
    { taken(c, b, e) {
      if (c.dmg.isAttack && c.source?.side === 'ally') hurt(b, e, c.source, bb['Shield.value'], 'arts');
    } },
  ]);
  if (f === 'empace') add('半血攻击提升', () => lowHpBuff(0.5, { atkPct: bb['atkup.atk'] }));
  if (f === 'stmram') add('半血攻速和移速提升', () =>
    lowHpBuff(0.5, { aspd: bb['Rage.attack_speed'], moveMul: 1 + bb['Rage.move_speed'] }));
  if (f === 'durgrd') add('首次受伤攻速和移速提升', () => ({
    taken(c, b, e, a) {
      if (a.fired || !(c.amount > 0)) return;
      a.fired = true;
      b.addBuff(e, { key: 'is:rage', duration: bb['Rage.duration'],
        mods: { aspd: bb['Rage.attack_speed'], moveMul: 1 + bb['Rage.move_speed'] } });
    },
  }));
  if (f === 'lrthef') add('受伤减速', () => ({
    taken(c, b, e) {
      if (c.amount > 0) b.addBuff(e, { key: 'is:hitSlow', duration: bb['ModeCtrl.move_speed_duration'],
        mods: { moveMul: 1 + bb['ModeCtrl.move_speed'] } });
    },
  }));
  if (bb['SpeedUp.cooldown'] > 0 && bb['SpeedUp.duration'] > 0) add('受伤奔跑', () => ({
    taken(c, b, e, a) {
      if (!(c.amount > 0) || b.time < a.readyAt) return;
      a.readyAt = b.time + bb['SpeedUp.cooldown'];
      b.addBuff(e, { key: 'is:run', duration: bb['SpeedUp.duration'], mods: { moveMul: 1 + bb['SpeedUp.move_speed'] } });
    },
  }));
  if (f === 'cbbgen') add('登场隐匿加速', () => give({
    key: 'is:invisible', flags: { stealth: true }, duration: bb['Invisible.invisible_duration'], mods: { moveMul: 1 + bb['Invisible.move_speed'] },
  }));
  if (f === 'cbterm' && bb['passive.max_stack_cnt']) add('受击逐步降低双防', () => ({
    taken(c, b, e) {
      if (isHpLoss(c.dmg)) return;
      const n = bb['passive.max_stack_cnt'];
      b.addBuff(e, { key: 'is:chips', refresh: 'stack', maxStacks: n,
        mods: { defFlat: bb['passive.def'] / n, resFlat: bb['passive.magic_resistance'] / n } });
    },
  }));
}

// Keep slots for scheduled purchases even if a large number of summons fire in one tick.
function spawnChildren(b, e, key, n, options) {
  const reserve = b._pending.length;
  if (b.enemies.length + n + reserve > MAX_ALIVE_ENEMIES) {
    n = Math.min(n, MAX_ALIVE_ENEMIES - b.aliveEnemies().length - reserve);
  }
  return n > 0 ? spawnGroup(b, e, key, n, options) : [];
}

// Only linked, uniquely identified variants are legal children. They keep the same field,
// owner, remaining route and round modifiers as native summons, without inheriting bounties.
function summons({ record, family: f, bb, sk, add, sil }) {
  const byTalent = key => child(record, record.talents?.bbStr?.[key]);
  if (f === 'shdopl' || f === 'shdopl1') {
    const target = byTalent('summon.enemy_key');
    if (target) add('登场伪装、受击显形', () => ({
      spawn(b, e) {
        const form = b.data.getEnemy(target);
        if (form) setRogueAppearance(b, e, form);
      },
      taken(c, b, e) {
        if (e.mem.rogueAppearance && !isHpLoss(c.dmg) && (c.amount > 0 || c.dmg.isAttack)) setRogueAppearance(b, e, null);
      },
    }));
  }
  if (f === 'ftprg') {
    for (const group of ['spawn_1.', 'spawn_2.']) {
      const key = byTalent(group + 'enemy_key'), start = bb[group + 'summon_start'];
      const period = bb[group + 'summon_interval'], count = bb[group + 'summon_cnt'];
      if (!key || !(period > 0 && count > 0 && start >= 0)) continue;
      // [ASSUMED] The original branch's map is absent; use the summoner's remaining route.
      add('第' + group[6] + '组召唤（' + start + '秒起，每' + period + '秒' + count + '个）', () =>
        skill(null, (b, e) => spawnChildren(b, e, key, count), { cd: period, icd: start }));
    }
  }
  if (f === 'redace') {
    const key = byTalent('createGhost.enemy_key');
    if (key) add('首伤生成幻影、幻影存续期间穿行与低嘲讽', () => ({
      taken(c, b, e, a) {
        if (a.fired || !(c.amount > 0) || !(e.hp > 0) || isHpLoss(c.dmg)) return;
        a.fired = true;
        const [ghost] = spawnChildren(b, e, key, 1, { route: stayRoute(e) });
        if (!ghost?.alive) return;
        a.ghost = ghost;
        b._unblock(e);
        b.addBuff(e, { key: 'is:decoy', mods: { taunt: bb['createGhost.taunt_level'] }, flags: { unblockable: true } });
        watchDeaths(b, e);
      },
      otherDeath(c, b, e, a) {
        if (c.unit === a.ghost) b.removeBuff(e, 'is:decoy');
      },
    }));
  }
  if (f === 'sypult') {
    const key = byTalent('Attack.enemy_key');
    if (key) add('命中目标身边生成注亡拟嗣', () => ({
      dealt(c, b, e) {
        if (!(c.amount > 0)) return;
        spawnChildren(b, e, key, 1, { pos: [c.target.y, c.target.x], route: stayRoute(c.target) });
      },
    }));
  }
  if (f === 'syboys' && sk.Summon?.bbStr.enemy_key === record.sourceKey) {
    add('每三击召唤分形', ({ sk: { Summon: s } }) => ({
      attack(c, b, e, a) {
        a.n = (a.n ?? 0) + 1;
        if (a.n % nthOf(s)) return;
        const count = b.enemies.filter(o => o.alive && o.defId === e.defId).length;
        const available = s.bb.limit_amount - count;
        if (!(available > 0)) return;
        castSlot(b, e, s);
        spawnChildren(b, e, e.defId, Math.min(s.bb.cnt, available));
      },
    }));
  }
  if (f === 'cnvpvd' || f === 'pcaptn') {
    const name = f === 'cnvpvd' ? 'summon' : 'SummonSailor';
    const key = child(record, sk[name]?.bbStr.enemy_key);
    if (key && sk[name].cooldown > 0) add('周期召唤随从', ab =>
      skill(ab.sk[name], (b, e, a) => spawnChildren(b, e, key, a.sk.bb.cnt ?? 1)));
    if (f === 'pcaptn') add('被阻挡时攻击增强', () => ({
      hitOut(c, b, e) {
        if (e.blockedBy && c.dmg.isAttack) c.dmg.amount *= bb['1.attack@combat_atk_scale'];
      },
    }));
  }
  const death = { infstr: 'deathrattle', cbterm: 'passive', spnshd: 'Summon', sfpin: 'DeadSpawn' }[f];
  if (death) {
    const key = byTalent(death + '.enemy_key');
    if (key) add('击倒后召唤', () => ({
      sil: sil('死亡') || sil('被摧毁'),
      death(c, b, e) {
        if (c.reason !== 'killed') return;
        const spawn = () => spawnChildren(b, e, key, bb[death + '.cnt'] ?? 1,
          f === 'spnshd' ? { route: stayRoute(e), countInTotal: false } : {});
        const delay = bb[death + '.delay'];
        if (delay > 0) b.after(delay, spawn, { holdsBattle: true });
        else spawn();
      },
    }));
  }
}
