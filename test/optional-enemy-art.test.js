// Every image and skeleton in these tests is generated locally. No downloaded art or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test } from 'node:test';
import { createAssetIndex } from '../server/http/assetIndex.js';
import { createManifestViews } from '../server/http/assetViews.js';
import { atlas, png, skel } from './helpers/pluginFixtures.js';

const model = 'enemy_10002_trtrsl';
const icon = 'enemy_10003_trwlpl';
const archiveOnly = 'enemy_10061_cjglon';
const notAnEnemy = 'enemy_999999_unrelated';
const spineDir = id => 'assets/spine/enemy/' + id;
const iconFile = id => 'assets/enemy/icon/' + id + '.png';

function fixture(t, enemies = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-optional-enemy-'));
  t.after(() => fs.rmSync(base, { force: true, recursive: true }));
  const publicDir = path.join(base, 'public');
  const dataDir = path.join(base, 'data');
  fs.mkdirSync(dataDir);
  const manifest = path.join(dataDir, 'assets.json');
  const initial = JSON.stringify({ enemies });
  fs.writeFileSync(manifest, initial);
  const write = (rel, bytes) => {
    const file = path.join(publicDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
  };
  function install(id, stem = id) {
    const dir = spineDir(id) + '/';
    write(dir + stem + '.skel', skel());
    write(dir + stem + '.atlas', atlas(['p.png', 'q.png']));
    write(dir + 'p.png', png());
    write(dir + 'q.png', png());
  }
  const views = index => createManifestViews({ dataDir, publicDir, index });
  return { publicDir, write, install, views, manifest, initial };
}

test('local enemy art populates the plain manifest once, without replacing existing art or publishing archive-only IDs', async t => {
  const old = { [model]: { icon: '/original.png' }, [icon]: { spine: { skel: '/original.skel' } } };
  const f = fixture(t, old);
  for (const id of [model, icon, archiveOnly, notAnEnemy]) {
    f.install(id, 'unit');
    f.write(iconFile(id), png());
  }
  const views = f.views(null);
  const [a, b] = await Promise.all([views.get('assets.json'), views.get('assets.json')]);
  assert.equal(a, b);
  const { enemies } = JSON.parse(a.body);
  assert.deepEqual(Object.keys(enemies).sort(), [model, icon]);
  assert.equal(enemies[model].icon, old[model].icon);
  assert.deepEqual(enemies[icon].spine, old[icon].spine);
  assert.equal(enemies[icon].icon, '/' + iconFile(icon));
  const s = enemies[model].spine;
  assert.equal(s.skel, '/' + spineDir(model) + '/unit.skel');
  assert.equal(s.atlas, '/' + spineDir(model) + '/unit.atlas');
  assert.deepEqual(s.textures, ['p', 'q'].map(p => '/' + spineDir(model) + '/' + p + '.png'));
  assert.equal(s.anims.idle, 'Idle');
  assert.equal(s.anims.attack.loop, 'Attack');
  assert.deepEqual(s.hits.Attack, [0.5]);
  assert.equal(s.animations.Attack, 0.5);
  assert.equal(fs.readFileSync(f.manifest, 'utf8'), f.initial);
  assert.equal(await views.get('assets.json'), a);
});

test('the entire optional model shares a validated hash and the icon keeps its own hash', async t => {
  const f = fixture(t);
  f.install(model);
  f.write(iconFile(model), png());
  const index = createAssetIndex({ publicDir: f.publicDir });
  t.after(() => index.close());
  const views = f.views(index);
  const get = async () => JSON.parse((await views.get('assets.json')).body).enemies[model];
  assert.equal((await get()).icon, '/' + iconFile(model));
  await index.refresh();
  const { spine, icon: url } = await get();
  const dir = spineDir(model);
  const files = [model + '.skel', model + '.atlas', 'p.png', 'q.png'].map(p => dir + '/' + p);
  const hash = index.modelHash(files);
  assert.ok(hash);
  for (const rel of files) assert.ok(index.urlHashOk(rel, fs.statSync(path.join(f.publicDir, rel)), hash));
  assert.deepEqual([spine.skel, spine.atlas, ...spine.textures], files.map(f => f.replace('assets/', '/assets/~' + hash + '/')));
  assert.equal(url, '/assets/~' + index.hashOf(iconFile(model)) + '/enemy/icon/' + model + '.png');
});

test('an incomplete, invalid or unsafe model does not disable its valid icon or register a partial model', async t => {
  const f = fixture(t);
  const stem = spineDir(model) + '/' + model;
  const dir = spineDir(model) + '/';
  f.write(iconFile(model), png());
  for (const bad of [
    () => f.write(stem + '.atlas', atlas(['p.png', 'not-installed.png'])),
    () => f.write(stem + '.atlas', atlas(['../external.png'])),
    () => f.write(stem + '.atlas', atlas(['p.png'], 8)),
    () => f.write(dir + 'p.png', png().subarray(0, 27)),
    () => f.write(stem + '.skel', Buffer.from('not a skeleton')),
    () => f.write(stem + '.skel', skel({ animations: {} })),
    () => {
      const page = path.join(f.publicDir, dir, 'p.png');
      fs.unlinkSync(page);
      fs.symlinkSync(path.join(f.publicDir, iconFile(model)), page);
    },
  ]) {
    f.install(model);
    bad();
    const view = await f.views(null).get('assets.json');
    assert.deepEqual(JSON.parse(view.body).enemies, { [model]: { icon: '/' + iconFile(model) } });
  }
});

test('no optional view for truncated icons, linked directories or when the manifest already covers the installation', async t => {
  const f = fixture(t, { [icon]: { icon: '/kept.png' } });
  f.write(iconFile(icon), png());
  f.write(iconFile(model), png().subarray(0, 27));
  f.write('elsewhere/' + model + '.skel', skel());
  f.write('elsewhere/' + model + '.atlas', atlas(['p.png']));
  f.write('elsewhere/p.png', png());
  fs.mkdirSync(path.join(f.publicDir, 'assets/spine'), { recursive: true });
  fs.mkdirSync(path.join(f.publicDir, 'other'));
  fs.symlinkSync(path.join(f.publicDir, 'elsewhere'), path.join(f.publicDir, 'other', model), 'dir');
  fs.symlinkSync(path.join(f.publicDir, 'other'), path.join(f.publicDir, 'assets/spine/enemy'), 'dir');
  assert.equal(await f.views(null).get('assets.json'), null);
});
