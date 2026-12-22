// Independent IS forms may use another enemy's presentation. Never swap the battle
// definition, health, route, bounty or owner. 'form' keeps this event across catch-up;
// unitInfo includes the same override for a spectator joining after the transition.
export function setRogueAppearance(b, e, record) {
  if (!e.def.raw?.rogueTraits) return;
  const next = record ?? e.def;
  const spine = next.spine ?? next.key;
  const avatar = next.avatar ?? next.iconId ?? spine;
  const old = e.mem.rogueAppearance ?? e.def;
  if (!spine || (old.spine === spine && old.avatar === avatar)) return;
  e.mem.rogueAppearance = record ? { spine, avatar } : null;
  b.fx('rogueAppearance', { id: e.id, x: e.x, y: e.y, form: null, spine, avatar });
}
