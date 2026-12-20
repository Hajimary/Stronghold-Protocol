// Both 叙拉古 variants scale the current deployment's attack speed and duration with live layers.
import { YOUNG_ELITE } from '../../../../shared/bellone.js';
import { bondLayers, num } from '../support/index.js';

const SPEED = 'bond:siracusa';
const STEALTH = 'bond:siracusa:stealth';

// The battle's buff clock already accounts for this tick's elapsed time. Change only the difference
// in total duration so that a layer gain never restarts the deployment, even during the buff pass.
function resize(battle, unit, buff, duration) {
  if (!buff || buff.duration === Infinity) return;
  buff.timeLeft += duration - buff.duration;
  buff.duration = duration;
  if (buff.timeLeft <= 1e-9) battle.removeBuff(unit, buff);
}

export function installSiracusaDeployment(battle, pid, bb, members, stealth = false) {
  const layers = () => bondLayers(battle, pid, 'siracusaShip');
  const duration = l => num(bb.base_duration) + num(bb.duration_per_stack) * l;
  const speed = l => num(bb.base_attack_speed) + num(bb.attack_speed_per_stack) * l;
  const off = ({ unit }) => { unit.mem.siraStealthEnd = battle.time; };
  battle.on('deploy', ({ unit }) => {
    if (!members.has(unit)) return;
    const L = layers(), dur = duration(L);
    if (!(dur > 0)) return;
    // Only the elite 少主's speed is permanent. Six-member stealth still expires.
    battle.addBuff(unit, { key: SPEED, duration: unit.defId === YOUNG_ELITE ? Infinity : dur, mods: { aspd: speed(L) } });
    if (!stealth) return;
    unit.mem.siraStealthEnd = Infinity;
    battle.addBuff(unit, { key: STEALTH, duration: dur, flags: { stealth: true }, status: 'stealth', onExpire: off, onRemove: off });
  });
  battle.on('bondLayersChanged', ({ playerId, bondId }) => {
    if (playerId !== pid || bondId !== 'siracusaShip') return;
    const L = layers(), dur = duration(L), aspd = speed(L);
    for (const unit of members) {
      if (!unit.alive || !unit.deployed) continue;
      // Expired or dispelled buffs stay gone. In particular, a permanent speed buff cannot revive stealth.
      const buff = unit.findBuff(SPEED);
      if (buff) {
        buff.mods.aspd = aspd;
        unit.markDirty();
        resize(battle, unit, buff, dur);
      }
      if (stealth) resize(battle, unit, unit.findBuff(STEALTH), dur);
    }
  }, { priority: -100 });
}
