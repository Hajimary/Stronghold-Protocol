import { UNITED } from '../../../../shared/united.js';

// Called once by the authoritative boss clock, between steps. Keep the player inputs, units and
// accumulated statistics intact for settlement. Enemy wave ownership uses the same player IDs,
// so only ally-side entities (including the side's turrets) are candidates for withdrawal.
export function isolateUnited(battle, playerId) {
  if (!battle.started || battle.finished || battle.unitedSoloId != null
      || (battle.kind !== 'boss' && battle.kind !== 'hidden')
      || battle.getPlayer(playerId)?.bandId !== UNITED) return false;
  battle.unitedSoloId = playerId;
  const departed = new Set();
  for (const p of battle.players) {
    if (p.playerId === playerId) continue;
    p.unitedExit = true;
    departed.add(p);
    departed.add(p.playerId);
  }
  if (!departed.size) return true;
  // No death hooks fire for departing units. Drop their cross-player auras before releasing their owners.
  battle.emit('unitedIsolation', { playerId });
  for (const u of battle.allyUnits) {
    if (!departed.has(u.ownerId ?? u.mem.commandOwnerId)) continue;
    u.unitedExit = true;
    departed.add(u);
    if (u.alive) battle.retreat(u, { reason: 'unitedExit', permanent: true });
    // Downed bodies and waiting summons have no active deployment to retreat.
    u.removed = true;
    u.hidden = true;
    u.body = null;
    u.respawnAt = Infinity;
  }
  // Include one-shot shells and callbacks of summons which already died before the transition.
  battle._releaseOwners(departed, true);
  battle.projectiles.list = battle.projectiles.list.filter(p => !departed.has(p.source));
  for (const u of battle.units) {
    if (u.unitedExit) continue;
    for (let i = u.buffs.length - 1; i >= 0; i--) {
      if (departed.has(u.buffs[i].source)) battle._removeBuffAt(u, i, false);
    }
  }
  return true;
}
