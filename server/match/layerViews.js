// Only the presentation path reads these counts. Never feed a progress packet back into the
// simulation, the 联防 input, the settlement hooks or the next round's permanent ledger.
import { BOND_LAYER_CAP, PHASE } from '../../shared/constants.js';
import { timelineAt } from './fields.js';
import { battleLayerView } from './liveLayers.js';
import { bondsWithGains } from './bondsMeta.js';

const reports = new WeakMap();
const published = new WeakMap();
const fighting = m => m.phase === PHASE.COMBAT || m.phase === PHASE.FINAL_ASSAULT || m.phase === PHASE.HIDDEN_CORE;

// Called only for this battle's authority. Take a complete replacement (including disappearing temporary
// layers) and accept only the player/bond pairs available on this field. Keep the same reference between changes.
export function noteLayerReport(field, msg) {
  if (field.kind === 'unite' || !field.spec.flags?.layerGainsEnabled || msg.gt < field.progress.gt) return;
  const previous = reports.get(field);
  if (!msg.layers && !msg.tempLayers && !previous) return;
  const layers = {}, tempLayers = {};
  for (const { playerId, bonds } of field.spec.players) {
    for (const [values, out, cap] of [[msg.layers, layers, BOND_LAYER_CAP], [msg.tempLayers, tempLayers, 10000]]) {
      for (const [id, value] of Object.entries(values?.[playerId] || {})) {
        if (!Object.hasOwn(bonds || {}, id) || !Number.isInteger(value) || value < 1 || value > cap) continue;
        if (out === layers && value <= bonds[id].layers) continue;
        (out[playerId] ||= {})[id] = value;
      }
    }
  }
  if (!Object.keys(layers).length && !Object.keys(tempLayers).length) {
    reports.delete(field);
    return;
  }
  const view = { layers, tempLayers };
  if (!previous || JSON.stringify(previous) !== JSON.stringify(view)) reports.set(field, view);
}

function frame(m, f) {
  if (!f || f.kind === 'unite') return null;
  if (f.cc) {
    if (!f.spec?.flags?.layerGainsEnabled) return null;
    if (f.done) return f.result || null;
    if (f.mode === 'client') return reports.get(f) || null;
    // A bot or takeover can finish running far ahead of its visible battle clock.
    if (f.timeline) return timelineAt(f.timeline, m._fieldElapsed(f))[5] || null;
  }
  return battleLayerView(f.battle);
}

// Server battles change even without a client packet. Refresh the private view only on a changed snapshot.
export function markLiveLayers(m) {
  if (!fighting(m)) return;
  for (const f of m.fields) {
    const next = frame(m, f);
    for (const pid of f.players) {
      const ps = m.players.get(pid);
      if (!ps || (published.get(ps) || null) === next) continue;
      published.set(ps, next);
      m.markPrivate(ps);
    }
  }
}

export function displayLayers(ps) {
  const m = ps.m;
  let bonds = ps.bondsView();
  const base = { bonds, tempLayers: ps.tempLayers };
  if (!ps.alive || !fighting(m) || ps.pendingLayerGains) return base;
  const pid = ps.playerId;
  const f = m.fields.find(field => field.players.includes(pid));
  const view = frame(m, f);
  if (!view) return base;
  if (view.membership?.[pid]) {
    bonds = { ...bonds };
    for (const [id, counts] of Object.entries(view.membership[pid])) {
      bonds[id] = { ...bonds[id], ...counts };
    }
  }
  const gains = {};
  const result = view.perPlayer?.[pid];
  if (result) {
    // A completed field can still be waiting for another team. Use its checked result. During the
    // boss settlement pause ps.bonds may already include the gain, so always compare absolute totals.
    const start = f.spec.players.find(p => p.playerId === pid)?.bonds;
    for (const [id, add] of Object.entries(result.layerGains || {})) {
      if (bonds[id]) gains[id] = (start?.[id]?.layers || 0) + add - (bonds[id].layers || 0);
    }
  } else {
    for (const [id, n] of Object.entries(view.layers?.[pid] || {})) {
      if (bonds[id]) gains[id] = n - (bonds[id].layers || 0);
    }
  }
  return { bonds: bondsWithGains(bonds, gains, ps.gd), tempLayers: result?.tempLayerGains ?? view.tempLayers?.[pid] ?? ps.tempLayers };
}
