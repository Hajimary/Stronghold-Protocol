// Only explicit purchases / admin edits may introduce handbook records into a battle. These records
// have field-local keys, so a cheaper row cannot replace a native spawn of the very same enemy ID.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ROGUE_PREFIX } from '../../shared/rogueWave.js';
import { versionById } from '../../shared/versions.js';
import { buildRogueCodex, loadRogueRosterSync } from './codex.js';

const catalogs = new WeakMap();
const partKeys = new WeakMap();
let damage;

// Season tables also list friendly summons and scripted boss attachments as direct
// references (effect exclusions or branch entries). They cannot take an independent lane.
const attached = new Set([
  'enemy_9012_acloon', 'enemy_9024_acsgnt', 'enemy_9025_aclts', 'enemy_9026_acltm', 'enemy_9038_achest',
  'enemy_9016_acstmr', 'enemy_9027_acfnca', 'enemy_9028_acfncb',
]);

export function standalone(gd, key, enemy) {
  if (!enemy || enemy.hitArea || enemy.tokenOnly || attached.has(key)) return false;
  if (!partKeys.has(gd)) {
    const keys = new Set();
    for (const wave of Object.values(gd.raw.waves || {})) {
      for (const s of wave.spawns || []) if (s.tag === 'part') keys.add(s.key ?? s.enemyKey);
    }
    partKeys.set(gd, keys);
  }
  return !partKeys.get(gd).has(key);
}

// Several different forms (e.g. 空植体) share both an ID and level. Derive a stable, ASCII-only
// identity from the source ID and name, unaffected by catalog sorting or either half's other rows.
function independentRecord(row, native, version) {
  const key = ROGUE_PREFIX + row.key.slice(6).replace(/[^a-zA-Z0-9_]/g, '_')
    + '_' + createHash('sha256').update(row.name).digest('hex').slice(0, 10);
  const e = row.stats ? row : native;
  const { stats, rank, level, applyWay, handbookIndex } = e;
  const rangeRadius = applyWay === 'MELEE' ? 0 : Math.max(0, stats.rawRangeRadius ?? stats.rangeRadius ?? 0);
  const dmgTypes = stats.dmgTypes || damage[row.key] || damage[e.prefabKey] || [];
  const dmgType = applyWay === 'NONE' ? 'none' : dmgTypes[0] || 'phys';
  // A scripted giant or attachment gets a standalone, ordinary body. Never run its native
  // boss / summon callbacks or share its life pool just because the handbook name matches.
  return {
    key, name: row.name, sourceKey: row.key, sourceVersion: version, rank, level, applyWay, handbookIndex,
    stats: { ...stats, rangeRadius, dmgTypes, dmgType },
    isFlyEnemy: stats.motion === 'FLY', be: row.power,
    spine: e.prefabKey || e.spine || row.key, iconId: e.iconKey || e.iconId || row.key,
  };
}

/** All model-backed names from the five themes. Register lookup only on this GameData instance. */
export function rogueBattleEnemies(gd) {
  const version = gd.raw?.config?.version?.id;
  if (versionById(version)?.season !== 'act3autochess') return [];
  const hit = catalogs.get(gd);
  if (hit) return hit.rows;
  damage ??= JSON.parse(readFileSync(new URL('./damage.json', import.meta.url), 'utf8'));
  const rows = [];
  const records = new Map();
  for (const row of buildRogueCodex(loadRogueRosterSync(), gd.raw)) {
    if (!row.themes.length) continue;
    const native = gd.raw.enemies[row.key];
    let e = native;
    if (row.stats || !standalone(gd, row.key, native)) {
      e = independentRecord(row, native, version);
      if (records.has(e.key) || Object.hasOwn(gd.raw.enemies, e.key)) throw new Error('Duplicate battle key ' + e.key);
      records.set(e.key, e);
    }
    const { key: enemyKey, rank } = e;
    const fly = e.isFlyEnemy ?? (e.stats.motion === 'FLY');
    rows.push({ enemyKey, sourceKey: row.key, name: row.name, rank, themes: row.themes,
      fly, elite: rank === 'ELITE', leader: rank === 'BOSS' });
  }
  catalogs.set(gd, { rows, records });
  return rows;
}

export function rogueEnemy(gd, key) {
  return catalogs.get(gd)?.records.get(key) ?? null;
}

// The first occurrence of each extra key carries its full record in the fresh preview or sanitized
// spawn array. The same path runs again for leaked enemies entering a 联防 field. No global manifest.
export function withRogueRecords(gd, rows) {
  const records = catalogs.get(gd)?.records;
  if (!records?.size) return rows;
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.enemyKey)) continue;
    const record = records.get(row.enemyKey);
    if (!record || Number(row.time) === Infinity) continue;
    row.rogueRecord = record;
    seen.add(row.enemyKey);
  }
  return rows;
}
