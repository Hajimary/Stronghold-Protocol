// 沉沦之人 — PRTS /w/沉沦之人, 天赋与能力 and the two form chapters.
// The original encounter changes one body. [ASSUMED] Explicitly placed handbook
// variants start in their named form, keeping their own level's blackboards.
// The altar tiles, map deletion and branch waves require the original stage.
import { COLS, ROWS, PROJECTILE_SPEEDS } from '../../constants.js';
import {
  allTargets, areaAllies, areaAlliesInTiles, byPriority, canCast, castSlot, elem, hurt, targetsNear, watchDeaths,
} from './helpers.js';
import { setRogueAppearance } from './rogueAppearance.js';
import { reborn } from './archetypes.js';

const FORM = 'is:shadvr:form';
const CAST = 'is:shadvr:cast';
const AFFECTED = new Set(['cold', 'freeze', 'stun', 'fear', 'attract', 'palsy']);
const ADV_IMMUNE = new Set(['bind', 'sluggish']);
const MAGIC = 'magic', PHY = 'phy', BASE = 'normal';

function installForm(b, e, state, ab, form, advanced) {
  const { t, sk } = ab;
  state.form = form;
  if (form !== BASE) state.lastForm = form;
  state.advanced = advanced;
  state.sun = state.eclipse = 0;
  state.until = advanced && !state.second ? b.time + t['state.duration_advance'] : Infinity;
  const magic = form === MAGIC, physical = form === PHY;
  const prefix = 'EnemyAttri.enemy_shadvr_attri_' + form + (advanced ? '[adv].' : '.');
  const attr = key => t[prefix + key] ?? 0;
  const normalCut = advanced && form === BASE ? t['reborn_normal.damage_resistance'] : 0;
  const mods = {
    atkFlat: attr('atk'), defFlat: attr('def'), resFlat: attr('magic_resistance'),
    moveFlat: attr('move_speed'), batPct: attr('base_attack_time') / e.base.bat,
    artsTakenMul: 1 - (magic ? t['addMagicRes.damage_resistance'] : normalCut),
    physTakenMul: 1 - (physical ? t['addDef.damage_resistance'] : normalCut),
  };
  if (advanced && form !== BASE) for (const status of ADV_IMMUNE) b.removeBuff(e, status);
  b.addBuff(e, { key: FORM, refresh: 'replace', persist: true, mods,
    flags: { unblockable: form === BASE || advanced } });
  e.profile.noAttack = form === BASE;
  e.profile.dmgType = magic ? 'arts' : physical ? 'phys' : 'none';
  e.profile.melee = false;
  e.profile.maxTargets = magic ? t['attackSetMagic.attack@max_target'] : 1;
  e.profile.blockFree = magic;
  e.profile.deferHit = physical;
  e.base.rangeRadius = magic ? (advanced ? 99 : t['attackSetMagic.attack@ability_range_radius'])
    : physical ? t[advanced ? 'AttackSetPhysicsAdv.attack@ability_range_radius' : 'attackRnage.attack@ability_range_radius'] : 0;
  e.swing = false;
  e.swingTargets = null;
  state.skill = magic ? sk[advanced ? 'chainAttackAdvance' : 'chainAttack']
    : physical ? sk[advanced ? 'crossAttackAdvance' : 'crossAttack'] : null;
  state.ready = state.skill ? b.time + state.skill.icd : Infinity;
  const spine = 'enemy_2157_shadvr' + (magic ? '_1' : physical ? '_2' : '');
  setRogueAppearance(b, e, spine === e.def.spine ? null : { spine });
  b.fx('phase', { id: e.id, x: e.x, y: e.y, kind: form, form: advanced ? form + 'Adv' : form });
}

// A pending charge cannot follow the body through a death or leak.
function charge(b, e, state, skill, delay, immune, finish) {
  const life = state.life;
  state.busy = true;
  castSlot(b, e, skill);
  b.addBuff(e, { key: CAST, duration: delay, refresh: 'replace', flags: {
    noMove: true, disarm: true, noDisplace: true, invulnerable: immune, untargetable: immune,
  } });
  b.after(delay, () => {
    if (!e.alive || state.life !== life) return;
    state.busy = false;
    b.removeBuff(e, CAST);
    finish();
  }, { owner: e });
}

