// server/sim/content/kits/ops/chess_char_6_01-lemuen.js — 蕾缪安 (char_4193_lemuen) kit, tier 6.
// Conventions of the tier-6 kits: ../shared/tier6.js; kit contract and rules: ../README.md.

import { sortEnemyTargets, canTargetEnemy } from '../../../targeting.js';
import { rotateOffset } from '../../../dir.js';
import { bodyDist, bodyKeys, bodyInRange } from '../../../body.js';
import { hypot } from '../../../detmath.js';
import { num, tbb, live, isElite, hasBond, ANY, bstate } from '../shared/tier6.js';

// ------------------------------------------------------------------------------------------------------------------
// 蕾缪安 chess_char_6_01 (神射手) — S3 礼炮·强制追思; 跨境追缉许可; 逃犯引渡手续

// Server rule (§37.466): each S3 lock includes the shell's final descent in its own battle-time delay.
const LEMUEN_LOCK_TO_IMPACT = 1.5;
const LEMUEN_SHELL_FLIGHT = 0.3;

// The DEA-X talent detects the Laterano faction (PRTS 跨境追缉许可); regulation has no Laterano bond.
// The original talent uses the covenant's Laterano membership.
const wantedAlly = (lem, ally) => hasBond(ally, 'lateranoShip')
  || (lem.mem.wantedSelfAdd > 0 && ally.def?.raw?.nationId === 'laterano');

function ensureWanted(battle) {
  const S = bstate(battle);
  if (S.wanted) return S.wanted;
  const W = S.wanted = { lemuens: new Set(), sources: new Map(), refreshRanges: new Set() };
  const activeLem = () => [...W.lemuens].filter(live);
  const reconcile = () => {
    for (const e of battle.enemies) {
      const marked = [...W.sources.values()].some((s) => s.marks.has(e));
      if (marked && e.alive && !e.findBuff('lemuen:wanted')) {
        battle.addBuff(e, { key: 'lemuen:wanted', visible: true });
        battle.fx('wanted', { x: e.x, y: e.y, id: e.id });
      } else if (!marked && e.findBuff('lemuen:wanted')) battle.removeBuff(e, 'lemuen:wanted');
    }
    for (const refresh of W.refreshRanges) refresh();
  };
  // PRTS: the source leaving clears its timers and marks; another on-field Lemuen keeps her own progress.
  battle.on('death', ({ unit }) => {
    if (!W.lemuens.has(unit)) return;
    W.sources.delete(unit);
    reconcile();
  });
  battle.every(0.25, () => {
    const lems = activeLem();
    for (const u of W.sources.keys()) if (!lems.includes(u)) W.sources.delete(u);
    for (const u of lems) {
      const lat = battle.allyUnits.filter((a) => live(a) && a.kind === 'op' && wantedAlly(u, a));
      let state = W.sources.get(u);
      if (!state) W.sources.set(u, state = { time: new WeakMap(), marks: new Set() });
      for (const e of state.marks) if (!e.alive) state.marks.delete(e);
      for (const e of battle.enemies) {
        if (!e.alive || state.marks.has(e) || !isElite(e)) continue;
        // PRTS: starting the timer needs selectability; once attached, only its continuous stay is tested.
        if (e.hidden || !lat.some((a) => a.rangeKeySet && bodyInRange(e, a.rangeKeySet))) { state.time.delete(e); continue; }
        if (!state.time.has(e) && !canTargetEnemy(u, e, ANY)) continue;
        const t = (state.time.get(e) ?? 0) + 0.25;
        state.time.set(e, t);
        if (t >= u.mem.wantedInterval - 1e-9) state.marks.add(e);
      }
    }
    reconcile();
  });
  battle.on('hit', (ctx) => {
    const s = ctx.source, t = ctx.target;
    if (!s || !t || s.side !== 'ally' || t.side !== 'enemy') return;
    if (!ctx.dmg.isAttack && !ctx.dmg.isSkill) return;
    if (!t.findBuff('lemuen:wanted')) return;
    // [ASSUMED] With multiple Lemuens, take the strongest applicable talent; only its owner gets the personal addend.
    let scale = 1;
    for (const u of activeLem()) {
      if (wantedAlly(u, s)) scale = Math.max(scale, u.mem.wantedScale + (s === u ? u.mem.wantedSelfAdd : 0));
    }
    ctx.dmg.mul *= scale;
  });
  return W;
}

