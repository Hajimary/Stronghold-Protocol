// No browser or live microphone needed. Use the real client transport with an in-memory socket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Net } from '../../public/js/net.js';
import { TeamChannel } from '../../public/js/voice/channel.js';
import { decodeVoice, frameEncoder } from '../../public/js/voice/codec.js';
import { VOICE_RATE, VOICE_SAMPLES, VOICE_BUFFER_BYTES, isVoiceAudio } from '../../shared/teamVoice.js';

const packet = { t: 'voice.frame', from: 'p2', matchId: 'round', audio: btoa('\xff'.repeat(VOICE_SAMPLES)) };
const listen = { t: 'voice.listen', matchId: 'round', enabled: true };

test('each 50 ms frame decodes independently and hardware callback boundaries do not lose samples', () => {
  assert.equal(VOICE_SAMPLES / VOICE_RATE, 0.05);
  for (const rate of [8000, 12000, 44100, 48000, 96000]) {
    const input = Float32Array.from({ length: rate }, (_, i) => (i / rate - 0.5) * 2);
    const frames = [];
    const encode = frameEncoder(rate, bytes => frames.push(bytes));
    for (let i = 0; i < input.length; i += 128) encode(input.subarray(i, i + 128));
    assert.equal(frames.length, 20, String(rate));
    const whole = [];
    frameEncoder(rate, bytes => whole.push(bytes))(input);
    assert.deepEqual(frames, whole);
    for (const i of [19, 0, 10]) {
      const samples = new Float32Array(VOICE_SAMPLES);
      decodeVoice(String.fromCharCode(...frames[i]), samples);
      for (let j = 0; j < samples.length; j++) {
        const expected = (i * VOICE_SAMPLES + j) * 2 / VOICE_RATE - 1;
        assert.ok(Math.abs(samples[j] - expected) < 0.025);
      }
    }
  }
});

function microphone() {
  const track = { readyState: 'live', stop() { this.readyState = 'ended'; } };
  return { track, getTracks: () => [track], getAudioTracks: () => [track] };
}

function setup(t, { getUserMedia = async () => microphone(), module } = {}) {
  const sent = [], playback = [], inputs = [], states = [];
  const net = new Net({ p2p: { enabled: false } });
  net.ws = { readyState: 1, bufferedAmount: 0, send: data => sent.push(JSON.parse(data)) };
  net.playerId = 'p1';
  net._setStatus('online');
  class Node {
    connect(to) { this.to = to; }
    disconnect() { this.to = null; }
  }
  class AudioWorkletNode extends Node {
    constructor() {
      super();
      this.port = { close() { this.closed = true; } };
      inputs.push(this);
    }
  }
  class AudioContext {
    audioWorklet = module && { addModule: () => module };
    sampleRate = 48000;
    state = 'running';
    currentTime = 1;
    destination = {};
    async close() { this.state = 'closed'; }
    createMediaStreamSource() { return new Node(); }
    createScriptProcessor() {
      const node = new Node();
      inputs.push(node);
      return node;
    }
    createBuffer(channels, count, rate) {
      const data = new Float32Array(count);
      return { channels, duration: count / rate, getChannelData: () => data };
    }
    createBufferSource() {
      const source = Object.assign(new Node(), {
        start(at) { this.at = at; playback.push(this); },
        stop() { this.stopped = true; },
      });
      return source;
    }
  }
  const env = { AudioContext, AudioWorkletNode, navigator: { mediaDevices: { getUserMedia } } };
  const voice = new TeamChannel(net, 'round', 'p1', state => states.push(state), env);
  voice.setPeers(['p2', 'p3']);
  t.after(() => voice.destroy());
  return { net, voice, sent, playback, inputs, states, state: () => states.at(-1),
    receive: fields => net._onMessage(JSON.stringify({ ...packet, ...fields })) };
}

for (const reason of ['release', 'reconnect', 'leave', 'destroy']) {
  test(`late microphone permission after ${reason} stops the track without ever starting capture`, async t => {
    const permission = Promise.withResolvers();
    const stream = microphone();
    const { voice, net, inputs, sent, states } = setup(t, { getUserMedia: () => permission.promise });
    const opening = voice.start('talk');
    assert.equal(states.at(-1).mic, 'waiting');
    if (reason === 'release') voice.release('talk');
    if (reason === 'reconnect') { net._setStatus('reconnecting'); net._setStatus('online'); }
    if (reason === 'leave') voice.toggle();
    if (reason === 'destroy') voice.destroy();
    permission.resolve(stream);
    await opening;
    assert.equal(stream.track.readyState, 'ended');
    assert.equal(inputs.length, 0);
    assert.ok(!states.some(state => state.mic === 'on'));
    assert.ok(!sent.some(msg => msg.t === 'voice.frame'));
  });
}

