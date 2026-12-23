import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KNIGHT_GOALS, LAST_KNIGHT } from '../../shared/lastKnight.js';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { awardKnightStar } from '../../server/sim/content/bands/knightRank.js';
import { deployUnited, recallUnited, resetKnightCooldowns } from '../../server/sim/unitedDeploy.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

const versions = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const log = { warn() {}, error() {}, info() {} };
const dummy = (key, mass = 3, rank = 'NORMAL') => enemyRec({ key, mass, rank, hp: 1e6, speed: 0, def: 100 });

function knight(t, id, stars, { version, skillIndex, knightEliteModuleId, bandId = LAST_KNIGHT, combatSpeed, flat } = {}) {
  const raw = getVersionData(version ?? versions[stars >= 2 ? 1 : 0], { log });
  setGameData(raw);
  const data = new DataSource({ ...raw, enemies: { ...raw.enemies,
    test: dummy('test'), heavy: dummy('heavy', 4), boss: dummy('boss', 1, 'BOSS') } });
  const chessId = 'chess_char_' + id + (stars >= 2 ? '_b' : '_a');
  const h = makeBattle({ data, bandId, flat, combatSpeed, captureNoisy: true, timeLimit: 100,
    units: [{ uid: 1, chessId, row: 10, col: 4, dir: 'RIGHT', skillIndex, knightStars: stars,
      knightKills: KNIGHT_GOALS[stars - 1] || 0, knightEliteModuleId }] });
  t.after(() => {
    setGameData(null);
    assert.deepEqual(h.b.errors, []);
    h.invariants();
  });
  const u = h.unit(1);
  assert.equal(u.knightStars, bandId === LAST_KNIGHT ? stars : undefined);
  return { h, u, sk: u.skill, b: h.b };
}

test('砾: one or all nearby enemies, timed ATK and a fresh stun on redeployment', t => {
  for (const stars of [1, 3]) {
    const { b, h, u } = knight(t, '2_06', stars);
    const foes = [[11, 3], [9, 3], [10, 5]].map(pos => h.spawn('test', { pos }));
    const far = h.spawn('test', { pos: [10, 6] });
    b.start();
    const count = () => foes.filter(e => e.s.flags.stun).length;
    assert.equal(count(), stars === 3 ? 3 : 1);
    assert.equal(far.s.flags.stun, false);
    assert.equal(u.s.atk, u.base.atk * 5);
    if (stars === 3) assert.equal(u.rangeKeys.length, 8);
    h.run(stars === 3 ? 2.9 : 1.9);
    assert.ok(count());
    h.run(0.2);
    assert.equal(count(), 0);
    assert.equal(u.s.atk, u.base.atk * 5);
    h.run(stars === 3 ? 4 : 3);
    assert.equal(u.s.atk, u.base.atk);
    b.retreat(u);
    assert.equal(b.redeploy(u), true);
    assert.equal(count(), stars === 3 ? 3 : 1);
    assert.equal(u.s.atk, u.base.atk * 5);
  }
});

