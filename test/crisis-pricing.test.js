import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { defaultCrisisOffer } from '../server/crisisPricing.js';
import { rogueBattleEnemies, rogueEnemy, standalone } from '../server/rogue/battle.js';

const quote = (maxHp, { atk = 0, def = 0, res = 0, rank = 'NORMAL' } = {}) =>
  defaultCrisisOffer({ name: 'sample', rank, stats: { maxHp, atk, def, res } });

test('crisis price tiers use the raw panel, include the boundary and add exactly three for elites', () => {
  for (const [i, hp] of [8500, 13500, 20000, 30000, 45000].entries()) {
    for (const rank of ['NORMAL', 'ELITE']) {
      const price = 1 + i + (rank === 'ELITE' ? 3 : 0);
      assert.equal(quote(hp - 1, { rank }).price, price);
      assert.equal(quote(hp, { rank }).price, price + 1);
    }
  }
  assert.equal(quote(3500, { atk: 500 }).price, 2);
  assert.equal(quote(4500, { def: 500 }).price, 2);
  assert.equal(quote(2500, { res: 50 }).price, 2);
  assert.deepEqual(quote(90000, { atk: 1500 }), { price: 6, limit: 1 });
  assert.equal(quote(89999, { atk: 1500 }).limit, 2);
  assert.equal(quote(150000).limit, null);
  assert.equal(quote(8000, { def: 3000, res: 80 }).limit, 2);
  assert.equal(quote(8000, { def: 3000, res: 79 }).limit, null);
});

for (const id of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(id + ' prices every available form and retains a 1-fund normal in each training type', () => {
    const gd = { raw: getVersionData(id) };
    const affordable = new Set();
    function check(record) {
      const { price, limit } = defaultCrisisOffer(record);
      const tier = price - (record.rank === 'ELITE' ? 3 : 0);
      assert.ok(Number.isInteger(tier) && tier >= 1 && tier <= 6, record.name);
      assert.ok([1, 2, null].includes(limit), record.name);
      return price === 1 && limit == null;
    }
    for (const [key, e] of Object.entries(gd.raw.enemies)) {
      if (!e.acTypes?.length || !standalone(gd, key, e) || !['ELITE', 'NORMAL'].includes(e.rank)) continue;
      if (check(e)) for (const t of e.acTypes) affordable.add(t);
    }
    assert.deepEqual(affordable, new Set(Object.keys(gd.raw.factions.types)));
    for (const e of rogueBattleEnemies(gd)) {
      if (!e.leader) check(gd.raw.enemies[e.enemyKey] ?? rogueEnemy(gd, e.enemyKey));
    }
  });
}