test('while a script processor is live only the matching release ends capture and no backlog is sent', async t => {
  const stream = microphone();
  let prompts = 0;
  const { voice, net, sent, inputs, state } = setup(t, { getUserMedia: async () => { prompts++; return stream; } });
  assert.deepEqual(sent, [listen]);
  assert.equal(prompts, 0);
  await voice.start('talk');
  await voice.start('talk');
  voice.release('other');
  assert.equal(prompts, 1);
  assert.equal(state().mic, 'on');
  const capture = inputs[0].onaudioprocess;
  const frame = { inputBuffer: { getChannelData: () => new Float32Array(2400) } };
  net.ws.bufferedAmount = VOICE_BUFFER_BYTES + 1;
  capture(frame);
  assert.equal(sent.length, 1);
  net.ws.bufferedAmount = 0;
  capture(frame);
  assert.deepEqual(sent[1], { t: packet.t, audio: packet.audio, matchId: packet.matchId });
  net._setStatus('reconnecting');
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(inputs[0].to, null);
  net._setStatus('online');
  capture(frame);
  assert.equal(state().mic, 'off');
  assert.equal(prompts, 1);
  assert.deepEqual(sent.slice(2), [listen]);
  assert.equal(net._pending.size, 0);
  voice.toggle();
  net._setStatus('reconnecting');
  net._setStatus('online');
  assert.deepEqual(sent.slice(3), [{ ...listen, enabled: false }]);
});

test('release during worklet setup invalidates that press and stray worklet frames are discarded', async t => {
  const loading = Promise.withResolvers();
  const first = microphone(), second = microphone();
  const streams = [first, second];
  const { voice, sent, inputs, state } = setup(t, { module: loading.promise, getUserMedia: async () => streams.shift() });
  const opening = voice.start(1);
  await Promise.resolve();
  voice.release(1);
  assert.equal(first.track.readyState, 'ended');
  const next = voice.start(2);
  loading.resolve();
  await Promise.all([opening, next]);
  assert.equal(inputs.length, 1);
  const port = inputs[0].port;
  const post = port.onmessage;
  post({ data: new Uint8Array(VOICE_SAMPLES) });
  assert.ok(isVoiceAudio(sent[1].audio));
  second.track.onended();
  assert.equal(state().mic, 'off');
  assert.equal(state().error, 'unavailable');
  assert.equal(port.closed, true);
  post({ data: new Uint8Array(VOICE_SAMPLES) });
  assert.equal(sent.length, 2);
});

test('denied permission leaves listening intact and does not request the microphone on reconnect', async t => {
  let attempts = 0;
  const { voice, state, net } = setup(t, { getUserMedia: async () => {
    attempts++;
    throw new DOMException('denied', 'NotAllowedError');
  } });
  await voice.start('talk');
  assert.equal(state().error, 'denied');
  assert.equal(state().mic, 'off');
  assert.equal(state().active, true);
  net._setStatus('reconnecting');
  net.playerId = 'replacement';
  net._setStatus('online');
  assert.equal(state().active, false);
  await voice.start('talk');
  assert.equal(attempts, 1);
});

test('only current, unmuted teammates play, with independent queues and no wildcard audio events', t => {
  const { net, voice, playback, receive, state } = setup(t);
  const all = [];
  net.on('*', msg => all.push(msg.t));
  receive({ from: 'p1' });
  receive({ from: 'enemy' });
  receive({ matchId: 'previous' });
  receive({ audio: 'short' });
  receive({ audio: '!'.repeat(packet.audio.length) });
  assert.equal(playback.length, 0);
  for (let i = 0; i < 20; i++) receive();
  assert.ok(playback.length > 1 && playback.length < 20);
  assert.ok(playback.at(-1).at <= voice.ctx.currentTime + 0.2);
  receive({ from: 'p3' });
  const other = playback.at(-1);
  assert.equal(other.at, playback[0].at);
  assert.deepEqual(state().speaking, ['p2', 'p3']);
  voice.mute('p2');
  assert.ok(playback.slice(0, -1).every(node => node.stopped && !node.to));
  assert.deepEqual(state().speaking, ['p3']);
  receive();
  assert.equal(playback.at(-1), other);
  voice.setPeers(['p2']);
  assert.ok(other.stopped);
  receive({ from: 'p3' });
  assert.deepEqual(state().speaking, []);
  voice.mute('p2');
  receive();
  assert.deepEqual(state().speaking, ['p2']);
  voice.destroy();
  assert.ok(playback.at(-1).stopped);
  const count = playback.length;
  receive();
  assert.equal(playback.length, count);
  net._onMessage(JSON.stringify({ t: 'ok' }));
  assert.deepEqual(all, ['ok']);
});