test('野鬃: one three-tile charge, weight cutoff, boss immunity to drag, timed DEF reduction', t => {
  for (const stars of [1, 3]) for (const combatSpeed of [1, 2]) {
    const { b, h, u } = knight(t, '1_04', stars, { combatSpeed });
    const light = h.spawn('test', { pos: [10, 5] });
    const heavy = h.spawn('heavy', { pos: [10, 6] });
    const boss = h.spawn('boss', { pos: [10, 5] });
    const side = h.spawn('test', { pos: [9, 5] });
    b.start();
    const fx = b.drainEvents().filter(e => e[0] === 'fx' && e[1] === 'dash' && e[4]?.knightCharge);
    assert.equal(fx.length, 1);
    const { t: duration, seconds, start, id, simulated } = fx[0][4];
    assert.ok(seconds - 0.1 / combatSpeed >= 0.5 && seconds < 0.7);
    assert.equal(start, 0);
    assert.equal(id, u.id);
    assert.equal(simulated, true);
    assert.equal(u.x, 4);
    assert.equal(light.hp, light.s.maxHp);
    const frames = Math.round(duration / b.dt);
    const sequence = u.deploySeq;
    for (let i = 1; i <= frames; i++) {
      const prev = u.x;
      b.step();
      assert.ok(u.x > prev && u.x - prev < 0.2);
      assert.equal(u.tileC, Math.round(u.x));
      assert.equal(u.deploySeq, sequence);
      if (u.x < 4.8) assert.equal(light.hp, light.s.maxHp);
      if (u.x > 5) {
        assert.ok(Math.abs(light.x - u.x) < 1e-6);
        assert.equal(light.s.def, stars === 3 ? 85 : 90);
      }
      if (u.x < 5.8) assert.equal(heavy.hp, heavy.s.maxHp);
    }
    assert.ok(b.time / combatSpeed >= 0.5);
    assert.equal(u.moving, false);
    assert.ok(!u.s.flags.disarm);
    assert.equal(u.tileC, 7);
    assert.ok(Math.abs(light.x - 7) < 1e-6);
    assert.ok(Math.abs(heavy.x - (stars === 3 ? 7 : 6)) < 1e-6);
    assert.equal(boss.x, 5);
    for (const e of [light, heavy, boss]) {
      assert.equal(e.hp, e.s.maxHp - (u.s.atk * 5 - 100));
      assert.equal(e.s.def, stars === 3 ? 85 : 90);
    }
    assert.equal(side.hp, side.s.maxHp);
    assert.equal(side.s.def, 100);
    h.run(3.1);
    assert.equal(light.s.def, 100);
  }
});

test('野鬃: stop before an obstacle and do not affect enemies beyond it', t => {
  const { b, h, u } = knight(t, '1_04', 3, { flat: { crates: [[10, 6]] } });
  const far = h.spawn('test', { pos: [10, 7] });
  b.start();
  h.step(20);
  assert.equal(u.tileC, 5);
  assert.equal(far.hp, far.s.maxHp);
});

test('野鬃: a newly blocked tile cuts the charge short and releases the attack lock', t => {
  const { b, h, u, sk } = knight(t, '1_04', 1, { skillIndex: 1 });
  const light = h.spawn('test', { pos: [10, 5] });
  const far = h.spawn('test', { pos: [10, 7] });
  b.start();
  const sp = sk.sp;
  h.step(7);
  assert.ok(u.moving && u.s.flags.disarm);
  assert.equal(light.s.def, 90);
  b.setObstacle(10, 6, true);
  h.step(4);
  assert.equal(u.x, 5);
  assert.ok(!u.moving && !u.s.flags.disarm && !u.s.flags.noBlock);
  assert.ok(Math.abs(light.x - u.x) < 1e-6);
  assert.ok(sk.sp >= sp);
  assert.equal(sk.active, false);
  assert.equal(far.hp, far.s.maxHp);
});

test('野鬃: manual retreat and redeployment use the new facing, restore full HP and apply only one dash', t => {
  const { b, h, u } = knight(t, '1_04', 3);
  b.start();
  u.hp = u.s.maxHp / 2;
  assert.ok(recallUnited(b, 'p1', { uid: 1 }));
  resetKnightCooldowns(b, 'p1');
  const foe = h.spawn('test', { pos: [10, 7] });
  assert.ok(deployUnited(b, 'p1', { uid: 1, row: 10, col: 8, dir: 'LEFT' }));
  assert.equal(u.hp, u.s.maxHp);
  assert.equal(u.tileC, 8);
  h.step(20);
  assert.equal(u.tileC, 5);
  assert.ok(Math.abs(foe.x - 5) < 1e-6);
  assert.equal(foe.hp, foe.s.maxHp - (u.s.atk * 5 - 100));
});

test('野鬃: a late enemy can be hit, retreat releases the drag and cancels the remaining lane', t => {
  const { b, h, u } = knight(t, '1_04', 1);
  b.start();
  h.step(3);
  const late = h.spawn('test', { pos: [10, 5] });
  const far = h.spawn('test', { pos: [10, 7] });
  h.step(5);
  assert.ok(u.moving);
  assert.equal(late.s.def, 90);
  assert.ok(late.x > 5 && late.x < 6);
  const x = late.x;
  assert.ok(recallUnited(b, 'p1', { uid: 1 }));
  h.run(1);
  assert.equal(late.x, x);
  assert.equal(far.hp, far.s.maxHp);
  assert.ok(late.unbalanceUntil < b.time);
});

