// Convert an extracted, host-provided enemy export into a self-contained assets/ overlay.
// No network, CSV names, downloaded status flags, handbook text or source paths enter the server.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { enemyArtCandidates, readEnemyArt } from '../server/http/optionalEnemyArt.js';
import { loadRogueRosterSync } from '../server/rogue/codex.js';
import { normalizeAtlas, parseAtlas } from './assets/atlas.mjs';
import { pngSize } from './assets/formats.mjs';

const assetKey = /^enemy_\d+_[a-z0-9_]+$/;
const entries = dir => readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
const folders = dir => entries(dir).filter(d => d.isDirectory()).map(d => d.name);

function read(dir, name) {
  const file = join(dir, name);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error('Invalid asset ' + file);
  return readFileSync(file);
}

// CSV contains several names per enemy ID, several IDs per prefab and sometimes different icons
// for one prefab. Only the curated roster determines which IDs can be installed.
function inventory(source) {
  const prefabs = new Set(), byId = new Map(), icons = new Set();
  for (const v of loadRogueRosterSync().variants) if (v.hasModel) {
    prefabs.add(v.prefabKey);
    icons.add(v.iconKey || v.prefabKey);
    if (!byId.has(v.id)) byId.set(v.id, new Set());
    byId.get(v.id).add(v.prefabKey);
  }
  const models = new Map(), portraits = new Map();
  const main = join(source, 'enemy_assets');
  const extra = join(source, '错误排序补全', 'enemy_assets');
  function addModel(dir, id, supplement) {
    const files = entries(dir).filter(f => f.isFile()).map(f => f.name);
    const atlases = files.filter(f => f.endsWith('.atlas'));
    const stem = atlases[0]?.slice(0, -6);
    if (atlases.length !== 1 || !assetKey.test(stem)) throw new Error('Missing or ambiguous atlas in ' + dir);
    // A PRTS folder is a page title. The file it identifies belongs to the shared prefab.
    // For regular folders a mismatched stem may instead be another unit's base skin.
    const key = supplement ? stem : prefabs.has(id) ? id : byId.get(id)?.has(stem) ? stem : null;
    if (!prefabs.has(key)) throw new Error('Unknown model ' + dir);
    const previous = models.get(key);
    if (previous && !supplement) throw new Error('Conflicting model directories for ' + key);
    const skeleton = [stem + '.skel', stem + '.json', stem].filter(name => files.includes(name));
    if (skeleton.length !== 1) throw new Error('Missing or ambiguous skeleton in ' + dir);
    if (previous) {
      if (!read(dir, skeleton[0]).equals(read(previous.dir, previous.file))) {
        throw new Error('Conflicting supplemental skeleton for ' + key);
      }
      return; // Keep the main atlas and premultiplied pages together.
    }
    models.set(key, { dir, stem, file: skeleton[0], supplement });
  }
  const iconKeys = [...icons].sort((a, b) => b.length - a.length);
  const formKeys = [...byId.keys()].sort((a, b) => b.length - a.length);
  function addIcons(dir, supplement) {
    for (const f of entries(dir)) {
      if (!f.isFile() || !f.name.endsWith('.png')) continue;
      const stem = f.name.slice(0, -4);
      // In 错误排序补全 the files are named after individual forms but contain the page's
      // default portrait. Never install it as the dedicated icon for a different form.
      const keys = supplement ? formKeys : iconKeys;
      const id = keys.find(k => stem === k || stem.startsWith(k + '_'));
      const base = byId.get(id);
      const key = supplement ? (base?.size === 1 ? [...base][0] : null) : id;
      if (!icons.has(key)) throw new Error('Unknown icon ' + f.name);
      if (portraits.has(key)) {
        if (!supplement) throw new Error('Conflicting portraits for ' + key);
        continue;
      }
      portraits.set(key, { dir, file: f.name });
    }
  }
  for (const id of folders(join(main, 'models'))) addModel(join(main, 'models', id), id, false);
  addIcons(join(main, 'avatars'), false);
  const pages = join(extra, 'models_prts');
  if (existsSync(pages)) for (const page of folders(pages)) addModel(join(pages, page), page, true);
  if (existsSync(join(extra, 'avatars'))) addIcons(join(extra, 'avatars'), true);
  if (!models.size) throw new Error('No compatible enemy models');
  return { models, portraits };
}

function writeModel(out, key, { dir, stem, file, supplement }) {
  const target = join(out, 'spine', 'enemy', key);
  mkdirSync(target, { recursive: true });
  const ext = file.endsWith('.skel') ? '.skel' : '.json';
  writeFileSync(join(target, stem + ext), read(dir, file));
  const atlas = read(dir, stem + '.atlas').toString('utf8');
  const sizes = new Map();
  for (const { name } of parseAtlas(atlas).pages) {
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.png$/.test(name)) throw new Error('Invalid atlas page in ' + dir);
    const image = read(dir, name);
    sizes.set(name, pngSize(image));
    writeFileSync(join(target, name), image);
  }
  // This export uses premultiplied textures, except the straight-alpha PRTS version of 痛楚化身.
  const pma = !(supplement && key === 'enemy_2146_cadesd');
  const normalized = normalizeAtlas(atlas, { pageSize: name => sizes.get(name), pma });
  writeFileSync(join(target, stem + '.atlas'), normalized.text);
  return ext;
}

/** Output is a new directory containing assets/, never an in-place rewrite of a running installation. */
export async function importRogueArt(source, destination) {
  const dest = resolve(destination);
  if (existsSync(dest)) throw new Error('Choose a new output directory');
  const { models, portraits } = inventory(source);
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = mkdtempSync(join(dirname(dest), '.rogue-art-'));
  try {
    const out = join(tmp, 'assets');
    let json = 0;
    for (const [key, spec] of models) if (writeModel(out, key, spec) === '.json') json++;
    const icons = join(out, 'enemy', 'icon');
    mkdirSync(icons, { recursive: true });
    for (const [id, { dir, file }] of portraits) writeFileSync(join(icons, id + '.png'), read(dir, file));
    const files = await enemyArtCandidates(tmp);
    const valid = await readEnemyArt(tmp, files, {}, console);
    if (valid.length !== models.size + portraits.size) throw new Error('One or more files failed the server asset check');
    renameSync(tmp, dest);
    return { models: models.size, json, icons: portraits.size };
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , source, target] = process.argv;
  if (!source || !target) throw new Error('Usage: node tools/import-rogue-art.mjs <extracted csv folder> <new output folder>');
  console.log(await importRogueArt(resolve(source), target));
}