function overflow(b, e, state, ab) {
  // Both meters may be full on the same check. 日蚀 wins the tie.
  const form = state.eclipse >= ab.t['state.max_value'] ? PHY : MAGIC;
  const advanced = state.form === form;
  const swap = ab.sk[(form === PHY ? 'change2physics' : 'change2magic') + (advanced ? 'Adv' : '')];
  state.sun = state.eclipse = 0;
  state.changing = true;
  charge(b, e, state, swap, swap.bb.duration_state, true, () => {
    installForm(b, e, state, ab, form, advanced);
    const fire = ab.sk[advanced ? 'FireAdvance' : 'Fire'];
    const marks = allTargets(b, e).sort((a, z) => z.deploySeq - a.deploySeq).slice(0, fire.bb.max_target)
      .map(u => [u.tileR, u.tileC]);
    for (const [y, x] of marks) b.fx('telegraph', { id: e.id, kind: 'meteor', x, y, dur: fire.bb.duration });
    charge(b, e, state, fire, fire.bb.duration, true, () => {
      state.changing = false;
      for (const [r, c] of marks) {
        b.fx('explode', { kind: 'meteor', x: c, y: r, r: 1 });
        for (const target of areaAlliesInTiles(b, e, r, c)) hurt(b, e, target, e.s.atk * fire.bb.atk_scale);
      }
    });
  });
}

function chain(b, e, state, sk) {
  const bb = sk.bb;
  if (!targetsNear(b, e, bb.range_radius).length) return;
  const life = state.life;
  // PRTS: 2.5 s windup, 5 damage pulses per target, 1 s between jumps.
  charge(b, e, state, sk, 2.5, false, () => {
    state.ready = b.time + sk.cd;
    const locked = new Set();
    const atk = e.s.atk;
    function jump(from, unit) {
      const seq = unit.deploySeq;
      locked.add(unit);
      b.addProjectile({ from, target: unit, source: e, speed: PROJECTILE_SPEEDS.enemy, visual: 'enemy', onHit({ target }) {
        if (!target || !target.alive || target.deploySeq !== seq || life !== state.life || !e.alive) return;
        b.every(bb.interval, (_, timer) => {
          if (!target.alive || target.deploySeq !== seq || life !== state.life || !e.alive) return timer.cancel();
          hurt(b, e, target, atk * bb.atk_scale_chain, 'arts');
          if (bb.ep_damage_ratio && target.deploySeq === seq) elem(b, e, target, 'burn', atk * bb.ep_damage_ratio);
          if (timer.count * bb.interval >= bb.projectile_delay_time) timer.cancel();
        }, { owner: e });
        if (locked.size >= bb['chain.max_target']) return;
        b.after(bb.interval, () => {
          if (!target.alive || target.deploySeq !== seq || life !== state.life || !e.alive) return;
          const nearby = targetsNear(b, e, bb.projectile_range, { x: target.x, y: target.y }).filter(u => !locked.has(u));
          const next = byPriority(e, nearby)[0];
          if (next) jump(target, next);
        }, { owner: e });
      } });
    }
    const first = byPriority(e, targetsNear(b, e, bb.range_radius))[0];
    if (first) jump(e, first);
  });
}

function blade(b, e, state, sk) {
  const { bb } = sk;
  const width = bb.dist ?? 0.5;
  const target = byPriority(e, allTargets(b, e).filter(u => Math.abs(u.y - e.y) <= width || Math.abs(u.x - e.x) <= width))[0];
  if (!target) return;
  const horizontal = Math.abs(target.y - e.y) <= width;
  const dx = horizontal ? Math.sign(target.x - e.x) || 1 : 0;
  const dy = horizontal ? 0 : Math.sign(target.y - e.y) || 1;
  const delay = state.advanced ? 2 : 4;
  b.fx('telegraph', { kind: 'blade', x: target.x, y: target.y, id: e.id, dur: delay });
  charge(b, e, state, sk, delay, false, () => {
    state.ready = b.time + sk.cd;
    const { x, y } = e;
    const atk = e.s.atk;
    // PRTS: 5 tiles/s. Check the moving front, stopping at the first collision.
    let distance = 0;
    b.every(0.1, (_, timer) => {
      distance += 0.5;
      if (!e.alive || state.down || distance > Math.max(COLS, ROWS)) return timer.cancel();
      const reach = u => dx * (u.x - x) + dy * (u.y - y);
      const hit = areaAllies(b, e, x + dx * distance, y + dy * distance, 1)
        .filter(u => Math.abs(dy * (u.x - x) - dx * (u.y - y)) <= width && reach(u) > distance - 1 && reach(u) <= distance)
        .sort((u, v) => reach(u) - reach(v))[0];
      if (!hit) return;
      timer.cancel();
      const cx = hit.x, cy = hit.y;
      b.after(0.1, () => {
        b.fx('explode', { kind: 'blade', x: cx, y: cy, r: bb.range_radius });
        for (const u of areaAllies(b, e, cx, cy, bb.range_radius)) hurt(b, e, u, atk * bb.atk_scale);
      }, { owner: e });
    }, { owner: e });
  });
}