test('历阵锐枪芬: reach three tiles, double or triple hits only while S2 is active', t => {
  for (const stars of [1, 3]) {
    // Fang moved from 3_21 to 3_20 in the second half of Regulation.
    const { b, h, u, sk } = knight(t, stars === 3 ? '3_20' : '3_21', stars);
    h.spawn('test', { pos: [10, 7] });
    b.start();
    assert.equal(sk.duration, stars === 3 ? 28 : 14);
    const hits = () => h.hooksOf('hit').filter(c => c.source === u).length;
    h.run(0.5);
    assert.equal(hits(), stars === 3 ? 3 : 2);
    h.run(sk.duration);
    assert.equal(sk.active, false);
    const before = hits();
    assert.ok(h.runUntil(() => hits() > before, 2));
    assert.equal(hits(), before + 1);
  }
});

test('瑕光: half SP, then immediate and infinite S1/S3, but finite S2 with 200% sleeping hits', t => {
  const basic = knight(t, '3_12', 1);
  assert.equal(basic.sk.spCost, Math.floor(basic.sk.baseSpCost / 2));
  for (const skillIndex of [0, 2]) {
    const { b, h, u, sk } = knight(t, '3_12', 3, { skillIndex });
    b.start();
    assert.equal(sk.active, true);
    h.run(40);
    assert.equal(sk.active, true);
    b.retreat(u);
    assert.ok(b.redeploy(u));
    assert.equal(sk.active, true);
  }
  const { b, h, u, sk } = knight(t, '3_12', 3, { skillIndex: 1 });
  const foe = h.spawn('test', { pos: [10, 4] });
  b.start();
  assert.equal(sk.active, false);
  assert.equal(sk.spCost, Math.floor(sk.baseSpCost / 2));
  sk.activate('manual', { free: true });
  assert.ok(foe.s.flags.sleep);
  h.run(0.5);
  assert.equal(h.hooksOf('hit').find(c => c.source === u).dmg.amount, u.s.atk * 2);
  h.run(sk.duration);
  assert.equal(sk.active, false);
});

test('玛恩纳: normal S3 duration and reach, no unconditional ramp retention at any rank', t => {
  for (const stars of [1, 2, 3]) {
    const { b, h, u, sk } = knight(t, '4_13', stars);
    b.start();
    assert.equal(u.s.blockCnt, 0);
    h.run(40.2);
    assert.equal(u.trait.ramp, 2);
    sk.activate('manual', { free: true });
    assert.equal(sk.duration, 26);
    const e = h.spawn('test', { pos: [10, 8] });
    h.run(1);
    assert.equal(e.hp, e.s.maxHp);
    sk.end('manual');
    assert.equal(u.s.blockCnt, 0);
    assert.equal(u.trait.ramp, 0);
    assert.equal(u.s.atk, u.base.atk);
  }
});

test('玛恩纳: only final, personal kills at three stars precharge the next cast, capped at 40 kills', t => {
  for (const [stars, kills, expected] of [[1, 1, 0], [2, 1, 0], [3, 1, 0.05], [3, 39, 1.95], [3, 40, 2], [3, 41, 2]]) {
    const { b, h, u, sk } = knight(t, '4_13', stars);
    b.start();
    sk.activate('manual', { free: true });
    const starting = u.trait.ramp;
    b.kill(h.spawn('test'));
    const revived = h.spawn('test');
    b.on('kill', ({ victim }) => { if (victim === revived) victim.hp = 1; }, { once: true });
    b.kill(revived, u);
    assert.ok(revived.alive);
    b.kill(revived, u);
    for (let i = 1; i < kills; i++) b.kill(h.spawn('test'), u);
    assert.equal(u.trait.ramp, starting);
    sk.end('manual');
    assert.ok(Math.abs(u.trait.ramp - expected) < 1e-9);
    assert.ok(Math.abs(u.s.atk / u.base.atk - 1 - expected) < 1e-9);
    sk.activate('manual', { free: true });
    assert.ok(Math.abs(u.s.atk / u.base.atk - 1 - expected * sk.bb.trait_up) < 1e-9);
    sk.end('manual');
    assert.equal(u.trait.ramp, 0, 'kills from an earlier cast are spent');
  }
});

