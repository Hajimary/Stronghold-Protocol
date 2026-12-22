#!/usr/bin/env node
// node tools/build-rogue-enemies.mjs [--check] [--handbook enemy_handbook_table.json]
//   [--database enemy_database.json --levels <levels/obt>] <index.json>
// Input: the five-theme enemy audit. Keep the numerical variants and their provenance outside
// the public data mounts and the simulation's content hash. No asset bytes, URLs or flavour text.

import assert from 'node:assert/strict';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const output = new URL('../server/rogue/roster.json', import.meta.url);
const damageFile = new URL('./damage.json', output);
const detailFile = new URL('./details.json', output);
const ranks = { 普通: 'NORMAL', 精英: 'ELITE', 领袖: 'BOSS' };

// Audit field → project field and fallback used by buildEnemies in tools/build-data.mjs.
// The first four fields already include the audit's documented zero substitutions.
const columns = {
  maxHp: ['maxHp'], atk: ['atk'], def: ['def'], magicResistance: ['res'],
  moveSpeed: ['moveSpeed', 1], baseAttackTime: ['bat', 1], attackSpeed: ['aspd', 100],
  massLevel: ['massLevel', 0], rangeRadius: ['rawRangeRadius', 0], lifePointReduce: ['lpr', 1],
  motion: ['motion', 'WALK'], epResistance: ['elementRes', 0], epDamageResistance: ['elementDmgRes', 0],
  hpRecoveryPerSec: ['hpRecoveryPerSec', 0], tauntLevel: ['tauntLevel', 0], applyWay: ['applyWay', 'NONE'],
};

function variantOf(source, id, entry, record) {
  const { name, role, level, prefab, icon, immune } = record;
  assert.ok(name?.trim() && Object.hasOwn(ranks, role) && Number.isInteger(level), `Invalid enemy: ${id}`);
  assert.ok(Object.hasOwn(source.models, prefab), `Unknown model key: ${prefab} (${id})`);
  assert.ok(icon === null || Object.hasOwn(source.avatars, icon), `Unknown icon key: ${icon} (${id})`);
  assert.equal(record.stats.length, source.statsFields.length, `Invalid stat count: ${id}`);

  const values = {};
  const unset = [];
  for (const [i, field] of source.statsFields.entries()) {
    const [key, fallback] = columns[field];
    const value = record.stats[i] ?? fallback;
    if (record.stats[i] === null) unset.push(field);
    if (key === 'motion') assert.ok(['WALK', 'FLY'].includes(value), `Invalid motion: ${id}`);
    else if (key === 'applyWay') assert.ok(['NONE', 'MELEE', 'RANGED', 'ALL'].includes(value), `Invalid applyWay: ${id}`);
    else assert.ok(Number.isFinite(value), `Invalid ${field}: ${id}`);
    values[key] = value;
  }
  const { applyWay, ...stats } = values;
  stats.immunities = Object.fromEntries(immune.map((key) => [key, true]));
  return {
    id, name, rank: ranks[role], level, handbookIndex: entry.code ?? null,
    prefabKey: prefab, iconKey: icon, hasModel: Boolean(source.models[prefab].source),
    applyWay, stats, ...(unset.length ? { unset } : {}),
  };
}

