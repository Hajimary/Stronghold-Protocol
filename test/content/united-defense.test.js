import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SALT_CANNON } from '../../server/sim/content/saltCannon.js';
import { MINER, UNITED, UNITED_ARTILLERY, UNITED_DRONE, UNITED_GUARD } from '../../shared/united.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

const guards = (h) => h.allies().filter((u) => u.mem.unitedDefense);
function battle(count = 5, kind = 'normal', extra = {}) {
  const squad = { playerId: 'p', bandId: UNITED, miners: { count }, units: [] };
  const players = kind === 'normal' ? [squad] : [
    { playerId: 'q', side: 'L', units: [] }, { ...squad, side: 'R', colOffset: kind === 'unite' ? 8 : 0 },
  ];
  const enemies = {
    tank: enemyRec({ key: 'tank', speed: 0, hp: 500000 }),
    runner: enemyRec({ key: 'runner', speed: 0.25, hp: 500000 }),
    fly: enemyRec({ key: 'fly', speed: 0, motion: 'FLY' }),
    ...extra,
  };
  const h = makeBattle({ players, kind, hooks: [], defs: { enemies } });
  h.b.start();
  return h;
}

test('团结一心 — the four blue-gate thresholds are inclusive, round up and share a single flow field', () => {
  for (const [count, expected] of [[5, [0, 1, 1, 2, 2, 3, 3, 4]], [63, [0, 13, 13, 26, 26, 38, 38, 51]]]) {
    const h = battle(count).run(8);
    for (const [i, distance] of [5.01, 5, 3.01, 3, 2.01, 2, 1.01, 1].entries()) {
      const enemy = h.spawn('tank', { pos: [9, 2 + distance] });
      const responding = guards(h.step());
      assert.equal(responding.length, expected[i]);
      assert.ok(responding.every((u) => u.mem.unitedDefense.target === enemy
        && u.mem.unitedDefense.field === responding[0].mem.unitedDefense.field));
      h.b.kill(enemy);
    }
    assert.equal(guards(h.step()).length, 0);
    h.invariants();
  }
});

for (const kind of ['normal', 'unite']) {
  test(`团结一心 — ${kind} sends the nearest free miners back, blocks and resumes the original march`, () => {
    const h = battle(5, kind);
    h.spawn('tank', { pos: [9, kind === 'unite' ? 18 : 10] });
    h.run(11);
    // Two miners on the lower lane passed the runner, three took the other fork.
    const lower = h.allies().filter((u) => u.y === 9);
    const upper = h.allies().filter((u) => u.y > 9);
    assert.equal(lower.length, 2);
    const start = lower.map((u) => u.x);
    const runner = h.spawn('runner', { pos: [9, 4.8] });
    h.run(1);
    assert.deepEqual(guards(h).map((u) => u.id), lower.map((u) => u.id));
    assert.ok(lower.every((u, i) => u.moving && u.x < start[i]));
    assert.ok(upper.every((u) => u.moving && u.y === 12 && u.x > 3));
    assert.ok(h.runUntil(() => runner.blockedBy, 3));
    assert.ok(lower.includes(runner.blockedBy));
    assert.ok(runner.hp < runner.maxHp);
    assert.equal(guards(h.step()).length, 0);
    h.b.kill(runner);
    h.run(3);
    assert.ok(lower.every((u, i) => u.moving && u.x > start[i]));
    assert.ok(upper.every((u) => u.y === 12 && u.x > 4));
    h.invariants();
  });
}

test('团结一心 — several lanes share one quota, busy and stunned miners stay out of it', () => {
  const h = battle(6).run(1);
  const held = h.spawn('tank', { pos: [9, 2.5] });
  h.step();
  const blocker = held.blockedBy;
  assert.equal(blocker.defId, MINER);
  const stunned = h.allies().find((u) => u !== blocker);
  h.b.applyStatus(stunned, 'stun', { duration: 3 });
  const close = h.spawn('tank', { pos: [9, 4] });
  const other = h.spawn('tank', { pos: [10, 4] });
  const list = guards(h.step());
  assert.equal(list.length, 3); // ceil(4 × 60%)
  assert.ok(!list.includes(stunned) && !list.includes(blocker));
  assert.equal(list.filter((u) => u.mem.unitedDefense.target === close).length, 2);
  assert.equal(list.filter((u) => u.mem.unitedDefense.target === other).length, 1);
  h.b.kill(close);
  h.b.kill(other);
  assert.equal(guards(h.step()).length, 0);
  assert.equal(held.blockedBy, blocker);
  h.invariants();
});

