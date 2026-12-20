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

for (const season of ['v3_1', 'v3_1_1']) {
  test(`团结一心 ${season} — KG01 stats, blue gate, reinforcements and no deployment slot`, (t) => {
    const fight = fixtures(t, season);
    const h = fight({ miners: { count: minerCount(1), hpBonus: 0.2 } });
    assert.equal(h.allies().length, 5);
    const u = h.unit(MINER);
    assert.equal(h.eventsOf('spawn').find(([, info]) => info.id === u.id)[1].spine, MINER);
    assert.deepEqual([u.x, u.y, u.hp, u.atk, u.s.def, u.s.res, u.s.interval, u.s.moveSpeed,
      u.s.taunt, u.s.blockCnt, u.profile.attackRangeRadius], [2, 9, 3600, 500, 150, 0, 3, 0.7, -1, 1, 1]);
    h.run(0.3);
    assert.equal(h.allies().length, 8);
    h.run(7.2);
    assert.equal(h.allies().length, 92);
    assert.ok(h.allies().every((m) => isMiner(m) && m.hp === 3600 && !h.b._occ.includes(m)));
    assert.equal(h.b.total, 0);
    h.invariants();
    assert.equal(fight({ bandId: null }).allies().length, 0);
  });

  test(`团结一心 ${season} — active Ursus applies to every miner, including later arrivals`, (t) => {
    const fight = fixtures(t, season);
    for (const count of [3, 6]) {
      const h = fight({ miners: { count: 8, hpBonus: 0.3 }, bonds: ursus(count) });
      const first = h.unit(MINER);
      assert.equal(first.atk, 675);
      assert.equal(first.maxHp, 4200);
      h.b.kill(h.spawn('enemy_tank'), first);
      h.run(0.35);
      const stacks = count === 3 ? 2 : 4;
      assert.equal(h.b.tempLayers('p', 'ursusShip'), stacks);
      const members = bondMembers(h.b, 'p', 'ursusShip', { fieldOnly: true });
      assert.equal(members.length, 8);
      for (const m of members) {
        assert.equal(m.atk, 675 + 3.75 * stacks);
        assert.equal(m.maxHp, 4200 + 9 * stacks);
      }
      h.invariants();
    }
  });
}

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
  const x = blocker.x;
  h.run(1);
  assert.equal(blocker.x, x);
  assert.equal(blocker.blocking.length, 1);
  assert.equal(tank.hp, tank.maxHp - 5 * 500);
  assert.equal(air.hp, air.maxHp);
  h.b.kill(tank, u);
  h.spawn('enemy_tank', { pos: [9, 8] });
  h.run(1);
  assert.ok(blocker.moving && blocker.x > x);
  h.invariants();
});

test('矿工游击队 heals once a second for half the ATK of each covering medic', (t) => {
  const h = fixtures(t)({ units: [3, 4, 7].map((col) => ({ uid: col, chessId: 'medic', row: 9, col })) });
  const u = h.unit(MINER);
  h.b.dealDamage({ target: u, type: 'true', amount: 1000 });
  h.run(0.9);
  assert.equal(u.hp, 2000);
  h.run(0.2);
  assert.equal(u.hp, 2400);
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
  assert.ok(h.allies().every((u) => u.x === 2 && u.y === 9));
  const q = h.allies().find((u) => u.ownerId === 'q');
  assert.equal(q.atk, 675);
  assert.equal(h.unit(MINER).atk, 500);
  const e = h.spawn('enemy_tank');
  h.run(1);
  assert.ok(q.x > 2 && q.moving);
  h.b.kill(e, q);
  assert.equal(h.b.tempLayers('q', 'ursusShip'), 0);
  h.invariants();
  const boss = fight({}, { kind: 'boss', players: [squad(), { ...right, side: 'R' }] });
  assert.equal(boss.allies().length, 10);
  for (const m of boss.allies()) assert.deepEqual([m.x, m.y], [m.ownerId === 'p' ? 2 : 18, 2]);
  boss.invariants();
});

test('团结一心 — pending reinforcements do not postpone victory', (t) => {
  const h = fixtures(t)({ miners: { count: 92, hpBonus: 0 } }, { enemies: [{ key: 'enemy_tank' }] });
  h.step();
  h.b.kill(h.enemy('enemy_tank'), h.unit(MINER));
  h.step();
  assert.equal(h.result().reason, 'cleared');
  assert.equal(h.b.total, 1);
  assert.equal(h.allies().length, 5);
  h.invariants();
});
