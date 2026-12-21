// 最后的骑士. Install on the individual SkillRuntime and profile only. The same character
// may be on both sides of a paired board, backed by the same season data.
import { canTargetEnemy } from '../../targeting.js';
import { hypot } from '../../detmath.js';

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

function charge(b, u, three) {
  const [dr, dc] = u.fwd;
  let steps = 0, row = u.tileR, col = u.tileC;
  for (let i = 0; i < FORWARD.length; i++) {
    const r = row + dr, c = col + dc;
    if (!b.grid.groundPassable(r, c) || !b.grid.canStand(r, c) || !b.onOwnBoard(u.player, r, c)
        || b.isReservedTile(r, c)) break;
    row = r;
    col = c;
    steps++;
  }
  if (!steps) return;
  const targets = b.unitsInGrid(u, FORWARD.slice(0, steps)).filter(e => canTargetEnemy(u, e, { groundOnly: true }));
  const x = u.x, y = u.y;
  // relocate keeps HP, SP, deployment identity and facing. In particular the dash cannot trigger another dash.
  if (!b.relocate(u, row, col)) return;
  const dur = steps * 0.1;
  b.fx('dash', { x, y, tx: col, ty: row, id: u.id, t: dur });
  const amount = u.s.atk * 5;
  for (const e of targets) {
    if (!e.alive) continue;
    if (!e.isBoss && e.def.rank !== 'BOSS' && e.s.massLevel <= (three ? 4 : 3)) {
      const dx = col - e.x, dy = row - e.y;
      b.displace(e, { x: dx, y: dy }, hypot(dx, dy), { dur, keepFacing: true });
    }
    b.dealDamage({ source: u, target: e, amount, type: 'phys', tags: ['knight:charge'] });
    if (e.alive) b.addBuff(e, { key: 'knight:charge', duration: 3, mods: { defPct: three ? -0.15 : -0.1 }, source: u });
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

function mlynar(b, u, sk, three) {
  u.profile.keepRamp = true;
  if (!three) return;
  const tg = sk.spec.targeting;
  sk.spec = { ...sk.spec, targeting: { ...tg, rangeExtend: (tg?.rangeExtend || 0) + 1 } };
  extendTime(sk, 10);
  b.refreshRange(u);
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
    case 'char_4064_mlynar': return mlynar(b, u, u.skill, three);
  }
}
