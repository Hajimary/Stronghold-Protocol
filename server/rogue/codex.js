// A read-only view. Neither the historical roster nor the selected entries are installed into a
// match's data set. In particular, a minimum for the handbook never changes what an encounter spawns.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

const source = new URL('./roster.json', import.meta.url);
let archive;
let pending;
// A synchronous editor action cannot suspend the match. No ordinary match reads this file.
export function loadRogueRosterSync() {
  return archive ??= JSON.parse(readFileSync(source, 'utf8'));
}
export async function loadRogueRoster() {
  if (archive) return archive;
  // A concurrent admin read may populate the cache first. Retry failed reads on the next request.
  pending ??= readFile(source, 'utf8').then(text => archive ??= JSON.parse(text)).finally(() => { pending = null; });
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

export function buildRogueCodex({ scenes, variants }, { enemies, factions }, iconFor = () => null) {
  const groups = new Map();
  const factors = factions?.generation?.beFactors;
  function include(entry, imported) {
    const name = entry.name.trim();
    const id = imported ? entry.id : entry.key;
    const power = codexPower(entry.stats, factors, enemies[id]?.beFactor ?? 1);
    const candidate = { entry, imported, power, level: entry.level ?? 0 };
    if (!groups.has(name)) groups.set(name, { name, best: candidate, themes: new Set(), nativeKeys: [] });
    const group = groups.get(name);
    if (compare(candidate, group.best) < 0) group.best = candidate;
    if (imported) {
      for (const ref of entry.refs) group.themes.add(scenes[ref.scene].k);
    } else group.nativeKeys.push(id);
  }
  const native = Object.values(enemies);
  for (const e of native) if (!e.tokenOnly) include(e, false);
  for (const v of variants) if (v.hasModel) include(v, true);
  // Summons can compete for an already visible name, but cannot create a handbook entry.
  for (const e of native) if (e.tokenOnly && groups.has(e.name.trim())) include(e, false);

  // Native records are already present (and localized) in the browser. Project just the chosen
  // imported stats. Never send other variants, source references or server-only model keys.
  return [...groups.values()].map(({ name, best, themes, nativeKeys }) => {
    const { entry, imported, power } = best;
    const row = { name, themes: [...themes].sort(), nativeKeys, power };
    if (!imported) return { ...row, key: entry.key };
    const { id, rank, handbookIndex, prefabKey, iconKey, applyWay, stats, level } = entry;
    return { ...row, key: id, rank, handbookIndex, prefabKey, iconKey, applyWay, stats, level,
      icon: iconKey ? iconFor(iconKey) : null };
  });
}
