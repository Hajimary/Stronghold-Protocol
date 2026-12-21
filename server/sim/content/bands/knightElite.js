// 二星精锐化. Keep the existing runtime: equipment, allies and talents may all hold a
// reference to it. Only materialise the elite kit's data, never rerun setup or deployment.
import { setupUnitKit } from '../index.js';
import { resolveProfile } from '../../professions.js';
import { SkillRuntime } from '../../skills.js';

function upgradeSkill(b, u, kit) {
  const sk = u.skill;
  if (!sk || sk.noSkill || !kit.skill) return;
  const next = new SkillRuntime(b, u, u.def.skill, kit.skill, u.def.skill.bb);
  if (next.id !== sk.id) throw new Error('Knight promotion changed skill: ' + sk.id);
  // Other time bonuses are already applied (e.g. 锏). Neither restart a cast nor
  // restore a spent charge: carry the actual SP into its new cost and capacity.
  const sp = sk.spTotal;
  const oldDuration = u.kit.skill?.duration ?? Math.max(0, sk.def.duration ?? 0);
  const delta = next.duration - oldDuration;
  sk.duration += delta;
  if (sk.active) {
    sk.extend(delta);
    const buff = u.findBuff('skill:' + u.id);
    if (buff && next.spec.mods) buff.mods = next.spec.mods;
    const shield = u.findBuff('nearl2:shield');
    if (shield) shield.timeLeft += delta;
  }
  // 远牙's support range wraps the active skill. 临光 S2's onStart closes over
  // the original deployment tracker. Neither wrapper's values change on promotion.
  if (u.def.charId === 'char_430_fartth' && u.knightStars >= 1) {
    sk.spec = { ...next.spec, onStart: sk.spec.onStart, onTick: sk.spec.onTick, onEnd: sk.spec.onEnd };
  } else if (sk.id === 'skchr_nearl2_2') {
    sk.spec = { ...next.spec, onStart: sk.spec.onStart };
  } else sk.spec = next.spec;
  for (const key of ['def', 'bb', 'kind', 'baseSpCost', 'initSp', 'maxCharges']) sk[key] = next[key];
  if (sk.active && sk.isTimed) sk.sp = Math.min(sk.sp, sk.spCost);
  else sk.setSpTotal(sp);
}

export function promoteLiveKnight(b, u, card) {
  const previous = u.def;
  const id = previous.raw.goldenId;
  const next = id && b.data.getChess(id, { ...previous.loadout, moduleId: card.knightEliteModuleId ?? previous.loadout?.moduleId });
  if (!next || next.charId !== previous.charId) throw new Error('Missing elite knight ' + u.defId);
  u.defId = id;
  u.def = next;
  for (const key of Object.keys(u.base)) {
    // Preserve pre-existing changes such as 砾's own cost reduction.
    if (key !== 'moveSpeed' && Number.isFinite(next.stats[key]) && Number.isFinite(previous.stats[key])) {
      u.base[key] += next.stats[key] - previous.stats[key];
    }
  }
  u.markDirty();
  const kit = setupUnitKit(b, u, b.contentMode);
  const profile = resolveProfile(next, kit.trait);
  // Copy the elite branch changes only. Keep third-party overrides such as
  // an extra target, and the one-star 解放者 state.
  for (const key of ['tb', 'dpOnKill', 'rampInit']) if (key in profile) u.profile[key] = profile[key];
  if (next.charId === 'char_1014_nearl2' && profile.dmgMul) u.profile.dmgMul = profile.dmgMul;
  upgradeSkill(b, u, kit);
  u.kit = kit;
  kit.onElite?.(b, u);
  u.markDirty();
  b.refreshRange(u);
}