function lemuen(bb, chess, def) {
  const t0 = tbb(def, 0), t1 = tbb(def, 1), tb = def?.traitBb || {};
  const aim = Math.max(0.05, num(bb['attack@aim_interval'], 0.5));
  const d1 = num(bb['attack@dist_1'], 0.8);
  const d2 = num(bb['attack@dist_2'], num(bb['attack@projectile_range'], 1.5));
  const s1 = num(bb['attack@proj_atk_scale_1'], 1), s2 = num(bb['attack@proj_atk_scale_2'], 1);
  const pickLock = (battle, unit, locks) => {
    let cands = battle.enemiesInKeys(unit.rangeKeys, unit, unit.profile);
    // 白铁's 铁钳号·原型机 (a registered ally target, an enemy-camp summon) is locked like an enemy when no enemy is in her
    // range — the owner's rule of 2026-10-08 (it draws aggro like an enemy): her bullets are spent on it, the shells' hits
    // are cancelled by it [ASSUMED: after every enemy, its 嘲讽等级 −2]
    if (!cands.length) cands = battle.allyTargetsInKeys(unit.rangeKeys, unit);
    if (!cands.length) return null;
    sortEnemyTargets(battle, unit, cands, 'lowDef');
    const cnt = (e) => locks.reduce((n, L) => n + (L === e ? 1 : 0), 0);
    let best = null;
    for (const e of cands) if (!best || cnt(e) < cnt(best)) best = e;
    return best;
  };
  // Keep the original spread and centre/outer damage rings. Each shell draws its offset once.
  const spread = Math.max(0, num(bb['attack@emit_offset'], 0.2));
  const blast = (battle, unit, atk, x, y, i) => {
    battle.fx('bombard', { x, y, id: unit.id, r: d2, i });
    for (const e of battle.foesInColliderRadius(x, y, d2)) {
      if (e.s.flags.untargetable) continue;
      const d = bodyDist(e, x, y);
      battle.dealDamage(unit, e, { amount: atk * (d <= d1 + 1e-9 ? s1 : s2), type: 'phys', isSkill: true, isSplash: true, tags: ['skill', 'bombard'] });
    }
    // (the 铁钳号 too, like an enemy — its kit cancels the hit)
    for (const a of battle.allyTargetsInRadius(x, y, d2, unit)) {
      battle.dealDamage(unit, a, { amount: atk * s2, type: 'phys', isSkill: true, isSplash: true, tags: ['skill', 'bombard'] });
    }
  };
  const lockShell = (battle, unit, enemy) => {
    // [ASSUMED] Snapshot each shot at lock, since there is no longer a shared end-of-skill salvo.
    const atk = unit.s.atk, dir = unit.dir;
    const i = unit.mem.lemNextShell ?? 0;
    unit.mem.lemNextShell = i + 1;
    battle.fx('lock', { x: enemy.x, y: enemy.y, id: enemy.id, src: unit.id, hold: 1, i });

    // A spent round survives the caster leaving. Follow the target even throughout the descent,
    // freezing the coordinates on removal so a redeploy cannot drag an earlier mark elsewhere.
    let point = enemy;
    const removed = battle.on('death', ({ unit: dead }) => {
      if (dead === point) point = { x: dead.x, y: dead.y };
    }, { owner: enemy });
    battle.after(LEMUEN_LOCK_TO_IMPACT - LEMUEN_SHELL_FLIGHT, () => {
      const [oy, ox] = rotateOffset(battle.rng.range(-spread, spread), battle.rng.range(-spread, spread), dir);
      battle.fx('bombardShell', { x: point.x + ox, y: point.y + oy, id: unit.id, r: d2, t: LEMUEN_SHELL_FLIGHT,
        i, targetId: point === enemy ? enemy.id : null, ox, oy });
      battle.after(LEMUEN_SHELL_FLIGHT, () => {
        battle.off(removed);
        blast(battle, unit, atk, point.x + ox, point.y + oy, i);
      }, { owner: unit });
    }, { owner: unit });
  };
  // S2 归乡邀约: aimed snipe at a wanted enemy — ATK scale ramps main → fin by ex every interval (at most trig_cnt
  // steps, aim_duration s), fired early once ATK × scale > the target's HP + DEF; ignores dodge; one bullet per aim
  const aimS = {
    main: num(bb['attack@main_atk_scale'], 1), ex: num(bb['attack@ex_atk_scale']), fin: num(bb['attack@fin_atk_scale'], 1),
    iv: Math.max(0.05, num(bb['attack@interval'], 0.25)), steps: Math.floor(num(bb['attack@trig_cnt'], 10)), dur: num(bb['attack@aim_duration'], 2.5),
  };
  const endAim = (battle, unit) => { unit.mem.lemAim = null; battle.removeBuff(unit, 'lemuen:aim'); };
  const skills = {
    // S1 重逢问候: ammo 5, attacks at attack@atk_scale × ATK on one extra target
    skchr_lemuen_1: {
      kind: 'ammo',
      ammo: Math.max(1, Math.floor(num(bb['attack@trigger_time'], 5))),
      attack: { atkScale: num(bb['attack@atk_scale'], 1) },
      targeting: { maxTargets: 2 },
    },
    skchr_lemuen_2: {
      kind: 'ammo',
      ammo: Math.max(1, Math.floor(num(bb['attack@trigger_time'], 6))),
      mods: { aspd: num(bb.attack_speed), atkPct: num(bb.atk) },
      onStart({ battle, unit }) { endAim(battle, unit); },
      onTick({ battle, unit, skill, dt }) {
        const m = unit.mem;
        let A = m.lemAim;
        if (A && (!A.e.alive || A.e.hidden || !A.e.findBuff('lemuen:wanted'))) { endAim(battle, unit); A = null; }
        if (!unit.canAct) return;
        if (!A) {
          const cands = battle.enemies.filter((e) => e.alive && !e.hidden && e.findBuff('lemuen:wanted') && canTargetEnemy(unit, e, ANY));
          if (!cands.length || skill.ammoLeft <= 0) return;
          sortEnemyTargets(battle, unit, cands, 'lowDef');
          A = m.lemAim = { e: cands[0], t: 0 };
          battle.addBuff(unit, { key: 'lemuen:aim', flags: { disarm: true } }); // aiming: no normal attack meanwhile
          skill.ammoLeft--;                                                      // "消耗子弹对其瞄准"
          battle.emit('ammoUsed', { unit, left: skill.ammoLeft, skill });
          battle.fx('lock', { x: A.e.x, y: A.e.y, id: A.e.id, src: unit.id });
        }
        A.t += dt;
        const scale = Math.min(aimS.fin, aimS.main + aimS.ex * Math.min(aimS.steps, Math.floor((A.t + 1e-9) / aimS.iv)));
        const e = A.e;
        if (A.t + 1e-9 < aimS.dur && !(unit.s.atk * scale > e.hp + e.s.def)) return;
        endAim(battle, unit);
        battle.fx('crit', { x: e.x, y: e.y, id: e.id, src: unit.id });
        battle.dealDamage(unit, e, { amount: unit.s.atk * scale, type: 'phys', canDodge: false, isSkill: true, tags: ['skill', 'snipe'] });
        if (skill.active && skill.ammoLeft <= 0) skill.end('ammo');
      },
      onEnd({ battle, unit }) { endAim(battle, unit); },
    },
  };
  return {
    skills,
    // S3 spends a bullet per lock. Per-cast target history only balances successive locks
    // (fewest first, then lowest DEF). An empty range pauses new locks, never earlier shots.
    skill: {
      kind: 'ammo',
      ammo: Math.max(1, Math.floor(num(bb['attack@trigger_time'], 5))),
      attack: { noAttack: true },
      allyTargets: true,   // its locks take 白铁's 铁钳号 too (pickLock) — skills.js allyTargetsOk
      onStart({ unit }) { unit.mem.lemLocks = []; unit.mem.lemAcc = aim; },
      onTick({ battle, unit, skill, dt }) {
        const m = unit.mem;
        if (!m.lemLocks) return;
        if (!unit.canAct) return;
        if (m.lemAcc < aim) m.lemAcc += dt;
        if (m.lemAcc + 1e-9 < aim) return;
        const e = pickLock(battle, unit, m.lemLocks);
        if (!e) { m.lemAcc = aim; return; }   // nothing to lock: wait, the next lock ready the moment an enemy comes
        m.lemAcc -= aim;
        m.lemLocks.push(e);
        lockShell(battle, unit, e);
        skill.ammoLeft--;
        battle.emit('ammoUsed', { unit, left: skill.ammoLeft, skill });
        if (skill.active && skill.ammoLeft <= 0) skill.end('ammo');
      },
      onEnd({ unit }) { unit.mem.lemLocks = null; },
    },
    // DEA-Y: "攻击的敌人未被击倒时自身额外获得1点技力"
    trait: num(tb.sp) > 0 ? {
      afterHit(battle, unit, target) { if (target && target.alive && unit.skill && !unit.skill.active) unit.skill.gainSp(num(tb.sp), 'trait'); },
    } : null,
    install(battle, unit) {
      const bonus = num(tb.damage_scale), min = num(tb.min_dist), max = num(tb.max_dist);
      if (!bonus || max <= min) return;
      // DEA-X scales damage after DEF, including S2 snipes and each S3 shell hit by Lemuen's distance to each enemy
      // at impact (tested in-game).
      battle.on('hit', ({ source, target, dmg }) => {
        if (source !== unit || target.side !== 'enemy' || !(dmg.isAttack || dmg.isSkill)) return;
        const distance = hypot(target.x - unit.x, target.y - unit.y);
        dmg.mul *= 1 + bonus * Math.max(0, Math.min(1, (distance - min) / (max - min)));
      }, { owner: unit });
    },
    talents: [
      { install(battle, unit) { // 跨境追缉许可
        unit.mem.wantedInterval = num(t0.interval, 8);
        unit.mem.wantedScale = num(t0.damage_scale, 1);
        unit.mem.wantedSelfAdd = num(t0.damage_scale_add);
        const wanted = ensureWanted(battle);
        wanted.lemuens.add(unit);
        const wantedKeys = () => {
          const keys = [];
          for (const e of battle.enemies) if (e.alive && !e.hidden && e.findBuff('lemuen:wanted')) keys.push(...bodyKeys(e));
          return keys;
        };
        // #428: extra attack range also opens her skill under the existing content-trigger contract.
        unit.skill?.addTriggerRange(() => [{ keys: wantedKeys(), profile: unit.profile }], { attackOnly: true });
        let sig = null;
        const refresh = () => { // update immediately when the last source leaves, before another attack can run
          const keys = live(unit) ? wantedKeys() : [];
          const s = keys.join(',');
          if (s === sig) return;
          sig = s;
          battle.setExtraRange(unit, keys);
        };
        wanted.refreshRanges.add(refresh);
        battle.on('tick', refresh, { owner: unit });
        battle.on('deploy', ({ unit: u }) => { if (u === unit) { sig = null; refresh(); } }, { owner: unit });
      } },
      { install(battle, unit) { // 逃犯引渡手续
        const iv = num(t1.interval, 20), atk = num(t1.atk), add = Math.floor(num(t1.add_count)), exAdd = Math.floor(num(t1.ex_add_count));
        const ready = () => live(unit) && battle.time - unit.deployedAt >= iv - 1e-6;
        battle.on('deploy', ({ unit: u }) => {
          if (u !== unit) return;
          const seq = unit.deploySeq;
          battle.after(iv, () => {
            if (!live(unit) || unit.deploySeq !== seq) return;
            if (atk) battle.addBuff(unit, { key: 'lemuen:extradition', mods: { atkPct: atk } });
            battle.fx('talent', { x: unit.x, y: unit.y, id: unit.id, name: 'extradition' });
          }, { owner: unit });
        }, { owner: unit });
        battle.on('skillStart', ({ unit: u, skill }) => {
          if (!ready() || !skill || skill.kind !== 'ammo') return;
          if (u === unit) { if (add > 0) skill.addAmmo(add); }
          else if (exAdd > 0 && u.side === 'ally' && u.kind === 'op' && hasBond(u, 'lateranoShip')) skill.addAmmo(exAdd);
        }, { owner: unit });
      } },
    ],
  };
}

export default {
  chess_char_6_01_a: lemuen,
};
