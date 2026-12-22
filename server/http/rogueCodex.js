// Static-handler extension. The only client-visible data is the lightest eligible record per name.
import { rogueBattleEnemies, rogueEnemy } from '../rogue/battle.js';
import { rogueEffects } from '../sim/content/enemies/rogue.js';
import { hashedPath } from '../../shared/assetPaths.js';
import { loadRogueRoster, buildRogueCodex } from '../rogue/codex.js';
import { hash16 } from './assetIndex.js';

export function createRogueCodex(versions, assetIndex) {
  const cache = new Map();
  function iconFor(key) {
    if (!/^enemy_[0-9a-z_]+$/i.test(key)) return null;
    const file = 'assets/enemy/icon/' + key + '.png';
    const hash = assetIndex?.hashOf(file);
    return hash ? hashedPath('/' + file, hash) : null;
  }
  return async function codex(version) {
    if (versions?.entry?.(version)?.season !== 'act3autochess') return null;
    const generation = assetIndex?.generation;
    const hit = cache.get(version);
    if (hit && hit.generation === generation) return hit;
    const data = versions.data(version);
    if (!data) return null;
    const roster = await loadRogueRoster();
    const rows = buildRogueCodex(roster, data, iconFor);
    const gd = { raw: data };
    const records = new Map(rogueBattleEnemies(gd).map(e => [e.name, rogueEnemy(gd, e.enemyKey)]));
    for (const row of rows) {
      const e = records.get(row.name);
      if (!e?.rogueTraits || row.key !== e.sourceKey) continue;
      row.abilities = e.abilities;
      row.abilitySource = e.abilitySource;
      // List only mechanisms actually enabled for this exact form. Never expose the private archive.
      row.implementedEffects = rogueEffects(e);
    }
    const body = Buffer.from(JSON.stringify(rows));
    const file = { generation, body, hash: hash16(body) };
    cache.set(version, file);
    return file;
  };
}
