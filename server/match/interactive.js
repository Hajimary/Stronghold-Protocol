// The server owns these battles. The same seat and field checks guard commands, joins and periodic
// private snapshots. A spectator seeing a valid battleId never acquires control of its players.
import { BELLONE } from '../../shared/bellone.js';
import { UNITED } from '../../shared/united.js';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { ERR, PHASE } from '../../shared/constants.js';
import { deployUnited, recallUnited, unitedSnapshot } from '../sim/unitedDeploy.js';
import { belloneField, belloneSnapshot, moveBellone } from './belloneMove.js';
import { OK, fail } from './match/common.js';

const LIVE = new Set([PHASE.COMBAT, PHASE.UNITE, PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE]);
const hasRoster = ps => ps.bandId === UNITED || ps.bandId === LAST_KNIGHT;

function controls(m, f, ps) {
  return ps?.alive && ps.connected && !ps.left && !ps.isBot
    && (!m.unitedStand || m.unitedStand.playerId === ps.playerId)
    && f.players.includes(ps.playerId) && m.watchers.get(ps.playerId) === f.fieldId;
}

export function interactiveField(m, f, playerId) {
  const ps = m.players.get(playerId);
  let extra = null;
  if (controls(m, f, ps)) {
    if (ps.bandId === BELLONE) extra = belloneField(f, playerId);
    // The fieldId recurs across rounds. Only a reconnect to the same battle can reuse this id.
    if (hasRoster(ps) || extra) f.battleId ??= `${m.battlePrefix}.${m.round}.${++m._battleSeq}`;
  }
  return f.battleId ? { ...extra, battleId: f.battleId } : null;
}

export function interactiveSnapshot(m, f, playerId, snap) {
  if (!f.battleId) return snap;
  const ps = m.players.get(playerId);
  if (!controls(m, f, ps)) return snap;
  const live = f.live && !f.battle.finished && !m.paused;
  if (ps.bandId === BELLONE) return belloneSnapshot(f, playerId, snap, live);
  if (!hasRoster(ps) || !live) return snap;
  const data = unitedSnapshot(f.battle, playerId);
  // FieldRunner reuses the base snapshot for other watchers. Never mutate it.
  return data ? { ...snap, united: { ...data, battleId: f.battleId } } : snap;
}

export function interactiveIntent(m, ps, { t, battleId, uid, row, col, dir }) {
  if (m.clientCombat || !LIVE.has(m.phase) || m.paused) return fail(ERR.WRONG_PHASE);
  const f = m.fields.find(field => field.battleId && field.battleId === battleId);
  if (!f?.live || f.battle.finished || !controls(m, f, ps)) return fail(ERR.BAD_TARGET);
  if (t === 'g.belloneMove' && ps.bandId === BELLONE) return moveBellone(f, ps.playerId, row, col);
  if (!hasRoster(ps)) return fail(ERR.BAD_TARGET);
  if (t === 'g.unitedDeploy') return deployUnited(f.battle, ps.playerId, { uid, row, col, dir }) ? OK : fail(ERR.BAD_TILE);
  if (t === 'g.unitedRecall') return recallUnited(f.battle, ps.playerId, { uid }) ? OK : fail(ERR.BAD_TARGET);
  return fail(ERR.BAD_TARGET);
}
