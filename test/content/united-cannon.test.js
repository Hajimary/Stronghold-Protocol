import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MINER, UNITED } from '../../shared/united.js';
import { SALT_CANNON } from '../../server/sim/content/saltCannon.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

for (const season of ['v3_1', 'v3_1_1']) {
  const dir = new URL(`../../data/versions/act3autochess-${season}/`, import.meta.url);
  const stage = JSON.parse(readFileSync(new URL('stages.json', dir))).act3autochess_m10;
  const sailor = JSON.parse(readFileSync(new URL('enemies.json', dir))).enemy_10043_sailor;
  const guard = chessRec({ id: 'test_guard', skill: null, stats: { atk: 5000 }, rangeGrid: [[0, 1]] });
  function battle(units = []) {
    const h = makeBattle({
      stage, autoFinish: false,
      players: [{ playerId: 'p', bandId: UNITED, miners: { count: 1, hpBonus: 0 }, units }],
      defs: { enemies: { enemy_10043_sailor: sailor }, chess: { test_guard: guard } },
    });
    assert.ok(h.runUntil(() => h.unit(MINER), 3));
    const cannon = h.enemies().find((e) => e.defId === SALT_CANNON);
    assert.ok(cannon);
    return { h, miner: h.unit(MINER), cannon };
  }

  test(`团结一心 ${season} — MAP10 miner ignores an empty cannon even within melee reach`, () => {
    const { h, miner, cannon } = battle();
    const origin = [miner.x, miner.y];
    h.run(4);
    assert.deepEqual([miner.x, miner.y], origin);
    // Put the mobile miner on the road immediately beside the cannon, inside its attack radius.
    Object.assign(miner, { x: cannon.x, y: cannon.y - 1, tileC: cannon.x, tileR: cannon.y - 1 });
    h.b.refreshRange(miner);
    h.run(4);
    assert.equal(cannon.hp, cannon.maxHp);
    assert.equal(miner.blocking.length, 0);
    const target = h.spawn('enemy_10043_sailor', { pos: [12, 9] });
    assert.ok(h.runUntil(() => miner.x > cannon.x, 1));
    assert.ok(h.runUntil(() => target.hp < target.maxHp, 8));
    assert.equal(cannon.hp, cannon.maxHp);
    h.invariants();
  });

  test(`团结一心 ${season} — MAP10 miner pursues and strikes the cannon passenger upon release`, () => {
    const { h, miner, cannon } = battle();
    const passenger = h.spawn('enemy_10043_sailor', { pos: [12.45, 6] });
    h.step();
    assert.equal(passenger.mem.carrier, cannon);
    const origin = [miner.x, miner.y];
    h.run(10);
    assert.deepEqual([miner.x, miner.y], origin);
    assert.ok(h.runUntil(() => !passenger.hidden, 12));
    assert.ok(h.runUntil(() => miner.moving, 1));
    assert.ok(h.runUntil(() => passenger.hp < passenger.maxHp, 12));
    assert.equal(cannon.hp, cannon.maxHp);
    h.invariants();
  });

  test(`团结一心 ${season} — MAP10 operators can still target the cannon`, () => {
    const { h, cannon } = battle([{ uid: 1, chessId: 'test_guard', row: 12, col: 6, dir: 'UP' }]);
    h.run(1);
    assert.ok(cannon.hp < cannon.maxHp);
    h.invariants();
  });
}