test('团结一心 — distance follows the route, excludes devices and flyers, and reacts to changing terrain', () => {
  const h = battle().run(1);
  h.spawn('fly', { pos: [9, 3] });
  // The stage installs its cannon as an enemy-side device, without the
  // 'enemy_' prefix automatically applied by the custom enemy fixture.
  Object.assign(h.spawn('tank', { pos: [9, 3] }), { kind: 'device', defId: SALT_CANNON });
  h.spawn('tank', { route: { start: [9, 3], end: [9, 2], checkpoints: [{ type: 'MOVE', pos: [9, 9] }] } });
  assert.equal(guards(h.step()).length, 0);
  for (let r = 9; r <= 11; r++) h.b.grid.setObstacle(r, 4, true);
  const tank = h.spawn('tank', { pos: [9, 5] });
  assert.equal(guards(h.step()).length, 0); // three tiles as the crow flies, over five on foot
  h.b.grid.setObstacle(9, 4, false);
  assert.equal(guards(h.step()).length, 2);
  assert.ok(guards(h).every((u) => u.mem.unitedDefense.target === tank));
  for (let r = 9; r <= 12; r++) h.b.grid.setObstacle(r, 4, true, 'crate');
  assert.equal(guards(h.step()).length, 0); // a crate-only route is not a miner route
  h.invariants();
});

test('团结一心 — a mirrored gate calls shieldguards and miners, never fire support', () => {
  const data = JSON.parse(readFileSync(new URL('../../data/versions/act3autochess-v3_1_1/enemies.json', import.meta.url)));
  const special = [UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE];
  const h = battle(5, 'boss', Object.fromEntries(special.map((id) => [id, data[id]]))).run(1);
  h.b.emit('unitedStand', { playerId: 'p', elapsed: 60 });
  h.run(1.2);
  for (const id of special) assert.ok(h.unit(id));
  h.spawn('tank', { routeIndex: 0, pos: [2, 3] });
  assert.equal(guards(h.step()).length, 0);
  const threat = h.spawn('tank', { routeIndex: 3, pos: [2, 17] });
  const assigned = guards(h.step());
  const eligible = h.allies().filter((u) => u.defId === MINER || u.defId === UNITED_GUARD);
  assert.equal(assigned.length, Math.ceil(eligible.length * 0.8));
  assert.ok(assigned.every((u) => eligible.includes(u) && u.mem.unitedDefense.target === threat));
  assert.ok(assigned.some((u) => u.defId === UNITED_GUARD));
  h.invariants();
});

function giant(h) {
  const boss = h.spawn('tank', { tag: 'boss', routeIndex: 0, pos: [2, 10] });
  boss.hitArea = { w: 3, h: 2, dx: 0, dy: 0 };
  h.b.addBuff(boss, { key: 'fixed', flags: { unblockable: true, noMove: true } });
  return boss;
}

test('团结一心 — defenders turn back while the free column presses the giant, blockers finish their fight first', () => {
  const h = battle(5, 'boss');
  const boss = giant(h);
  h.run(8);
  const held = h.spawn('tank', { routeIndex: 0, pos: [2, h.unit(MINER).x] });
  h.step();
  const blocker = held.blockedBy;
  assert.ok(blocker && blocker.defId === MINER);
  const x = blocker.x;
  const runner = h.spawn('tank', { routeIndex: 3, pos: [2, 17] });
  const assigned = guards(h.step());
  assert.equal(assigned.length, 4); // ceil(4 × 80%)
  assert.ok(!assigned.includes(blocker));
  assert.ok(assigned.every(u => u.mem.unitedDefense.target === runner));
  assert.ok(h.runUntil(() => held.hp < held.maxHp, 1));
  assert.equal(blocker.x, x);
  h.b.kill(runner);
  assert.equal(guards(h.step()).length, 0);
  assert.ok(h.runUntil(() => boss.hp < boss.maxHp, 12));
  assert.equal(blocker.x, x);
  assert.equal(held.blockedBy, blocker);
  h.b.kill(held);
  assert.ok(h.runUntil(() => blocker.x < x - 1, 4));
  h.invariants();
});

for (const mode of ['small', 'invulnerable', 'unreachable']) {
  test(`团结一心 — when the boss is ${mode}, keep nearby enemies selectable`, () => {
    const h = battle(1, 'boss');
    const boss = giant(h);
    if (mode === 'small') boss.hitArea = null;
    if (mode === 'invulnerable') h.b.addBuff(boss, { key: 'phase', flags: { invulnerable: true } });
    function wall(on) {
      for (let r = 2; r <= 5; r++) h.b.grid.setObstacle(r, 16, on, 'crate');
    }
    if (mode === 'unreachable') wall(true);
    const near = h.spawn('tank', { routeIndex: 0, pos: [2, 17] });
    h.b.addBuff(near, { key: 'pass', flags: { unblockable: true } });
    assert.ok(h.runUntil(() => near.hp < near.maxHp, 1));
    if (mode === 'unreachable') {
      wall(false);
      assert.ok(h.runUntil(() => boss.hp < boss.maxHp, 21));
    }
    h.invariants();
  });
}
