// One administrator-owned rule set for all third-season crisis rooms. Only a new match takes a
// snapshot. Never send an admin draft or per-enemy prices to an unrelated match host.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultCrisisOffer, isCrisisTroop } from './crisisPricing.js';
import { rogueBattleEnemies, rogueEnemy, standalone } from './rogue/battle.js';

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const integer = (v, min, max) => Number.isSafeInteger(v) && min <= v && v <= max;
const rate = v => Number.isFinite(v) && v >= 0 && v <= 100 && Math.round(v * 100) / 100 === v;
const fields = { price: [1, 500], unlock: [1, 14], limit: [0, 60] };
const validConfig = (c, names) => object(c) && Object.keys(c).length === 4
  && rate(c.lossRate) && rate(c.bountyRate) && object(c.budgets) && object(c.enemies)
  && Object.entries(c.budgets).every(([k, n]) => /^(?:[1-9]|1[0-4])$/.test(k) && integer(n, 0, 500))
  && Object.entries(c.enemies).every(([k, rule]) => (!names || names.has(k)) && object(rule)
    && Object.keys(rule).length > 0 && Object.entries(rule).every(([f, v]) =>
      Object.hasOwn(fields, f) && integer(v, fields[f][0], fields[f][1])));

function fail(code) { throw Object.assign(new Error(code), { code }); }

function read(file) {
  try {
    const state = JSON.parse(readFileSync(file, 'utf8'));
    if (state?.version !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0
      || !validConfig(state.config)) throw new Error('Invalid crisis balance file');
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { version: 1, revision: 0, config: { budgets: {}, enemies: {}, lossRate: 1, bountyRate: 1 } };
  }
}

function write(file, state) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(tmp, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
    renameSync(tmp, file);
  } catch {
    rmSync(tmp, { force: true });
    fail('EDIT_FAILED');
  }
}

function catalog(versions, icon) {
  const names = new Map();
  const typeNames = {};
  function add(key, name, record, fly, types, themes) {
    const { rank } = record;
    if (!name || !isCrisisTroop(record)) return;
    const offer = defaultCrisisOffer(record);
    const row = names.get(name) ?? { name, rank, fly, icon: null, types: [], themes: [],
      defaultPrice: offer.price, defaultLimit: offer.limit };
    if (offer.price !== row.defaultPrice || offer.limit !== row.defaultLimit) {
      row.defaultVariants ??= [{ price: row.defaultPrice, limit: row.defaultLimit }];
      if (!row.defaultVariants.some(v => v.price === offer.price && v.limit === offer.limit)) row.defaultVariants.push(offer);
    }
    row.icon ??= icon(key);
    for (const id of types) if (!row.types.includes(id)) row.types.push(id);
    for (const id of themes) if (!row.themes.includes(id)) row.themes.push(id);
    names.set(name, row);
  }
  for (const id of versions.ids) {
    if (versions.entry(id)?.season !== 'act3autochess') continue;
    const raw = versions.data(id);
    if (!raw) continue;
    const gd = { raw };
    for (const [k, v] of Object.entries(raw.factions.types)) typeNames[k] = v.name;
    for (const [key, e] of Object.entries(raw.enemies)) {
      if (!e.acTypes?.length || !standalone(gd, key, e)) continue;
      add(e.iconId ?? key, e.name.trim(), e, e.isFlyEnemy ?? (e.stats.motion === 'FLY'), e.acTypes, []);
    }
    for (const e of rogueBattleEnemies(gd)) {
      const record = raw.enemies[e.enemyKey] ?? rogueEnemy(gd, e.enemyKey);
      add(e.iconKey, e.name, record, e.fly, [], e.themes);
    }
  }
  return { names, typeNames };
}

export function createCrisisBalance({ file, versions, publicDir, assetIndex }) {
  let state = read(file);
  let cache;
  const icon = key => {
    if (!/^enemy_[a-z0-9_]+$/i.test(key)) return null;
    for (const k of new Set([key, key.replace(/_\d+$/, '')])) {
      const path = 'assets/enemy/icon/' + k + '.png';
      if (assetIndex?.hashOf(path) || existsSync(join(publicDir, path))) return '/' + path;
    }
    return null;
  };
  function roster() {
    if (!cache || cache.generation !== assetIndex?.generation) {
      const { names, typeNames } = catalog(versions, icon);
      cache = { generation: assetIndex?.generation, names, typeNames, enemies: [...names.values()] };
    }
    return cache;
  }
  function view() {
    const { typeNames, enemies, names } = roster();
    // Old prices for retired units must not block an unrelated save or appear in the editor.
    const config = structuredClone(state.config);
    for (const name of Object.keys(config.enemies)) if (!names.has(name)) delete config.enemies[name];
    return { revision: state.revision, config, typeNames, enemies };
  }
  return {
    snapshot: () => structuredClone(state.config),
    view,
    save(body) {
      if (!object(body) || Object.keys(body).length !== 2 || !Number.isSafeInteger(body.revision)) fail('BAD_REQUEST');
      if (state.revision !== body.revision) fail('STALE_CONFIG');
      const { names } = roster();
      if (!names.size || !validConfig(body.config, names)) fail('INVALID_EDIT');
      const next = { version: 1, revision: state.revision + 1, config: structuredClone(body.config) };
      // Retain dormant overrides on disk. The editor only controls names currently in the pool.
      for (const [name, rule] of Object.entries(state.config.enemies)) {
        if (!names.has(name)) next.config.enemies[name] = rule;
      }
      write(file, next);
      state = next;
      return view();
    },
  };
}
