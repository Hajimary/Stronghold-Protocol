import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { MetaRegistry } from '../../server/match/effectsMeta.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { SharedPool } from '../../server/match/pool.js';
import { createRng } from '../../server/sim/rng.js';
import { BELLONE } from '../../shared/bellone.js';
import { makeMatch } from './harness.js';

const siracusa = 'siracusaShip';
const originals = ['chess_char_3_14_a', 'chess_char_5_13_a'];
const count = (ps, bond = siracusa) => ps.shop.slots.filter(s =>
  s?.kind === 'chess' && !s.sold && ps.gd.chess(s.id).bonds.includes(bond)).length;

function setup(t, version, testRoom = false) {
  // Both bonds are available, and neither season's ordinary opening row has a Siracusan.
  const data = getVersionData(version);
  const registry = registerBuiltins(new MetaRegistry(), data);
  const h = makeMatch({ data, registry, mode: 'coop', humans: 2, seed: 30, fake: true, test: testRoom })
    .start().toPrep(1, { band: BELLONE });
  const { m } = h;
  t.after(() => { m.dispose(); assert.equal(m.errorCount, 0); });
  const ps = m.order.find(p => p.bandId === BELLONE);
  const other = m.order.find(p => p !== ps);
  assert.ok(ps && other && other.bandId !== BELLONE);
  // After the opening, ordinary draws always pick the first eligible operator (neither bond).
  m.rngShop = () => 0;
  return { h, m, ps, other };
}

// These shop seeds naturally give two Siracusans and a third operator in each season.
for (const [version, double] of [['act3autochess@V3_1', 36], ['act3autochess@V3_1_1', 30]]) {
  test(version + ' Bellone: opening, paid, free and round-start shops guarantee one without capping natural hits', t => {
    const { h, m, ps, other } = setup(t, version);
    assert.ok(count(ps) >= 1);
    const funds = ps.funds;
    assert.equal(ps.refresh().ok, true);
    assert.equal(ps.funds, funds - ps.gd.refreshPrice);
    assert.equal(count(ps), 1);
    ps.shop.freeRefreshes = 1;
    assert.equal(ps.refresh().ok, true);
    assert.equal(ps.funds, funds - ps.gd.refreshPrice);
    assert.equal(ps.shop.freeRefreshes, 0);
    assert.equal(count(ps), 1);
    h.toPrep(2);
    assert.equal(count(ps), 1);
    assert.equal(count(other), 0);
    assert.deepEqual(ps.shop.slots.at(-1), other.shop.slots.at(-1), 'same item draw');
    h.invariants();

    m.rngShop = createRng(double);
    ps.rollShop({ skipBondRefresh: true });
    const natural = structuredClone(ps.shop.slots);
    assert.equal(count(ps), 2);
    m.rngShop = createRng(double);
    ps.rollShop();
    assert.deepEqual(ps.shop.slots, natural);
  });

  test(version + ' Bellone: a full freeze keeps even a non-Siracusan row; retained cards never satisfy a fresh slot', t => {
    const { ps, h } = setup(t, version);
    ps.rollShop({ skipBondRefresh: true });
    const row = structuredClone(ps.shop.slots);
    assert.equal(count(ps), 0);
    assert.equal(ps.freeze().ok, true);
    h.toPrep(2);
    assert.deepEqual(ps.shop.slots, row);

    assert.equal(ps.refresh().ok, true);
    assert.equal(count(ps), 1);
    const before = structuredClone(ps.shop.slots);
    const sold = before.findIndex(s => s.kind === 'chess' && !ps.gd.chess(s.id).bonds.includes(siracusa));
    assert.equal(ps.buy(sold).ok, true);
    assert.equal(ps.freeze().ok, true);
    h.toPrep(3);
    assert.equal(count(ps), 2);
    assert.deepEqual(ps.shop.slots.filter((_, i) => i !== sold), before.filter((_, i) => i !== sold));
    h.invariants();
  });

  test(version + ' Bellone: command and test rows bypass both guarantees; the next refresh also supplies two Kjerag', t => {
    const { ps, m } = setup(t, version, true);
    ps.shop.bondRefresh = [{ bond: 'kjeragShip', count: 2 }];
    ps.rollShop({ skipBondRefresh: true });
    assert.equal(count(ps), 0);
    assert.equal(count(ps, 'kjeragShip'), 0);
    const queued = structuredClone(ps.shop.slots);
    assert.equal(m._testShop(ps, queued).ok, true);
    assert.equal(ps.refresh().ok, true);
    assert.deepEqual(ps.shop.slots, queued);
    assert.deepEqual(ps.shop.bondRefresh, [{ bond: 'kjeragShip', count: 2 }]);
    assert.equal(ps.refresh().ok, true);
    assert.equal(count(ps, 'kjeragShip'), 2);
    assert.equal(count(ps), 1);
    assert.equal(ps.shop.specialRefresh, true);
    assert.deepEqual(ps.shop.slots.at(-1), queued.at(-1));
  });

  test(version + ' Bellone: no over-level, empty-stock, banned or original substitutes; teammates keep both originals', t => {
    const { ps, m, other } = setup(t, version);
    const first = 'chess_char_1_18_a';
    m.pool.take(first, m.pool.left(first)); // the only tier-one Siracusan
    const stock = m.pool.snapshot();
    ps.rollShop();
    assert.equal(count(ps), 0);
    ps.shop.level = 2;
    ps.rollShop();
    assert.equal(count(ps), 1);
    assert.ok(ps.shop.slots.every(s => s.kind === 'item' || ps.gd.tierOf(s.id) <= 2));
    assert.deepEqual(m.pool.snapshot(), stock, 'displaying a guaranteed card does not reserve stock');

    ps.shop.level = other.shop.level = 6;
    for (const id of originals) {
      // Leave one original and a regular non-Siracusan. The latter is still a valid ordinary draw.
      const filler = 'chess_char_1_03_a';
      m.pool = new SharedPool(m.gd, { banned: m.gd.visibleChess.filter(cid => cid !== id && cid !== filler) });
      m.rngShop = () => 0.999;
      ps.rollShop();
      other.rollShop();
      assert.ok(ps.shop.slots.every(s => s.kind === 'item' || s.id === filler));
      assert.ok(other.shop.slots.some(s => s.id === id));
    }
  });
}
