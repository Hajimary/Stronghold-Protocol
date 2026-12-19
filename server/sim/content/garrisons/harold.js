// Third-period 哈洛德. One shared set of sources per field, including late bench deployments.
import { HAROLD_LAYERS, haroldBonuses, isHaroldGarrison } from '../../../../shared/harold.js';
import * as S from '../support/index.js';

const ATK_KEY = 'gar:harold:hammer';
// 维式重锤, 灼燃, 坚固, 加速, 战栗, 电流, 终极. itemEffectKey maps advanced copies to the same effect.
// 蒸汽之心's special-effect list omits the plain and ultimate hammers. Only count physical slots here.
const HAMMERS = new Set([
  'eff_acarm041', 'eff_acarm042', 'eff_acarm043', 'eff_acarm044', 'eff_acarm045', 'eff_acarm140', 'eff_acarm155',
]);

function enabled(battle, source, bond) {
  return S.onField(source) && !source.hidden && S.bondActive(battle, source.ownerId, bond)
    && S.bondLayers(battle, source.ownerId, bond) >= HAROLD_LAYERS;
}

function installField(battle) {
  const sources = new Set();
  // Each source tests its own player's layers. The recipients may also be allied players' operators.
  function strongest(target, bond) {
    let best = null;
    for (const source of sources) {
      if (!enabled(battle, source, bond) || !S.inRange(source, target) || !battle.allySelectable(target, source)) continue;
      if (S.isElite(source)) return haroldBonuses(true);
      best = haroldBonuses(false);
    }
    return best;
  }

  // One attack event per action, including heals, regardless of target count, hits or projectile delay.
  battle.on('attack', ({ attacker }) => {
    if (!S.isOp(attacker) || !S.onField(attacker) || attacker.hidden || !attacker.skill) return;
    const bonus = strongest(attacker, 'kjeragShip');
    if (bonus && S.isMember(battle, attacker, 'kjeragShip')) attacker.skill.gainSp(bonus.sp, 'garrison');
  });

  // Equipment slots are fixed for a deployment. Look up effects only on entry, including when the
  // first Harold arrives from the bench after some wearers have deployed.
  const wearers = new Map();
  function track(unit) {
    if (!S.isOp(unit) || !S.onField(unit)) return;
    let count = 0;
    for (const id of S.itemsOf(unit)) if (HAMMERS.has(S.itemEffectKey(id))) count++;
    if (count) wearers.set(unit, count);
  }
  for (const unit of battle.allyUnits) track(unit);

  // Reconcile range changes without repeatedly removing/reapplying an unchanged bonus.
  function refresh() {
    for (const [target, count] of wearers) {
      const old = target.findBuff(ATK_KEY);
      const bonus = S.onField(target) && !target.hidden && strongest(target, 'victoriaShip');
      if (!bonus) {
        if (old) battle.removeBuff(target, old);
        continue;
      }
      const percent = count * bonus.atkPercent;
      if (old?.data.percent === percent) continue;
      battle.addBuff(target, { key: ATK_KEY, mods: S.directMods({ atk: percent / 100 }), data: { percent } });
    }
  }
  battle.on('deploy', ({ unit }) => {
    track(unit);
    if (sources.has(unit) || wearers.has(unit)) refresh();
  });
  battle.on('death', ({ unit }) => {
    if (!S.onField(unit)) wearers.delete(unit);
    if (sources.has(unit)) refresh();
  });
  battle.on('bondLayersChanged', ({ bondId }) => { if (bondId === 'victoriaShip') refresh(); });
  battle.on('tick', refresh);
  return sources;
}

export function installHarold(battle, { unit, gid }) {
  const chess = unit.def.raw;
  if (!isHaroldGarrison(chess) || gid !== chess.garrisonIds[0]) return;
  // The browser worker receives only config.version, not the top-level season field.
  const version = S.gameData().config?.version?.id;
  if (version !== 'act3autochess@V3_1' && version !== 'act3autochess@V3_1_1') return;
  S.battleStore(battle, 'gar:harold', () => installField(battle)).add(unit);
}