for (const version of versions) test(version + ' 玛恩纳: 40 S3 kills give full ramp before the next SP cycle finishes', t => {
  const { b, h, u, sk } = knight(t, '4_13', 3, { version, skillIndex: 2 });
  b.start();
  assert.ok(h.runUntil(() => sk.ready, 40));
  sk.activate('manual');
  assert.ok(sk.active);
  const foes = Array.from({ length: 40 }, () => {
    const enemy = h.spawn('test', { pos: [10, 5] });
    enemy.hp = 1;
    return enemy;
  });
  assert.ok(h.runUntil(() => !sk.active, 27));
  assert.ok(foes.every(e => !e.alive));
  assert.equal(u.trait.ramp, 2);
  assert.equal(sk.ready, false);
  assert.ok(h.runUntil(() => sk.ready, sk.spCost + 1));
  sk.activate('manual');
  assert.ok(sk.active);
  assert.equal(u.trait.ramp, 2);
  assert.equal(u.s.atk, u.base.atk * (1 + 2 * sk.bb.trait_up));
});

test('玛恩纳: S2 keeps its native ramp and S3 loses damage during this cast, both charge the next one', t => {
  for (const skillIndex of [1, 2]) {
    const { b, h, u, sk } = knight(t, '4_13', 3, { skillIndex });
    b.start();
    h.run(4);
    const ramp = u.trait.ramp;
    sk.activate('manual', { free: true });
    const target = h.spawn('test', { pos: [10, 5] });
    target.hp = 1;
    assert.ok(h.runUntil(() => !target.alive, 3));
    assert.equal(u.trait.ramp, ramp);
    if (skillIndex === 2) {
      assert.equal(u.mem.mlyKills, 1);
      assert.ok(Math.abs(u.s.atk / u.base.atk - 1 - (ramp * sk.bb.trait_up + sk.bb.per_kill_reduce)) < 1e-9);
    }
    sk.end('manual');
    const expected = (skillIndex === 1 ? ramp : 0) + 0.05;
    assert.equal(u.trait.ramp, expected);
    h.run(1);
    assert.equal(u.trait.ramp, expected + 0.05, 'natural charging resumes');
  }
});

test('玛恩纳: reflection warms the idle trait immediately, withdrawal discards stored kills', t => {
  const { b, h, u, sk } = knight(t, '4_13', 3, { skillIndex: 0 });
  b.start();
  h.step();
  const initial = u.trait.ramp;
  const enemy = h.spawn('test', { pos: [12, 9] });
  enemy.hp = 1;
  b.dealDamage({ source: enemy, target: u, amount: 1, type: 'true' });
  assert.equal(enemy.alive, false);
  assert.equal(u.trait.ramp, initial + 0.05);
  sk.activate('manual', { free: true });
  sk.end('manual');
  assert.equal(u.trait.ramp, 0);
  for (const withdraw of [() => b.retreat(u), () => b.kill(u)]) {
    assert.ok(sk.activate('manual', { free: true }));
    b.kill(h.spawn('test'), u);
    withdraw();
    assert.ok(b.redeploy(u));
    assert.equal(u.trait.ramp, initial);
    assert.ok(sk.activate('manual', { free: true }));
    sk.end('manual');
    assert.equal(u.trait.ramp, 0);
  }
});

test('玛恩纳: a mid-cast promotion starts charging at the seventh bounty without recasting', t => {
  const { b, h, u, sk } = knight(t, '4_13', 2);
  b.start();
  assert.ok(sk.activate('manual', { free: true }));
  h.run(1);
  const left = sk.timeLeft;
  for (const bountyId of ['six', 'seven']) {
    const e = h.spawn('test', { tag: 'bounty', mods: { knightBounty: true, bountyId } });
    b.kill(e, u);
  }
  assert.equal(u.knightStars, 3);
  assert.equal(sk.timeLeft, left);
  assert.equal(sk.activations, 1);
  sk.end('manual');
  assert.equal(u.trait.ramp, 0.05);
});

