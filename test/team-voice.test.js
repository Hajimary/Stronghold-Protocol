import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Network, SessionRegistry } from '../server/net.js';
import { relayTeamVoice, syncTeamVoice } from '../server/teamVoice.js';
import { validateC2S } from '../shared/protocol.js';
import { VOICE_BUFFER_BYTES, VOICE_RATE, VOICE_SAMPLES } from '../shared/teamVoice.js';
import { ERR } from '../shared/constants.js';

const matchId = 'crisis-VOICE-1';
const audio = Buffer.alloc(VOICE_SAMPLES, 255).toString('base64');
const listen = { t: 'voice.listen', matchId, enabled: true };
const frame = { t: 'voice.frame', matchId, audio };

test('voice schema requires one whole mono packet and a current match identifier', () => {
  assert.equal(VOICE_SAMPLES / VOICE_RATE, 0.05);
  assert.equal(audio.length, 800);
  for (const msg of [listen, frame]) {
    assert.equal(validateC2S(msg), null);
    assert.ok(validateC2S({ ...msg, matchId: '' }));
  }
  assert.ok(validateC2S({ ...listen, enabled: 'false' }));
  for (const bad of [audio.slice(1), audio + 'A', ' '.repeat(800), audio.slice(1) + '=', audio.slice(1) + '\n', 5]) {
    assert.ok(validateC2S({ ...frame, audio: bad }));
  }
});

test('a full audio bucket neither consumes gameplay tokens nor generates rid-less error toasts', t => {
  const received = [], replies = [];
  let clock = 0;
  const net = new Network({
    registry: new SessionRegistry(), now: () => clock, options: { rateBurst: 2 },
    handler: { onMessage: (_, msg) => { received.push(msg.t); } },
  });
  const ws = Object.assign(new EventEmitter(), {
    readyState: 1, bufferedAmount: 0, close() {}, send(text) { replies.push(JSON.parse(text)); },
  });
  net.handleConnection(ws);
  t.after(() => { ws.emit('close'); net.close(); });
  const send = msg => ws.emit('message', Buffer.from(JSON.stringify(msg)), false);
  send({ t: 'hello', name: 'Guard' });
  for (let i = 0; i < 80; i++) send(frame);
  send({ t: 'g.ready', ready: true, rid: 1 });
  assert.deepEqual(received, [...Array(5).fill('voice.frame'), 'g.ready']);
  assert.deepEqual(replies.map(m => m.t), ['welcome', 'ok']);
  clock += 50;
  send(frame);
  send(frame);
  assert.equal(received.length, 7);
  send({ ...frame, padding: 'a'.repeat(2048), rid: 2 });
  assert.equal(replies.at(-1).code, ERR.BAD_MSG);
  assert.equal(received.length, 7, 'padded frames cannot bypass the audio rate limit');
});

test('team audio skips slow peers, bots, admin observers, expired matches and other modes', () => {
  const match = {};
  const ctx = { live: true, match };
  const members = Array.from({ length: 4 }, (_, i) => ({
    playerId: 'p' + i, connected: true, roomCode: 'VOICE',
    ws: { readyState: 1, bufferedAmount: 0, sent: 0, send() { this.sent++; } },
  }));
  const seats = members.map(({ playerId }, seat) => ({ seat, playerId, connected: true }));
  const room = {
    code: 'VOICE', mode: 'coop', difficulty: 'CRISIS', matchCtx: ctx, match,
    seats, seatOf: id => seats.find(s => s.playerId === id),
  };
  const lobby = {
    rooms: new Map([[room.code, room]]), registry: { byId: id => members.find(s => s.playerId === id) },
    adminObservers: { has: session => session === members[3] },
  };
  const subscribe = () => members.forEach(s => relayTeamVoice(lobby, s, listen));
  const speak = () => relayTeamVoice(lobby, members[0], frame);
  const view = { crisis: { id: matchId } };
  syncTeamVoice(ctx, view);
  subscribe();
  syncTeamVoice(ctx, view);
  members[1].ws.bufferedAmount = VOICE_BUFFER_BYTES;
  speak();
  assert.deepEqual(members.map(s => s.ws.sent), [0, 0, 1, 0]);
  members[1].ws.bufferedAmount = 0;
  seats[2].isBot = true;
  speak();
  assert.deepEqual(members.map(s => s.ws.sent), [0, 1, 1, 0]);
  room.difficulty = 'ABYSS';
  speak();
  room.difficulty = 'CRISIS';
  syncTeamVoice(ctx, { ...view, phase: 'RESULT' });
  speak();
  syncTeamVoice(ctx, view);
  speak();
  subscribe();
  ctx.ended = true;
  speak();
  assert.deepEqual(members.map(s => s.ws.sent), [0, 1, 1, 0]);
});
