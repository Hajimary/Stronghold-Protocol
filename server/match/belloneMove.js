// Interactive movement stays on the server's live Battle. No changes to the prep board, no deploy hooks,
// and no input log to replay on reconnect: the usual field snapshots include the new position.
import { isYoung } from '../../shared/bellone.js';
import { ERR } from '../../shared/constants.js';
import { OK, fail } from './match/common.js';
import { belloneTargets, orderBelloneWalk } from '../sim/belloneWalk.js';

function mover(f, playerId) {
  return f.battle?.allyUnits?.find(u => u.kind === 'op' && u.ownerId === playerId && isYoung(u.defId));
}

function ready(u) {
  return u.alive && u.deployed && !u.hidden && !u.removed;
}

export function belloneField(f, playerId) {
  const u = mover(f, playerId);
  return u ? { belloneMover: u.id } : null;
}

export function belloneSnapshot(f, playerId, snap, live) {
  const u = mover(f, playerId);
  if (!u) return snap;
  const active = live && ready(u);
  const belloneTiles = active ? belloneTargets(f.battle, u) : [];
  const bellonePath = active ? u.mem.belloneWalk?.path.slice() ?? [] : [];
  // FieldRunner shares snap with every other viewer. Never give them the owner's controls.
  return { ...snap, belloneTiles, bellonePath };
}

export function moveBellone(f, playerId, row, col) {
  const u = mover(f, playerId);
  if (!u || !ready(u)) return fail(ERR.BAD_TARGET);
  if (!orderBelloneWalk(f.battle, u, row, col)) return fail(ERR.BAD_TILE);
  return OK;
}
