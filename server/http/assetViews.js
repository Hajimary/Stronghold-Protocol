// server/http/assetViews.js — the served manifests (host bandwidth, layer 1; docs/ASSETS.md "The served manifests"):
// data/assets.json, data/local-assets.json and data/local-fx.json (the official battle effects' file list, DESIGN §33 —
// kept out of local-assets.json: ~8,800 entries) as this server hands them out, every art URL carrying the content hash
// of its file as its first segment (shared/assetPaths.js) — `/assets/char/avatar/x.png` →
// `/assets/~<hash>/char/avatar/x.png`, `/fonts/~<hash>/…` — so the browser keeps the file for a year and asks again
// only when the bytes change. Audio keeps the `/assets/~<hash>/audio/….mp3` form: public/js/media.js turns it into
// `/media/~<hash>/…` when it fetches it.
//
//   * A Spine model's skeleton, atlas and pages carry ONE hash, that of the model (assetIndex.js models): pixi-spine
//     finds the atlas by the skeleton's name and the pages next to the atlas, so their URLs share a folder. A model is
//     every `{ skel, atlas, textures }` object of data/assets.json (chars' front / back, tokens, enemies) and every
//     `spine/…` group of data/local-assets.json (the files a `spineLocal` record names).
//   * A URL the index has no hash for (not on disk, not hashed yet) stays as it is.
//   * The committed data/assets.json is never written: a view is built in memory from the file and the index, again
//     when either changes (the file's size / mtime, the index's generation), and once after every index build, so the
//     index knows the model lists before any page asks.
//   * Optional local operator chars merge into the served assets manifest before cosmetic layers (§34.28).
//     Without hashing they use plain URLs. Without local chars or a ready index, files go out as they are.

import fsp from 'node:fs/promises';
import path from 'node:path';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { hashedPath } from '../../shared/assetPaths.js';
import { MINER, UNITED } from '../../shared/united.js';
import { hash16 } from './assetIndex.js';
import { noopLog } from './config.js';
import { enemyArtCandidates, readEnemyArt } from './optionalEnemyArt.js';
import { bindEnemyAliases, bindEnemyForms } from '../rogue/art.js';
import { loadRogueRoster } from '../rogue/codex.js';
import { mergeLocalChars } from '../plugins/artReferences.js';
export { mergeLocalChars } from '../plugins/artReferences.js';

