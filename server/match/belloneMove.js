// Interactive movement stays on the server's live Battle. No changes to the prep board, no deploy hooks,
// and no input log to replay on reconnect: the usual field snapshots include the new position.
import { BELLONE, isYoung } from '../../shared/bellone.js';
import { ERR, PHASE } from '../../shared/constants.js';
import { OK, fail } from './match/common.js';
import { belloneTargets, orderBelloneWalk } from '../sim/belloneWalk.js';

const LIVE = new Set([PHASE.COMBAT, PHASE.UNITE, PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE]);

function mover(m, f, playerId) {
  const ps = m.players.get(playerId);
  if (ps?.bandId !== BELLONE || !ps.alive || !ps.connected || ps.left || ps.isBot || !f.players.includes(playerId)) return null;
  return f.battle?.allyUnits?.find(u => u.kind === 'op' && u.ownerId === playerId && isYoung(u.defId));
}

function ready(m, f, u) {
  return !!(f.live && !f.battle.finished && !m.paused && u.alive && u.deployed && !u.hidden && !u.removed);
}

export function belloneField(m, f, playerId) {
  const u = mover(m, f, playerId);
  if (!u) return null;
  // The same fieldId recurs each round. Reuse this id on a resync, never on a new or restarted field.
  f.battleId ??= `${m.battlePrefix}.${m.round}.${++m._battleSeq}`;
  return { belloneMover: u.id };
}

export function belloneSnapshot(m, f, playerId, snap) {
  if (!f.battleId) return snap;
  const u = mover(m, f, playerId);
  if (!u) return snap;
  const active = ready(m, f, u);
  const belloneTiles = active ? belloneTargets(f.battle, u) : [];
  const bellonePath = active ? u.mem.belloneWalk?.path.slice() ?? [] : [];
  // FieldRunner shares snap with every other viewer. Never give them the owner's controls.
  return { ...snap, belloneTiles, bellonePath };
}

export function moveBellone(m, ps, { battleId, row, col }) {
  if (m.clientCombat || !LIVE.has(m.phase) || m.paused) return fail(ERR.WRONG_PHASE);
  const f = m.fields.find(field => field.battleId && field.battleId === battleId);
  if (!f || m.watchers.get(ps.playerId) !== f.fieldId) return fail(ERR.BAD_TARGET);
  const u = mover(m, f, ps.playerId);
  if (!u || !ready(m, f, u)) return fail(ERR.BAD_TARGET);
  if (!orderBelloneWalk(f.battle, u, row, col)) return fail(ERR.BAD_TILE);
  return OK;
}
