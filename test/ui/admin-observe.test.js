import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, isSpectating, selectRoute } from '../../public/js/store.js';
import { canSendSettings, installLoadoutSync } from '../../public/js/ui/loadoutSync.js';
import { buildQuitRecord } from '../../public/js/ui/stats.js';

for (const mode of ['solo', 'coop']) {
  test(`private ${mode} view uses the spectator UI without a public seat or quit record`, () => {
    const players = [{ playerId: 'host' }];
    const spectators = mode === 'solo' ? undefined : [{ playerId: 'a' }, { playerId: 'b' }];
    const room = { code: 'ABCD', mode, seats: players, spectators, inMatch: true, adminObserverId: 'admin' };
    const state = {
      room, session: { entered: true }, me: { playerId: 'admin' },
      match: { public: { players, round: 3, phase: 'PREP' } },
    };
    assert.equal(selectRoute(state), 'game');
    assert.equal(isSpectating(room, 'admin'), true);
    assert.equal(isSpectating(room, 'host'), false);
    assert.equal(isSpectating(room, 'a'), mode === 'coop');
    assert.equal(isSpectating({ ...room, adminObserverId: undefined }, 'admin'), false);
    assert.equal(buildQuitRecord(state, { live: { active: true } }), null);
    assert.equal(selectRoute({ ...state, room: null, match: {} }), 'lobby');
  });
}

test('private observation stops pending lobby settings and suppresses edits until the next normal room', async () => {
  const sent = [];
  const net = { status: 'online', on: () => () => {}, request: async (type) => { sent.push(type); } };
  const app = createStore({ room: null });
  const content = createStore({ status: 'idle', cs: null });
  const target = createStore({ entries: {}, ops: {}, sync: 'idle' });
  const sync = installLoadoutSync({ net, app, target, content });
  try {
    const lobbySend = sync.flush();
    app.set({ room: { code: 'ABCD', inMatch: true, adminObserverId: 'admin' } });
    await lobbySend;
    assert.equal(canSendSettings({ store: app, content }), false);
    await sync.flush();
    assert.deepEqual(sent, []);
    app.set({ room: null });
    app.set({ room: { code: 'EFGH' } });
    await Promise.resolve();
    assert.deepEqual(sent, ['room.loadout']);
  } finally { sync.dispose(); }
});
