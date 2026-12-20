import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNITED } from '../../shared/united.js';
import { getVersionData } from '../../server/data.js';
import { MetaRegistry, makeCtx } from '../../server/match/effectsMeta.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { attachAudit } from '../../server/match/audit.js';
import { editInventory, inspectInventory } from '../../server/match/adminInventory.js';
import { applyCard } from '../../server/match/choices.js';
import { legalTileFor, makeMatch } from './harness.js';

// Both halves keep the full Ursus roster with seed 6; seed 4 draws the faction out.
const LETO = 'chess_char_1_16_a'; // 烈夏
function setup(t, version, seed = 6) {
  const data = getVersionData(version);
  const registry = registerBuiltins(new MetaRegistry(), data);
  const h = makeMatch({ data, registry, mode: 'coop', humans: 2, seed, fake: true });
  const m = h.m;
  const audit = attachAudit(m);
  t.after(() => {
    m.dispose();
    assert.equal(m.errorCount, 0);
    assert.deepEqual(audit.violations, []);
  });
  h.start().toPrep(1, { band: UNITED });
  const ps = m.order.find(p => p.bandId === UNITED);
  const other = m.order.find(p => p.bandId !== UNITED);
  assert.ok(ps && other);
  return { h, m, ps, other, ctx: makeCtx(m, ps, { kind: 'item', key: 'test' }, 'onEquip') };
}

