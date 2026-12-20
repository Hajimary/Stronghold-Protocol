import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { UNITED, UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE } from '../../shared/united.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { advanceDrone, reinforcementOptions } from '../../server/sim/content/bands/unitedReinforcements.js';
import { SALT_CANNON } from '../../server/sim/content/saltCannon.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

const ids = [UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE];
const loss = (u) => u.maxHp - u.hp;

for (const season of ['v3_1', 'v3_1_1']) {
  const dir = new URL(`../../data/versions/act3autochess-${season}/`, import.meta.url);
  const data = loadData(fileURLToPath(dir), { log: { warn() {}, info() {}, error() {} } });
  const stage = data.stages.act3autochess_m10;
  const enemies = { ...data.enemies };
  // Mass 4 stops MAP10's cannon from eating the targets in its splash radius.
  enemies.tank = enemyRec({ key: 'tank', hp: 100000, speed: 0, mass: 4 });
  enemies.air = enemyRec({ key: 'air', hp: 100000, speed: 0, mass: 4, motion: 'FLY' });

  function battle(players) {
    const h = makeBattle({ stage, autoFinish: false, data: { ...data, enemies }, players });
    h.step();
    const cannon = h.enemy(SALT_CANNON);
    assert.deepEqual([cannon.y, cannon.x], [13, 6]);
    function send(id, y = 11, x = 6) {
      const opts = reinforcementOptions(h.b, id);
      const u = h.b.spawnToken('p1', id, y, x, { ...opts, lethaniaPursuit: true, position: { x, y } });
      if (id === UNITED_DRONE) h.b.on('tick', ({ dt }) => advanceDrone(h.b, u, dt), { owner: u });
      return u;
    }
    return { h, send, cannon };
  }

  test(`团结一心 ${season} — all reinforcements are allies and ignore the salt cannon`, () => {
    const { h, send, cannon } = battle();
    const group = ids.map((id) => send(id, 12, 6));
    h.run(6);
    for (const u of group) {
      const stats = enemies[u.defId].stats;
      assert.equal(u.side, 'ally');
      assert.equal(u.ownerId, 'p1');
      assert.deepEqual([u.maxHp, u.s.atk, u.s.def, u.s.res, u.s.moveSpeed, u.s.interval],
        [stats.maxHp, stats.atk, stats.def, stats.res, stats.moveSpeed, stats.bat]);
      assert.deepEqual([u.x, u.y, u.lastAttackAt], [6, 12, -Infinity]);
    }
    assert.equal(loss(cannon), 0);
    assert.equal(reinforcementOptions(h.b, 'tank'), null);
    h.invariants();
  });

  test(`团结一心 ${season} — shieldguard retains taunt, silence immunity, ground-only melee and one block`, () => {
    const { h, send } = battle();
    const guard = send(UNITED_GUARD);
    assert.equal(guard.s.taunt, 1);
    assert.equal(guard.s.blockCnt, 1);
    assert.ok(!h.b.applyStatus(guard, 'silence', { duration: 5 }));
    const air = h.spawn('air', { pos: [11, 6] });
    h.run(0.5);
    assert.equal(guard.lastAttackAt, -Infinity);
    const ground = h.spawn('tank', { pos: [11, 6] });
    h.run(0.5);
    assert.equal(ground.blockedBy, guard);
    assert.equal(loss(ground), 700);
    assert.equal(loss(air), 0);
    h.invariants();
  });

  test(`团结一心 ${season} — artillery damages nearby ground targets once, then burns for three ticks`, () => {
    const { h, send, cannon } = battle();
    const gun = send(UNITED_ARTILLERY, 9, 1);
    const ally = send(UNITED_GUARD, 12, 6);
    h.b.applyStatus(ally, 'stun', { duration: 10 });
    const air = h.spawn('air', { pos: [12, 6] });
    h.run(0.5);
    assert.equal(gun.lastAttackAt, -Infinity);
    const main = h.spawn('tank', { pos: [12, 6] });
    h.step();
    const nearby = h.spawn('tank', { pos: [12, 6.5] });
    const edge = h.spawn('tank', { pos: [12, 4.6] });
    assert.ok(h.runUntil(() => loss(main) > 0, 1));
    assert.deepEqual([main, nearby, edge].map(loss), [500, 500, 0]);
    h.run(4.1);
    assert.deepEqual([main, nearby, edge].map(loss), [950, 950, 450]);
    assert.deepEqual([ally, air, cannon].map(loss), [0, 0, 0]);
    h.invariants();
  });

  test(`团结一心 ${season} — drone pursues a flyer in a straight line then strikes its marked point after 3 s`, () => {
    const { h, send, cannon } = battle();
    const drone = send(UNITED_DRONE, 9, 3);
    assert.equal(drone.isFlying, true);
    assert.equal(drone.ground, false);
    assert.equal(drone.s.blockCnt, 0);
    const air = h.spawn('air', { pos: [12, 6] });
    h.run(1);
    assert.ok(drone.x > 3 && drone.y > 9);
    assert.ok(Math.abs(drone.x - 3 - (drone.y - 9)) < 1e-9);
    assert.ok(h.runUntil(() => drone.lastAttackAt > 0, 10));
    assert.ok(Math.abs((drone.x - 6) ** 2 + (drone.y - 12) ** 2 - 2.1 ** 2) < 1e-8);
    air.x = 9;
    const ground = h.spawn('tank', { pos: [12, 6] });
    const second = h.spawn('air', { pos: [12, 7] });
    const ally = send(UNITED_GUARD, 12, 6);
    h.b.applyStatus(ally, 'stun', { duration: 10 });
    h.b.kill(drone);
    h.run(2.9);
    assert.deepEqual([ground, second].map(loss), [0, 0]);
    h.run(0.2);
    assert.deepEqual([ground, second].map(loss), [1200, 1200]);
    assert.deepEqual([air, ally, cannon].map(loss), [0, 0, 0]);
    assert.equal(drone.stats.dmg, 2400);
    h.invariants();
  });

  test(`团结一心 ${season} — drone can engage an off-centre giant by its hit area`, () => {
    const { h, send } = battle();
    const drone = send(UNITED_DRONE, 10, 2);
    const boss = h.spawn('tank', { pos: [10, 6] });
    boss.hitArea = { w: 3, h: 3, dx: -1, dy: 0 };
    h.run(3.2);
    assert.deepEqual([drone.x, drone.y], [2, 10]);
    assert.equal(loss(boss), 1200);
    h.invariants();
  });

  test(`团结一心 ${season} — all three benefit from Ursus, including a kill by a fallen drone's shell`, (t) => {
    setGameData(data);
    t.after(() => setGameData(null));
    const bonds = { ursusShip: { active: true, count: 3, tier: 1, layers: 0 } };
    const { h, send } = battle([{ playerId: 'p1', bandId: UNITED, units: [], miners: { count: 1 }, bonds }]);
    const team = ids.map((id) => send(id));
    assert.deepEqual(team.map((u) => Math.round(u.atk)), [945, 675, 1620]);
    const target = h.spawn('air', { pos: [12, 6] });
    target.hp = 1500;
    h.run(0.2);
    h.b.kill(team[2]);
    h.run(3);
    assert.equal(target.alive, false);
    assert.equal(h.b.tempLayers('p1', 'ursusShip'), 2);
    assert.equal(team[0].atk, 955.5);
    assert.equal(team[1].atk, 682.5);
    h.invariants();
  });
}