test('other strategies cannot activate knight abilities by supplying stars', t => {
  const { b, u } = knight(t, '1_04', 3, { bandId: null });
  b.start();
  assert.equal(u.tileC, 4);
});

function promote({ b, u }, stars) {
  for (let n = u.knightKills; n < KNIGHT_GOALS[stars - 1]; n++) awardKnightStar(b, u);
  assert.equal(u.knightStars, stars);
}

test('mid-wave ranks: deployment effects wait for the next deployment and read the current rank', t => {
  const wild = knight(t, '1_04', 0);
  const foe = wild.h.spawn('heavy', { pos: [10, 5] });
  wild.b.start();
  for (const stars of [1, 2, 3]) promote(wild, stars);
  assert.equal(wild.u.tileC, 4);
  assert.equal(foe.hp, foe.s.maxHp);
  wild.b.retreat(wild.u);
  assert.ok(wild.b.redeploy(wild.u));
  assert.equal(wild.u.tileC, 4);
  wild.h.step(20);
  assert.equal(wild.u.tileC, 7);
  assert.ok(Math.abs(foe.x - 7) < 1e-6);
  assert.equal(foe.hp, foe.s.maxHp - (wild.u.s.atk * 5 - 100));

  const gravel = knight(t, '2_06', 0);
  gravel.b.start();
  const foes = [[11, 3], [9, 5]].map(pos => gravel.h.spawn('test', { pos }));
  promote(gravel, 1);
  promote(gravel, 3);
  assert.equal(gravel.u.rangeKeys.length, 8);
  assert.ok(foes.every(e => !e.s.flags.stun));
  gravel.b.retreat(gravel.u);
  assert.ok(gravel.b.redeploy(gravel.u));
  assert.ok(foes.every(e => e.s.flags.stun));
});

test('mid-wave ranks: active skills change in place, without a duplicate skill start', t => {
  for (const id of ['3_20', '3_12']) {
    const k = knight(t, id, 2);
    const { b, h, sk } = k;
    b.start();
    if (!sk.active) assert.ok(sk.activate('manual', { free: true }));
    h.run(1);
    const left = sk.timeLeft;
    promote(k, 3);
    assert.equal(sk.timeLeft, id === '3_12' ? Infinity : left + 10);
    assert.equal(h.hooksOf('skillStart').length, 1);
    if (id === '3_20') assert.equal(sk.attackOverride().hits, 3);
  }
  const idle = knight(t, '3_12', 0);
  idle.b.start();
  promote(idle, 1);
  promote(idle, 2);
  assert.equal(idle.sk.spCostMul, 0.5);
  promote(idle, 3);
  assert.equal(idle.sk.active, true);
  assert.equal(idle.sk.timeLeft, Infinity);
});

test('live Fang promotion preserves elapsed passive time and applies both duration increases once', t => {
  const k = knight(t, '3_21', 0);
  const { b, u, h, sk } = k;
  b.start();
  h.run(2);
  const left = sk.timeLeft;
  promote(k, 1);
  assert.equal(sk.attackOverride().hits, 2);
  assert.equal(u.rangeKeys.length, 4);
  promote(k, 2);
  assert.equal(sk.timeLeft, left + 4);
  assert.equal(sk.duration, 18);
  promote(k, 3);
  assert.equal(sk.timeLeft, left + 14);
  assert.equal(sk.duration, 28);
  assert.equal(sk.attackOverride().hits, 3);
  assert.equal(sk.activations, 1);
});

