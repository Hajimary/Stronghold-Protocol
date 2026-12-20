// Exercise the store subscription and Web Audio source scheduling without shipping an audio asset in the tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHASE } from '../../shared/constants.js';
import { UNITED_STAND_SECONDS } from '../../shared/united.js';
import { audio, installAudio } from '../../public/js/audio.js';
import { store } from '../../public/js/store.js';
import { countdownText } from '../../public/js/ui/components.js';
import { phaseTotalSeconds } from '../../public/js/ui/gameLogic/phases.js';
import { frozenNow, overtimeState, remainAt } from '../../public/js/ui/matchStatus.js';

const start = 1_000_000;
const boss = { phase: PHASE.FINAL_ASSAULT, bossId: 'b1', teamLp: 1 };
const stand = { ...boss, unitedStand: { playerId: 'owner', duration: UNITED_STAND_SECONDS }, deadline: start + 234000 };
const song = '/assets/audio/bgm/united-stand.mp3';
const tick = () => new Promise(resolve => setImmediate(resolve));

test('extra boss clock uses real minutes, freezes with the match and replaces the drain warning', () => {
  for (const phase of [PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE]) {
    const pub = { ...stand, phase, overtimeAt: start - 1000 };
    assert.equal(phaseTotalSeconds(pub), 234);
    assert.equal(overtimeState(pub, start), null);
    assert.equal(countdownText(remainAt(pub.deadline, start), true), '3:54');
    const now = frozenNow({ ...pub, paused: true, pausedAt: start + 5000 }, start + 147000);
    assert.equal(countdownText(remainAt(pub.deadline, now), true), '3:49');
    assert.equal(countdownText(remainAt(pub.deadline, start + 229100), true), '0:05');
    assert.equal(countdownText(remainAt(pub.deadline, pub.deadline), true), '0:00');
  }
  assert.equal(phaseTotalSeconds(boss), 120);
  assert.equal(countdownText(120), '120');
});

function room(t, pub = stand, options = {}) {
  const original = { ...audio };
  let unsubscribe;
  t.after(() => { unsubscribe?.(); Object.assign(audio, original); store.reset(); });
  const events = [], urls = [];
  class Context {
    currentTime = 12;
    state = 'running';
    addEventListener(name, fn) { if (name === 'statechange') this.changed = fn; }
    createGain() {
      return { connect() {}, disconnect() {}, gain: { setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} } };
    }
    createBufferSource() {
      return { connect() {}, start(...args) { events.push({ args, loop: this.loop }); }, stop() { events.push('stop'); } };
    }
    decodeAudioData(bytes, done) { done({ duration: 234.45 }); }
  }
  audio.win = { AudioContext: Context, addEventListener() {}, removeEventListener() {} };
  audio.buffers = new Map();
  audio.bufBytes = new Map();
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    if (options.missing && url.includes('united-stand')) return { ok: false, status: 404 };
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) };
  });
  // The clock includes a five-second correction, so using local time would drift.
  let now = start + (options.joinMs || 0);
  t.mock.method(Date, 'now', () => now - 5000);
  const update = data => store.patch('match', { public: data });
  store.set({ me: { playerId: 'observer' }, clock: { offset: 5000 } });
  update(pub);
  unsubscribe = installAudio({
    getManifest: () => ({ audio: { bossBgm: { b1: { loop: '/boss.mp3' } } } }),
    getState: store.get, subscribe: store.subscribe, selectRoute: () => 'game',
    settings: { muted: !!options.muted },
  });
  audio._unlock();
  return { events, urls, update, advance(ms) { now += ms; } };
}

test('the same boss phase starts a single 234s track, cutting off the longer file at zero', async t => {
  const { events, update } = room(t, boss);
  update(stand);
  await tick();
  assert.deepEqual(events, [{ args: [12, 0, 234], loop: false }]);
  update({ ...boss, teamLp: 0, deadline: 0 });
  assert.equal(events.at(-1), 'stop');
  assert.equal(audio.bgm, null);
});

test('everyone hears a single synchronized track, including a late observer and after pause or tab suspension', async t => {
  const { events, urls, update, advance } = room(t, stand, { joinMs: 32000 });
  advance(500); // download / decode
  await tick();
  assert.deepEqual(urls, ['/media/bgm/united-stand']);
  assert.equal(audio.bgm.loopUrl, song);
  assert.deepEqual(events, [{ args: [12, 32.5, 201.5], loop: false }]);
  update({ ...stand, unitedStand: { ...stand.unitedStand } });
  audio.refreshBgm();
  assert.equal(events.length, 1);
  update({ ...stand, paused: true });
  assert.equal(events.at(-1), 'stop');
  advance(15000);
  update({ ...stand, deadline: stand.deadline + 15000 });
  await tick();
  assert.deepEqual(events.at(-1), events[0]);
  audio.ctx.state = 'suspended';
  audio.ctx.changed();
  assert.equal(events.at(-1), 'stop');
  advance(10000);
  audio.ctx.state = 'running';
  audio.ctx.changed();
  await tick();
  assert.deepEqual(events.at(-1), { args: [12, 42.5, 191.5], loop: false });
  update({ ...boss, deadline: 0, bossHp: { hp: 0 } });
  await tick();
  assert.equal(events.at(-1), 'stop');
  assert.equal(audio.bgm, null);
  assert.equal(urls.length, 1);
});

test('same-phase transition while muted defers the download and seeks on unmute', async t => {
  const { events, urls, update, advance } = room(t, boss, { muted: true });
  update(stand);
  advance(30000);
  assert.equal(urls.length, 0);
  audio.setVolumes({ muted: false });
  await tick();
  assert.deepEqual(events, [{ args: [12, 30, 204], loop: false }]);
});

test('a pause cancels a pending download; a late result never plays after expiry', async t => {
  const { events, update } = room(t);
  update({ ...stand, paused: true });
  await tick();
  assert.deepEqual(events, []);
  update({ ...stand, deadline: start });
  await tick();
  assert.deepEqual(events, []);
});

test('if both audio paths are missing, use the original boss music without retrying on room updates', async t => {
  t.mock.method(audio, '_warn', () => {});
  const { urls, events } = room(t, stand, { missing: true });
  await tick();
  store.set({ room: { code: 'TEST' } });
  await tick();
  assert.deepEqual(urls, ['/media/bgm/united-stand', song, '/boss.mp3']);
  assert.equal(audio.bgm.key, 'boss:b1');
  assert.equal(events.length, 1);
  assert.equal(events[0].loop, true);
});
