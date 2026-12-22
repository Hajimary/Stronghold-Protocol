import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVersionData } from '../server/data.js';
import { buildRogueCodex, codexPower, loadRogueRoster } from '../server/rogue/codex.js';

const roster = await loadRogueRoster();
const { scenes, variants } = roster;

test('the private roster keeps every scene reference, including variants without a model', () => {
  assert.equal(scenes.length, 578);
  assert.equal(variants.length, 1482);
  assert.equal(new Set(variants.map((v) => v.id)).size, 1003);
  const missing = variants.filter((v) => !v.hasModel);
  assert.equal(new Set(missing.map((v) => v.prefabKey)).size, 14);
  assert.equal(new Set(missing.map((v) => v.id)).size, 33);
  const refs = new Set();
  for (const { id, refs: records } of variants) {
    assert.ok(records.length);
    for (const { scene, spawn, origin } of records) {
      assert.ok(scenes[scene]?.path && spawn && origin);
      assert.ok(!refs.has(`${id}@${scene}`));
      refs.add(`${id}@${scene}`);
    }
  }
  assert.equal(refs.size, 7892);
  const boss = variants.filter((v) => v.id === 'enemy_2145_cadejo');
  assert.deepEqual(boss.map((v) => v.stats.atk).sort((a, b) => a - b), [900, 1200]);
});

for (const [version, yokaiPower] of [['act3autochess@V3_1', 4000], ['act3autochess@V3_1_1', 5957]]) {
  test(`${version}: live BE, minimum whole variants, theme membership and battle data isolation`, () => {
    const data = getVersionData(version);
    const before = JSON.stringify([data.enemies, data.factions, data.waves, roster]);
    const native = Object.values(data.enemies);
    for (const e of native) assert.equal(codexPower(e.stats, data.factions.generation.beFactors, e.beFactor), e.be, e.key);

    const catalog = buildRogueCodex(roster, data);
    const rows = new Map(catalog.map((row) => [row.name, row]));
    assert.equal(rows.size, catalog.length);
    assert.equal(rows.size, 1022);
    assert.equal(rows.get('妖怪MKII').power, yokaiPower);
    assert.equal(rows.get('卡德霍，黑流之源').stats.atk, 900);
    assert.deepEqual(rows.get('冰爆源石虫').themes, ['1', '3', '4', '5', '6']);
    assert.deepEqual(['1', '3', '4', '5', '6'].map((k) => catalog.filter((r) => r.themes.includes(k)).length),
      [175, 245, 309, 400, 379]);

    const visible = variants.filter((v) => v.hasModel);
    const pool = Map.groupBy(visible, (v) => v.name.trim());
    const local = Map.groupBy(native, (e) => e.name.trim());
    assert.equal(rows.has('淤困之茧'), false);
    assert.equal(rows.get('雪怪小队破冰者').key, 'enemy_1069_icebrk_2');
    assert.equal(rows.get('雪怪小队破冰者').stats, undefined);
    const power = ({ id, stats: s }) => Math.round((s.maxHp + 5 * s.atk + 3 * s.def + 3 * s.res) / (data.enemies[id]?.beFactor ?? 1));
    assert.equal(pool.size, 926);
    for (const v of variants) if (!v.hasModel) assert.ok(!rows.has(v.name.trim()), v.name);
    for (const [name, group] of pool) {
      const row = rows.get(name);
      const own = local.get(name) ?? [];
      assert.equal(row.power, Math.min(...own.map((e) => e.be), ...group.map(power)), name);
      assert.deepEqual(new Set(row.nativeKeys), new Set(own.map((e) => e.key)));
      assert.ok(!('refs' in row) && !('overrides' in row));
      if (row.stats) {
        const source = group.find((v) => v.id === row.key && v.level === row.level && power(v) === row.power);
        assert.ok(source, name);
        assert.deepEqual(row.stats, source.stats, name);
      } else assert.equal(data.enemies[row.key].be, row.power);
    }
    assert.equal(JSON.stringify([data.enemies, data.factions, data.waves, roster]), before);
  });
}

test('a hidden minimum cannot leak a theme, a power tie keeps the native row, and lower power wins across IDs', () => {
  const stats = (maxHp, atk) => ({ maxHp, atk, def: 0, res: 0 });
  const native = { key: 'a', name: 'Example', stats: stats(300, 20), beFactor: 2 };
  const data = { enemies: { a: native } };
  const sample = {
    scenes: [{ k: '1' }, { k: '3' }, { k: '4' }],
    variants: [
      { id: 'a', name: 'Example ', stats: stats(200, 40), hasModel: true, refs: [{ scene: 0 }] },
      { id: 'b', name: 'Example', stats: stats(1, 1), hasModel: false, refs: [{ scene: 1 }] },
    ],
  };
  assert.deepEqual(buildRogueCodex(sample, data), [
    { name: 'Example', key: 'a', nativeKeys: ['a'], themes: ['1'], power: 200 },
  ]);
  sample.variants.push({ id: 'c', name: 'Example', stats: stats(10, 35), hasModel: true, refs: [{ scene: 2 }] });
  const [row] = buildRogueCodex(sample, data);
  assert.equal(row.key, 'c');
  assert.equal(row.power, 185);
  assert.deepEqual(row.stats, stats(10, 35));
  assert.deepEqual(row.themes, ['1', '4']);
});
