import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOND_LAYER_CAP, PHASE } from '../shared/constants.js';
import { Match } from '../server/match/Match.js';
import { collectViolations } from '../server/match/invariants.js';
import { editInventory, inspectInventory } from '../server/match/adminInventory.js';

// Small records, real Match, PlayerState, merge logic, shared stock and the engine invariant checker.
function fixture(t, rules = {}) {
  const data = {
    config: {
      version: { family: 'regulation', rules },
      modes: { demo: { type: 'SINGLE', inactiveBondIds: ['off'] } },
      economy: { itemPoolCopiesOverrides: { sword_a: 1 }, poolCopiesOverrides: { pilot_a: 2 } },
    },
    bonds: {
      team: { name: 'Team', activeCount: 2 }, off: { name: 'Off' }, fixed: { name: 'Fixed', noStack: true },
    },
    chess: {
      pilot_a: { chessId: 'pilot_a', name: 'Pilot', tier: 1, visible: true, bonds: ['team'], goldenId: 'pilot_b', tokens: ['drone'] },
      pilot_b: { chessId: 'pilot_b', name: 'Pilot+', tier: 1, isGolden: true, bonds: ['team'], baseId: 'pilot_a', tokens: ['drone'] },
      medic_a: { chessId: 'medic_a', name: 'Medic', tier: 2, visible: true, bonds: ['team'] },
      empty_a: { chessId: 'empty_a', name: 'DIY', tier: 1, isDiy: true },
    },
    tokens: {
      drone: { kind: 'summon', placeable: true, variants: {
        pilot_a: { sources: ['talent'], stats: { deployLimit: 1 } },
        pilot_b: { sources: ['talent'], stats: { deployLimit: 2 } },
      } },
    },
    items: {
      sword_a: { id: 'sword_a', name: 'Sword', tier: 1, itemType: 'EQUIP', mergeable: true, goldenId: 'sword_b' },
      sword_b: { id: 'sword_b', name: 'Sword+', tier: 1, itemType: 'EQUIP', isGolden: true },
      coat: { id: 'coat', name: 'Coat', tier: 1, itemType: 'EQUIP' },
      art: { id: 'art', name: 'Art', itemType: 'MAGIC', hideInShop: true },
    },
  };
  const m = new Match({ mode: 'solo', modeId: 'demo', data, seats: [{ playerId: 'p', name: 'Player', seat: 0 }],
    send() {}, broadcast() {}, onEnd() {} });
  t.after(() => m.dispose());
  m.phase = PHASE.PREP;
  const ps = m.players.get('p');
  function apply(op, error) {
    const before = inspectInventory(ps);
    const expected = error ? { error } : { ok: true };
    assert.deepEqual(editInventory(ps, op, false), expected);
    assert.deepEqual(inspectInventory(ps), before);
    assert.deepEqual(editInventory(ps, op, true), expected);
    if (error) assert.deepEqual(inspectInventory(ps), before);
    assert.deepEqual(collectViolations(m), []);
    assert.equal(m.errorCount, 0);
  }
  return { ps, m, apply };
}

