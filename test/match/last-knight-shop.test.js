import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LAST_KNIGHT, isKnight } from '../../shared/lastKnight.js';
import { getVersionData } from '../../server/data.js';
import { editInventory, inspectInventory } from '../../server/match/adminInventory.js';
import { attachAudit } from '../../server/match/audit.js';
import { buyLoopSteps } from '../../server/match/bot.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { MetaRegistry, makeCtx } from '../../server/match/effectsMeta.js';
import { rankUpKnights } from '../../server/match/knightPromotion.js';
import { knightShopAction } from '../../server/match/knightShop.js';
import { makeMatch } from './harness.js';

const WILDMANE = 'chess_char_1_04_a';
const activeChess = ps => ps.shop.slots.filter(s => s?.kind === 'chess' && !s.sold);
function setup(t, version) {
  const data = getVersionData(version);
  const registry = registerBuiltins(new MetaRegistry(), data);
  const h = makeMatch({ data, registry, mode: 'coop', modeId: 'mode_multi_hard', humans: 2, seed: 1, fake: true });
  const { m } = h;
  const audit = attachAudit(m);
  t.after(() => {
    m.dispose();
    assert.equal(m.errorCount, 0);
    assert.deepEqual(audit.violations, []);
  });
  h.start().toPrep(1, { band: LAST_KNIGHT });
  const ps = m.order.find(p => p.bandId === LAST_KNIGHT);
  const other = m.order.find(p => p.bandId !== LAST_KNIGHT);
  assert.ok(ps && other);
  return { h, m, ps, other, ctx: makeCtx(m, ps, { kind: 'item', key: 'test' }, 'onEquip') };
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' Last Knight: exchange, single currency payments, normal equipment and restricted actions', t => {
    const { ps, other, h } = setup(t, version);
    const view = ps.privateView();
    assert.equal(view.renown, 6);
    assert.equal(other.privateView().renown, undefined);
    assert.equal(knightShopAction(other, 'external').error, 'BAD_TARGET');
    assert.equal(knightShopAction(ps, 'unknown').error, 'BAD_TARGET');
    assert.deepEqual(view.shop.slots.map(s => s.kind), ['chess', 'item', 'item', 'item']);
    const offer = view.shop.slots[0];
    assert.equal(offer.id, WILDMANE);
    assert.equal(offer.currency, 'renown');
    assert.equal(offer.price, 2 * ps.gd.chessPrice(offer.id));
    const funds = ps.funds;
    for (let i = 0; i < 2; i++) assert.ok(knightShopAction(ps, 'funds').ok);
    assert.equal(ps.buy(0).error, 'NO_FUNDS');
    assert.deepEqual([ps.funds, ps.renown], [funds + 2, 2]);
    for (let i = 0; i < 2; i++) assert.ok(knightShopAction(ps, 'renown').ok);
    assert.ok(ps.buy(0).ok);
    assert.deepEqual([ps.funds, ps.renown, ps.round.spent], [funds, 0, 0]);
    assert.equal(knightShopAction(ps, 'funds').error, 'NO_FUNDS');
    assert.equal(knightShopAction(ps, 'external').error, 'NO_FUNDS');
    assert.equal(ps.buy(0).error, 'SOLD_OUT');
    const price = ps.priceOf(ps.shop.slots[1]);
    assert.ok(ps.buy(1).ok);
    assert.deepEqual([ps.funds, ps.renown, ps.round.spent], [funds - price, 0, price]);
    ps.rollShop();
    assert.ok(ps.shop.slots.every(s => s.kind === 'item'));
    ps.ready = true;
    assert.equal(knightShopAction(ps, 'renown').error, 'WRONG_PHASE');
    ps.ready = false;
    h.invariants();
  });

  test(version + ' Last Knight: external offers use funds for one batch, keep locks and free refreshes', t => {
    const { ps, h } = setup(t, version);
    ps.shop.freeRefreshes = 1;
    const funds = ps.funds;
    assert.ok(knightShopAction(ps, 'external').ok);
    assert.deepEqual([ps.funds, ps.renown, ps.shop.freeRefreshes], [funds, 4, 1]);
    const offers = activeChess(ps);
    assert.equal(offers.length, ps.shop.layout.chess);
    for (const s of offers) {
      assert.equal(isKnight(ps.gd.chess(s.id)), false);
      assert.ok(ps.gd.tierOf(s.id) <= ps.shop.level);
      assert.equal(s.currency, undefined);
      assert.equal(s.basePrice, ps.gd.chessPrice(s.id));
    }
    const price = ps.priceOf(offers[0]);
    assert.ok(ps.buy(0).ok);
    assert.deepEqual([ps.funds, ps.renown], [funds - price, 4]);
    assert.ok(ps.refresh().ok);
    assert.deepEqual([ps.funds, ps.renown, ps.shop.freeRefreshes], [funds - price, 4, 0]);
    assert.deepEqual(activeChess(ps).map(s => s.id), [WILDMANE]);
    assert.ok(knightShopAction(ps, 'external').ok);
    const row = structuredClone(ps.shop.slots);
    assert.ok(ps.freeze().ok);
    assert.equal(knightShopAction(ps, 'external').error, 'BAD_TARGET');
    assert.equal(ps.refresh().error, 'BAD_TARGET');
    assert.deepEqual([ps.funds, ps.renown], [funds - price, 2]);
    h.toPrep(2);
    assert.deepEqual(ps.shop.slots, row);
    assert.ok(ps.refresh().ok);
    assert.deepEqual(activeChess(ps).map(s => s.id), [WILDMANE]);
    h.invariants();
  });

  test(version + ' Last Knight: named gifts, stale offers, ownership, two-star rank, sale and ordinary allies', t => {
    const { m, ps, other, h, ctx } = setup(t, version);
    const elite = ps.gd.goldenIdOf(WILDMANE);
    const offers = ps.pushRewardOffer('gift', { ids: [elite, WILDMANE] });
    assert.deepEqual(offers.slots.map(s => s.id), [WILDMANE]);
    const stock = m.pool.left(WILDMANE);
    const grant = ctx.grantChess(WILDMANE, { golden: true });
    const knight = ps.find(grant.uid).piece;
    assert.equal(knight.id, WILDMANE);
    assert.equal(ps.offers.length, 0);
    assert.equal(ps.buy(0).error, 'SOLD_OUT');
    assert.equal(ps.renown, 6);
    assert.equal(ps.acquireChess(elite), null);
    assert.equal(ctx.grantChess(WILDMANE), null);
    assert.equal(m.pool.left(WILDMANE), stock - 1);
    assert.equal(ps.promote(knight), false);
    assert.equal(editInventory(ps, { kind: 'promote', uid: knight.uid, id: knight.id }, true).error, 'BAD_TARGET');
    for (let i = 0; i < 2; i++) {
      const it = ps.acquireItem('chess_item_5_04_e_a');
      assert.equal(ctx.equipDirect(it.uid, knight.uid), false);
      assert.equal(ps.equip(it.uid, knight.uid).error, 'BAD_TARGET');
      assert.equal(ps.find(it.uid).piece, it);
    }
    knight.knightKills = 5;
    knight.knightHpPct = 0.32;
    rankUpKnights(ps);
    assert.equal(knight.id, elite);
    assert.equal(knight.knightStars, 2);
    assert.equal(knight.knightHpPct, 0.32);
    assert.equal(ps.acquireChess(WILDMANE), null);
    assert.equal(inspectInventory(ps).pieces.find(p => p.uid === knight.uid).canDemote, false);
    assert.ok(other.acquireChess(WILDMANE));
    assert.ok(ps.sell(knight.uid).ok);
    ps.rollShop();
    assert.ok(ps.buy(0).ok);
    const fresh = ps.allChess().find(p => p.id === WILDMANE);
    assert.notEqual(fresh.uid, knight.uid);
    const view = ps.pieceView(fresh);
    assert.deepEqual([view.knightKills, view.knightStars, view.knightHpPct], [0, 0, 1]);
    const outsider = m.pool.roll(m.rngShop, { player: ps, tier: 1, filter: id => !isKnight(ps.gd.chess(id)) && ps.gd.goldenIdOf(id) });
    const ally = ps.acquireChess(outsider);
    assert.ok(ps.promote(ally));
    h.invariants();
  });

  test(version + ' Last Knight: stock, level gates, row uniqueness and bot funding', t => {
    const { m, ps, h } = setup(t, version);
    ps.renown = 1;
    const funds = ps.funds;
    Array.from(buyLoopSteps(m, ps, { fillOnly: true }));
    assert.ok(ps.someChess(p => p.id === WILDMANE));
    assert.deepEqual([ps.funds, ps.renown], [funds - 3, 0]);
    ps.renown = 2;
    ps.funds = 4;
    ps.shop.slots.fill(null);
    Array.from(buyLoopSteps(m, ps, { maxRefreshes: 1 }));
    assert.equal(ps.renown, 0);
    assert.ok(ps.someChess(p => !isKnight(ps.gd.chess(p.id))));
    h.invariants();
    ps.shop.level = 3;
    ps.rollShop();
    const ids = activeChess(ps).map(s => s.id);
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every(id => id !== WILDMANE && ps.gd.tierOf(id) <= 3 && isKnight(ps.gd.chess(id))));
    m.pool.take(ids[0], m.pool.left(ids[0]));
    ps.rollShop();
    assert.ok(!activeChess(ps).some(s => s.id === ids[0]));
    m.pool.give(ids[0], m.pool.cap(ids[0]));
    h.invariants();
  });
}
