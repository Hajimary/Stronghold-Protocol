// Presentation only. Several records on the same PRTS page use one physical model.
// The neutral body and the two transformations have distinct, matching portraits and clips.
const shared = 'enemy_2157_shadvr';
const forms = { [shared]: 'N_', [shared + '_1']: 'A_', [shared + '_2']: 'B_' };

export function formKey(id, prefab) {
  return prefab === shared && Object.hasOwn(forms, id) ? id : prefab;
}

// A valid skeleton can still have an empty Idle track. Use a visible pose from that export.
const idleOverrides = {
  enemy_1351_yhhshp: 'Default',
  enemy_2119_dyshhj: 'Skill_Idle_B',
  enemy_2119_dyshhj_2: 'Skill_Idle_B',
};

function withIdle(spine, idle) {
  const anims = { ...spine.anims, idle, deploy: idle };
  if (anims.attack?.loop === spine.anims.idle) anims.attack = { ...anims.attack, loop: idle };
  return { ...spine, anims };
}

/** Apply only to models added by the host. Keep the original URLs so the LRU shares one skeleton. */
export function bindEnemyForms(enemies, added) {
  for (const [key, idle] of Object.entries(idleOverrides)) {
    const model = enemies[key]?.spine;
    if (added.has(key) && Object.hasOwn(model?.animations ?? {}, idle)) enemies[key].spine = withIdle(model, idle);
  }
  const model = enemies[shared]?.spine;
  if (!added.has(shared) || !model?.animations) return;
  for (const [id, prefix] of Object.entries(forms)) {
    if (id !== shared && enemies[id]?.spine) continue;
    const clip = role => Object.hasOwn(model.animations, prefix + role) ? prefix + role : null;
    const idle = clip('Idle');
    if (!idle) continue;
    const row = enemies[id] ??= {};
    const attack = { begin: null, loop: clip('Attack') || idle, end: null };
    const move = clip('Move') ? { begin: null, loop: clip('Move'), end: null } : null;
    row.spine = { ...model, anims: { idle, deploy: idle, die: clip('Die'), move, attack,
      skill: { ...attack, index: 0, idle: null }, stun: null, attackDown: null } };
  }
}

// The handbook already falls back to the base skin for numbered variants. Use the same
// one-hop alias in explicit battles, without adding gameplay rows or overriding exact art.
export function bindEnemyAliases(enemies, variants) {
  for (const { hasModel, prefabKey: key } of variants) {
    if (!hasModel || !key) continue;
    const base = key.replace(/_\d+$/, '');
    if (base === key || !enemies[base]?.spine?.skel || !enemies[base].spine.atlas) continue;
    const row = enemies[key] ??= {};
    if (!row.spine && !row.spineAliasOf && !row.spineLocal) row.spineAliasOf = base;
    if (!row.icon && enemies[base].icon) row.icon = enemies[base].icon;
  }
}
