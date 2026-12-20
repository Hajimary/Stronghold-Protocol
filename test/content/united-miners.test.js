import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { bondMembers, isMiner, setGameData } from '../../server/sim/content/support/index.js';
import { MINER, UNITED, minerCount } from '../../shared/united.js';
import { chessRec, enemyRec, makeBattle } from '../helpers/battleHarness.js';

const seasons = new Map();
function fixtures(t, season = 'v3_1_1') {
  if (!seasons.has(season)) {
    const dir = fileURLToPath(new URL(`../../data/versions/act3autochess-${season}`, import.meta.url));
    const data = loadData(dir, { log: { warn() {}, info() {}, error() {} } });
    const medic = chessRec({ id: 'medic', profession: 'MEDIC', dmgType: 'heal', stats: { atk: 400 },
      rangeGrid: [[0, -1], [0, -2]], skill: null });
    const tank = enemyRec({ key: 'enemy_tank', hp: 100000, speed: 0.75, atk: 0 });
    const air = enemyRec({ key: 'enemy_air', hp: 100000, speed: 0, motion: 'FLY' });
    seasons.set(season, { ...data, chess: { ...data.chess, medic },
      enemies: { ...data.enemies, enemy_tank: tank, enemy_air: air } });
  }
  const data = seasons.get(season);
  setGameData(data);
  t.after(() => setGameData(null));
  return (player = {}, opts = {}) => {
    const h = makeBattle({ data, players: [squad(player)], hooks: [], ...opts });
    h.b.start();
    return h;
  };
}
function squad(opts = {}) {
  return { playerId: 'p', bandId: UNITED, miners: { count: 5, hpBonus: 0 }, units: [], ...opts };
}
function ursus(count) {
  return { ursusShip: { active: true, count, tier: count / 3, layers: 0 } };
}

function assertLaunches(h, ownerId, count, gate) {
  const spawns = h.eventsOf('spawn').map(([, info]) => info)
    .filter((info) => info.ownerId === ownerId && info.defId === MINER);
  assert.equal(spawns.length, count);
  assert.equal(new Set(spawns.map((info) => info.id)).size, count);
  const restored = h.b.fieldMeta().units.filter((u) => u.defId === MINER && u.ownerId === ownerId);
  assert.deepEqual(restored.map((u) => u.marchOrder), spawns.map((u) => u.marchOrder));
  for (const [i, info] of spawns.entries()) {
    assert.deepEqual([info.x, info.y], gate);
    assert.equal(info.marchOrder, Math.sign(spawns[0].marchOrder) * (i % 2 ? -1 : 1) * (i + 1));
    // Timers fire at the first tick on or after each absolute deadline. Rounding each
    // individual interval instead would drift from 4.96 s to 6.2 s on a full squad.
    const tick = i === 0 ? 0 : Math.ceil(i * 0.08 / h.TICK - 1e-9);
    assert.equal(h.unit(info.id).deployedAt, tick * h.TICK, `${ownerId} miner #${i + 1}`);
  }
}

for (const season of ['v3_1', 'v3_1_1']) {
  test(`团结一心 ${season} — KG01 stats, 63 single launches 0.08 s apart and no deployment slot`, (t) => {
    const fight = fixtures(t, season);
    const h = fight({ miners: { count: minerCount(1), atkBonus: 0.12, hpBonus: 0.2 } });
    assert.equal(h.allies().length, 1);
    const u = h.unit(MINER);
    assert.equal(h.eventsOf('spawn').find(([, info]) => info.id === u.id)[1].spine, MINER);
    assert.deepEqual([u.x, u.y, u.hp, Math.round(u.atk), u.s.def, u.s.res, u.s.interval, u.s.moveSpeed,
      u.s.taunt, u.s.blockCnt, u.profile.attackRangeRadius], [2, 9, 3600, 560, 150, 0, 3, 0.7, -1, 1, 1]);
    h.run(0.3);
    assert.equal(h.allies().length, 4);
    h.run(4.7);
    assert.equal(h.allies().length, 63);
    assertLaunches(h, 'p', 63, [2, 9]);
    assert.ok(h.allies().every((m) => isMiner(m) && m.hp === 3600 && Math.abs(m.atk - 560) < 1e-8 && !h.b._occ.includes(m)));
    assert.equal(h.b.total, 0);
    h.invariants();
    assert.equal(fight({ bandId: null }).allies().length, 0);
  });

  test(`团结一心 ${season} — active Ursus applies to every miner, including later arrivals`, (t) => {
    const fight = fixtures(t, season);
    for (const count of [3, 6]) {
      const h = fight({ miners: { count: 8, atkBonus: 0.18, hpBonus: 0.3 }, bonds: ursus(count) });
      const first = h.unit(MINER);
      assert.equal(first.atk, 765);
      assert.equal(first.maxHp, 4200);
      h.b.kill(h.spawn('enemy_tank'), first);
      h.run(0.6);
      const stacks = count === 3 ? 2 : 4;
      assert.equal(h.b.tempLayers('p', 'ursusShip'), stacks);
      const members = bondMembers(h.b, 'p', 'ursusShip', { fieldOnly: true });
      assert.equal(members.length, 8);
      for (const m of members) {
        assert.ok(Math.abs(m.atk - (765 + 3.75 * stacks)) < 1e-8);
        assert.equal(m.maxHp, 4200 + 9 * stacks);
      }
      h.invariants();
    }
  });
}

