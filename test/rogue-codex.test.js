import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVersionData } from '../server/data.js';
import { rogueName } from '../shared/rogueWave.js';
import { buildRogueCodex, codexPower, loadRogueRoster } from '../server/rogue/codex.js';
import { rogueBattleEnemies, rogueEnemy } from '../server/rogue/battle.js';
import { buildRogueDetails } from '../tools/build-rogue-enemies.mjs';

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
    const gd = { raw: data };
    const deployed = new Map(rogueBattleEnemies(gd).map(e => [e.name, rogueEnemy(gd, e.enemyKey)]));
    assert.equal(rows.size, catalog.length);
    assert.equal(rows.size, 1021);
    assert.equal(rows.get('妖怪MKII').power, yokaiPower);
    assert.equal(rows.get('卡德霍，黑流之源').stats.atk, 900);
    assert.deepEqual(rows.get('冰爆源石虫').themes, ['1', '3', '4', '5', '6']);
    assert.deepEqual(['1', '3', '4', '5', '6'].map((k) => catalog.filter((r) => r.themes.includes(k)).length),
      [175, 245, 309, 400, 378]);

    const visible = variants.filter((v) => v.hasModel);
    const pool = Map.groupBy(visible, (v) => v.name.trim().replace(/^空植体/, '空值体'));
    const local = Map.groupBy(native, (e) => e.name.trim());
    assert.equal(rows.has('淤困之茧'), false);
    assert.equal(rows.get('雪怪小队破冰者').key, 'enemy_1069_icebrk_2');
    assert.equal(rows.get('雪怪小队破冰者').stats, undefined);
    const power = ({ id, stats: s }) => Math.round((s.maxHp + 5 * s.atk + 3 * s.def + 3 * s.res) / (data.enemies[id]?.beFactor ?? 1));
    assert.equal(pool.size, 925);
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
        const { rangeRadius, dmgType, dmgTypes, blockCnt, ...raw } = row.stats;
        assert.deepEqual(raw, source.stats, name);
        assert.equal(rangeRadius, row.applyWay === 'MELEE' ? 0 : Math.max(0, raw.rawRangeRadius), name);
        assert.deepEqual(dmgTypes, roster.damage[row.key] ?? roster.damage[row.prefabKey] ?? [], name);
        assert.equal(dmgType, row.applyWay === 'NONE' ? 'none' : dmgTypes[0] || 'phys', name);
        assert.equal(blockCnt, 1);
        const record = deployed.get(name);
        assert.deepEqual(record.stats, { ...raw, rangeRadius, dmgType, dmgTypes }, name);
        assert.ok(!('stage' in record || 'page' in record));
        if (record.rogueTraits) assert.deepEqual(record.tags, row.tags);
        else assert.ok(!('tags' in record));
        const stage = source.refs.find(r => r.spawn.startsWith('主波次'))
          ?? source.refs.find(r => r.spawn === '分支') ?? source.refs[0];
        assert.deepEqual(row.stage, { code: scenes[stage.scene].code, title: scenes[stage.scene].title });
      } else assert.equal(data.enemies[row.key].be, row.power);
    }
    assert.equal([...rows.values()].filter(r => r.page).length, 925);
    assert.equal(rows.get('坎诺特').page, '坎诺特(黑流树海)');
    assert.equal(rows.get('萨卡兹悖谬裂变学徒').page, '萨卡兹悖谬裂变学徒(虚像)');
    assert.equal(rows.get('W').page, 'W(敌方)');
    assert.equal(rows.get('W').stage, undefined);
    assert.equal(rows.get('萨卡兹子裔补给车').handbookIndex, 'SCI9');
    assert.equal(rows.get('温迪戈大盾').handbookIndex, null);
    assert.deepEqual(rows.get('萨卡兹子裔补给车').tags, ['machine']);
    assert.deepEqual(rows.get('浆果虫').tags, ['infection']);
    assert.deepEqual(rows.get('浆果虫').defaults, ['atk']);
    assert.ok(rows.get('浆果虫').unset.includes('bat'));
    assert.equal(rows.get('浆果虫').stats.immunities.disarmedCombat, true);
    assert.deepEqual(rows.get('巡游爵士乐手').stats.dmgTypes, ['phys', 'arts']);
    assert.ok(rows.get('深池方阵步兵').stats.rawRangeRadius > 0);
    assert.equal(rows.get('深池方阵步兵').stats.rangeRadius, 0);
    assert.equal(rows.get('卡德霍，黑流之源').stats.rangeRadius, 2);
    // Mutating one projected row cannot poison the shared archive or an existing game.
    rows.get('浆果虫').tags.push('other');
    rows.get('浆果虫').stats.immunities.disarmedCombat = false;
    rows.get('巡游爵士乐手').stats.dmgTypes.pop();
    assert.equal(deployed.get('浆果虫').stats.immunities.disarmedCombat, true);
    assert.deepEqual(deployed.get('巡游爵士乐手').stats.dmgTypes, ['phys', 'arts']);
    assert.equal(JSON.stringify([data.enemies, data.factions, data.waves, roster]), before);
  });
}