function deploy(m, ps, id) {
  const p = ps.acquireChess(id);
  const [row, col] = legalTileFor(m, ps, id);
  return ps.move(p.uid, { area: 'board', row, col }, 'DOWN');
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' United: shop level 3 and ten operators, with duplicates consuming individual stock', t => {
    const { h, m, ps, other, ctx } = setup(t, version);
    assert.equal(ps.lp, 30);
    assert.equal(ps.privateView().shop.maxLevel, 3);
    assert.equal(ctx.setDeployCapAtLeast(12), 10);
    assert.equal(ps.privateView().deployCap, 10);
    ps.addFunds(90);
    assert.ok(ps.levelUp().ok);
    assert.ok(ps.levelUp().ok);
    const funds = ps.funds;
    assert.equal(ps.levelUp().error, 'MAX_LEVEL');
    assert.equal(ps.funds, funds);
    assert.equal(ps.shop.level, 3);
    assert.equal(ps.privateView().shop.upgradePrice, 0);
    other.addFunds(90);
    for (let i = 0; i < 3; i++) assert.ok(other.levelUp().ok);
    assert.equal(other.shop.level, 4);
    const stock = m.pool.left(LETO);
    for (let i = 0; i < 10; i++) assert.ok(deploy(m, ps, LETO).ok);
    assert.equal(deploy(m, ps, LETO).error, 'BOARD_FULL');
    assert.equal(ps.deployCount, 10);
    assert.equal(ps.completesChessMerge(LETO), false);
    assert.equal(ps.allChess().length, 11);
    assert.equal(ps.offers.length, 0);
    assert.equal(m.pool.left(LETO), stock - 11);
    assert.equal(ps.bandProgressView().lowTier, 11);
    assert.equal(ps.bonds.ursusShip.count, 2);
    assert.equal(other.bonds.ursusShip.count, 0);
    h.invariants();
  });

  test(version + ' United: no promotion by items, tactics, gifts, admin operations or test commands', t => {
    const { h, m, ps, other, ctx } = setup(t, version);
    const base = LETO;
    const elite = ps.gd.goldenIdOf(base);
    const p = ps.acquireChess(base);
    assert.equal(ps.promote(p), false);
    assert.equal(m._testStrategy(ps, 'band_fund', true).error, 'BAD_TARGET');
    assert.equal(m._testStrategy(other, UNITED, true).error, 'BAD_TARGET');
    assert.equal(m._testChess(ps, elite).error, 'BAD_TARGET');
    const view = inspectInventory(ps);
    assert.equal(view.chess.some(c => c.elite), false);
    assert.equal(view.pieces.find(c => c.uid === p.uid).canPromote, false);
    for (const op of [
      { kind: 'giveChess', id: elite }, { kind: 'promote', uid: p.uid, id: base },
      { kind: 'replace', uid: p.uid, id: base, newId: elite },
    ]) assert.equal(editInventory(ps, op, true).error, 'BAD_TARGET');
    const item = 'chess_item_5_04_e_a';
    for (const id of [item, 'chess_item_5_04_e_b']) {
      const it = ps.acquireItem(item);
      assert.equal(it.id, id, 'ordinary equipment still merges');
      assert.equal(inspectInventory(ps).pieces.find(x => x.uid === it.uid).canEquip, false);
      assert.equal(editInventory(ps, { kind: 'equip', id, uid: it.uid, targetUid: p.uid, targetId: base }, true).error, 'BAD_TARGET');
      assert.equal(ctx.equipDirect(it.uid, p.uid), false);
      assert.equal(ps.equip(it.uid, p.uid).error, 'BAD_TARGET');
      assert.equal(ps.find(it.uid).piece, it);
      assert.equal(p.id, base);
    }
    applyCard(m, ps, { kind: 'tactic', id: 'allybuff_select_6', team: false });
    assert.ok(!ps.effects.some(e => e.key === 'effect:builtin_next_buy_elite'));
    const stock = m.pool.left(base);
    assert.equal(ctx.grantChess(base, { golden: true }).id, base);
    assert.equal(ps.acquireChess(elite).id, base);
    assert.equal(m.pool.left(base), stock - 2);
    assert.ok(ctx.setShopSlot(0, { kind: 'chess', id: elite }));
    assert.equal(ps.shop.slots[0].id, base);
    const offer = ps.pushRewardOffer('gift', { ids: [elite, base] });
    assert.deepEqual(offer.slots.map(s => s.id), [base]);
    assert.equal(other.promote(other.acquireChess(base)), true);
    h.invariants();
  });

  test(version + ' United: one squad toward both Ursus thresholds, every tier 1–3 copy toward HP', t => {
    const { h, m, ps } = setup(t, version);
    assert.deepEqual(ps.bandProgressView(), { progressType: 'united', miners: 5, saved: false, lowTier: 0 });
    assert.equal(ps.bonds.ursusShip.count, 1);
    const low = m.gd.bond('ursusShip').visibleMembers.filter(id => m.gd.tierOf(id) <= 3);
    for (const [i, id] of low.entries()) {
      assert.ok(deploy(m, ps, id).ok);
      assert.equal(ps.bonds.ursusShip.count, i + 2);
      assert.equal(ps.bonds.ursusShip.tier, Math.floor((i + 2) / 3));
    }
    assert.equal(ps.bonds.ursusShip.tier, 2);
    assert.ok(ps.acquireChess(low[0]));
    // Regulation fills the bench before sending an operator to overflow, even with toTemp.
    for (let i = 1; i < ps.hand.length; i++) assert.ok(ps.acquireChess('chess_char_4_03_a'));
    const overflow = ps.acquireChess(low[0]);
    assert.equal(ps.find(overflow.uid).area, 'temp');
    assert.equal(ps.bandProgressView().lowTier, 6);
    h.invariants();
  });

  test(version + ' United: the strategy stays available without unlocking the drawn Ursus pool', t => {
    const { h, m, ps } = setup(t, version, 4);
    assert.ok(m.disabledBonds.includes('ursusShip'));
    assert.equal(m.pool.has(LETO), false);
    assert.equal(ps.acquireChess(LETO), null);
    assert.equal(ps.bonds.ursusShip.active, false);
    assert.equal(ps.bandProgressView().miners, 5);
    h.invariants();
  });

  test(version + ' United: failed assist, one personal rescue, healing and a subsequent fatal leak', t => {
    const { h, m, ps, other } = setup(t, version);
    ps.lp = 4;
    const n = m.gd.lpCapPerRound + 2;
    m.lastResults.set(other.playerId, { leaked: Array(n).fill({}), perfect: false });
    m.settle({ helpers: [ps], leakers: [other], notReentered: new Map([[other.playerId, n]]) }, { perPlayer: {} });
    assert.equal(m.uniteResultView.losses[other.playerId], m.gd.lpCapPerRound);
    assert.equal(m.uniteResultView.losses[ps.playerId], 3);
    assert.equal(ps.stats.lpLost, 3);
    assert.equal(ps.lp, 1);
    assert.deepEqual(ps.bandProgressView(), { progressType: 'united', miners: 63, saved: true, lowTier: 0 });
    ps.lp++;
    assert.equal(ps.bandProgressView().miners, 61);
    m.lastResults.clear();
    m.lastResults.set(ps.playerId, { leaked: [{}, {}], perfect: false });
    m.settle(null, null);
    assert.equal(ps.lp, 0);
    assert.equal(ps.alive, false);
    h.invariants();
  });
}