test('矿工游击队 — five separate attacks, damage and death remain individual', (t) => {
  const h = fixtures(t)({}, { hooks: ['damaged'], captureNoisy: true });
  const tank = h.spawn('enemy_tank', { pos: [9, 3] });
  h.run(0.5);
  const miners = h.allies().filter(isMiner);
  assert.equal(miners.length, 5);
  const hits = h.hooksOf('damaged').filter((hit) => hit.target === tank);
  assert.deepEqual(hits.map((hit) => hit.source.id), miners.map((m) => m.id));
  assert.ok(hits.every((hit) => hit.type === 'phys' && hit.amount === 500));
  assert.equal(tank.hp, tank.maxHp - 2500);
  h.b.dealDamage({ source: tank, target: miners[1], amount: 450, type: 'true' });
  h.b.kill(miners[0], tank);
  assert.equal(miners[0].alive, false);
  assert.equal(miners[1].hp, 2550);
  assert.ok(miners.slice(2).every((m) => m.alive && m.hp === 3000));
  h.invariants();
});

test('团结一心 — three low-tier cards add 90 physical damage to every individual strike against zero DEF', (t) => {
  const h = fixtures(t)({ miners: { count: 5, atkBonus: 0.18, hpBonus: 0.3 } },
    { hooks: ['damaged'], captureNoisy: true });
  const tank = h.spawn('enemy_tank', { pos: [9, 3] });
  h.run(0.5);
  const hits = h.hooksOf('damaged').filter((hit) => hit.target === tank);
  assert.deepEqual(hits.map((hit) => hit.amount), [590, 590, 590, 590, 590]);
  assert.equal(tank.hp, tank.maxHp - 2950);
  h.invariants();
});

test('矿工游击队 advances toward ground targets, blocks one and resumes after combat', (t) => {
  const h = fixtures(t)();
  const u = h.unit(MINER);
  const air = h.spawn('enemy_air', { routeIndex: 2, pos: [9, 2.5] });
  h.run(0.5);
  assert.equal(u.x, 2);
  const tank = h.spawn('enemy_tank', { pos: [9, 5] });
  h.run(1);
  assert.ok(u.moving && u.x > 2);
  assert.ok(h.runUntil(() => tank.blockedBy, 5));
  const blocker = tank.blockedBy;
  assert.ok(isMiner(blocker));
  const { x, y } = blocker;
  h.run(1);
  assert.deepEqual([blocker.x, blocker.y], [x, y]);
  assert.equal(blocker.blocking.length, 1);
  assert.equal(tank.hp, tank.maxHp - 5 * 500);
  assert.equal(air.hp, air.maxHp);
  h.b.kill(tank, u);
  h.spawn('enemy_tank', { pos: [9, 8] });
  h.run(1);
  assert.ok(blocker.moving && (blocker.x > x || blocker.y > y));
  assert.ok(h.runUntil(() => blocker.x > x, 10));
  h.invariants();
});

