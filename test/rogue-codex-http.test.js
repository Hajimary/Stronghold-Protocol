// The UI may read the selected rows, never the private source table or an unserved season.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { DATA_DIR, ROOT, getVersionData } from '../server/data.js';
import { versionById } from '../shared/versions.js';
import { createStaticHandler } from '../server/http/static.js';
import { createDataStore } from '../public/js/data.js';
import { projectCodex } from '../public/js/screens/rogueCodex.js';

test('rogue codex HTTP serves only enabled third-season minima and revalidates local art', async (t) => {
  const id = 'act3autochess@V3_1';
  const route = '/api/rogue-codex/' + encodeURIComponent(id) + '.json';
  const versions = {
    entry: (v) => v === id || v === 'act2autochess' ? versionById(v) : null,
    data: getVersionData, servedDirs: () => [],
  };
  const assetIndex = {
    generation: 0,
    hashOf(file) { return this.generation && file === 'assets/enemy/icon/enemy_2145_cadejo.png' ? '0123456789abcdef' : null; },
  };
  const handler = createStaticHandler({
    publicDir: path.join(ROOT, 'public'), sharedDir: path.join(ROOT, 'shared'), dataDir: DATA_DIR, versions, assetIndex,
  });
  const srv = http.createServer((req, res) => handler(req, res, req.url, ''));
  srv.listen(0, '127.0.0.1');
  t.after(() => srv.close());
  await once(srv, 'listening');
  const get = (url, opts) => fetch('http://127.0.0.1:' + srv.address().port + url, opts);
  for (const url of ['/server/rogue/roster.json', '/server/rogue/damage.json', '/server/rogue/details.json',
    '/data/rogue/roster.json', '/api/rogue-codex/roster.json', '/api/rogue-codex/details.json',
    '/api/rogue-codex/act2autochess.json', '/api/rogue-codex/act3autochess@V3_1_1.json']) {
    const res = await get(url);
    assert.equal(res.status, 404, url);
    await res.text();
  }
  const res = await get(route);
  assert.equal(res.status, 200);
  const etag = res.headers.get('etag');
  assert.ok(etag);
  const rows = await res.json();
  assert.ok(rows.every((r) => !('refs' in r || 'variants' in r || 'hasModel' in r || 'scenes' in r)));
  const berry = rows.find(r => r.name === '浆果虫');
  assert.deepEqual(berry.stage, { code: '5_1-5', title: '驱虫' });
  assert.deepEqual(berry.defaults, ['atk']);
  assert.deepEqual(berry.tags, ['infection']);
  assert.deepEqual(berry.stats.dmgTypes, ['none']);
  assert.equal(berry.stats.rangeRadius, 0);
  assert.equal(rows.find(r => r.name === '坎诺特').page, '坎诺特(黑流树海)');
  assert.equal(rows.filter((r) => r.name === '卡德霍，黑流之源').length, 1);
  assert.equal(rows.find((r) => r.name === '卡德霍，黑流之源').icon, null);
  assert.equal(rows.some((r) => r.name === '年代印痕'), false);
  const head = await get(route, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const headers = { 'If-None-Match': etag };
  assert.equal((await get(route, { headers })).status, 304);
  assetIndex.generation++;
  const changed = await get(route, { headers });
  assert.equal(changed.status, 200);
  assert.match((await changed.json()).find((r) => r.name === '卡德霍，黑流之源').icon, /0123456789abcdef/);
});

test('the selected record is shared by native aliases without merging localized names or replacing match stats', () => {
  const local = { name: 'A', stats: { atk: 900 }, acTypes: ['FLY'] };
  const rows = [
    { key: 'e', name: '甲', nativeKeys: ['a', 'b'], themes: ['4', '6'], stats: { atk: 300 } },
    { key: 'c', name: '乙', nativeKeys: ['c'], themes: ['6'] },
    { key: 'e', name: '丙', nativeKeys: [], themes: ['1'], stats: { atk: 150 } },
    { key: 'token', name: '丁', nativeKeys: ['token'], themes: ['5'] },
  ];
  const { all, byNativeKey } = projectCodex(rows, (key) => key === 'token' ? { ...local, tokenOnly: true } : local);
  assert.equal(all.length, 4);
  assert.equal(byNativeKey.get('token').inSeason, false);
  assert.equal(byNativeKey.get('a').inSeason, true);
  assert.equal(byNativeKey.get('a'), byNativeKey.get('b'));
  assert.equal(byNativeKey.get('b').stats.atk, 300);
  assert.equal(byNativeKey.get('b').name, 'A');
  assert.equal(byNativeKey.get('c').stats.atk, 900);
  assert.equal(all[2].name, '丙');
  assert.equal(local.stats.atk, 900);
});

test('an explicit wave supplies UI lookups for the right half without changing the installed roster', () => {
  const ui = createDataStore();
  const upper = 'act3autochess@V3_1';
  const lower = 'act3autochess@V3_1_1';
  const native = { key: 'enemy_abc', stats: { maxHp: 111 } };
  const content = id => ({ id, values: { config: { version: { id } }, enemies: { [native.key]: native } } });
  const extra = { key: 'enemy_is_abc', sourceVersion: upper, stats: { maxHp: 99 } };
  const remember = record => ui.rememberWaveEnemies([{ enemyKey: record.key, rogueRecord: record }]);
  remember(extra);
  ui.setContent(content(lower));
  assert.equal(ui.lookup('enemies', extra.key), null);
  ui.setContent(content(upper));
  remember({ ...extra, key: native.key });
  assert.equal(ui.lookup('enemies', extra.key), extra);
  assert.equal(ui.lookup('enemies', native.key), native);
  assert.equal(ui.lookupRaw('enemies', extra.key), null);
  assert.deepEqual(ui.list('enemies'), [native]);
  ui.clearWaveEnemies();
  assert.equal(ui.lookup('enemies', extra.key), null);
});

test('the two halves show sourced handbook abilities separately from implemented combat hooks', async () => {
  const { createRogueCodex } = await import('../server/http/rogueCodex.js');
  const codex = createRogueCodex({ data: getVersionData, entry: versionById });
  for (const id of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
    const rows = JSON.parse((await codex(id)).body);
    assert.equal(rows.filter(r => r.implementedEffects).length, 626);
    assert.equal(rows.filter(r => r.abilities?.length).length, 555);
    assert.ok(!rows.some(r => r.skills || r.talents || r.rogueChildren));
    const { all } = projectCodex(rows, k => getVersionData(id).enemies[k]);
    const find = name => all.find(r => r.codexName === name);
    assert.ok(find('伤心的大锁').implementedEffects.join('').includes('屏障'));
    assert.ok(find('“剧团喉舌”').abilities.some(v => v.text.includes('无敌')));
    assert.ok(!find('“剧团喉舌”').implementedEffects.join('').includes('无敌'));
    assert.equal(find('痛楚化身2').abilitySource, 'page');
    assert.equal(find('“中点”A').abilitySource, 'stage');
    assert.equal(find('全息影像').abilitySource, 'alias');
    assert.ok(find('酒类爱好者').abilities.some(v => v.format === 'SILENCE'));
  }
});
