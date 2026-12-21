// public/js/screens/game/early.js — which events are replayed when a field is entered late.

import { fxForm } from '../../../../shared/protocol.js';

export const STATE_EV = new Set(['spawn', 'die', 'deploy', 'status', 'skill', 'knightRank']);

// An open card can outlive a withdrawal. The inventory uid is stable from prep through
// each deployment. The server sends absolute values so a repeated event never adds a kill.
export function noteKnightUnits(map, { units, events }) {
  const note = u => {
    if (u?.kind !== 'op' || !Number.isInteger(u.uid) || !Number.isInteger(u.knightStars)
        || !Number.isInteger(u.knightKills) || u.knightKills < (map.get(u.uid)?.knightKills ?? 0)) return;
    map.set(u.uid, u);
  };
  if (Array.isArray(units)) for (const u of units) note(u);
  if (Array.isArray(events)) for (const e of events) if (e?.[0] === 'knightRank' || e?.[0] === 'spawn') note(e[1]);
  return map;
}

/** Event tuples replayed when a field is entered late: the state-bearing kinds and the fx that change an enemy's model
 *  form, plus an in-progress deployment charge. Only the latter expires on arrival. */
export const keepEarly = (e) => Array.isArray(e) && (STATE_EV.has(e[0]) || fxForm(e) !== undefined
  || (e[0] === 'fx' && e[1] === 'dash' && e[4]?.knightCharge === true));

export function replayEarly(events, gt = 0) {
  return events?.filter(e => !e[4]?.knightCharge || gt < e[4].start + e[4].t);
}

/**
 * What the SOUND gets of that replay: the 'spawn' tuples alone, which teach the audio who is on the field. The buffered
 * list is every spawn, die, deploy, status and skill since the field's m.field — up to 1500 of them, while the view was not
 * showing it — so handing it to the audio would play the old deaths, deploy lines and skill cues all at once on entering
 * (GitHub PR #292 by @LimitlessHPPK handed over the whole list; its hold of a cast that arrives before its unit,
 * audio.js `pendingSkill`, is what the live path needs, and `onEv` already forwards the full list).
 */
export const audioEarly = (early) => (Array.isArray(early) ? early.filter((e) => Array.isArray(e) && e[0] === 'spawn') : []);
