// Test the actual per-wave JSON that reaches another worker, not an injected skill table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { rogueBattleEnemies, rogueEnemy } from '../../server/rogue/battle.js';
import { rogueEffects } from '../../server/sim/content/enemies/rogue.js';
import { toDataSource, withWaveEnemies } from '../../server/sim/simdata.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const gd = { raw: getVersionData('act3autochess@V3_1_1') };
const rows = rogueBattleEnemies(gd).filter(x => x.leader).map(x => rogueEnemy(gd, x.enemyKey)).filter(x => x?.rogueTraits);
const wall = id => chessRec({ id, stats: { maxHp: 1e7, def: 0, atk: 0, res: 0, blockCnt: 3 }, skill: null });
const data = withWaveEnemies(toDataSource({ ...gd.raw, chess: { ...gd.raw.chess, w1: wall('w1'), w2: wall('w2') } }),
  JSON.parse(JSON.stringify(rows.map(rogueRecord => ({ enemyKey: rogueRecord.key, rogueRecord })))));
const units = [{ chessId: 'w1', row: 10, col: 7 }, { chessId: 'w2', row: 10, col: 8 }];
function arena(name, pos = [10, 7]) {
  const h = makeBattle({ data, units, timeLimit: 130, autoFinish: false });
  h.step();
  const e = h.spawn(rows.find(r => r.name === name).key, {
    pos, route: { motion: 'WALK', start: pos, end: [10, 1], steps: [{ t: 'wait', s: 150 }] },
  });
  return { h, b: h.b, e, targets: h.allies() };
}

test('IS leaders: each selected record survives transport and deterministic spawn and damage', () => {
  assert.equal(rows.length, 88);
  for (const rec of rows) {
    const { h, b, e, targets } = arena(rec.name);
    if (rogueEffects(rec).length) assert.ok(e.mem.ab.list.length, rec.name);
    b.dealDamage({ source: targets[0], target: e, type: 'true', amount: e.hp * 0.6 });
    h.run(2);
    assert.equal(b.errorCount, 0, rec.name + JSON.stringify(b.errors.slice(0, 1)));
    h.invariants();
  }
});

test('IS leaders: the lock counts twenty hits, heals from scaled maximum and shields only after 60s', () => {
  const { h, b, e, targets } = arena('伤心的大锁');
  assert.equal(e.profile.maxTargets, 2);
  const hp = targets.map(x => x.hp);
  const hit = () => b.dealDamage({ source: targets[0], target: e, type: 'true', amount: 100 });
  for (let i = 0; i < 19; i++) hit();
  assert.deepEqual(targets.map(x => x.hp), hp);
  hit();
  assert.deepEqual(targets.map(x => x.hp), hp.map(n => n - e.s.atk * 1.5));
  const start = e.hp;
  h.run(1.05);
  assert.equal(e.hp, start + e.s.maxHp * 0.0025);
  h.run(58);
  assert.ok(!e.findBuff('is:lockBarrier'));
  h.run(1.1);
  const shield = e.findBuff('is:lockBarrier');
  assert.equal(shield.shield, 0.05 * e.s.maxHp);
  assert.ok(e.s.flags.disarm);
  b.dealDamage({ source: targets[0], target: e, type: 'true', amount: shield.shield + 5 });
  h.step();
  assert.ok(!e.findBuff('is:lockBarrier'));
  assert.ok(!e.s.flags.disarm);
  assert.equal(b.errorCount, 0);
});

test('IS leaders: howl uses shared damage nearby, otherwise hits and stuns the field', () => {
  for (const distant of [false, true]) {
    const { e, targets, b } = arena('卡德霍，黑流之源', distant ? [10, 15] : [10, 7]);
    const hp = targets.map(x => x.hp);
    const a = e.mem.ab.list.find(v => v.sk === e.mem.ab.sk.Multi);
    a.fire(b, e);
    for (const [i, u] of targets.entries()) {
      assert.equal(hp[i] - u.hp, e.s.atk * (distant ? 0.8 : 3.5 / targets.length));
      assert.equal(!!u.s.flags.stun, distant);
    }
  }
});

