import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVersionData } from '../../server/data.js';
import { createCrisisMap, crisisPath } from '../../shared/crisisRoutes.js';
import { cellAt, drawPoint } from '../../public/js/screens/crisisMap.js';

const stage = getVersionData('act3autochess@V3_1_1').stages.act3autochess_m03;
const map = createCrisisMap(stage);
const lane = { routeIndex: 1, fly: false, start: [9, 10], target: [9, 2] };

test('scaled map pointer coordinates select the tile with the same field coordinates', () => {
  const rect = { left: 11.5, top: 24.5, width: 337, height: 143 };
  for (const { pos: [r, c] } of map.cells) {
    const x = rect.left + (c - map.c0 + .5) * rect.width / 9;
    const y = rect.top + (map.r1 - r + .5) * rect.height / 4;
    assert.deepEqual(cellAt(map, rect, x, y), [r, c]);
  }
  assert.equal(cellAt(map, rect, rect.left - .01, rect.top), null);
  assert.equal(cellAt(map, rect, rect.left, rect.top + rect.height), null);
});

test('a drag backs up to an earlier point, a new red gate starts over, and an obstacle cannot replace a draft', () => {
  const upper = [12, 10];
  const [start, second, third] = crisisPath(map, false, [lane.start]);
  const path = [start, second, third];
  const draft = { lane, path };
  assert.deepEqual(drawPoint(map, [lane], draft, second, false).path, [start, second]);
  assert.deepEqual(drawPoint(map, [lane], draft, upper, true).path, [upper]);
  assert.equal(drawPoint(map, [lane], draft, [10, 9], false), null);
  assert.deepEqual(draft.path, [start, second, third]);
  assert.deepEqual(drawPoint(map, [lane], { lane }, second, true).path, [start, second]);
  const withGoal = drawPoint(map, [lane], draft, lane.target, false);
  assert.deepEqual(withGoal.path, [...path, lane.target]);
  assert.deepEqual(drawPoint(map, [lane], withGoal, second, true).path, [start, second]);
});

test('changing the paired objective uses a matching preset and rejects an unavailable exit', () => {
  const field = createCrisisMap(stage, true);
  const left = { routeIndex: 2, fly: true, start: [5, 10], target: [1, 3] };
  const right = { ...left, routeIndex: 4, target: [1, 17] };
  const other = { ...right, routeIndex: 3, start: [2, 10] };
  const draft = { lane: left, path: [left.start, left.target] };
  assert.equal(drawPoint(field, [left], draft, right.target, true), null);
  const both = drawPoint(field, [left, other, right], draft, right.target, true);
  assert.deepEqual(both, { lane: right, path: [right.start, right.target] });
  assert.deepEqual(draft.path, [left.start, left.target]);
});
