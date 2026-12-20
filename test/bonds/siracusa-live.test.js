// Real third-period operators and kill traits, including the two different 叙拉古 effects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { YOUNG, YOUNG_ELITE } from '../../shared/bellone.js';
import { makeBattle } from '../helpers/battleHarness.js';

const FIRST = 'act3autochess@V3_1';
const SECOND = 'act3autochess@V3_1_1';
const VIGIL = 'chess_char_3_14_a';
const SPEED = 'bond:siracusa';
const STEALTH = 'bond:siracusa:stealth';
const near = (v, expected) => assert.ok(Math.abs(v - expected) < 1e-7, `${v} vs ${expected}`);

function field(t, version, { chessId = VIGIL, kind = 'normal', layers = 13, tempLayers, combatSpeed = 1, bondEffectOverrides } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  t.after(() => setGameData(null));
  const h = makeBattle({ seed: 137, data, kind, combatSpeed, timeLimit: 90 * combatSpeed, autoFinish: false, players: [{
    playerId: 'p1', seat: 0, side: 'L', colOffset: 0, tempLayers, bondEffectOverrides,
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
  near(u.mem.siraAfterUntil, h.b.time + 10);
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

const timers = (h, u) => h.snapshot().bondTimers?.find(([id]) => u.id === id)?.[1] || [];

for (const combatSpeed of [1, 2]) {
  test(`390 layers, six different operators: 188 real seconds of ASPD and stealth at ${combatSpeed}×`, t => {
    const data = getVersionData(SECOND);
    setGameData(data);
    t.after(() => setGameData(null));
    const ids = [VIGIL, 'chess_char_1_18_a', 'chess_char_2_07_a', 'chess_char_2_08_a', 'chess_char_4_16_a', 'chess_char_5_13_a'];
    const h = makeBattle({ data, combatSpeed, timeLimit: 400, autoFinish: false,
      units: ids.map((chessId, i) => ({ chessId, row: 10, col: i + 1 })),
      bonds: { siracusaShip: { count: 6, active: true, tier: 2, layers: 390 } } });
    const ticks = combatSpeed * 30;
    h.step(1);
    for (const id of ids) {
      const u = h.unit(id);
      near(u.findBuff(SPEED).mods.aspd, 337);
      assert.deepEqual(timers(h, u).map(r => [r.id, r.remaining]), [['siracusaAspd', 188], ['siracusaStealth', 188]]);
    }
    h.step(188 * ticks - 2);
    for (const id of ids) {
      const u = h.unit(id);
      assert.ok(u.s.flags.stealth);
      near(u.findBuff(SPEED).timeLeft, h.b.dt);
      assert.deepEqual(timers(h, u).map(r => r.remaining), [0.1, 0.1]);
    }
    h.step();
    for (const id of ids) {
      const u = h.unit(id);
      assert.ok(!u.s.flags.stealth && !u.findBuff(SPEED));
      assert.deepEqual(timers(h, u), [{ id: 'siracusaAfter', count: 1, remaining: 10 }]);
    }
    h.step(10 * ticks);
    for (const id of ids) assert.deepEqual(timers(h, h.unit(id)), []);
    h.invariants();
    assert.deepEqual(h.b.errors, []);
  });
}

test('2×: 伺夜 kills extend both active effects by 0.8 real seconds and increase ASPD without a fresh deployment', t => {
  const { h, u, kill } = field(t, SECOND, { combatSpeed: 2 });
  const remaining = () => timers(h, u).map(r => r.remaining);
  assert.deepEqual(remaining(), [35.2, 35.2]);
  kill();
  near(u.s.aspd, 137);
  assert.deepEqual(remaining(), [36, 36]);
  h.run(71.9);
  kill();
  assert.deepEqual(remaining(), [0.9, 0.9]);
  h.run(1.7);
  assert.deepEqual(remaining(), [10]);
  kill();
  assert.ok(!u.findBuff(SPEED) && !u.findBuff(STEALTH));
  assert.deepEqual(remaining(), [10]);
  h.b.kill(u);
  assert.ok(h.b.redeploy(u));
  assert.deepEqual(remaining(), [39.6, 39.6]);
});

test('2×: 裁度 uses its own ten real second post-stealth window for damage and the HUD after early removal', t => {
  const { h, u, kill } = field(t, FIRST, { combatSpeed: 2, bondEffectOverrides: { bondeffect_siracusa_2: 'bondeffect_siracusa' } });
  assert.ok(u.s.flags.stealth);
  h.b.removeBuff(u, STEALTH);
  kill();
  assert.deepEqual(timers(h, u).map(r => [r.id, r.remaining]), [['siracusaAspd', 36], ['siracusaAfter', 10]]);
  h.run(19.9);
  assert.equal(timers(h, u)[1].remaining, 0.1);
  const procs = () => {
    const enemy = h.spawn('enemy_1007_slime', { pos: [12, 10] });
    h.b.rng = Object.assign(() => 0, h.b.rng);
    h.b.dealDamage(u, enemy, { amount: 1, type: 'true', canDodge: false });
    return !enemy.alive;
  };
  assert.ok(procs(), 'the ten-second real window still procs after 19.9 simulation seconds');
  h.run(0.1);
  assert.deepEqual(timers(h, u).map(r => r.id), ['siracusaAspd']);
  assert.ok(!procs(), 'the proc and the readout end together');
});

test('2×: an elite 少主 keeps permanent ASPD, but stealth and the proc clock still expire', t => {
  const { h, u, kill } = field(t, SECOND, { combatSpeed: 2, chessId: YOUNG_ELITE });
  kill();
  assert.deepEqual(timers(h, u), [{ id: 'siracusaStealth', count: 1, remaining: 36.8 }]);
  h.run(73.6);
  assert.ok(!u.s.flags.stealth);
  assert.deepEqual(timers(h, u), [{ id: 'siracusaAfter', count: 1, remaining: 10 }]);
  h.run(20);
  kill();
  assert.equal(u.findBuff(SPEED).timeLeft, Infinity);
  assert.deepEqual(timers(h, u), []);
});

test('2×: eight Bellone kills extend the live deployment by 6.4 or 12.8 real seconds and a ninth adds nothing', t => {
  for (const chessId of [YOUNG, YOUNG_ELITE]) {
    const { h, u, kill } = field(t, SECOND, { chessId, layers: 0, combatSpeed: 2 });
    const read = () => timers(h, u).map(r => r.remaining);
    const expected = chessId === YOUNG ? [36.4, 36.4] : [42.8];
    for (let n = 0; n < 8; n++) kill();
    assert.deepEqual(read(), expected);
    kill();
    assert.deepEqual(read(), expected);
    h.run(expected[0] * 2);
    assert.ok(!u.s.flags.stealth);
    assert.equal(u.findBuff(SPEED)?.timeLeft, chessId === YOUNG ? undefined : Infinity);
    assert.deepEqual(read(), [10]);
  }
});
