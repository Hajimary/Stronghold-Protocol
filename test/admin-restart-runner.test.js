// Server-side admin edits replace a battle without a phase change. Use a tiny host
// with a controllable simulation loader and network to exercise the browser races.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBattleRunner } from '../public/js/battle/runner.js';
import { createStore, initialState } from '../public/js/store.js';

const start = (battleId, fieldId = 'n:actor') => ({
  battleId, fieldId, kind: 'normal', authoritative: true,
  spec: { players: [{ playerId: 'actor' }], fieldId },
});
const restart = (runner) => runner.onEnd({ battleId: 'old', fieldId: 'n:actor', reason: 'restart' });

function rig(t, { load, sync, request } = {}) {
  const stopped = [];
  const sent = [];
  const shown = [];
  const pools = [];
  const store = createStore(initialState);
  const runner = createBattleRunner({
    store, doc: null, now: () => 0, raf: () => 1, caf() {}, setInterval: () => 1, clearInterval() {},
    loadSim: () => load || Promise.resolve({}),
    net: {
      send(type, msg) { sent.push([type, msg.battleId]); },
      request(type, msg) { sent.push([type, msg.battleId]); return request?.() || Promise.resolve(); },
    },
    createHost: () => ({
      start(spec) { this.spec = spec; },
      battle: { fieldMeta: () => ({}), snapshot: () => ({}), drainEvents: () => [], tickCount: 0, finished: false },
      forceEnd() { this.battle.finished = true; },
      stop() { stopped.push(this.spec.fieldId); },
      progress: () => ({ gt: 0, killed: 0, total: 1, done: true, leaks: 0 }),
      compactResult: () => ({ reason: 'forced' }),
      syncPool(hp) { pools.push(hp); return sync?.(); },
    }),
  });
  runner.on('field', (f) => shown.push(f.battleId));
  t.after(() => runner.dispose());
  return { runner, store, shown, stopped, sent, pools };
}

test('a restart cancels an old pending loader even when the old field is authoritative', async (t) => {
  const { promise, resolve } = Promise.withResolvers();
  const { runner, shown, sent } = rig(t, { load: promise });
  const old = runner.onStart(start('old'));
  restart(runner);
  const fresh = runner.onStart({ ...start('new'), restarted: true });
  resolve({});
  await Promise.all([old, fresh]);
  runner.onEnd({ battleId: 'old', reason: 'forced' });
  assert.deepEqual(shown, ['new']);
  assert.deepEqual(sent, []);
  assert.deepEqual([...runner._entries.keys()], ['new']);
});

test('a late pool acknowledgement cannot restore a cancelled preparation or affect the new pool', async (t) => {
  const gate = Promise.withResolvers();
  const { runner, shown, pools } = rig(t, { sync: () => gate.promise });
  runner.onPool({ hp: 1 });
  const old = runner.onStart(start('old'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(pools, [1]);
  restart(runner);
  await runner.onStart({ ...start('new'), restarted: true });
  gate.resolve();
  await old;
  assert.deepEqual(pools, [1]);
  assert.deepEqual(shown, ['new']);
  assert.deepEqual([...runner._entries.keys()], ['new']);
});

test('a timed-out result of a discarded battle is never retried, even after reconnect', async (t) => {
  const gate = Promise.withResolvers();
  const { runner, sent, store } = rig(t, { request: () => gate.promise });
  await runner.onStart(start('old'));
  runner.onEnd({ battleId: 'old', reason: 'forced' });
  assert.deepEqual(sent, [['b.progress', 'old'], ['b.result', 'old']]);
  restart(runner);
  assert.equal(store.get().match.field, null);
  gate.reject(Object.assign(new Error('late'), { code: 'TIMEOUT' }));
  await new Promise(resolve => setImmediate(resolve));
  runner.redeliver();
  assert.equal(sent.length, 2);
  assert.equal(runner.state(), null);
});

test('reconnecting to a restarted field revokes its old authority and leaves unrelated replicas intact', async (t) => {
  const { runner, stopped, sent } = rig(t);
  await runner.onStart(start('old'));
  await runner.onStart({ ...start('teammate', 'n:b'), watch: true, authoritative: false });
  await runner.onStart({ ...start('third'), restarted: true, watch: true, authoritative: false });
  await runner.onStart({ ...start('third'), restarted: true, watch: true, authoritative: false });
  assert.deepEqual(stopped, ['n:actor']);
  assert.deepEqual([...runner._entries.keys()], ['teammate', 'third']);
  assert.equal(runner.state().battleId, 'third');
  assert.equal(runner.state().authoritative, false);
  restart(runner);
  runner.onEnd({ battleId: 'old', reason: 'timeout' });
  assert.deepEqual(sent, []);
  assert.equal(runner.state().battleId, 'third');
});

test('restarting a watched replica cannot cancel or force-end another active authority', async (t) => {
  const { runner, stopped, sent } = rig(t);
  await runner.onStart(start('own', 'n:b'));
  await runner.onStart({ ...start('old'), watch: true, authoritative: false });
  restart(runner);
  await runner.onStart({ ...start('new'), watch: true, authoritative: false, restarted: true });
  restart(runner); // duplicate notification, no matching entry
  assert.equal(runner.state().battleId, 'new');
  assert.deepEqual(stopped, ['n:actor']);
  assert.deepEqual(sent, []);
  runner.onEnd({ battleId: 'own', reason: 'forced' });
  assert.deepEqual(sent, [['b.progress', 'own'], ['b.result', 'own']]);
  assert.equal(runner.state().battleId, 'new');
});