test('inventory edits validate the whole operation and change only the persistent layer count', t => {
  const { ps, apply } = fixture(t);
  const op = { kind: 'bond', id: 'team' };
  ps.bondCountBonus.team = 2;
  ps.recompute();
  apply({ ...op, layers: BOND_LAYER_CAP });
  assert.equal(ps.bonds.team.layers, BOND_LAYER_CAP);
  apply({ ...op, layers: 4 });
  assert.equal(ps.bonds.team.layers, 4);
  assert.equal(ps.bonds.team.active, true);
  assert.equal(ps.bondCountBonus.team, 2);
  apply({ kind: 'bond', id: 'fixed', layers: 1 }, 'BAD_TARGET');
  apply({ kind: 'bond', id: 'off', layers: 1 }, 'BAD_TARGET');
  for (const bad of [null, [], op, { ...op, layers: 1, bonus: 2 }, { ...op, layers: -1 }, { ...op, layers: BOND_LAYER_CAP + 1 },
    { ...op, layers: '1' }, { ...op, layers: 1.1 }, { ...op, bonus: 5, extra: true },
    { ...op, kind: 'toString' }, { ...op, id: '__proto__', bonus: 1 }]) apply(bad, 'INVALID_EDIT');
  const view = inspectInventory(ps);
  assert.equal(view.bonds.find(x => x.id === 'off').disabled, true);
  assert.equal(view.bonds.find(x => x.id === 'fixed').stackable, false);
  assert.equal(view.chess.some(x => x.id === 'empty_a'), false);
  assert.ok(view.items.some(x => x.name === 'Art'));
  view.bonds.find(x => x.id === 'team').layers = 99;
  assert.equal(ps.layers.team, 4);
});

test('live edits leave the phase and ordinary player gates intact, preserving a deployed slot and facing', t => {
  const { ps, m, apply } = fixture(t);
  apply({ kind: 'giveChess', id: 'medic_a' });
  const medic = ps.allChess()[0];
  assert.equal(ps.move(medic.uid, { area: 'board', row: 9, col: 2 }, 'LEFT').ok, true);
  m.phase = PHASE.COMBAT;
  m.fields = [{ fieldId: 'n:p', live: true }];
  ps.ready = true;
  apply({ kind: 'giveItem', id: 'coat' });
  const coat = ps.itemCards()[0];
  assert.equal(ps.equip(coat.uid, medic.uid).error, 'WRONG_PHASE');
  apply({ kind: 'equip', id: coat.id, uid: coat.uid, targetUid: medic.uid, targetId: medic.id });
  assert.equal(ps.find(coat.uid).holder, medic);
  apply({ kind: 'replace', uid: medic.uid, id: medic.id, newId: 'pilot_a' });
  const pilot = ps.board.get('9,2');
  assert.equal(pilot.id, 'pilot_a');
  assert.equal(pilot.dir, 'LEFT');
  assert.equal(ps._tokenCountOf(pilot.uid, 'drone'), 1);
  assert.equal(ps.find(coat.uid).area, 'hand');
  apply({ kind: 'equip', id: coat.id, uid: coat.uid, targetUid: pilot.uid, targetId: pilot.id });
  apply({ kind: 'promote', uid: pilot.uid, id: 'pilot_a' });
  assert.equal(ps.find(coat.uid).holder, pilot);
  apply({ kind: 'demote', uid: pilot.uid, id: 'pilot_b' });
  assert.equal(ps.find(coat.uid).holder, pilot);
  apply({ kind: 'unequip', uid: coat.uid, id: coat.id });
  apply({ kind: 'remove', uid: pilot.uid, id: pilot.id });
  assert.equal(ps._tokenCountOf(pilot.uid, 'drone'), 0);
  assert.equal(m.phase, PHASE.COMBAT);
  assert.equal(ps.ready, true);
  assert.equal(ps.equip(coat.uid, medic.uid).error, 'WRONG_PHASE');
});

test('in-place rank changes track shared stock, summon limits and stale selections', t => {
  const { ps, m, apply } = fixture(t);
  apply({ kind: 'giveChess', id: 'pilot_a' });
  const { uid } = ps.allChess()[0];
  assert.equal(ps.move(uid, { area: 'board', row: 9, col: 2 }, 'RIGHT').ok, true);
  assert.equal(ps._tokenCountOf(uid, 'drone'), 1);
  assert.equal(inspectInventory(ps).pieces[0].position, '9,2');
  apply({ kind: 'promote', uid, id: 'pilot_a' });
  assert.equal(ps._tokenCountOf(uid, 'drone'), 2);
  assert.equal(m.pool.entries.get('pilot_a').left, -1);
  apply({ kind: 'remove', uid, id: 'pilot_a' }, 'STALE_PIECE');
  apply({ kind: 'demote', uid, id: 'pilot_b' });
  assert.equal(ps._tokenCountOf(uid, 'drone'), 1);
  assert.equal(m.pool.left('pilot_a'), 1);
  apply({ kind: 'remove', uid, id: 'pilot_a' });
  assert.equal(ps._tokenCountOf(uid, 'drone'), 0);
  assert.equal(m.pool.left('pilot_a'), 2);
  assert.equal(ps.funds, 0);
});

