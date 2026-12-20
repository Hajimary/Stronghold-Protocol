import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MINER, UNITED, UNITED_ARTILLERY, UNITED_DRONE, UNITED_GUARD } from '../../shared/united.js';
import { bodyDist } from '../../server/sim/body.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

const tank = enemyRec({ speed: 0, hp: 150000 });
const miners = (h) => h.allies().filter((u) => u.defId === MINER);

// Check the actual occupied cells in departure order. Both branches are one step beyond the fork.
function cells(h) {
  h.invariants();
  return miners(h).map((u) => [Math.round(u.y), Math.round(u.x)]);
}

for (const season of ['v3_1', 'v3_1_1']) {
  const stages = JSON.parse(readFileSync(new URL(`../../data/versions/act3autochess-${season}/stages.json`, import.meta.url)));
  const up = [10, 4], down = [9, 5];
  function battle({ map = '10', seed = 1, kind = 'normal', targets = [[9, 10], [12, 10]] } = {}) {
    const squad = { playerId: 'p', bandId: UNITED, miners: { count: 5, hpBonus: 0 }, units: [] };
    const players = kind === 'normal' ? [squad] : [
      { playerId: 'q', side: 'L', units: [] }, { ...squad, side: 'R', colOffset: kind === 'unite' ? 8 : 0 },
    ];
    const h = makeBattle({ stage: stages[`act3autochess_m${map}`], kind, seed, players, hooks: [],
      defs: { enemies: { [tank.key]: tank } } });
    h.b.start();
    for (const pos of targets) h.spawn(tank.key, { pos });
    return h;
  }

  test(`团结一心 ${season} — MAP10 marches in single file to the fork and alternates reproducibly`, () => {
    const h = battle();
    h.run(1.5);
    const line = miners(h);
    assert.equal(line.length, 5);
    assert.ok(line.every((u, i) => u.y === 9 && u.x > 2 && u.x < (i ? line[i - 1].x : 4)));
    const split = cells(h.run(6.7));
    assert.deepEqual(split, [up, down, up, down, up]);
    assert.deepEqual(cells(battle().run(8.2)), split);
    assert.deepEqual(cells(battle({ seed: 3 }).run(8.2)), [down, up, down, up, down]);
  });

  test(`团结一心 ${season} — MAP10 takes both paths even to a single target`, () => {
    const h = battle({ targets: [[12, 10]] });
    assert.deepEqual(cells(h.run(8.2)), [up, down, up, down, up]);
    h.run(26.8);
    assert.deepEqual(cells(h), Array(5).fill([12, 9]));
    assert.ok(miners(h).every((u) => u.lastAttackAt > 0));
    assert.ok(h.enemy(tank.key).hp <= tank.stats.maxHp - 2500);
    h.invariants();
  });

  test(`团结一心 ${season} — an assisting squad uses the shared gate and a right boss squad mirrors it`, () => {
    const helper = battle({ kind: 'unite', targets: [[9, 18], [12, 18]] });
    assert.deepEqual(cells(helper), [[9, 2]]);
    assert.deepEqual(cells(helper.run(8.2)), [up, down, up, down, up]);
    const right = battle({ kind: 'boss', targets: [[2, 10], [5, 10]] });
    assert.deepEqual(cells(right), [[2, 18]]);
    assert.deepEqual(cells(right.run(8.2)), [[3, 16], [2, 15], [3, 16], [2, 15], [3, 16]]);
  });

  test(`团结一心 ${season} — MAP05 queues through the only turn, MAP10 respects closing and reopening a route`, () => {
    const narrow = battle({ map: '05' });
    assert.deepEqual(cells(narrow.run(11)), Array(5).fill([10, 5]));
    for (const reopen of [false, true]) {
      const h = battle();
      h.run(1);
      h.b.grid.setObstacle(10, 4, true, 'crate');
      h.run(2);
      if (reopen) h.b.grid.setObstacle(10, 4, false, 'crate');
      assert.deepEqual(cells(h.run(5.2)), reopen ? [up, down, up, down, up] : Array(5).fill(down));
    }
  });

  test(`团结一心 ${season} — MAP06 splits when the upper enemy arrives after departure`, () => {
    const h = battle({ map: '06', targets: [[9, 10]] });
    h.run(7);
    h.spawn(tank.key, { pos: [12, 10] });
    assert.deepEqual(cells(h.run(10)), [[10, 7], [9, 8], [10, 7], [9, 8], [10, 7]]);
  });

  const enemies = JSON.parse(readFileSync(new URL(`../../data/versions/act3autochess-${season}/enemies.json`, import.meta.url)));
  const waves = JSON.parse(readFileSync(new URL(`../../data/versions/act3autochess-${season}/waves.json`, import.meta.url)));
  const lure = enemyRec({ speed: 0, hp: 150000, taunt: 10 });
  function pipeBattle(side) {
    // 管 and 隐秘核心·管 share a body despite different route anchors. Keep the real
    // leader and its route, replacing wave adds with two stationary, targetable decoys.
    const left = side === 'L';
    const wave = waves[left ? 'act3autochess_h07_03' : 'act3autochess_h08_03'];
    const spawn = wave.spawns.find(s => s.tag === 'boss');
    const h = makeBattle({ stage: stages.act3autochess_m03, kind: wave.kind, hooks: ['attack'], captureNoisy: true,
      players: [{ playerId: 'p', side, bandId: UNITED, miners: { count: 1 }, units: [] }],
      defs: { enemies: { ...enemies, [lure.key]: lure } } });
    h.b.start();
    const boss = h.spawn(spawn.key, { route: wave.routes[spawn.routeIndex], tag: spawn.tag });
    // One by the gate and one in melee range of the boss's edge. Both head to
    // the opposite gate to avoid a legitimate defense assignment.
    const [near, far] = [3, 7].map(col => {
      const e = h.spawn(lure.key, { pos: [2, left ? col : 20 - col], routeIndex: left ? 3 : 0 });
      h.b.addBuff(e, { key: 'test:pass', flags: { unblockable: true } });
      return e;
    });
    return { h, boss, near, far };
  }

  for (const [kind, side] of [['boss', 'L'], ['hidden', 'R']]) {
    test(`团结一心 ${season} — ${kind} from ${side} ignores taunts, fights adds during untargetability and refocuses`, () => {
      const { h, boss, near, far } = pipeBattle(side);
      const miner = h.unit(MINER);
      assert.deepEqual([miner.y, miner.x], [2, side === 'L' ? 2 : 18]);
      assert.ok(h.runUntil(() => boss.hp < boss.maxHp, 16));
      assert.ok(bodyDist(boss, miner.x, miner.y) <= 1);
      assert.ok(Math.abs(miner.x - boss.x) > 1, 'engages the hit area, not the anchor');
      assert.equal(near.hp, near.maxHp);
      assert.equal(far.hp, far.maxHp);
      const hp = boss.hp;
      h.b.addBuff(boss, { key: 'test:phase', flags: { untargetable: true } });
      assert.ok(h.runUntil(() => far.hp < far.maxHp, 4));
      assert.equal(boss.hp, hp);
      h.b.removeBuff(boss, 'test:phase');
      const remaining = far.hp;
      assert.ok(h.runUntil(() => boss.hp < hp, 4));
      assert.equal(far.hp, remaining);
      h.invariants();
    });
  }

  test(`团结一心 ${season} — last-stand shieldguards and both artillery types focus the hidden giant`, () => {
    const { h, boss } = pipeBattle('R');
    const nearby = h.spawn(lure.key, { pos: [boss.y, boss.x] });
    h.b.emit('unitedStand', { playerId: 'p', elapsed: 60 });
    h.run(18);
    for (const id of [UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE]) {
      // Check primary targets, not splash damage to other enemies.
      const attacks = h.hooksOf('attack').filter(a => a.attacker.defId === id);
      assert.ok(attacks.length > 0, id);
      assert.ok(attacks.every(a => a.targets[0] === boss), id);
    }
    assert.ok(nearby.hp < nearby.maxHp, 'focus does not suppress splash against adds');
    h.invariants();
  });
}