test('all ten live promotions use the selected elite skill without a second deployment or cast', t => {
  const raw = getVersionData(versions[1], { log });
  const data = new DataSource(raw);
  setGameData(raw);
  t.after(() => setGameData(null));
  const skills = ['1_04', '2_06', '3_12', '3_20', '4_12', '4_13', '5_11', '5_24', '6_05', '6_14'];
  for (const id of skills) {
    const normalId = 'chess_char_' + id + '_a';
    for (const [skillIndex] of raw.chess[normalId].skills.entries()) {
      const make = (chessId, stars) => makeBattle({ data, bandId: LAST_KNIGHT,
        units: [{ uid: 1, chessId, row: 10, col: 4, skillIndex, knightStars: stars, knightKills: KNIGHT_GOALS[stars - 1] }] });
      const h = make(normalId, 1);
      const u = h.unit(1), sk = u.skill;
      const elite = make(u.def.raw.goldenId, 2).unit(1);
      h.b.start();
      if (!sk.active) sk.activate('manual', { free: true });
      const casts = sk.activations, sequence = u.deploySeq;
      const factor = sk.spCostMul, elapsed = sk.duration - sk.timeLeft;
      u.hp = u.s.maxHp / 2;
      promote({ b: h.b, u }, 2);
      const msg = u.name + ' S' + (skillIndex + 1);
      assert.equal(u.skill, sk, msg);
      assert.equal(sk.activations, casts, msg);
      assert.equal(u.deploySeq, sequence, msg);
      assert.ok(Math.abs(u.hpRatio - 0.5) < 1e-8, msg);
      assert.equal(sk.spCostMul, factor, msg);
      for (const key of ['id', 'kind', 'baseSpCost', 'initSp', 'maxCharges', 'duration', 'bb']) {
        assert.deepEqual(sk[key], elite.skill[key], msg + ' ' + key);
      }
      assert.equal(u.profile.dpOnKill, elite.profile.dpOnKill, msg);
      assert.equal(u.profile.rampInit, elite.profile.rampInit, msg);
      assert.deepEqual(sk.spec.mods, elite.skill.spec.mods, msg);
      if (sk.active && sk.kind === 'duration') assert.equal(sk.duration - sk.timeLeft, elapsed, msg);
      if (sk.active && sk.spec.mods) assert.deepEqual(u.findBuff('skill:' + u.id)?.mods, sk.spec.mods, msg);
      h.run(0.5);
      assert.deepEqual(h.b.errors, [], msg);
      h.invariants();
    }
  }
});

test('promotion retains equipment time, SP and extra ranges, and applies elite module bonuses only once', t => {
  const k = knight(t, '4_12', 1);
  k.b.start();
  k.sk.duration += 5;
  k.sk.spCostMul *= 0.8;
  k.sk.setSpTotal(7);
  const oldTick = k.sk.spec.onTick;
  promote(k, 2);
  assert.equal(k.sk.spTotal, 7);
  assert.equal(k.sk.duration, 36);
  assert.equal(k.sk.spCostMul, 0.8);
  assert.equal(k.sk.spec.onTick, oldTick);

  const blem = knight(t, '3_12', 1);
  blem.b.start();
  promote(blem, 2);
  assert.equal(blem.u.s.dmgTakenMul, 0.85);
  promote(blem, 3);
  assert.equal(blem.u.s.dmgTakenMul, 0.85);

  const nearl = knight(t, '6_05', 1);
  nearl.b.start();
  promote(nearl, 2);
  assert.equal(nearl.u.s.defIgnorePct, 0.31);
  assert.equal(nearl.u.buffs.filter(buff => buff.key === 'nearl2:dawn').length, 1);
});

test('elite module selection takes effect mid-cast, with no repeated heal or duplicate module', t => {
  const k = knight(t, '3_12', 1, { knightEliteModuleId: 'uniequip_003_blemsh' });
  const { b, u, sk } = k;
  b.start();
  sk.activate('manual', { free: true });
  u.hp = u.s.maxHp / 4;
  promote(k, 2);
  assert.equal(u.def.loadout.moduleId, 'uniequip_003_blemsh');
  assert.equal(u.s.dmgTakenMul, 1);
  assert.ok(Math.abs(u.hpRatio - 0.25) < 1e-8);
  assert.equal(sk.activations, 1);
  const before = u.hp;
  b.heal({ source: u, target: u, amount: 100 });
  assert.ok(Math.abs(u.hp - before - 100 * u.def.traitBb.heal_scale) < 1e-8);
  promote(k, 3);
  const after = u.hp;
  b.heal({ source: u, target: u, amount: 100 });
  assert.ok(Math.abs(u.hp - after - 100 * u.def.traitBb.heal_scale) < 1e-8);
  assert.equal(sk.activations, 1);
});
