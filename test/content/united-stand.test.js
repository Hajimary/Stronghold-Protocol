import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { isMiner, setGameData } from '../../server/sim/content/support/index.js';
import { MINER, UNITED, UNITED_ARTILLERY, UNITED_DRONE, UNITED_GUARD } from '../../shared/united.js';
import { makeBattle } from '../helpers/battleHarness.js';

function fight(t, version, kind = 'boss', count = 5, side = 'L') {
  const data = getVersionData(version);
  setGameData(data);
  t.after(() => setGameData(null));
  const h = makeBattle({ data, kind, hooks: [], players: [{ playerId: 'p', bandId: UNITED, side, units: [],
    miners: { count, atkBonus: 0.12, hpBonus: 0.2 }, bonds: { ursusShip: { count: 3, tier: 1, active: true, layers: 0 } } }] });
  h.b.start();
  const pulse = (elapsed, playerId = 'p') => h.b.emit('unitedStand', { playerId, elapsed });
  const numbers = () => [MINER, UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE].map(id => h.allies().filter(u => u.defId === id).length);
  const lose = (n, id = MINER) => {
    const fallen = h.allies().filter(u => u.defId === id).slice(0, n);
    assert.equal(fallen.length, n);
    for (const u of fallen) h.b.kill(u, null);
  };
  return { ...h, pulse, numbers, lose };
}

for (const [version, kind, side] of [['act3autochess@V3_1', 'boss', 'L'], ['act3autochess@V3_1_1', 'hidden', 'R']]) {
  test(`团结一心 ${version} ${kind} — scarce slots, real-time waves, losses and type-specific replacements`, t => {
    const h = fight(t, version, kind, 5, side);
    const first = h.allies()[0];
    h.run(0.5);
    h.pulse(0, 'someone');
    h.run(0.5);
    assert.deepEqual(h.numbers(), [5, 0, 0, 0]);
    h.pulse(0);
    h.run(7.1);
    assert.ok(h.allies().includes(first));
    assert.deepEqual(h.numbers(), [92, 0, 0, 0]);
    h.pulse(29.999);
    h.lose(4);
    h.run(0.4);
    assert.deepEqual(h.numbers(), [92, 0, 0, 0]);
    h.pulse(30);
    h.pulse(30);
    h.run(0.5);
    assert.deepEqual(h.numbers(), [92, 0, 0, 0]);
    h.lose(6);
    h.run(0.5);
    assert.deepEqual(h.numbers(), [88, 4, 0, 0]);
    h.pulse(59.999);
    h.lose(3);
    h.run(0.3);
    assert.deepEqual(h.numbers(), [88, 4, 0, 0]);
    h.pulse(60);
    h.lose(8);
    h.run(0.7);
    assert.deepEqual(h.numbers(), [80, 8, 2, 2]);
    h.pulse(240); // a pulse beyond the deadline must not unlock any queue entries
    // Open one more slot than the expected increase to catch a premature unlock.
    for (const [elapsed, expected] of [
      [89.999, [80, 8, 2, 2]], [90, [76, 12, 2, 2]],
      [119.999, [76, 12, 2, 2]], [120, [68, 16, 4, 4]],
      [122.999, [68, 16, 4, 4]], [123, [67, 17, 4, 4]],
      [124.736, [67, 17, 4, 4]], [124.737, [65, 17, 5, 5]],
      [150, [46, 26, 10, 10]], [165, [35, 31, 13, 13]],
      [180, [24, 36, 16, 16]], [209.999, [3, 45, 22, 22]],
    ]) {
      const slots = h.numbers()[0] - expected[0] + 1;
      h.pulse(elapsed);
      h.pulse(elapsed);
      h.lose(slots);
      h.run(slots * 0.08 + 0.05);
      assert.deepEqual(h.numbers(), expected, `elapsed ${elapsed}`);
    }
    const survivors = h.allies().map(u => u.id);
    h.pulse(210);
    h.run(0.5);
    assert.deepEqual(h.allies().map(u => u.id), survivors, 'no living miner is replaced');
    // The three new slots include only one drone. Both casualties must be restored first.
    h.lose(2, UNITED_DRONE);
    h.run(0.2);
    assert.deepEqual(h.numbers(), [3, 45, 22, 22]);
    h.lose(3);
    h.run(0.3);
    assert.deepEqual(h.numbers(), [0, 46, 23, 23]);
    h.pulse(233.999);
    for (const id of [UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE]) h.lose(4, id);
    h.run(1.1);
    assert.deepEqual(h.numbers(), [0, 46, 23, 23]);
    for (const u of h.allies()) {
      assert.ok(isMiner(u) && u.ownerId === 'p' && u.findBuff('band:united:roster') && u.findBuff('bond:ursus'));
      assert.equal(u.motion, u.defId === UNITED_DRONE ? 'FLY' : 'GROUND');
    }
    for (const [, info] of h.eventsOf('spawn')) {
      assert.deepEqual([info.x, info.y], [side === 'R' ? 18 : 2, 2]);
      assert.equal(info.spine, info.defId);
    }
    h.invariants();
  });

  test(`团结一心 ${version} — jumping to 210 s preserves the full queue's seeded order`, t => {
    function run(pulses) {
      const h = fight(t, version, kind, 5, side);
      h.pulse(0);
      h.run(8);
      for (const elapsed of pulses) h.pulse(elapsed);
      h.run(0.3);
      assert.deepEqual(h.numbers(), [92, 0, 0, 0]);
      h.lose(92);
      h.run(7.5);
      assert.deepEqual(h.numbers(), [0, 46, 23, 23]);
      const arrivals = h.allies();
      assert.ok(Math.abs(arrivals.at(-1).deployedAt - arrivals[0].deployedAt - 91 * 0.08) <= h.TICK);
      h.invariants();
      return arrivals.map(u => [u.defId, u.deployedAt, u.mem.marchOrder]);
    }
    assert.deepEqual(run([210]), run([30, 60, 90, 120, 123, 135, 150, 165, 165, 180, 200, 210, 210]));
  });
}