test('corrected forms use the six verified PRTS pages without renaming unrelated enemies or changing old keys', () => {
  const raw = getVersionData('act3autochess@V3_1_1');
  const catalog = buildRogueCodex(roster, raw);
  const byName = new Map(catalog.map(row => [row.name, row]));
  assert.ok(catalog.every(row => !row.name.startsWith('空植体') && !('sourceName' in row || 'legacy' in row)));
  const forms = catalog.filter(row => row.name.startsWith('空值体'));
  assert.equal(forms.length, 18);
  for (const [page, names] of [
    ['身形', ['身形sp', '身形s1']],
    ['痛楚化身', ['痛楚化身2', '痛楚化身3']],
    ['“中点”', ['“中点”A', '“中点”B', '“中点”C']],
    ['萨卡兹迷宫归乡者', ['温迪戈大盾']],
    ['空值体', [...forms.map(row => row.name), '二重身']],
    ['沉沦之人', ['艾穆拉伊，祝日降临', '托斯卡特尔，末日敕令']],
  ]) {
    for (const name of names) assert.equal(byName.get(name).page, page, name);
  }
  assert.equal(rogueName('空植体（鸭）'), '空值体（鸭）');
  assert.equal(rogueName('二重身'), '二重身');
  assert.equal(byName.get('空值体').key, 'enemy_2133_shdopl');
  assert.equal(byName.get('空值体').power, 6960);
  assert.equal(byName.get('空值体').applyWay, 'MELEE');
  const gd = { raw };
  const pool = new Map(rogueBattleEnemies(gd).map(e => [e.name, e.enemyKey]));
  assert.equal(pool.get('空值体（鸭）'), 'enemy_is_2133_shdopl_3_e6323724c6');
  assert.equal(pool.get('空值体（原型机）'), 'enemy_is_2133_shdopl_3_cbbd37f4d5');
  const legacy = rogueEnemy(gd, 'enemy_is_2133_shdopl_b_5a76a431b1');
  assert.equal(legacy.name, '空值体');
  assert.equal(legacy.applyWay, 'NONE');
  assert.ok(![...pool.values()].includes(legacy.key));
});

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

test('stage metadata respects level inheritance, explicit clear, local forms, and the selected reference', async () => {
  const def = m_value => ({ m_defined: true, m_value });
  const database = { enemies: [{ Key: 'a', Value: [
    { level: 0, enemyData: { enemyTags: def(['sarkaz']), attributes: { blockCnt: def(2) } } },
    { level: 1, enemyData: { enemyTags: def(['drone']) } },
    { level: 2, enemyData: { enemyTags: def(['animated']) } },
  ] }] };
  // Handbooks can carry a different tag and a shared art ID can belong to a different unit.
  const handbook = { enemyData: { art: { name: 'Other', enemyIndex: 'B', enemyTags: ['machine'] } } };
  const scenes = ['first', 'second', 'third'].map(code => ({ k: '1', code, title: code, path: 'roguelike/ro1/' + code + '.json' }));
  const records = scenes.map(({ title }, scene) => ({ name: 'A', level: 1, prefab: 'art', page: title, scene }));
  const source = { scenes, enemies: { a: { records } } };
  const overrides = [
    { enemyTags: { m_defined: false, m_value: ['machine'] } },
    { enemyTags: def(null), attributes: { blockVolume: def(3) } },
    { enemyTags: def(['machine']) },
  ];
  const details = await buildRogueDetails(source, database, handbook, async path => {
    const i = scenes.findIndex(s => s.path === path);
    return { enemyDbRefs: [{ id: 'a', level: 1, useDb: i !== 2, overwrittenData: overrides[i] }] };
  });
  assert.deepEqual(details.a, { tags: ['drone'], page: 'first', blockCnt: 2 });
  assert.deepEqual(details['a@second'], { page: 'second', blockCnt: 3 });
  assert.deepEqual(details['a@third'], { tags: ['machine'], page: 'third' });
  const refs = [{ scene: 0, spawn: '分支' }, { scene: 1, spawn: '主波次+分支', defaults: ['magicResistance'] }];
  const stats = { maxHp: 5, atk: 0, def: 0, res: 0 };
  const cheap = { id: 'a', level: 1, name: 'A', hasModel: true, refs, stats };
  const costly = { ...cheap, refs: [{ scene: 2, spawn: '主波次' }], stats: { ...stats, maxHp: 10 } };
  const [row] = buildRogueCodex({ scenes, variants: [costly, cheap], details, damage: {} }, { enemies: {} });
  assert.equal(row.page, 'second');
  assert.deepEqual(row.stage, { code: 'second', title: 'second' });
  assert.deepEqual(row.tags, []);
  assert.deepEqual(row.defaults, ['res']);
  assert.equal(row.stats.blockCnt, 3);
  assert.equal(row.handbookIndex, null);
});
