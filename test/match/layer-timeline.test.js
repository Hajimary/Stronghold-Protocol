import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeadlessJob, runHeadless, timelineAt, timelineSample } from '../../server/match/fields.js';
import { makeBattle } from '../helpers/battleHarness.js';

test('a precomputed bot field shows permanent and temporary counts only at their sampled game time', () => {
  const { b } = makeBattle({
    content: 'none', recordEvents: false, timeLimit: 5.5,
    players: [{ playerId: 'ai_0', bonds: { kjerag: { layers: 147 }, victoriaShip: { layers: 149 } } }],
  });
  b.after(0.2, () => {
    b.addLayers('ai_0', 'kjerag', 3);
    b.addTempLayers('ai_0', 'victoriaShip', 3);
  });
  b.after(2.2, () => b.removeTempLayers('ai_0', 'victoriaShip', 1));
  b.after(3.2, () => b.removeTempLayers('ai_0', 'victoriaShip', 2));
  b.after(5.2, () => b.addLayers('ai_0', 'kjerag', 4));

  const { timeline, result } = runHeadless(b);
  assert.equal(result.perPlayer.ai_0.layerGains.kjerag, 7);
  const at = gt => timelineAt(timeline, gt)[5];
  assert.equal(at(0.99)?.layers?.ai_0?.kjerag ?? 147, 147);
  assert.equal(at(0.99)?.tempLayers?.ai_0?.victoriaShip, undefined);
  assert.equal(at(1).layers.ai_0.kjerag, 150);
  assert.equal(at(1).tempLayers.ai_0.victoriaShip, 3);
  assert.equal(at(2.99), at(1), 'no layer changes between samples, so reuse the detached view');
  assert.equal(at(3).tempLayers.ai_0.victoriaShip, 2);
  assert.equal(at(4).tempLayers?.ai_0?.victoriaShip, undefined);
  assert.equal(at(5.49).layers.ai_0.kjerag, 150);
  assert.equal(at(5.5).layers.ai_0.kjerag, 154, 'the final partial second is sampled too');
});

test('a sliced job keeps its initial temporary count after the battle ledger has emptied', () => {
  const { b } = makeBattle({ content: 'none', recordEvents: false, timeLimit: 1.5 });
  b.addTempLayers('p1', 'kjerag', 3);
  b.after(0.2, () => b.removeTempLayers('p1', 'kjerag', 3));
  const job = new HeadlessJob(b);
  assert.equal(job.run(0), false);
  assert.equal(b.tempLayers('p1', 'kjerag'), 0);
  assert.equal(timelineAt(job.timeline, 0)[5].tempLayers.p1.kjerag, 3);
  assert.equal(job.run(), true);
  assert.equal(timelineAt(job.timeline, 1).length, 4);
});

test('unchanged samples keep their original shape and unite only records the leaker counter', () => {
  const { b } = makeBattle({ content: 'none', recordEvents: false, timeLimit: 1.5 });
  const { timeline } = runHeadless(b);
  assert.ok(timeline.every(s => s.length === 4));

  const { b: unite } = makeBattle({
    kind: 'unite', content: 'none', recordEvents: false, timeLimit: 1.5,
    players: [{ playerId: 'p1', tempLayers: { kjerag: 12 } }],
  });
  assert.equal(unite.tempLayers('p1', 'kjerag'), 12);
  assert.deepEqual(timelineSample(unite), [0, 0, 0, 0, {}]);
  assert.ok(runHeadless(unite).timeline.every(s => s.length === 5));
});