test('IS leaders: no isolated immunity for the mouthpiece, and stage overrides preserve frost strike', () => {
  const { e } = arena('“剧团喉舌”');
  assert.equal(e.profile.maxTargets, 2);
  assert.ok(!e.s.flags.invulnerable);
  const { h, e: frost, targets } = arena('“寒灾”');
  assert.equal(frost.mem.ab.t['attackfreeze.freeze'], 5);
  assert.equal(frost.mem.ab.t['invincible.duration'], 40);
  h.run(12.1);
  assert.ok(targets.some(u => u.s.flags.cold || u.s.flags.freeze));
  assert.equal(h.b.errorCount, 0);
});

test('IS leaders: Singer dust stacks, sleeps with defenses, wakes at half HP and can die', () => {
  const { h, e, b, targets } = arena('梅菲斯特，“歌者”', [10, 15]);
  e.atkCd = 3; // Isolate the poison ticks from the first ranged swing.
  const hit = amount => b.dealDamage({ source: targets[0], target: e, type: 'true', amount });
  const hp = targets.map(x => x.hp);
  hit(e.s.maxHp * 0.41);
  h.run(1.1);
  assert.deepEqual(targets.map(x => x.hp), hp.map(n => n - 160));
  hit(e.s.maxHp);
  h.run(5.1);
  assert.ok(e.alive && e.s.flags.disarm && !e.s.flags.invulnerable);
  hit(e.s.maxHp);
  h.run(5.5);
  assert.ok(e.alive && !e.s.flags.disarm && !e.s.flags.invulnerable);
  assert.equal(e.hpRatio, 0.5);
  assert.ok(e.findBuff('is:rage'));
  hit(e.s.maxHp);
  h.step();
  assert.ok(!e.alive);
  assert.equal(b.errorCount, 0);
});

test('IS leaders: idle Frémont charges three times, defends and releases three arts hits', () => {
  const { h, e, b, targets: [u] } = arena('弗莱蒙特，诸思之解答', [10, 15]);
  h.run(19);
  const a = e.mem.ab.list.find(v => v.charges != null);
  assert.equal(a.charges, 3);
  const hp = e.hp;
  b.dealDamage({ source: u, target: e, type: 'arts', amount: 10000 });
  assert.ok(hp - e.hp > 0 && hp - e.hp <= 1000.01);
  const before = u.hp;
  a.attack({ targets: [u] }, b, e, a);
  assert.equal(before - u.hp, e.s.atk * 3);
  assert.equal(a.charges, 0);
  assert.equal(b.errorCount, 0);
});

test('IS leaders: first aid cleanses the wounded companion and his presence reduces incoming damage', () => {
  const { h, b, e, targets } = arena('玉双剑');
  const u = h.spawn(rows.find(r => r.name === '炭长矛').key, { pos: [10, 12] });
  const defend = e.mem.ab.list.find(a => a.hitIn);
  const c = { dmg: { type: 'phys', mul: 1 } };
  defend.hitIn(c, b, e);
  assert.equal(c.dmg.mul, 0.6);
  b.applyStatus(u, 'cold', { duration: 10, source: targets[0] });
  u.hp *= 0.4;
  const hp = u.hp;
  e.mem.ab.list.find(a => a.sk === e.mem.ab.sk.FirstAid).fire(b, e);
  assert.ok(u.hp > hp);
  assert.ok(!u.s.flags.cold);
  assert.equal(b.errorCount, 0);
});

test('IS leaders: Iberian hunters reload only when empty and can be interrupted', () => {
  for (const [name, n] of [['圣徒卡门', 3], ['圣徒伊比利亚', 1]]) {
    const { e, h, b, targets } = arena(name, [10, 15]);
    const a = e.mem.ab.list.find(a => a.rounds != null);
    assert.equal(a.rounds, n);
    for (let i = 0; i < n; i++) a.attack({}, b, e, a);
    assert.ok(e.profile.melee);
    e.atkCd = 90;
    h.run(35.1);
    assert.ok(a.loading && e.s.flags.disarm);
    if (n === 3) {
      h.run(2.1);
      assert.equal(a.rounds, 1);
      b.applyStatus(e, 'stun', { duration: 1, source: targets[0] });
      h.run(3);
      assert.equal(a.rounds, 1);
      assert.ok(e.s.flags.stun);
    } else {
      h.run(2.1);
      assert.equal(a.rounds, n);
    }
    assert.ok(!a.loading && !e.profile.melee);
    assert.equal(b.errorCount, 0);
  }
});
