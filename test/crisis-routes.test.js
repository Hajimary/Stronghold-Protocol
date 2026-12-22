import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVersionData } from '../server/data.js';
import { GameData } from '../server/match/gamedata.js';
import { CRISIS_MAX_POINTS, createCrisisMap, crisisPath } from '../shared/crisisRoutes.js';

const versions = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const stage = id => getVersionData(versions[1]).stages['act3autochess_m' + id];
const lower = [9, 10], upper = [12, 10], goal = [9, 2];

function assertRoute(map, path, fly, start, end) {
  assert.ok(path);
  assert.deepEqual(path[0], start);
  assert.deepEqual(path.at(-1), end);
  assert.equal(new Set(path.map(p => p.join(','))).size, path.length);
  for (const [i, [r, c]] of path.entries()) {
    const cell = map.cells.find(x => x.pos[0] === r && x.pos[1] === c);
    assert.ok(fly ? cell.fly : cell.walk);
    if (i) {
      const [pr, pc] = path[i - 1];
      assert.equal(Math.abs(pr - r) + Math.abs(pc - c), 1);
    }
  }
}

for (const version of versions) {
  test(version + ' all stage gates route to the normal goal and either boss entrance', () => {
    const gd = new GameData(getVersionData(version), 'mode_multi_abyss');
    assert.ok(gd.mode.stages.length);
    for (const id of gd.mode.stages) {
      for (const boss of [false, true]) {
        const map = createCrisisMap(gd.stage(id), boss);
        assert.equal(map.cells.length, boss ? 85 : 36);
        assert.deepEqual(map.starts, boss ? [[2, 10], [5, 10]] : [lower, upper]);
        assert.deepEqual(map.ends, boss ? [[1, 3], [1, 17]] : [goal]);
        if (boss) for (const { pos: [r, c], walk, fly } of map.cells) {
          const mirror = map.cells.find(cell => cell.pos[0] === r && cell.pos[1] === 20 - c);
          assert.deepEqual([mirror.walk, mirror.fly], [walk, fly]);
        }
        const copy = structuredClone(map);
        for (const start of map.starts) for (const end of map.ends) for (const fly of [false, true]) {
          const path = crisisPath(map, fly, [start], end);
          assertRoute(map, path, fly, start, end);
          assert.deepEqual(crisisPath(copy, fly, [start, end]), path);
          assert.deepEqual(crisisPath(map, fly, path), path);
        }
        assert.deepEqual(map, copy);
      }
    }
  });
}

test('a drag can mix sparse clicks with precise cells, and preserves an exit for the last leg', () => {
  const map = createCrisisMap(stage('02'));
  // A greedy left-first leg to [12,2] via [9,3] and [10,2] would cut off the goal.
  const points = [lower, [9, 9], [12, 2]];
  const path = crisisPath(map, true, points);
  assertRoute(map, path, true, lower, goal);
  assert.deepEqual(path.slice(0, 2), points.slice(0, 2));
  assert.deepEqual(path.slice(-4), [[12, 2], [11, 2], [10, 2], goal]);
  assert.deepEqual(crisisPath(map, true, [...points, goal]), path);
  // Passing another gate is legal, but it cannot replace the spawn gate.
  const viaUpper = crisisPath(map, true, [lower, upper]);
  assertRoute(map, viaUpper, true, lower, goal);
  assert.ok(viaUpper.some(([r, c]) => r === upper[0] && c === upper[1]));
  path[0][0] = -1;
  assert.deepEqual(map.starts[0], [9, 10]);
  assert.deepEqual(points[0], [9, 10]);
});

test('fences, platforms and crates stop a ground waypoint, while aircraft respect no-flight tiles', () => {
  const map = createCrisisMap(stage('03'));
  for (const [pos, device] of [[[10, 9], 'crate'], [[10, 4], 'platform'], [[10, 8], null]]) {
    const cell = map.cells.find(c => c.pos[0] === pos[0] && c.pos[1] === pos[1]);
    assert.equal(cell.device, device);
    assert.equal(cell.walk, false);
    assert.equal(crisisPath(map, false, [upper, pos]), null);
    assertRoute(map, crisisPath(map, true, [upper, pos]), true, upper, goal);
  }
  const m5 = createCrisisMap(stage('05'));
  assert.equal(crisisPath(m5, true, [lower, [11, 2]]), null);
  const cell = m5.cells.find(c => c.pos[0] === 10 && c.pos[1] === 4);
  assert.equal(cell.glyph, 'h');
  assert.equal(cell.walk, false);
  assert.equal(cell.fly, true);
});

test('boss routes reserve the no-flight cell on both sides when switching from pair to solo', () => {
  const map = createCrisisMap(stage('05'), true);
  const cell = c => map.cells.find(({ pos }) => pos[0] === 3 && pos[1] === c);
  assert.equal(cell(2).glyph, '#');
  assert.equal(cell(18).glyph, 'X');
  for (const c of [2, 18]) {
    assert.equal(cell(c).fly, false);
    assert.equal(crisisPath(map, true, [[5, 10], [3, c]]), null);
  }
  assertRoute(map, crisisPath(map, true, [[5, 10], [3, 3], [1, 3]]), true, [5, 10], [1, 3]);
});

test('the order limit counts manual clicks, not the path completed by the server', () => {
  const boss = createCrisisMap(stage('02'), true);
  const points = [];
  for (let c = 10; c <= 18; c++) points.push([2, c]);
  points.push([3, 18], [4, 18]);
  for (let c = 18; c >= 2; c--) points.push([5, c]);
  for (let c = 2; c <= 17; c++) points.push([4, c]);
  for (let c = 17; c >= 12; c--) points.push([3, c]);
  const clicks = points.slice(0, CRISIS_MAX_POINTS);
  const path = crisisPath(boss, true, clicks, [1, 3]);
  assertRoute(boss, path, true, [2, 10], [1, 3]);
  assert.ok(path.length > CRISIS_MAX_POINTS);
  assert.deepEqual(path.slice(0, clicks.length), clicks);
  assert.equal(crisisPath(boss, true, points.slice(0, CRISIS_MAX_POINTS + 1), [1, 3]), null);
});

test('reject malformed points, oversized paths, revisits, unavailable gates and foreign endpoints', () => {
  const map = createCrisisMap(stage('05'));
  assert.equal(createCrisisMap(null), null);
  assert.equal(createCrisisMap({ tiles: {}, rows: [] }), null);
  assert.equal(crisisPath(null, true, [lower]), null);
  assert.equal(crisisPath(map, 1, [lower]), null);
  assert.equal(crisisPath(map, true, [lower], [1, 3]), null);
  for (const points of [null, {}, [], [goal], [[9, 9]], [lower, null], [lower, [9, '9']], [lower, [9, 2.5]],
    [lower, [9, NaN]], [lower, [9]], [lower, [9, 9, 0]], [lower, [13, 10]], [lower, [9, 11]],
    [lower, [9, 7], [9, 8], [9, 7]], [lower, lower], [lower, goal, [9, 6]]]) {
    assert.equal(crisisPath(map, true, points), null);
  }
  const boss = createCrisisMap(stage('03'), true);
  assert.equal(crisisPath(boss, false, [[2, 10], [1, 3]], [1, 17]), null);
  assert.equal(crisisPath(boss, true, [[2, 10], [1, 3], [1, 17]]), null);
  assert.equal(crisisPath(boss, true, [[2, 10], [1, 4]]), null);
  // Dead end. Walking back over a previously occupied tile would be the only way out.
  assert.equal(crisisPath(map, false, [lower, upper]), null);
});
