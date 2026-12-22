import { HUNT_TAG } from './belloneHunt.js';
import { rogueRecordOf } from './rogueWave.js';

// An opening replacement such as Duck Lord keeps the original gate, but has its own identity.
export function spawnFaction(s) {
  return s.tag !== 'duck' && typeof s.preview?.faction === 'string' ? s.preview.faction : null;
}

/**
 * Enemy list for a planned wave or a live field (nextEnemies): one entry per spawn action (research 08 §4.2 input), in spawn order:
 * `{ enemyKey, count, faction, gate, t, fly, elite, boss, source: 'wave'|'bounty', tag, start? }` — `tag` 'boss' /
 * 'bounty' / null kept for the drawer's grouping; Σ count = the enemies of the round (HUD). Boss parts are omitted.
 * faction records the actual replacement pool. A fixed enemy or a later addition has no pool, even if the
 * same key is also in the handbook for one or more training types.
 * The client places the models in the gate's pen zone (≤ 50 shown, elites and bosses always) — except a leader: its
 * entry carries its spawn tile `start` ([row, col] on the boss field) and the Final Assault / Hidden Core prep shows it
 * standing there (render/app.js, community report #12; display only).
 */
export function previewOf(spawns) {
  const out = [];
  let seq = 0;
  for (const s of spawns || []) {
    if (!s || typeof s.enemyKey !== 'string' || s.tag === 'part' || Number(s.time) === Infinity) continue;
    const tag = s.tag === 'boss' || s.tag === 'bounty' || s.tag === HUNT_TAG ? s.tag : null;
    const pv = s.preview && typeof s.preview === 'object' ? s.preview : {};
    out.push({
      enemyKey: s.enemyKey,
      // A spectator joining a server-run field can miss both prep and the client spec.
      ...(rogueRecordOf(s) ? { rogueRecord: s.rogueRecord } : {}),
      faction: spawnFaction(s),
      count: Math.max(1, Math.trunc(Number(s.count) || 1)),
      gate: pv.gate === 'upper' ? 'upper' : 'lower',
      t: Math.max(0, Number(s.time) || 0),
      fly: !!pv.fly,
      elite: !!pv.elite || tag === 'boss',
      boss: tag === 'boss',
      source: tag === 'bounty' ? 'bounty' : 'wave',
      tag,
      ...(tag === 'boss' && Array.isArray(pv.start) && pv.start.length >= 2 && pv.start.every(Number.isFinite) ? { start: [pv.start[0], pv.start[1]] } : {}),
      _seq: seq++,
    });
  }
  out.sort((a, b) => a.t - b.t || a._seq - b._seq);
  for (const e of out) delete e._seq;
  return out;
}
