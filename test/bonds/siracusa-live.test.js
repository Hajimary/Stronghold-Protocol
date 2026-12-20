// Real third-period operators and kill traits, including the two different 叙拉古 effects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { YOUNG_ELITE } from '../../shared/bellone.js';
import { makeBattle } from '../helpers/battleHarness.js';

const FIRST = 'act3autochess@V3_1';
const SECOND = 'act3autochess@V3_1_1';
const VIGIL = 'chess_char_3_14_a';
const SPEED = 'bond:siracusa';
const STEALTH = 'bond:siracusa:stealth';
const near = (v, expected) => assert.ok(Math.abs(v - expected) < 1e-7, `${v} vs ${expected}`);

function field(t, version, { chessId = VIGIL, kind = 'normal', layers = 13, tempLayers } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  t.after(() => setGameData(null));
  const h = makeBattle({ seed: 137, data, kind, timeLimit: 90, autoFinish: false, players: [{
    playerId: 'p1', seat: 0, side: 'L', colOffset: 0, tempLayers,
    units: [{ kind: 'chess', chessId, row: 9, col: 5, uid: 1 }],
    bonds: { siracusaShip: { active: true, count: 6, tier: 2, layers }, preciShip: { active: true, count: 3, tier: 2, layers } },
  }] });
  h.run(4);
  t.after(() => { h.invariants(); assert.deepEqual(h.b.errors, []); });
  const u = h.unit(chessId);
  const kill = () => {
    const enemy = h.spawn('enemy_1007_slime', { pos: [12, 10] });
    h.b.dealDamage(u, enemy, { amount: 1e5, type: 'true', canDodge: false });
    assert.ok(!enemy.alive);
  };
  return { h, u, kill };
}

for (const version of [FIRST, SECOND]) {
  test(version + ' 伺夜 kills increase active speed, total duration and 精准 ATK without restarting the clock', t => {
    const { h, u, kill } = field(t, version);
    const check = layers => {
      assert.equal(h.b.effectiveBondLayers('p1', 'siracusaShip'), layers);
      assert.equal(h.b.effectiveBondLayers('p1', 'preciShip'), layers);
      near(u.s.aspd, 125 + 0.8 * layers);
      const left = 32 + 0.4 * layers - h.b.time;
      near(u.findBuff(SPEED).timeLeft, left);
      if (version === SECOND) near(u.findBuff(STEALTH).timeLeft, left);
      else assert.ok(!u.findBuff(STEALTH));
    };
    check(13);
    kill();
    check(15);
    kill();
    check(17);
    h.step(); // 精准 coalesces all gains on the next simulation tick.
    near(u.s.atk, 378 * (1.1 + 0.012 * 17));
    assert.deepEqual([u.s.defIgnorePct, u.s.resIgnorePct], [0.3, 0.3]);
    h.run(38.7 - h.b.time);
    check(17);
    h.run(0.2);
    assert.equal(u.s.aspd, 100);
    assert.ok(!u.s.flags.stealth);
    kill();
    assert.equal(h.b.effectiveBondLayers('p1', 'siracusaShip'), 19);
    assert.ok(!u.findBuff(SPEED) && !u.findBuff(STEALTH));
    h.b.kill(u);
    assert.ok(h.b.redeploy(u));
    near(u.findBuff(SPEED).timeLeft, 39.6);
    near(u.s.aspd, 140.2);
  });

  test(version + ' 精锐少主 keeps scaling indefinitely without extending stealth beyond its normal limit', t => {
    const { h, u, kill } = field(t, version, { chessId: YOUNG_ELITE });
    kill();
    near(u.s.aspd, 138.6);
    if (version === SECOND) near(u.findBuff(STEALTH).timeLeft, 34.8);
    h.run(35);
    assert.ok(!u.s.flags.stealth);
    kill();
    near(u.s.aspd, 141.8);
    assert.equal(u.findBuff(SPEED).timeLeft, Infinity);
    assert.ok(!u.findBuff(STEALTH));
    h.step();
    near(u.s.atk, 652 * (2.3 + 0.012 * 21));
    assert.deepEqual([u.s.defIgnorePct, u.s.resIgnorePct], [0, 0]);
  });
}

test('removing temporary layers shrinks both live timers and expires them when deployment age exceeds the new duration', t => {
  const { h, u } = field(t, SECOND, { layers: 0 });
  h.b.addTempLayers('p1', 'siracusaShip', 20);
  near(u.s.aspd, 141);
  h.run(30);
  h.b.removeTempLayers('p1', 'siracusaShip', 10);
  near(u.s.aspd, 133);
  near(u.findBuff(SPEED).timeLeft, 2);
  near(u.findBuff(STEALTH).timeLeft, 2);
  h.b.removeTempLayers('p1', 'siracusaShip', 10);
  assert.equal(u.s.aspd, 100);
  assert.ok(!u.s.flags.stealth);
  assert.equal(u.mem.siraStealthEnd, h.b.time);
  h.b.addTempLayers('p1', 'siracusaShip', 50);
  assert.ok(!u.findBuff(SPEED) && !u.findBuff(STEALTH));
});

test('联防 uses the frozen layer carry and kills cannot add more layers', t => {
  const { h, u, kill } = field(t, SECOND, { kind: 'unite', tempLayers: { siracusaShip: 4 } });
  near(u.s.aspd, 138.6);
  kill();
  h.step();
  assert.equal(h.b.addTempLayers('p1', 'siracusaShip', 5), 0);
  assert.equal(h.b.effectiveBondLayers('p1', 'siracusaShip'), 17);
  assert.equal(h.b.effectiveBondLayers('p1', 'preciShip'), 13);
  near(u.s.aspd, 138.6);
  near(u.findBuff(SPEED).timeLeft, 38.8 - h.b.time);
});
