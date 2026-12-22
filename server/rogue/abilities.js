// Server-side only. A match carries the selected form's own parameters, never a name-only alias.
import { readFileSync } from 'node:fs';
let abilities;
export function rogueAbilityData(row) {
  if (!row.stats || row.legacy || !row.stage) return null;
  abilities ??= JSON.parse(readFileSync(new URL('./abilities.json', import.meta.url), 'utf8'));
  const a = abilities[row.name];
  if (!a || a.id !== row.key || a.stage !== row.stage.code || a.level !== row.level) return null;
  return { rogueTraits: true, talents: a.talents, skills: a.skills, ...(a.spData ? { spData: a.spData } : {}),
    abilities: a.abilities, abilitySource: a.source, tags: row.tags };
}

// Include at most one level of known children. Never resolve an ambiguous ID by picking an arbitrary form.
export function attachRogueChildren(rows, records, native) {
  const sources = new Map();
  for (const r of rows) sources.set(r.sourceKey, sources.has(r.sourceKey) ? null : r.enemyKey);
  const links = new Map();
  for (const e of records.values()) {
    if (!e.rogueTraits) continue;
    const children = [];
    const ids = new Set([e.talents, ...e.skills].flatMap(v => Object.values(v.bbStr)));
    for (const id of ids) {
      if (!id.startsWith('enemy_') || id === e.sourceKey) continue;
      const key = sources.get(id);
      if (records.has(key)) children.push({ ...records.get(key) });
      else if (Object.hasOwn(native, id) && (!sources.has(id) || key === id)) children.push(id);
    }
    if (children.length) links.set(e, children);
  }
  for (const [e, children] of links) e.rogueChildren = children;
}
