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
    h.pulse(233.999);
    h.lose(1, UNITED_DRONE);
    h.run(0.1);
    assert.deepEqual(h.numbers(), [80, 8, 2, 2]);
    h.lose(20);
    h.run(1.7);
    assert.deepEqual(h.numbers(), [60, 20, 6, 6]);
    h.pulse(240);
    for (const id of [MINER, UNITED_GUARD, UNITED_ARTILLERY, UNITED_DRONE]) h.lose(4, id);
    h.run(1.4);
    assert.deepEqual(h.numbers(), [60, 20, 6, 6]);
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