for (const season of ['v3_1', 'v3_1_1']) {
  test(`团结一心 ${season} — even under multiple medics and a bard, only shields and max HP growth protect miners`, (t) => {
    const fight = fixtures(t, season);
    const units = [3, 4].map((col) => ({ uid: col, chessId: 'medic', row: 9, col }));
    units.push({ uid: 5, chessId: 'chess_char_6_12_a', row: 10, col: 3 });
    const h = fight({ units, bonds: ursus(3) });
    const u = h.unit(MINER), medic = h.unit('medic');
    h.b.dealDamage({ target: u, type: 'true', amount: 1000 });
    const woundedHp = u.hp, initialMax = u.maxHp;
    assert.ok(woundedHp > 0 && woundedHp < initialMax);
    assert.equal(u.profile.noHeal, true);
    assert.equal(h.b.heal({ source: medic, target: u, amount: 1000 }), 0);
    for (const mode of ['heal', 'regen', 'restore']) {
      assert.equal(h.b.heal({ source: u, target: u, amount: 5000, mode, ignoreHealFree: true, overheal: true }), 0);
    }
    assert.ok(!u.findBuff('overheal'));
    h.run(2.2);
    assert.ok(u.s.hpRegen > 0, 'the bard covers the blue gate');
    assert.equal(u.hp, woundedHp);
    h.b.addBuff(u, { key: 'test:shield', shield: 300 });
    h.b.dealDamage({ target: u, type: 'phys', amount: 350 });
    assert.equal(u.hp, woundedHp);
    const ratio = u.hpRatio;
    h.b.kill(h.spawn('enemy_tank'), u);
    h.run(0.6);
    assert.ok(u.maxHp > initialMax);
    assert.ok(Math.abs(u.hpRatio - ratio) < 1e-8);
    h.invariants();
  });
}

test('联防 caps an oversized squad and also prevents healing on late arrivals', (t) => {
  const h = fixtures(t)({ miners: { count: 92 } }, { kind: 'unite' });
  h.run(8);
  const miners = h.allies().filter(isMiner);
  assert.equal(miners.length, 63);
  const u = miners.at(-1);
  h.b.dealDamage({ target: u, type: 'true', amount: 1000 });
  assert.equal(h.b.heal({ source: u, target: u, amount: 200, mode: 'regen' }), 0);
  assert.equal(u.hp, 2000);
  h.invariants();
});

test('矿工游击队 rejects element gauges, releases its block and loses 200 HP/s under fear', (t) => {
  const h = fixtures(t)();
  const e = h.spawn('enemy_tank', { pos: [9, 2.5] });
  h.step(3);
  const u = e.blockedBy;
  assert.ok(isMiner(u));
  assert.equal(h.b.dealElementDamage({ source: e, target: u, amount: 250, element: 'burn' }), 0);
  assert.equal(u.elem.burn, 0);
  const before = u.hp;
  h.b.applyStatus(u, 'fear', { duration: 2, source: e });
  h.run(1.1);
  assert.equal(u.blocking.length, 0);
  assert.ok(u.moving && u.s.flags.noBlock);
  assert.equal(u.hp, before - 200);
  h.run(1);
  assert.equal(u.hp, before - 400);
  assert.ok(!u.s.flags.noBlock);
  h.invariants();
});

test('团结一心 — 联防 shares the goal and freezes stacks, boss pairs spawn on their own halves', (t) => {
  const fight = fixtures(t);
  const right = squad({ playerId: 'q', colOffset: 8, bonds: ursus(6) });
  const h = fight({}, { kind: 'unite', players: [squad(), right] });
  assert.equal(h.allies().length, 2);
  assert.ok(h.allies().every((u) => u.x === 2 && u.y === 9));
  const q = h.allies().find((u) => u.ownerId === 'q');
  assert.equal(q.atk, 675);
  assert.equal(h.unit(MINER).atk, 500);
  const e = h.spawn('enemy_tank');
  h.run(1);
  assertLaunches(h, 'p', 5, [2, 9]);
  assertLaunches(h, 'q', 5, [2, 9]);
  assert.ok(q.x > 2 && q.moving);
  h.b.kill(e, q);
  assert.equal(h.b.tempLayers('q', 'ursusShip'), 0);
  h.invariants();
  for (const kind of ['boss', 'hidden']) {
    const miners = { count: minerCount(1), hpBonus: 0 };
    const boss = fight({}, { kind, combatSpeed: 2, players: [squad({ miners }), { ...right, side: 'R', miners }] });
    assert.equal(boss.allies().length, 2);
    boss.run(7.5);
    assert.equal(boss.allies().length, 126);
    assertLaunches(boss, 'p', 63, [2, 2]);
    assertLaunches(boss, 'q', 63, [18, 2]);
    boss.invariants();
  }
});

test('团结一心 — pending reinforcements do not postpone victory', (t) => {
  const h = fixtures(t)({ miners: { count: 63, hpBonus: 0 } }, { enemies: [{ key: 'enemy_tank' }] });
  h.step();
  h.b.kill(h.enemy('enemy_tank'), h.unit(MINER));
  h.step();
  assert.equal(h.result().reason, 'cleared');
  assert.equal(h.b.total, 1);
  assert.equal(h.allies().length, 1);
  h.invariants();
});