test('replacing a carrier validates the new id first and returns the equipment to its own row', t => {
  const { ps, apply } = fixture(t, { equipHand: true });
  apply({ kind: 'giveChess', id: 'pilot_a' });
  apply({ kind: 'giveItem', id: 'coat' });
  const { uid, id } = ps.allChess()[0];
  const coat = ps.itemCards()[0];
  const equip = { kind: 'equip', id: coat.id, uid: coat.uid, targetUid: uid, targetId: id };
  apply({ ...equip, targetId: 'medic_a' }, 'STALE_PIECE');
  apply(equip);
  assert.equal(inspectInventory(ps).pieces.find(x => x.uid === coat.uid).holderUid, uid);
  apply({ kind: 'unequip', uid: coat.uid, id: coat.id });
  assert.equal(ps.find(coat.uid).area, 'temp');
  apply(equip);
  for (const newId of ['missing', 'empty_a']) apply({ kind: 'replace', uid, id, newId }, 'BAD_TARGET');
  apply({ kind: 'replace', uid, id, newId: 'medic_a' });
  assert.equal(ps.find(uid), null);
  assert.equal(ps.allChess()[0].id, 'medic_a');
  assert.equal(ps.find(coat.uid).area, 'temp');
});

test('equipment grants preserve merges and stock debt, a full carrier never loses a slot', t => {
  const { ps, m, apply } = fixture(t);
  apply({ kind: 'giveChess', id: 'pilot_a' });
  const targetUid = ps.allChess()[0].uid;
  const wear = (p, error) => apply({ kind: 'equip', uid: p.uid, id: p.id, targetUid, targetId: 'pilot_a' }, error);
  apply({ kind: 'giveItem', id: 'art' });
  assert.equal(inspectInventory(ps).pieces.find(x => x.id === 'art').canEquip, false);
  wear(ps.itemCards()[0], 'BAD_TARGET');
  apply({ kind: 'giveItem', id: 'sword_a' });
  wear(ps.itemCards().find(x => x.id === 'sword_a'));
  apply({ kind: 'giveItem', id: 'sword_a' });
  assert.equal(m.itemPool.debtOf('sword_a'), 1);
  const sword = ps.itemCards().find(x => x.id === 'sword_b');
  wear(sword);
  apply({ kind: 'giveItem', id: 'coat' });
  wear(ps.itemCards().find(x => x.id === 'coat'));
  apply({ kind: 'giveItem', id: 'coat' });
  wear(ps.itemCards().find(x => x.id === 'coat'), 'BAD_TARGET');
  apply({ kind: 'remove', uid: sword.uid, id: sword.id });
  assert.equal(m.itemPool.debtOf('sword_a'), 0);
  apply({ kind: 'remove', uid: targetUid, id: 'pilot_a' });
  assert.equal(ps.itemCards().filter(x => x.id === 'coat').length, 2);
});

test('operator grants merge normally and a demotion cannot silently consume other copies', t => {
  const { ps, apply } = fixture(t);
  for (let i = 0; i < 5; i++) apply({ kind: 'giveChess', id: 'pilot_a' });
  const elite = ps.allChess().find(p => p.id === 'pilot_b');
  assert.equal(ps.stats.merges, 1);
  assert.equal(inspectInventory(ps).pieces.find(x => x.uid === elite.uid).canDemote, false);
  apply({ kind: 'demote', uid: elite.uid, id: elite.id }, 'BAD_TARGET');
});
