// Optional, host-supplied art for the five expedition themes. Only the in-memory manifest changes.
// Inventory once, defer the roster and Spine parser until a previously unlisted candidate exists.
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseAtlas } from '../../tools/assets/atlas.mjs';
import { validate, pngSize } from '../../tools/assets/formats.mjs';
import { parseSkel, parseSkelJson } from '../../tools/assets/skel.mjs';
import { resolveRoles } from '../../tools/assets/anim-roles.mjs';
import { loadRogueRoster } from '../rogue/codex.js';

const MODELS = 'assets/spine/enemy';
const ICONS = 'assets/enemy/icon';
const limits = { atlas: 1024 * 1024, png: 16 * 1024 * 1024, skel: 8 * 1024 * 1024, json: 8 * 1024 * 1024 };

// A directory, including any component below public/, must be a real directory, never a link.
async function children(root, rel) {
  let dir = root;
  for (const name of rel.split('/')) {
    dir = path.join(dir, name);
    if (!(await fs.lstat(dir).catch(() => null))?.isDirectory()) return [];
  }
  return fs.readdir(dir, { withFileTypes: true }).catch(() => []);
}

async function readFile(dir, name, kind) {
  const file = path.join(dir, name);
  const st = await fs.lstat(file);
  if (!st.isFile() || !st.size || st.size > limits[kind]) throw new Error('invalid file');
  const bytes = await fs.readFile(file);
  if (bytes.length !== st.size || !validate(kind, bytes)) throw new Error('invalid ' + kind);
  return bytes;
}

async function readModel(root, id) {
  const rel = MODELS + '/' + id;
  const entries = await children(root, rel);
  const skeletons = entries.filter(d => d.isFile() && /^[a-z0-9_-]+\.(?:skel|json)$/.test(d.name));
  // A model need not share its directory's name, but the client resolves the atlas from the skeleton.
  const file = skeletons.find(d => d.name === id + '.skel') || skeletons.find(d => d.name === id + '.json')
    || (skeletons.length === 1 && skeletons[0]);
  if (!file) throw new Error('missing or ambiguous skeleton');
  const dir = path.join(root, rel);
  const atlas = file.name.replace(/\.(?:skel|json)$/, '.atlas');
  const { pages } = parseAtlas((await readFile(dir, atlas, 'atlas')).toString('utf8'));
  const textures = [];
  const regions = new Set();
  if (!pages.length || pages.length > 32) throw new Error('invalid atlas');
  for (const p of pages) {
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.png$/.test(p.name)) throw new Error('invalid atlas page');
    const size = pngSize(await readFile(dir, p.name, 'png'));
    const declared = p.fields.size?.replace(/\s/g, '');
    if (declared && declared !== size.width + ',' + size.height) throw new Error('atlas size mismatch');
    textures.push('/' + rel + '/' + p.name);
    for (const region of p.regions) regions.add(region.trim());
  }
  if (new Set(textures).size !== textures.length) throw new Error('duplicate atlas page');
  const sk = file.name.endsWith('.json')
    ? parseSkelJson((await readFile(dir, file.name, 'json')).toString('utf8'), regions)
    : parseSkel(await readFile(dir, file.name, 'skel'), regions);
  if (!/^3\.8\./.test(sk.version) || !sk.animations.length || sk.missingRegions.length) throw new Error('incompatible skeleton or atlas');
  const anims = resolveRoles(sk.animations, { durations: sk.durations, numberedSkills: true });
  return {
    skel: '/' + rel + '/' + file.name, atlas: '/' + rel + '/' + atlas, textures, filesVerified: true,
    pma: pages.every(p => p.fields.pma === 'true'), anims,
    animations: sk.durations, hits: sk.hits, events: sk.events, bounds: sk.bounds,
  };
}

async function readIcon(root, id, preview) {
  const file = id + (preview ? '.preview.png' : '.png');
  await readFile(path.join(root, ICONS), file, 'png');
  return '/' + ICONS + '/' + file;
}

/** A candidate list independent of the hash index (also works with SP_ASSET_INDEX=0). */
export async function enemyArtCandidates(root) {
  const [models, icons] = await Promise.all([children(root, MODELS), children(root, ICONS)]);
  const files = [];
  for (const d of models) if (d.isDirectory() && /^enemy_\d+_[a-z0-9_]+$/i.test(d.name)) files.push({ id: d.name, kind: 'spine' });
  for (const d of icons) {
    const match = /^(enemy_\d+_[a-z0-9_]+)(\.preview)?\.png$/i.exec(d.name);
    if (d.isFile() && match) files.push({ id: match[1], kind: 'icon', ...(match[2] ? { preview: true } : {}) });
  }
  return files.length ? files : null;
}

/** Read only missing entries. A bad optional file should never suppress a working icon, animation or manifest. */
export async function readEnemyArt(root, files, enemies, log) {
  const candidates = files.filter(({ id, kind }) => !enemies[id]?.[kind]);
  if (!candidates.length) return [];
  const allowed = { spine: new Set(), icon: new Set() };
  for (const v of (await loadRogueRoster()).variants) if (v.hasModel) {
    allowed.spine.add(v.prefabKey);
    allowed.icon.add(v.iconKey || v.prefabKey);
  }
  const result = [];
  // A locally rendered portrait is only used if no valid dedicated portrait exists.
  candidates.sort((a, b) => Number(!!a.preview) - Number(!!b.preview));
  async function inspect({ id, kind, preview }) {
    if (!allowed[kind].has(id)) return null;
    try {
      const value = kind === 'icon' ? await readIcon(root, id, preview) : await readModel(root, id);
      return { id, kind, value };
    } catch (e) {
      log.warn?.(`[assets] skipped optional ${kind} for ${id} (${e.code || e.message})`);
      return null;
    }
  }
  // Overlap file reads without loading the whole roster into memory. Preserve the priority
  // order even if a preview's read finishes before its matching dedicated portrait.
  const icons = new Set();
  const batch = 6;
  for (let i = 0; i < candidates.length; i += batch) {
    const checked = await Promise.all(candidates.slice(i, i + batch).map(inspect));
    for (const item of checked) {
      if (!item || (item.kind === 'icon' && icons.has(item.id))) continue;
      result.push(item);
      if (item.kind === 'icon') icons.add(item.id);
    }
  }
  return result;
}
