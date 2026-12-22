// Static-handler extension. The only client-visible data is the lightest eligible record per name.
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
    const body = Buffer.from(JSON.stringify(buildRogueCodex(roster, data, iconFor)));
    const file = { generation, body, hash: hash16(body) };
    cache.set(version, file);
    return file;
  };
}