function formKit(record, ab) {
  const { t, sk } = ab;
  const state = { life: 0, down: false, busy: false, second: false };
  const stacks = new Map();
  const advance = (value, type) => {
    if (state.second || state.down || state.advanced || state.changing) return;
    const limit = t['state.max_value'];
    const scale = form => state.form === BASE ? t['state.normal_scale'] : state.form === form ? 1 : t['state.advance_scale'];
    if (type !== 'phys') state.sun = Math.min(limit, state.sun + value * scale(MAGIC));
    if (type !== 'arts') state.eclipse = Math.min(limit, state.eclipse + value * scale(PHY));
  };
  return [{
    spawn(b, e) {
      const initial = record.sourceKey.endsWith('_1') ? MAGIC : record.sourceKey.endsWith('_2') ? PHY : BASE;
      installForm(b, e, state, ab, initial, false);
      watchDeaths(b, e);
      b.on('damageApplied', c => {
        if (c.target === e && c.hpRemoved > 0 && (c.dmg.type === 'phys' || c.dmg.type === 'arts')) {
          advance(t['state.add_attack'], c.dmg.type);
        }
      }, { owner: e });
      b.on('beforeStatus', c => {
        if (c.target !== e || c.cancel) return;
        if (state.advanced && state.form !== BASE && ADV_IMMUNE.has(c.status)) c.cancel = true;
        const old = stacks.get(c.status);
        if (!old || old.until <= b.time) return;
        const resistance = old.n * t['state.abnormal_resistance'];
        if (resistance >= 1) c.cancel = true;
        else c.duration *= 1 - resistance;
      }, { owner: e });
    },
    status(c, b) {
      if (!AFFECTED.has(c.status)) return;
      const old = stacks.get(c.status);
      const n = old && old.until > b.time ? old.n + 1 : 1;
      stacks.set(c.status, { n: Math.min(n, t['state.max_stack_cnt']), until: b.time + t['state.duration'] });
    },
    iv: t['state.interval'],
    tick(b, e) {
      if (state.down) return;
      if (!state.advanced && Math.max(state.sun, state.eclipse) < t['state.max_value']) advance(t['state.add_time']);
      if (state.busy || !canCast(e, false, b)) return;
      if (b.time >= state.until - 1e-9) {
        castSlot(b, e, sk.change2normal);
        installForm(b, e, state, ab, BASE, false);
      } else if (Math.max(state.sun, state.eclipse) >= t['state.max_value']) overflow(b, e, state, ab);
      else if (b.time >= state.ready - 1e-9) {
        if (state.form === MAGIC) chain(b, e, state, state.skill);
        else if (state.form === PHY) blade(b, e, state, state.skill);
      }
    },
    dealt(c, b, e) {
      if (c.dmg.type === 'arts') elem(b, e, c.target, 'burn', e.s.atk * t['attackSetMagic.attack@ep_damage_ratio']);
    },
    attack(c, b, e) {
      if (state.form !== PHY || c.isSkill || state.down) return;
      const prefix = state.advanced ? 'AttackSetPhysicsAdv.' : 'AttackSetPhysics.';
      const targets = new Map([...c.targets, ...areaAllies(b, e, e.x, e.y, e.base.rangeRadius)].map(u => [u, u.deploySeq]));
      const life = state.life;
      const strike = () => {
        for (const [target, seq] of targets) {
          if (!e.alive || state.life !== life || state.form !== PHY) break;
          if (target.alive && target.deploySeq === seq) {
            b.dealDamage({ source: e, target, type: 'phys', amount: e.s.atk, isAttack: true });
          }
        }
      };
      strike();
      for (let i = 1; i < t[prefix + 'attack@times']; i++) b.after(i * t[prefix + 'attack@hit_interval'], strike, { owner: e });
    },
    otherDeath(c, b, e) {
      if (state.form !== PHY || state.down || c.unit?.kind !== 'op' || !['killed', 'retreat'].includes(c.reason)) return;
      const ratio = t[state.advanced ? 'AttackSetPhysicsAdv.hp_ratio' : 'AttackSetPhysics.hp_ratio'];
      b.heal({ source: e, target: e, amount: ratio * e.s.maxHp, self: true });
    },
  }, reborn({
    dur: t['reborn_normal.duration'], hpRatio: t['reborn_normal.hp_ratio'],
    onKo(b, e) {
      state.life++;
      state.down = true;
      state.changing = false;
      state.busy = false;
      stacks.clear();
      b.removeBuff(e, CAST);
    },
    during(b, e, a, elapsed) {
      e.hp = Math.max(e.hp, e.s.maxHp * Math.min(1, elapsed / t['reborn_normal.duration']));
    },
    onReborn(b, e) {
      state.down = false;
      state.second = true;
      installForm(b, e, state, ab, state.lastForm ?? BASE, true);
    },
  })];
}

export function rogueFaith(record, ab) {
  return {
    names: ['双信仰、切换与强化形态', '陨石、耀日的恩宠、熄日的祭仪', '连击、灼燃和重生'],
    list: ab ? formKit(record, ab) : [],
  };
}