export function buildRogueEnemies(source) {
  const version = source.sources.v;
  assert.ok(typeof version === 'string' && version.length, 'Missing audit version');
  assert.deepEqual([...source.statsFields].sort(), Object.keys(columns).sort(), 'Unexpected audit columns');
  const scenes = source.scenes.map(({ code, k, title, path, ids }) => ({ code, k, title, path, ids }));
  assert.deepEqual([...new Set(scenes.map((s) => s.k))].sort(), ['1', '3', '4', '5', '6'], 'Unexpected themes');
  assert.equal(new Set(scenes.map((s) => s.code)).size, scenes.length, 'Duplicate scene codes');

  // Only identical configurations share storage. A single ID may have multiple names,
  // prefabs, ranks or stats. Keep the file-local flags even for otherwise identical rows.
  const variants = [];
  for (const [id, entry] of Object.entries(source.enemies)) {
    const byConfig = new Map();
    const seen = new Set();
    assert.ok(entry.records.length, `No references: ${id}`);
    for (const record of entry.records) {
      const { scene, spawn, origin, defaults, overrides } = record;
      assert.ok(Number.isInteger(scene) && scenes[scene] && !seen.has(scene), `Invalid/duplicate reference: ${id} @ ${scene}`);
      seen.add(scene);
      const variant = variantOf(source, id, entry, record);
      const key = JSON.stringify(variant);
      if (!byConfig.has(key)) byConfig.set(key, { ...variant, refs: [] });
      const ref = { scene, spawn, origin };
      if (defaults.length) ref.defaults = defaults;
      if (overrides.length) ref.overrides = overrides;
      byConfig.get(key).refs.push(ref);
    }
    variants.push(...byConfig.values());
  }
  assert.ok(variants.length, 'Empty enemy audit');
  return { version, scenes, variants };
}

// One line per scene or variant keeps diffs local on a new audit.
function serialize({ version, scenes, variants }) {
  const rows = (list) => list.map((item) => JSON.stringify(item)).join(',\n');
  return `{"version":${JSON.stringify(version)},"scenes":[\n${rows(scenes)}\n],"variants":[\n${rows(variants)}\n]}\n`;
}

