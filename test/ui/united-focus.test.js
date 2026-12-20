import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraLayers, layerCamera, standFocus } from '../../public/js/battle/observe.js';
import { screenStrip } from '../../public/js/ui/watchBonds.js';

const pub = { players: ['defender', 'partner', 'other'].map(playerId => ({ playerId, name: playerId, bonds: [] })) };
for (const kind of ['boss', 'hidden']) {
  test(`团结一心 ${kind} — owner, partner, other pair and spectators see the defending half just once`, () => {
    const field = { fieldId: 'f', kind, battleId: 'b', focusPlayerId: 'defender',
      players: ['defender', 'partner'], sides: { defender: 'R', partner: 'L' }, rect: {} };
    for (const myId of ['defender', 'partner', 'other', 'spectator', 'admin']) {
      const focus = standFocus(field, null);
      assert.deepEqual(layerCamera(field, focus.side), { rect: {}, side: 'R', half: true });
      const layers = cameraLayers(field, pub, myId);
      const strip = screenStrip({ pub, myId, combat: true, battleFieldId: 'f', field, layers,
        layer: focus.side, who: focus, watching: 'f', watchingOther: myId !== 'defender' });
      assert.equal(strip.ownerId, 'defender');
      for (const manual of ['L', 'ALL', 'R']) {
        const next = standFocus({ ...field, units: [] }, focus);
        assert.equal(next?.side ?? manual, manual);
        assert.equal(standFocus({ ...field, focusPlayerId: null }, focus), null);
      }
      assert.equal(standFocus({ ...field, battleId: 'replay' }, focus).side, 'R');
    }
  });
}
test('single player, invalid focus, and ordinary fields', () => {
  const field = { fieldId: 'a', kind: 'boss', players: ['p'], focusPlayerId: 'p' };
  assert.equal(standFocus(field, null).side, 'L');
  assert.equal(standFocus({ ...field, focusPlayerId: 'absent' }, null), null);
  assert.equal(standFocus({ ...field, kind: 'normal' }, null), null);
  assert.equal(standFocus(null, null), null);
});
