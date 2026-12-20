import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BELLONE, YOUNG, YOUNG_ELITE } from '../../shared/bellone.js';
import { getVersionData } from '../../server/data.js';
import { COLS } from '../../server/sim/constants.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { belloneTargets, orderBelloneWalk } from '../../server/sim/belloneWalk.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

function field(t, version, leader) {
  const data = getVersionData(version);
  setGameData(data);
  t.after(() => setGameData(null));
  const dummy = enemyRec({ key: 'dummy', hp: 1e9, atk: 0, speed: 0, mass: 0 });
  const h = makeBattle({
    data: new DataSource({ ...data, enemies: { ...data.enemies, dummy } }), bandId: BELLONE,
    units: [leader, 'chess_char_1_02_a', 'chess_char_1_06_a'].map((chessId, i) => ({ chessId, row: 10, col: 8 - i })),
  });
  h.step();
  t.after(() => { h.invariants(); assert.deepEqual(h.b.errors, []); });
  return h;
}

function checkAllies(h, secondCol = 6) {
  for (const [ally, col] of [[h.unit(2), 7], [h.unit(3), secondCol]]) {
    assert.equal(h.b.unitAt(10, col)?.id, ally.id);
    assert.deepEqual([ally.y, ally.x], [10, col]);
  }
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  for (const leader of [YOUNG, YOUNG_ELITE]) {
    test(`${version} ${leader} takes the shortest route through two operators without displacing either`, t => {
      const h = field(t, version, leader);
      const { b } = h, u = h.unit(1);
      const seq = u.deploySeq;
      // The open board allows a detour, but moving one tile per battle second should take the direct route.
      assert.ok(orderBelloneWalk(b, u, 10, 5));
      for (const col of [7, 6, 5]) {
        h.run(1);
        assert.deepEqual([u.y, u.x], [10, col]);
        const diamond = new Set();
        for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
          if (Math.abs(dr) + Math.abs(dc) <= 2) diamond.add((10 + dr) * COLS + col + dc);
        }
        assert.deepEqual(u.rangeKeySet, diamond);
        assert.deepEqual(new Set(u.baseRangeKeys), diamond);
        checkAllies(h);
      }
      assert.equal(u.deploySeq, seq);
      assert.equal(b.unitAt(10, 5)?.id, u.id);
      assert.ok(!b.isReservedTile(10, 8));
      assert.ok(belloneTargets(b, u).some(([r, c]) => r === 10 && c === 8));
    });
  }
}

test('a single passage through an operator opens targets beyond it, never the occupied squares themselves', t => {
  const h = field(t, 'act3autochess@V3_1_1', YOUNG);
  const { b } = h, u = h.unit(1);
  for (const r of [9, 11, 12]) b.setObstacle(r, 6, true);
  const targets = belloneTargets(b, u);
  for (const col of [7, 6]) {
    assert.ok(!targets.some(([r, c]) => r === 10 && c === col));
    assert.equal(orderBelloneWalk(b, u, 10, col), false);
  }
  assert.ok(targets.some(([r, c]) => r === 10 && c === 5));
  assert.ok(orderBelloneWalk(b, u, 10, 5));
  h.run(1);
  assert.equal(orderBelloneWalk(b, u, 10, 6), false);
  assert.ok(orderBelloneWalk(b, u, 11, 7), 'can turn toward a new empty destination while passing through');
  h.run(2);
  assert.deepEqual([u.y, u.x], [11, 7]);
  assert.equal(b.unitAt(11, 7)?.id, u.id);
  checkAllies(h);
});

test('if another operator takes the destination during transit, the leader still ends on a free tile', t => {
  const h = field(t, 'act3autochess@V3_1', YOUNG_ELITE);
  const { b } = h, u = h.unit(1);
  assert.ok(orderBelloneWalk(b, u, 10, 5));
  h.run(1);
  assert.deepEqual([u.y, u.x], [10, 7]);
  assert.ok(b.relocate(h.unit(3), 10, 5));
  h.run(4);
  checkAllies(h, 5);
  assert.equal(b.unitAt(u.y, u.x)?.id, u.id);
  assert.ok(!u.moving);
});

test('a fallen operator shuts the passage before the walker enters it', t => {
  const h = field(t, 'act3autochess@V3_1_1', YOUNG);
  const { b } = h, u = h.unit(1);
  for (const r of [9, 11, 12]) b.setObstacle(r, 7, true);
  assert.ok(orderBelloneWalk(b, u, 10, 5));
  h.step(8);
  b.kill(h.unit(2));
  h.run(1);
  assert.deepEqual([u.y, u.x], [10, 8]);
  assert.equal(b.downOn(10, 7), h.unit(2));
  assert.equal(orderBelloneWalk(b, u, 10, 5), false);
});

test('the leader leaves contact to the ally while sharing a tile and blocks again on open ground', t => {
  const h = field(t, 'act3autochess@V3_1_1', YOUNG);
  const { b } = h, u = h.unit(1), ally = h.unit(2);
  assert.ok(orderBelloneWalk(b, u, 10, 5));
  h.run(1);
  const pack = Array.from({ length: ally.s.blockCnt + 1 }, () => h.spawn('dummy', { pos: [10, 7] }));
  h.step();
  assert.equal(ally.blocking.length, ally.s.blockCnt);
  assert.equal(pack.filter(e => !e.blockedBy).length, 1);
  assert.equal(u.blocking.length, 0);
  const next = h.spawn('dummy', { pos: [10, 5] });
  h.run(2);
  assert.equal(next.blockedBy, u);
  assert.ok(u.x > 5 && u.x <= 5.5);
  assert.equal(b.unitAt(10, 5), u);
  b.kill(next, u);
  h.run(1);
  assert.deepEqual([u.y, u.x], [10, 5]);
});

test('knockout in transit leaves the standing ally and the leader’s body on separate tiles', t => {
  const h = field(t, 'act3autochess@V3_1_1', YOUNG);
  const { b } = h, u = h.unit(1);
  assert.ok(orderBelloneWalk(b, u, 10, 5));
  h.run(1);
  assert.deepEqual([u.y, u.x], [10, 7]);
  b.kill(u);
  h.step();
  checkAllies(h);
  assert.ok(b.isDown(u));
  const [r, c] = b.restTile(u);
  assert.equal(b.unitAt(r, c), null);
  assert.equal(b.downOn(r, c)?.id, u.id);
});