// Same handbook damage classes as buildEnemies. A stage-local ID may point to a base prefab.
// Only the numeric audit's model-backed units need the additional classification.
export function damageClasses(roster, handbook) {
  const names = { PHYSIC: 'phys', MAGIC: 'arts', HEAL: 'heal', NO_DAMAGE: 'none', TRUE: 'true', ELEMENT: 'element' };
  const byKey = new Map();
  for (const v of roster.variants) {
    if (!v.hasModel) continue;
    const key = handbook.enemyData[v.id] ? v.id : v.prefabKey;
    const types = handbook.enemyData[key]?.damageType || [];
    if (!types.length) continue;
    assert.ok(types.every(id => Object.hasOwn(names, id)), 'Unknown damage type for ' + key);
    byKey.set(key, types.map(id => names[id]));
  }
  return Object.fromEntries([...byKey].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

// Look up exactly the stage record audited for the selected stats. Stage-local rows can use
// the same artwork as a different enemy, so neither the tags nor the page can be keyed by art.
function referenceDetails(ref, levels, record, handbook) {
  let tags = [];
  let volume, count;
  function apply(data) {
    if (data?.enemyTags?.m_defined) tags = data.enemyTags.m_value ?? [];
    const a = data?.attributes;
    if (a?.blockVolume?.m_defined) volume = a.blockVolume.m_value;
    if (a?.blockCnt?.m_defined) count = a.blockCnt.m_value;
  }
  assert.equal(ref.level, record.level, 'Level mismatch for ' + ref.id);
  if (ref.useDb) {
    assert.ok(levels?.some(l => l.level === ref.level), 'Missing database level for ' + ref.id);
    for (const l of levels) if (l.level <= ref.level) apply(l.enemyData);
  }
  apply(ref.overwrittenData);
  assert.ok(Array.isArray(tags) && tags.every(tag => /^[a-z]+$/.test(tag)), 'Unknown enemy tag for ' + ref.id);
  const blockCnt = volume > 0 ? volume : count;
  if (blockCnt != null) assert.ok(Number.isInteger(blockCnt) && blockCnt > 0);
  const base = handbook.enemyData[record.prefab];
  const code = base?.name?.trim() === record.name ? base.enemyIndex : null;
  // Compact only the repeated defaults. A missing page is explicit, never inferred from a name.
  const page = record.page?.trim() || null;
  return {
    ...(tags.length ? { tags } : {}),
    ...(blockCnt != null ? { blockCnt } : {}),
    ...(page !== record.name ? { page } : {}),
    ...(!handbook.enemyData[ref.id]?.enemyIndex && code ? { handbookIndex: code } : {}),
  };
}

// Most enemies have the same metadata at every stage. Keep exceptions by scene so a different
// form with the same ID cannot inherit another form's PRTS title or tags.
export async function buildRogueDetails(source, database, handbook, readScene) {
  const byKey = new Map(database.enemies.map(({ Key, Value }) => [Key, [...Value].sort((a, b) => a.level - b.level)]));
  const records = source.scenes.map(() => new Map());
  for (const [id, entry] of Object.entries(source.enemies)) {
    for (const record of entry.records) records[record.scene].set(id, record);
  }
  const details = new Map();
  for (const [scene, { path, code }] of source.scenes.entries()) {
    assert.ok(/^roguelike\/ro[13456]\/[a-zA-Z0-9_./-]+\.json$/.test(path) && !path.includes('..'), 'Invalid scene path');
    const { enemyDbRefs } = await readScene(path);
    const pending = records[scene];
    for (const ref of enemyDbRefs) {
      const record = pending.get(ref.id);
      assert.ok(record, 'Unknown stage reference ' + ref.id + ' @ ' + code);
      pending.delete(ref.id);
      const info = referenceDetails(ref, byKey.get(ref.id), record, handbook);
      if (!details.has(ref.id)) details.set(ref.id, info);
      else if (JSON.stringify(details.get(ref.id)) !== JSON.stringify(info)) details.set(ref.id + '@' + code, info);
    }
    assert.equal(pending.size, 0, 'Missing stage references @ ' + code);
  }
  // Keep empty overrides, which clear a non-empty default for a stage.
  const entries = [...details].filter(([key, info]) => key.includes('@') || Object.keys(info).length);
  return Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

function serializeMap(map) {
  const lines = Object.entries(map).map(([id, value]) => JSON.stringify(id) + ':' + JSON.stringify(value));
  return '{\n' + lines.join(',\n') + '\n}\n';
}

async function writeOrCheck(file, text, check) {
  if (check) {
    if (await readFile(file, 'utf8') !== text) throw new Error('Stale ' + file.pathname);
  } else {
    await mkdir(new URL('.', file), { recursive: true });
    const tmp = new URL(file.href + '.tmp-' + process.pid);
    await writeFile(tmp, text);
    await rename(tmp, file);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    check: { type: 'boolean' }, handbook: { type: 'string' }, database: { type: 'string' }, levels: { type: 'string' },
  } });
  if (positionals.length !== 1 || ((values.database || values.levels) && !(values.handbook && values.database && values.levels))) {
    throw new Error('Usage: node tools/build-rogue-enemies.mjs [--check] [--handbook <file> [--database <file> --levels <dir>]] <index.json>');
  }
  const source = JSON.parse(await readFile(positionals[0], 'utf8'));
  const roster = buildRogueEnemies(source);
  await writeOrCheck(output, serialize(roster), values.check);
  if (values.handbook) {
    const handbook = JSON.parse(await readFile(values.handbook, 'utf8'));
    const damage = damageClasses(roster, handbook);
    await writeOrCheck(damageFile, serializeMap(damage), values.check);
    if (values.database) {
      const db = JSON.parse(await readFile(values.database, 'utf8'));
      const details = await buildRogueDetails(source, db, handbook, async path => JSON.parse(await readFile(join(values.levels, path), 'utf8')));
      await writeOrCheck(detailFile, serializeMap(details), values.check);
    }
  }
  const { scenes, variants } = roster;
  const refs = variants.reduce((n, v) => n + v.refs.length, 0);
  console.log(`${values.check ? 'checked' : 'wrote'} ${scenes.length} scenes, ${Object.keys(source.enemies).length} enemies, ${variants.length} variants, ${refs} references`);
}