test('only a last stand expands a full 63-miner squad to 92, with healing reserved for specialists', t => {
  const h = fight(t, 'act3autochess@V3_1_1', 'boss', 63);
  h.run(8);
  assert.deepEqual(h.numbers(), [63, 0, 0, 0]);
  h.pulse(0);
  h.run(2.5);
  assert.deepEqual(h.numbers(), [92, 0, 0, 0]);
  h.pulse(60);
  h.lose(13);
  h.run(1.2);
  assert.deepEqual(h.numbers(), [80, 8, 2, 2]);
  const replacement = h.allies().filter(u => u.defId === MINER).at(-1);
  assert.ok(replacement.deployedAt > 10.5);
  for (const u of [replacement, h.unit(UNITED_GUARD), h.unit(UNITED_ARTILLERY), h.unit(UNITED_DRONE)]) {
    h.b.dealDamage({ target: u, type: 'true', amount: 400 });
    assert.equal(h.b.heal({ source: replacement, target: u, amount: 100 }), u === replacement ? 0 : 100);
  }
  h.invariants();
});

test('switching during the initial march keeps a single gate and stable seeded order', t => {
  function run() {
    const h = fight(t, 'act3autochess@V3_1_1', 'boss', 63);
    h.pulse(0);
    h.run(0.44);
    assert.equal(h.allies().length, 6);
    h.pulse(60);
    h.run(7);
    assert.deepEqual(h.numbers(), [80, 8, 2, 2]);
    return h.allies().map(u => [u.defId, u.deployedAt, u.mem.marchOrder]);
  }
  assert.deepEqual(run(), run());
});

test('ordinary combat cannot unlock a reserve or replace fallen miners', t => {
  const h = fight(t, 'act3autochess@V3_1', 'normal');
  h.run(0.5);
  h.lose(2);
  h.pulse(0);
  h.pulse(60);
  h.run(1);
  assert.deepEqual(h.numbers(), [3, 0, 0, 0]);
});
