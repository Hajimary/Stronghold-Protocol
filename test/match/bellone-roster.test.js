import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { MetaRegistry, makeCtx } from '../../server/match/effectsMeta.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { editInventory, inspectInventory } from '../../server/match/adminInventory.js';
import { itemTarget } from '../../server/match/bot.js';
import { commandTargets } from '../../server/match/bandCommands.js';
import { ADVISOR, ADVISOR_ELITE, BELLONE, YOUNG, YOUNG_ELITE } from '../../shared/bellone.js';
import { readyOverflowPrompt, stashWarning } from '../../public/js/ui/gameLogic/shop.js';
import { give, giveItem, legalTileFor, makeMatch } from './harness.js';

const originals = ['chess_char_3_14_a', 'chess_char_5_13_a'];
const special = [YOUNG, ADVISOR, YOUNG_ELITE, ADVISOR_ELITE];

function setup(t, version) {
  // Seed 4 keeps both original operators in the common pool. The second seat takes a different strategy.
  const data = getVersionData(version);
  const registry = registerBuiltins(new MetaRegistry(), data);
  const h = makeMatch({ data, registry, mode: 'coop', humans: 2, seed: 4, fake: true })
    .start().toPrep(1, { band: BELLONE });
  const m = h.m;
  t.after(() => { m.dispose(); assert.equal(m.errorCount, 0); });
  const ps = m.order.find(p => p.bandId === BELLONE);
  const other = m.order.find(p => p !== ps);
  assert.ok(ps && other && other.bandId !== BELLONE);
  assert.ok(originals.every(id => m.pool.has(id)));
  const ctx = makeCtx(m, ps, { kind: 'item', key: 'test' }, 'onEquip');
  return { h, m, ps, other, ctx };
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' Bellone: only the owner loses both originals, including fixed gifts and random draws', t => {
    const { h, m, ps, other, ctx } = setup(t, version);
    assert.equal(m._testStrategy(ps, 'band_fund', true).error, 'BAD_TARGET');
    assert.equal(m._testStrategy(other, BELLONE, true).error, 'BAD_TARGET');
    assert.equal(m._testStrategy(other, 'band_fund', false).ok, true);
    assert.equal(ps.bandId, BELLONE);
    const stock = m.pool.entries;
    const blocked = [...special, ...originals, ...originals.map(id => m.gd.goldenIdOf(id))];
    assert.equal(inspectInventory(ps).chess.some(c => blocked.includes(c.id)), false);
    for (const id of blocked) {
      assert.equal(ps.acquireChess(id), null);
      assert.equal(ctx.grantChess(id, { requirePool: false }), null);
      assert.equal(ctx.setShopSlot(0, { kind: 'chess', id }), false);
      assert.equal(m._offerAvailable(ps, { effect: { chess: id } }), false);
      assert.equal(editInventory(ps, { kind: 'giveChess', id }, true).error, 'BAD_TARGET');
    }
    for (const id of special) {
      assert.equal(other.acquireChess(id), null);
      assert.equal(other.grantBellone(id), null);
      assert.equal(m.pool.has(id), false);
    }
    assert.equal(ps.pushRewardOffer('gift', { ids: blocked }), null);
    ps.shop.level = 6;
    m.pool.entries = new Map(originals.map(id => [id, stock.get(id)]));
    try {
      assert.equal(ps._rollChessSlot(), null);
      assert.equal(ps.pushRewardOffer('merge'), null);
      assert.equal(ctx.rollChess({ ignoreCounts: true }), null);
      assert.equal(ctx.rollPool('pool_chess_shop_3_reward'), null);
      assert.ok(originals.includes(m.pool.roll(m.rngShop, { player: other })));
    } finally {
      m.pool.entries = stock;
    }
    // An already displayed slot cannot bypass the grant check or charge the buyer.
    const funds = ps.funds;
    ps.shop.slots[0] = { kind: 'chess', id: originals[0], basePrice: 1, frozen: true };
    assert.equal(ps.buy(0).error, 'BAD_TARGET');
    assert.equal(ps.funds, funds);
    assert.equal(ps.shop.slots[0].sold, undefined);
    ps.rollShop({ keepFrozen: true });
    assert.ok(ps.shop.slots.every(s => !s || !blocked.includes(s.id)));
    for (const id of originals) assert.equal(other.acquireChess(id)?.id, id);
    const carrier = other.allChess().find(p => p.id === originals[0]);
    const beacon = giveItem(m, other, 'chess_item_5_02_e_a', 'temp');
    assert.equal(other.equip(beacon.uid, carrier.uid).ok, true);
    assert.equal(other.effects.some(e => e.key === 'effect:builtin_gift'), false, 'no endless retry on an ineligible receiver');
    h.invariants();
  });

  test(version + ' Bellone: hunt is the only promotion, retaining both UIDs, six slots and facing', t => {
    const { h, m, ps, ctx } = setup(t, version);
    assert.deepEqual(ps.allChess().map(p => p.id), [YOUNG]);
    h.toPrep(3);
    const young = ps.allChess().find(p => p.id === YOUNG);
    const advisor = ps.allChess().find(p => p.id === ADVISOR);
    const [row, col] = legalTileFor(m, ps, YOUNG);
    assert.equal(ps.move(young.uid, { area: 'board', row, col }, 'DOWN').ok, true);
    const items = Object.values(m.gd.raw.items).filter(i => i.itemType === 'EQUIP' && !i.isGolden && !i.canFuse
      && !i.canGiveBond && !String(i.kind).startsWith('consume_on_equip')).slice(0, 12);
    const identities = new Map();
    for (const p of [young, advisor]) {
      assert.equal(ps.gd.tierOf(p.id), 6);
      assert.equal(ps.loadoutFor(ps.gd.chess(p.id)).skillIndex, 2);
      assert.equal(ps.gd.equipSlots(p.id), 6);
      assert.equal(ps.grantBellone(p.id), null);
      assert.equal(ps.sell(p.uid).error, 'BAD_TARGET');
      assert.equal(ps.promote(p), false);
      assert.equal(ctx.destroyPiece(p.uid), false);
      assert.equal(ps.transformChess(p, [...m.pool.entries.keys()][0]), null);
      for (const key of ['skill_copy_char_with_equip', 'skill_upgrade_char', 'skill_transform_char_up_tier', 'skill_sell_char_bond_layer']) {
        assert.ok(!commandTargets(ps, { targetType: 'COMMON_CHESS', buffs: [{ key }] }).some(x => x.uid === p.uid));
      }
      for (const kind of ['remove', 'replace', 'promote']) {
        const op = { kind, uid: p.uid, id: p.id, ...(kind === 'replace' ? { newId: [...m.pool.entries.keys()][0] } : {}) };
        assert.equal(editInventory(ps, op, true).error, 'BAD_TARGET');
      }
      for (const it of items.splice(0, 6)) assert.equal(ps.equip(giveItem(m, ps, it.id, 'temp').uid, p.uid).ok, true);
      assert.equal(p.items.length, 6);
      identities.set(p.uid, p.items.map(i => i.uid));
      // Both kinds of projection and the gift beacon must fail before replacing or consuming any equipment.
      for (const id of ['chess_item_5_04_e_a', 'chess_item_5_04_e_b', 'chess_item_5_02_e_a']) {
        const it = giveItem(m, ps, id, 'temp');
        assert.equal(itemTarget(m, ps, it), null);
        assert.equal(ps.equip(it.uid, p.uid, p.items[0].uid).error, 'BAD_TARGET');
        assert.equal(ps.find(it.uid).piece, it);
        assert.equal(ps.destroy(it.uid).ok, true);
      }
    }
    assert.equal(ps.promoteBellone(), false);
    ps.belloneHunted = true;
    assert.equal(ps.promoteBellone(), true);
    assert.equal(ps.promoteBellone(), false);
    assert.equal(young.id, YOUNG_ELITE);
    assert.equal(advisor.id, ADVISOR_ELITE);
    assert.equal(ps.find(young.uid).key, row + ',' + col);
    assert.equal(young.dir, 'DOWN');
    for (const [uid, worn] of identities) {
      const piece = ps.find(uid).piece;
      assert.deepEqual(piece.items.map(i => i.uid), worn);
      assert.equal(ps.loadoutFor(ps.gd.chess(piece.id)).skillIndex, 2);
      assert.equal(ps.grantBellone(ps.gd.baseIdOf(piece.id)), null);
      assert.equal(editInventory(ps, { kind: 'demote', uid, id: piece.id }, true).error, 'BAD_TARGET');
    }
    h.invariants();
  });

  test(version + ' Bellone: R3 overflowing advisor survives prep, promotes in stash and returns when a slot opens', t => {
    const { h, m, ps } = setup(t, version);
    const filler = [...m.pool.entries.keys()].filter(id => !originals.includes(id));
    while (ps.hand.includes(null)) give(m, ps, filler.shift());
    h.toPrep(3);
    const advisor = ps.tempPieces().find(p => p.id === ADVISOR);
    assert.ok(advisor);
    assert.equal(ps.grantBellone(ADVISOR), null);
    const priv = ps.privateView();
    assert.equal(priv.protectedStashCount, 1);
    assert.equal(readyOverflowPrompt(priv, { config: ps.gd.config }), null);
    assert.ok(stashWarning(priv));
    const lost = ps.acquireChess(filler.shift());
    assert.ok(readyOverflowPrompt(ps.privateView(), { config: ps.gd.config }));
    h.toPrep(4);
    assert.equal(ps.find(lost.uid), null);
    assert.equal(ps.find(advisor.uid).area, 'temp');
    ps.belloneHunted = true;
    ps.promoteBellone();
    assert.equal(ps.sell(ps.hand.find(p => p.id !== YOUNG_ELITE).uid).ok, true);
    assert.equal(ps.find(advisor.uid).area, 'hand');
    assert.equal(advisor.id, ADVISOR_ELITE);
    h.invariants();
  });
}