/** The manifests that have a view, by their name under data/. */
export const VIEW_MANIFESTS = Object.freeze(['assets.json', 'local-assets.json', 'local-fx.json']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ART_URL = /^\/(?:assets|fonts)\/./;

/** URL path of a manifest → the index's rel path ('/assets/a%20b.png' → 'assets/a b.png'), or null. */
export function relOf(url) {
  if (typeof url !== 'string' || !ART_URL.test(url) || /[?#]/.test(url)) return null;
  let p;
  try { p = decodeURIComponent(url); } catch { return null; }
  if (p.includes('\0') || p.includes('\\')) return null;
  const segs = p.slice(1).split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
  return segs.join('/');
}

/** Both binary and JSON skeletons resolve their atlas and textures relative to one hashed URL. */
const skeletonExt = /\.(?:skel|json)$/;
const isSpine = (o) => isObj(o) && typeof o.skel === 'string' && o.skel.startsWith('/') && skeletonExt.test(o.skel);

/** The URLs of a Spine object: skeleton, atlas, pages (the `<skel name>.png` when it lists none). */
function spineUrls(o) {
  const out = [o.skel];
  if (typeof o.atlas === 'string' && o.atlas) out.push(o.atlas);
  const pages = Array.isArray(o.textures) ? o.textures.filter((u) => typeof u === 'string' && u) : [];
  out.push(...(pages.length ? pages : [o.skel.replace(skeletonExt, '.png')]));
  return out;
}

/**
 * The served copy of a manifest and its model lists. `index`: hashOf(rel) / modelHash(rels) of assetIndex.js.
 * @param {any} doc the parsed manifest (not changed)
 * @param {'assets.json'|'local-assets.json'|'local-fx.json'} name
 * @param {{ hashOf: (rel: string) => string | null, modelHash: (rels: string[]) => string | null }} index
 * @returns {{ doc: any, models: string[][], hashed: number, plain: number }}
 */
export function rewriteManifest(doc, name, index) {
  const models = [];
  let hashed = 0;
  let plain = 0;
  const own = (url) => {
    const rel = relOf(url);
    const h = rel ? index.hashOf(rel) : null;
    if (h) { hashed++; return hashedPath(url, h); }
    if (rel) plain++;
    return url;
  };
  /** All URLs of one model with the model's hash (or all left plain when a member is unknown). */
  const model = (urls) => {
    const rels = urls.map(relOf);
    if (rels.some((r) => !r)) return null;
    models.push(rels);
    const h = index.modelHash(rels);
    if (!h) { plain += urls.length; return null; }
    hashed += urls.length;
    return h;
  };
  const walk = (v) => {
    if (typeof v === 'string') return ART_URL.test(v) ? own(v) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (!isObj(v)) return v;
    if ((name === 'assets.json' || name === 'local-assets.json') && isSpine(v)) {
      const h = model(spineUrls(v));
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (h && k === 'skel') out[k] = hashedPath(x, h);
        else if (h && k === 'atlas' && typeof x === 'string') out[k] = hashedPath(x, h);
        else if (h && k === 'textures' && Array.isArray(x)) out[k] = x.map((u) => (typeof u === 'string' ? hashedPath(u, h) : u));
        else out[k] = walk(x);
      }
      return out;
    }
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = walk(x);
    return out;
  };
  if (name === 'local-assets.json' && isObj(doc) && isObj(doc.groups)) {
    const groups = {};
    for (const [g, entries] of Object.entries(doc.groups)) {
      if (g.startsWith('spine/') && isObj(entries)) {
        const names = Object.keys(entries).filter((n) => isObj(entries[n]) && typeof entries[n].path === 'string').sort();
        const [, kind, id, face] = g.split('/');
        const operator = kind === 'char' ? doc.chars?.[id]?.spine?.[face] : null;
        // The same model appears in chars and groups: use its skeleton/atlas/pages order in both views.
        const urls = isSpine(operator) ? spineUrls(operator) : names.map((n) => entries[n].path);
        const h = urls.length ? model(urls) : null;
        groups[g] = {};
        for (const [n, e] of Object.entries(entries)) {
          groups[g][n] = h && isObj(e) && typeof e.path === 'string' ? { ...e, path: hashedPath(e.path, h) } : walk(e);
        }
      } else groups[g] = walk(entries);
    }
    return { doc: { ...walk({ ...doc, groups: null }), groups }, models, hashed, plain };
  }
  return { doc: walk(doc), models, hashed, plain };
}

// Optional single-page base model (§37.471). It is installed independently of the battle manifest.
const vigilBuildPath = '/assets/spine/op/char_427_vigil/build/build_char_427_vigil';
const vigilBuild = {
  skel: vigilBuildPath + '.skel', atlas: vigilBuildPath + '.atlas', textures: [vigilBuildPath + '.png'],
  pma: false, atlasPageSize: 592, anims: { idle: 'Relax', move: { loop: 'Move' } }, animations: { Relax: 13.333, Move: 10.667 },
};

// KG01 (团结一心) is a friendly token. Its single-page export is Spine 3.8 JSON even though it is named .skel.
const minerPath = '/assets/spine/token/' + MINER + '/' + MINER;
const minerModel = {
  skel: minerPath + '.skel', atlas: minerPath + '.atlas', textures: [minerPath + '.png'],
  pma: false, atlasPageSize: 252, skelFormat: 'json',
  anims: { idle: 'Idle', deploy: 'Start', move: { loop: 'Move' }, attack: { loop: 'Attack' }, die: 'Die' },
  animations: { Start: 1.3, Idle: 1.3333, Move: 1, Attack: 1.5333, Die: 1, Default: 0 },
  events: ['OnAttack'], hits: { Attack: [0.5667] },
};
const columbiaIcon = '/assets/bond/columbiaShip.webp';
const knightAvatar = '/assets/band/' + LAST_KNIGHT + '.webp';
const unitedAvatar = '/assets/band/' + UNITED + '.webp';

/**
 * The views of one server.
 * @param {{ dataDir: string, publicDir?: string, index?: ReturnType<typeof import('./assetIndex.js').createAssetIndex> | null, log?: object }} opts
 */
export function createManifestViews({ dataDir, publicDir, index, log = noopLog }) {
  const dir = path.resolve(dataDir);
  // Check once on server start. An incomplete installation should make no client requests.
  const installed = urls => publicDir && Promise.all(urls.map(async url => {
    const file = await fsp.stat(path.join(publicDir, url)).catch(() => null);
    return file?.isFile() && file.size > 0;
  })).then(files => files.every(Boolean));
  const buildReady = installed(spineUrls(vigilBuild));
  const minerReady = installed(spineUrls(minerModel));
  const avatarReady = installed([unitedAvatar]);
  const columbiaReady = installed([columbiaIcon]);
  const knightReady = installed([knightAvatar]);
  const enemyFiles = publicDir && enemyArtCandidates(publicDir);
  let enemyArt;
  /** @type {Map<string, { key: string, view: { body: Buffer, hash: string, hashed: number, plain: number } | null, models: string[][] }>} */
  const cache = new Map();
  /** @type {Map<string, Promise<any>>} */
  const pending = new Map();
  const warned = new Set();

  const pushModels = () => index?.setModels([...cache.values()].flatMap((c) => c.models));
  const plainIndex = { hashOf: () => null, modelHash: () => null };

  /** Build a hashed view or a plain local-operator merge; otherwise leave ordinary file serving alone. */
  async function build(name) {
    // Local operator art also works with SP_ASSET_INDEX=0 and during the initial hash scan.
    const localFile = path.join(dir, 'local-assets.json');
    const localStat = name === 'assets.json' ? await fsp.stat(localFile).catch(() => null) : null;
    const indexed = index?.ready && index.size > 0;
    const includeBuild = name === 'assets.json' && await buildReady;
    const includeMiner = name === 'assets.json' && await minerReady;
    const includeAvatar = name === 'assets.json' && await avatarReady;
    const includeColumbia = name === 'assets.json' && await columbiaReady;
    const includeKnight = name === 'assets.json' && await knightReady;
    const enemyCandidates = name === 'assets.json' && await enemyFiles;
    let customArt = includeBuild || includeMiner || includeAvatar || includeKnight || includeColumbia;
    if (!indexed && !localStat && !customArt && (!enemyCandidates || enemyArt?.length === 0)) return null;
    const file = path.join(dir, name);
    const st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile()) {
      if (cache.delete(name)) pushModels();
      return null;
    }
    const key = `${index?.generation || 0}|${st.size}|${st.mtimeMs}|${localStat?.size || 0}|${localStat?.mtimeMs || 0}`;
    const hit = cache.get(name);
    if (hit && hit.key === key) return hit.view;
    let doc;
    try {
      doc = JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch (e) {
      if (!warned.has(name)) { warned.add(name); log.warn?.(`[assets] data/${name} unreadable (${e?.message || e}); served as it is`); }
      cache.set(name, { key, view: null, models: [] });
      pushModels();
      return null;
    }
    if (enemyCandidates && isObj(doc?.enemies)) {
      // Reuse parsed clips between the plain and indexed views, even as other assets change.
      enemyArt ??= await readEnemyArt(publicDir, enemyCandidates, doc.enemies, log).catch((e) => {
        log.warn?.(`[assets] optional enemy art unavailable (${e.message})`);
        return [];
      });
      const added = new Set();
      for (const { id, kind, value } of enemyArt) {
        const entry = doc.enemies[id] ??= {};
        if (entry[kind]) continue;
        entry[kind] = value;
        if (kind === 'spine') added.add(id);
        customArt = true;
      }
      if (added.size) {
        bindEnemyForms(doc.enemies, added);
        bindEnemyAliases(doc.enemies, (await loadRogueRoster()).variants);
      }
    }
    if (!indexed && !localStat && !customArt) return null;
    if (localStat) {
      let local;
      try { local = JSON.parse(await fsp.readFile(localFile, 'utf8')); } catch { /* optional local art */ }
      const merged = mergeLocalChars(doc, local);
      if (!indexed && merged === doc && !customArt) return null;
      doc = merged;
    }
    if (includeBuild && isObj(doc?.chars?.char_427_vigil?.spine)) doc.chars.char_427_vigil.spine.build = vigilBuild;
    if (includeMiner && isObj(doc?.tokens)) doc.tokens[MINER] = { spine: minerModel };
    if (includeAvatar && isObj(doc?.bands)) doc.bands[UNITED] = unitedAvatar;
    if (includeColumbia && isObj(doc?.bonds)) doc.bonds.columbiaShip = columbiaIcon;
    if (includeKnight && isObj(doc?.bands)) doc.bands[LAST_KNIGHT] = knightAvatar;
    // one synchronous step: the view and the model lists the index checks a model's URLs against
    const { doc: out, models, hashed, plain } = rewriteManifest(doc, name, indexed ? index : plainIndex);
    const body = Buffer.from(JSON.stringify(out));
    const view = { body, hash: hash16(body), hashed, plain };
    cache.set(name, { key, view, models });
    pushModels();
    return view;
  }

  /** The view of `name` (one build at a time per manifest). */
  function get(name) {
    if (!VIEW_MANIFESTS.includes(name)) return Promise.resolve(null);
    const running = pending.get(name);
    if (running) return running;
    const p = build(name).catch((e) => { log.error?.('[assets] manifest view failed', e); return null; }).finally(() => pending.delete(name));
    pending.set(name, p);
    return p;
  }

  const rebuildAll = () => Promise.all(VIEW_MANIFESTS.map(get));
  // after every build that changed the hashes (and the first one): the views, and with them the index's model lists
  index?.onChange(() => { rebuildAll(); });
  index?.whenReady().then(() => rebuildAll(), () => {});

  return {
    get,
    rebuildAll,
    stats() {
      const out = {};
      for (const [name, c] of cache) out[name] = c.view ? { bytes: c.view.body.length, hashed: c.view.hashed, plain: c.view.plain } : null;
      return out;
    },
  };
}
