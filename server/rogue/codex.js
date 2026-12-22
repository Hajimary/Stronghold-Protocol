// A read-only view. Neither the historical roster nor the selected entries are installed into a
// match's data set. In particular, a minimum for the handbook never changes what an encounter spawns.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { rogueName } from '../../shared/rogueWave.js';
import { formKey } from './art.js';

const sources = ['roster', 'damage', 'details'].map(name => new URL('./' + name + '.json', import.meta.url));
function parseArchive([roster, damage, details]) {
  return { ...JSON.parse(roster), damage: JSON.parse(damage), details: JSON.parse(details) };
}
let archive;
let pending;
// A synchronous editor action cannot suspend the match. No ordinary match reads this file.
export function loadRogueRosterSync() {
  return archive ??= parseArchive(sources.map(file => readFileSync(file, 'utf8')));
}
export async function loadRogueRoster() {
  if (archive) return archive;
  // A concurrent admin read may populate the cache first. Retry failed reads on the next request.
  pending ??= Promise.all(sources.map(file => readFile(file, 'utf8')))
    .then(files => archive ??= parseArchive(files)).finally(() => { pending = null; });
  return pending;
}

// Same effective-stat BE as buildEnemies (docs/DATA.md), not the pre-override attrPower used for
// wave generation. An ID uses the same season coefficient for every level and scene.
export function codexPower(s, factors, factor = 1) {
  const { hp = 1, atk = 5, def = 3, res = 3 } = factors || {};
  if (!(factor > 0)) return Infinity;
  return Math.round((s.maxHp * hp + s.atk * atk + s.def * def + s.res * res) / factor);
}

function compare(a, b) {
  // [ASSUMED] On a tie keep the local entry, then the lower level and the stable source order.
  return a.power - b.power || Number(a.imported) - Number(b.imported) || a.level - b.level;
}

// A skill radius on a melee unit is not a ranged attack. Keep the raw value and the full
// handbook damage list, even on units that do not use a basic attack in the simulation.
export function attackStats({ stats, applyWay }, types = []) {
  const rangeRadius = applyWay === 'MELEE' ? 0 : Math.max(0, stats.rawRangeRadius ?? stats.rangeRadius ?? 0);
  const dmgTypes = [...(stats.dmgTypes ?? types)];
  const dmgType = applyWay === 'NONE' ? 'none' : dmgTypes[0] || 'phys';
  return { ...stats, rangeRadius, dmgTypes, dmgType,
    ...(stats.immunities ? { immunities: structuredClone(stats.immunities) } : {}),
    ...(stats.otherImmunities ? { otherImmunities: [...stats.otherImmunities] } : {}) };
}

// Convert audit keys to the names on the client stats object. Four-dimensional zeroes
// from PRTS are tracked separately from ordinary unspecified prefab values.
const fieldNames = {
  magicResistance: 'res', baseAttackTime: 'bat', attackSpeed: 'aspd', rangeRadius: 'rawRangeRadius',
  lifePointReduce: 'lpr', epResistance: 'elementRes', epDamageResistance: 'elementDmgRes',
};
const fields = (keys = []) => keys.map(key => fieldNames[key] ?? key);

function provenance(entry, scenes, details) {
  const ref = entry.refs.find(r => r.spawn?.startsWith('主波次'))
    ?? entry.refs.find(r => r.spawn === '分支') ?? entry.refs[0];
  const { code, title } = scenes[ref.scene];
  const info = details[entry.id + '@' + code] ?? details[entry.id] ?? {};
  return {
    page: Object.hasOwn(info, 'page') ? info.page : entry.name,
    tags: [...(info.tags || [])], handbookIndex: entry.handbookIndex ?? info.handbookIndex ?? null,
    blockCnt: info.blockCnt, stage: { code, title }, unset: fields(entry.unset), defaults: fields(ref.defaults),
  };
}

export function buildRogueCodex({ scenes, variants, damage, details }, { enemies, factions }, iconFor = () => null,
  { includeLegacy = false } = {}) {
  const groups = new Map();
  const oldNames = new Map();
  const factors = factions?.generation?.beFactors;
  function include(entry, imported) {
    const sourceName = entry.name.trim();
    const name = rogueName(sourceName);
    const id = imported ? entry.id : entry.key;
    const power = codexPower(entry.stats, factors, enemies[id]?.beFactor ?? 1);
    const info = imported && details ? provenance(entry, scenes, details) : null;
    const candidate = { entry, imported, power, level: entry.level ?? 0, info };
    // Keep the former winner under its old key even when a spelling correction merges
    // it into a different record. Only the private battle lookup needs this projection.
    if (includeLegacy && imported && sourceName !== name) {
      const prior = oldNames.get(sourceName);
      if (!prior || compare(candidate, prior) < 0) oldNames.set(sourceName, candidate);
    }
    if (!groups.has(name)) groups.set(name, { name, best: candidate, themes: new Set(), nativeKeys: [], pages: new Map() });
    const group = groups.get(name);
    if (compare(candidate, group.best) < 0) group.best = candidate;
    if (imported) {
      for (const ref of entry.refs) group.themes.add(scenes[ref.scene].k);
      if (info) {
        const conflict = group.pages.has(entry.id) && group.pages.get(entry.id) !== info.page;
        group.pages.set(entry.id, conflict ? null : info.page);
      }
    } else group.nativeKeys.push(id);
  }
  const native = Object.values(enemies);
  for (const e of native) if (!e.tokenOnly) include(e, false);
  for (const v of variants) if (v.hasModel) include(v, true);
  // Summons can compete for an already visible name, but cannot create a handbook entry.
  for (const e of native) if (e.tokenOnly && groups.has(rogueName(e.name.trim()))) include(e, false);

  // Native records are already present (and localized) in the browser. Project just the chosen
  // imported stats and one representative stage. No other variants or raw references.
  const selected = [...groups.values()];
  for (const [sourceName, best] of oldNames) {
    const group = groups.get(rogueName(sourceName));
    if (group.best !== best) selected.push({ ...group, best, legacy: true });
  }
  return selected.map(({ name, best, themes, nativeKeys, pages, legacy }) => {
    const { entry, imported, power, info } = best;
    const row = { name, themes: [...themes].sort(), nativeKeys, power };
    if (includeLegacy) row.sourceName = entry.name.trim();
    if (legacy) row.legacy = true;
    if (!imported) {
      // A native winner has no expedition stage. Only link an exact ID or an unambiguous namesake.
      const unique = new Set(pages.values());
      const page = pages.has(entry.key) ? pages.get(entry.key) : unique.size === 1 ? unique.values().next().value : null;
      return { ...row, key: entry.key, ...(details ? { page } : {}) };
    }
    const { id, rank, handbookIndex, prefabKey, iconKey, applyWay, stats, level } = entry;
    const result = { ...row, key: id, rank, handbookIndex, prefabKey, iconKey, applyWay, level,
      ...(formKey(id, prefabKey) !== prefabKey ? { spine: id } : {}),
      stats: damage ? attackStats(entry, damage[id] ?? damage[prefabKey]) : stats,
      icon: iconKey ? iconFor(iconKey) : null };
    if (!info) return result;
    const { blockCnt, ...description } = info;
    if (blockCnt == null) description.unset.push('blockCnt');
    return { ...result, ...description, stats: { ...result.stats, blockCnt: blockCnt ?? 1 } };
  });
}
