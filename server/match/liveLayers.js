// Presentation only. These snapshots never enter a battle spec, a reward hook or the persistent ledger.
// Both server-driven battles and the paced headless timeline take the same detached snapshot.
const cached = new WeakMap();

export function battleLayerView(battle) {
  if (!battle?.flags?.layerGainsEnabled || battle.kind === 'unite' || !Array.isArray(battle.players)) return null;
  let state = cached.get(battle);
  if (!state) {
    state = { dirty: true, view: null };
    if (typeof battle.on === 'function') {
      cached.set(battle, state);
      battle.on('bondLayersChanged', () => { state.dirty = true; });
      battle.on('knightBondChanged', () => { state.dirty = true; });
    }
  }
  if (state.dirty) {
    const layers = {}, membership = {};
    for (const ps of battle.players) {
      const start = ps.input?.bonds;
      for (const [id, b] of Object.entries(ps.bonds || {})) {
        if (ps.knightCards && b.count !== start?.[id]?.count && Number.isInteger(b.count)) {
          (membership[ps.playerId] ||= {})[id] = { count: b.count, tier: b.tier, active: b.active };
        }
        if (b.layers > (start?.[id]?.layers || 0)) (layers[ps.playerId] ||= {})[id] = b.layers;
      }
    }
    const tempLayers = battle.tempLayersSnapshot?.() || {};
    state.view = Object.keys(layers).length || Object.keys(tempLayers).length ? { layers, tempLayers } : null;
    if (Object.keys(membership).length) state.view = { layers, tempLayers, membership };
    state.dirty = false;
  }
  return state.view;
}
