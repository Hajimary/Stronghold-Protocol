// One short-lived channel per defender and match. Only listen state persists through a reconnect.
// Audio and microphone permission never enter the match store or the request/retry queue.
import { VOICE_RATE, VOICE_SAMPLES, VOICE_BUFFER_BYTES, isVoiceAudio } from '../../../shared/teamVoice.js';
import { frameEncoder, decodeVoice } from './codec.js';

function stopTracks(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export class TeamChannel {
  constructor(net, matchId, me, onChange, env = globalThis) {
    this.net = net;
    this.matchId = matchId;
    this.me = me;
    this.onChange = onChange;
    this.env = env;
    this.peers = new Set();
    this.muted = new Set();
    this.playing = new Map();
    this.active = false;
    this.enabled = true;
    this.off = [net.on('voice.frame', msg => this.receive(msg)), net.on('status', () => this.sync())];
    this.sync();
  }

  update(error = '') {
    this.onChange({
      enabled: this.enabled, active: this.active,
      locked: this.active && this.ctx?.state !== 'running',
      mic: !this.press ? 'off' : this.press.node ? 'on' : 'waiting',
      speaking: [...this.playing.keys()], muted: new Set(this.muted), error,
    });
  }

  setPeers(ids) {
    this.peers = new Set(ids);
    for (const id of this.playing.keys()) if (!this.peers.has(id)) this.clear(id);
  }

  // Called on a gesture as well as on join. Browsers may suspend playback until a gesture.
  unlock() {
    if (!this.active) return;
    if (this.ctx?.state !== 'running') this.ctx?.resume().catch(() => {});
  }

  sync() {
    const online = this.net.status === 'online' && this.net.playerId === this.me;
    const want = online && this.enabled;
    if (this.active === want) return;
    if (want) {
      try {
        const Audio = this.env.AudioContext || this.env.webkitAudioContext;
        this.ctx = new Audio({ latencyHint: 'interactive' });
        this.ctx.onstatechange = () => this.update();
      } catch {
        this.enabled = false;
        this.update('unsupported');
        return;
      }
      this.active = this.net.send('voice.listen', { matchId: this.matchId, enabled: true });
      if (this.active) {
        this.unlock();
        this.update();
        return;
      }
    } else if (online) {
      this.net.send('voice.listen', { matchId: this.matchId, enabled: false });
    }
    this.active = false;
    this.release();
    for (const id of this.playing.keys()) this.clear(id);
    if (this.ctx) {
      this.ctx.onstatechange = null;
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.worklet = null;
    }
    this.update();
  }

  toggle() {
    this.enabled = !this.enabled;
    this.sync();
    if (this.net.status !== 'online') this.update();
  }

  destroy() {
    this.onChange = () => {};
    this.off.forEach(off => off());
    this.enabled = false;
    this.sync();
  }

  async start(key) {
    if (this.press || !this.active) return;
    const devices = this.env.navigator?.mediaDevices;
    if (!devices?.getUserMedia) return this.update('unsupported');
    this.unlock();
    const ctx = this.ctx;
    const press = this.press = { key };
    this.update();
    try {
      const stream = await devices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
      });
      // A permission prompt may return long after keyup, leave, reconnect, or even another press.
      if (this.press !== press) return stopTracks(stream);
      press.stream = stream;
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState === 'ended') throw new Error('No live microphone');
      track.onended = () => { if (this.press === press) this.release(key, 'unavailable'); };
      const send = bytes => {
        if (this.press !== press || !this.active || this.net.ws?.bufferedAmount >= VOICE_BUFFER_BYTES) return;
        this.net.send('voice.frame', { matchId: this.matchId, audio: btoa(String.fromCharCode(...bytes)) });
      };
      if (ctx.audioWorklet && this.env.AudioWorkletNode) {
        this.worklet ??= ctx.audioWorklet.addModule(new URL('./capture.js', import.meta.url)).then(() => true, () => false);
        if (await this.worklet) {
          if (this.press !== press) return;
          press.node = new this.env.AudioWorkletNode(ctx, 'team-microphone', { channelCount: 1, channelCountMode: 'explicit' });
          press.node.port.onmessage = e => send(e.data);
          press.node.onprocessorerror = () => { if (this.press === press) this.release(key, 'unavailable'); };
        }
      }
      if (this.press !== press) return;
      if (!press.node) {
        // Older WebKit builds lack audio worklets. The callback also leaves the output silent.
        const encode = frameEncoder(ctx.sampleRate, send);
        press.node = ctx.createScriptProcessor(1024, 1, 1);
        press.node.onaudioprocess = e => encode(e.inputBuffer.getChannelData(0));
      }
      press.source = ctx.createMediaStreamSource(stream);
      press.source.connect(press.node);
      press.node.connect(ctx.destination);
      this.update();
    } catch (err) {
      if (this.press === press) this.release(key, err?.name === 'NotAllowedError' ? 'denied' : 'unavailable');
    }
  }

  release(key, error = '') {
    const p = this.press;
    if (!p || (key !== undefined && key !== p.key)) return;
    this.press = null;
    stopTracks(p.stream);
    p.source?.disconnect();
    if (p.node) {
      if (p.node.port) p.node.port.close();
      else p.node.onaudioprocess = null;
      p.node.disconnect();
    }
    this.update(error);
  }

  mute(id) {
    if (this.muted.has(id)) this.muted.delete(id);
    else { this.muted.add(id); this.clear(id); }
    this.update();
  }

  clear(id) {
    const peer = this.playing.get(id);
    if (!peer) return;
    this.playing.delete(id);
    clearTimeout(peer.timer);
    for (const source of peer.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.update();
  }

  receive({ from, matchId, audio }) {
    const ctx = this.ctx;
    if (!this.active || matchId !== this.matchId || from === this.me || !this.peers.has(from)
      || this.muted.has(from) || ctx?.state !== 'running' || !isVoiceAudio(audio)) return;
    const now = ctx.currentTime;
    const peer = this.playing.get(from) ?? { next: 0, sources: new Set() };
    // Give each speaker an independent playout clock. Drop bursts instead of replaying a delayed conversation.
    if (peer.next > now + 0.2) return;
    const buffer = ctx.createBuffer(1, VOICE_SAMPLES, VOICE_RATE);
    decodeVoice(atob(audio), buffer.getChannelData(0));
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => { peer.sources.delete(source); source.disconnect(); };
    const when = peer.next > now ? peer.next : now + 0.075;
    source.start(when);
    peer.next = when + buffer.duration;
    peer.sources.add(source);
    clearTimeout(peer.timer);
    peer.timer = setTimeout(() => this.clear(from), 400);
    if (!this.playing.has(from)) {
      this.playing.set(from, peer);
      this.update();
    }
  }
}
