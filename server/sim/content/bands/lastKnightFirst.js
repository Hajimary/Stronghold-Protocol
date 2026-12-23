// 最后的骑士. Install on the individual SkillRuntime and profile only. The same character
// may be on both sides of a paired board, backed by the same season data.
import { chargeLibrator } from '../../professions.js';
import { canTargetEnemy } from '../../targeting.js';
import { charge } from './knightCharge.js';

const AROUND = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const FORWARD = [[0, 1], [0, 2], [0, 3]];

function onArrival(b, u, fn) {
  b.on('deploy', ({ unit }) => {
    if (unit === u && u.alive && u.deployed) fn(b, u, u.knightStars >= 3);
  }, { owner: u });
}

function gravel(b, u, three) {
  b.addBuff(u, { key: 'knight:gravel', mods: { atkPct: 4 }, duration: three ? 7 : 5, source: u });
  const nearby = b.unitsInGrid(u, AROUND).filter(e => canTargetEnemy(u, e, { canHitFly: true }));
  if (!nearby.length) return;
  for (const e of three ? nearby : [b.rng.pick(nearby)]) {
    b.applyStatus(e, 'stun', { duration: three ? 3 : 2, source: u });
  }
}

function extendTime(sk, seconds) {
  sk.duration += seconds;
  if (sk.active) sk.timeLeft += seconds;
}

function fang(b, u, sk, three) {
  u.rangeGrid = [[0, 0], ...FORWARD];
  b.refreshRange(u);
  if (sk.id !== 'skchr_fang2_2') return;
  sk.spec = { ...sk.spec, attack: { ...sk.spec.attack, hits: three ? 3 : 2 } };
  if (three) extendTime(sk, 10);
}

function blemishine(sk, first, three, live) {
  if (first) sk.spCostMul *= 0.5;
  if (!three || sk.id === 'skchr_blemsh_2') return;
  // Keep the selected attack and on-hit heal even for 光芒涌动, normally a single charged attack.
  sk.kind = 'toggle';
  sk.baseSpCost = 0;
  sk.sp = 0;
  sk.charges = 0;
  sk.spec = { ...sk.spec, activateOnDeploy: true };
  if (sk.active) {
    sk.pending = false;
    sk.timeLeft = Infinity;
  } else if (live && sk.unit.alive && sk.unit.deployed) sk.activate('knight', { free: true });
}

function mlynar(b, u) {
  // Only final deaths count. In particular a boss changing form can cancel a kill.
  // Bank kills during a cast separately so S3's current damage still falls normally.
  const perKill = 0.05;
  let banked = 0;
  b.on('death', ({ unit, reason, killer }) => {
    if (killer !== u || reason !== 'killed' || unit.side !== 'enemy' || !u.alive || !u.deployed) return;
    if (u.skill.active) banked++;
    else chargeLibrator(b, u, perKill);
  }, { owner: u });
  b.on('skillEnd', ({ unit, reason }) => {
    if (unit !== u) return;
    if (banked && reason !== 'death') chargeLibrator(b, u, banked * perKill);
    banked = 0;
  }, { owner: u, priority: -110 }); // After the profession reset (0) and S2's own restore (-100).
}

/** Called once, after the operator kit and before its first deployment. */
export function installKnightFirst(b, u) {
  refreshKnightFirst(b, u, 0, false);
}

/** Apply newly unlocked effects in place. A kill is not another deployment or a new cast. */
export function refreshKnightFirst(b, u, previousStars, live = true) {
  if (!(u.knightStars > previousStars) || u.kind !== 'op') return;
  const first = previousStars < 1;
  const three = u.knightStars >= 3;
  switch (u.def.charId) {
    case 'char_237_gravel':
      if (first) onArrival(b, u, gravel);
      if (three) { u.rangeGrid = AROUND; b.refreshRange(u); }
      break;
    case 'char_496_wildmn':
      if (first) onArrival(b, u, charge);
      break;
    case 'char_1036_fang2': return fang(b, u, u.skill, three);
    case 'char_423_blemsh': return blemishine(u.skill, first, three, live);
    case 'char_4064_mlynar': if (three) mlynar(b, u); break;
  }
}
