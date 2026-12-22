import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atlas, png, skel } from './helpers/pluginFixtures.js';
import { importRogueArt } from '../tools/import-rogue-art.mjs';
import { createManifestViews } from '../server/http/assetViews.js';
import { getVersionData } from '../server/data.js';
import { buildRogueCodex, loadRogueRosterSync } from '../server/rogue/codex.js';
import { rogueBattleEnemies, rogueEnemy } from '../server/rogue/battle.js';
import { resolveCodexModel } from '../public/js/screens/codexModel.js';
import { bindEnemyAliases, bindEnemyForms } from '../server/rogue/art.js';

const shared = 'enemy_2157_shadvr';
const bird = shared + '_1';
const beast = shared + '_2';

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-art-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const write = (rel, bytes) => {
    const target = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  };
  const model = (dir, stem, skeleton = skel()) => {
    write(dir + '/' + stem + '.skel', skeleton);
    write(dir + '/' + stem + '.atlas', atlas([stem + '.png']));
    write(dir + '/' + stem + '.png', png());
  };
  const source = path.join(tmp, 'source');
  const publicDir = path.join(tmp, 'out');
  write('data/assets.json', '{"enemies":{}}');
  const manifest = async () => {
    const views = createManifestViews({ dataDir: path.join(tmp, 'data'), publicDir });
    return JSON.parse((await views.get('assets.json')).body).enemies;
  };
  return { source, publicDir, write, model, manifest };
}

test('host import keeps shared clips, form portraits and mismatched model stems separate', async t => {
  const f = fixture(t);
  const main = 'source/enemy_assets/';
  const extra = 'source/错误排序补全/enemy_assets/';
  const anims = ['A_Idle', 'B_Idle', 'N_Idle', 'A_Attack', 'B_Attack', 'N_Move', 'A_Move', 'B_Move'];
  const body = skel({ animations: Object.fromEntries(anims.map(x => [x, [['OnStart', 1]]])) });
  f.model(main + 'models/' + shared, shared, body);
  f.model(extra + 'models_prts/沉沦之人', shared, body);
  f.model(main + 'models/enemy_2093_skzams_1', 'enemy_2093_skzams');
  f.model(main + 'models/enemy_1047_sagent_2', 'enemy_1047_sagent');
  f.model(extra + 'models_prts/身形', 'enemy_2128_dysuib');
  f.write(main + 'avatars/' + bird + '_艾穆拉伊.png', png(8, 8));
  f.write(main + 'avatars/' + beast + '_托斯卡特尔.png', png(12, 12));
  f.write(extra + 'avatars/' + bird + '_艾穆拉伊.png', png());
  f.write(main + 'avatars/' + shared + '_沉沦之人.png', png());
  f.write(main + 'manifest.json', '{"untrusted":"ignored"}');
  assert.deepEqual(await importRogueArt(f.source, f.publicDir), { models: 4, json: 0, icons: 3 });
  assert.deepEqual(fs.readdirSync(f.publicDir), ['assets']);
  await assert.rejects(importRogueArt(f.source, f.publicDir), /new output directory/);
  const m = { enemies: await f.manifest() };
  assert.ok(m.enemies.enemy_2093_skzams.spine.skel.endsWith('/enemy_2093_skzams.skel'));
  assert.ok(m.enemies.enemy_1047_sagent_2.spine.skel.endsWith('/enemy_1047_sagent_2/enemy_1047_sagent.skel'));
  assert.equal(m.enemies.enemy_2128_dysuib.spine.pma, true);
  assert.deepEqual(fs.readFileSync(path.join(f.publicDir, m.enemies[bird].icon)), png(8, 8));
  assert.deepEqual(fs.readFileSync(path.join(f.publicDir, m.enemies[beast].icon)), png(12, 12));
  const raw = getVersionData('act3autochess@V3_1_1');
  const rows = buildRogueCodex(loadRogueRosterSync(), raw);
  const gd = { raw };
  const battle = rogueBattleEnemies(gd);
  for (const [id, prefix] of [[shared, 'N_'], [bird, 'A_'], [beast, 'B_']]) {
    const row = rows.find(r => r.key === id);
    const record = rogueEnemy(gd, battle.find(r => r.name === row.name).enemyKey);
    assert.deepEqual(resolveCodexModel(m, row, null), { key: id, approximate: false });
    assert.equal(record.spine, id);
    assert.equal(record.iconId, id);
    const model = m.enemies[id].spine;
    assert.equal(model.skel, m.enemies[shared].spine.skel);
    assert.equal(model.anims.idle, prefix + 'Idle');
    assert.equal(model.anims.move.loop, prefix + 'Move');
    assert.equal(model.anims.attack.loop, prefix + (id === shared ? 'Idle' : 'Attack'));
  }
});

test('a preview may serve a unit without an icon key, and a supplied icon always supersedes it', async t => {
  const f = fixture(t);
  const id = 'enemy_1518_dusk';
  const dst = 'out/assets/enemy/icon/' + id;
  f.write(dst + '.preview.png', png());
  assert.equal((await f.manifest())[id].icon, '/assets/enemy/icon/' + id + '.preview.png');
  f.write(dst + '.png', png(12, 12));
  assert.equal((await f.manifest())[id].icon, '/assets/enemy/icon/' + id + '.png');
});

test('numbered models inherit only an available base, exact art and hidden records stay untouched', () => {
  const original = { skel: '/unit.skel', atlas: '/unit.atlas' };
  const own = { skel: '/unit2.skel' };
  const enemies = { enemy_1000_test: { spine: original, icon: '/base.png' }, enemy_1000_test_2: { spine: own },
    [shared]: { spine: original }, [bird]: { spine: own } };
  bindEnemyAliases(enemies, [2, 3, 4].map(i => ({ prefabKey: 'enemy_1000_test_' + i, hasModel: i < 4 })));
  assert.equal(enemies.enemy_1000_test_2.spine, own);
  assert.equal(enemies.enemy_1000_test_2.spineAliasOf, undefined);
  assert.equal(enemies.enemy_1000_test_3.spineAliasOf, 'enemy_1000_test');
  assert.equal(enemies.enemy_1000_test_4, undefined);
  bindEnemyForms(enemies, new Set([shared]));
  assert.equal(enemies[bird].spine, own);
});
