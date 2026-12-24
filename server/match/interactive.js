// The server owns these battles. The same seat and field checks guard commands, joins and periodic
// private snapshots. A spectator seeing a valid battleId never acquires control of its players.
import { BELLONE } from '../../shared/bellone.js';
import { UNITED } from '../../shared/united.js';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { ERR, PHASE } from '../../shared/constants.js';
import { deployUnited, recallUnited, unitedSnapshot } from '../sim/unitedDeploy.js';
import { belloneField, belloneSnapshot, moveBellone } from './belloneMove.js';
import { ammoProfile } from './columbia.js';
import { columbiaGun, createColumbiaGun, columbiaSnapshot, fireColumbia } from '../sim/columbia.js';
import { OK, fail } from './match/common.js';

const LIVE = new Set([PHASE.COMBAT, PHASE.UNITE, PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE]);
const hasRoster = ps => ps.bandId === UNITED || ps.bandId === LAST_KNIGHT;

function seated(m, f, ps) {
  return ps?.alive && ps.connected && !ps.left && !ps.isBot
    && (!m.unitedStand || m.unitedStand.playerId === ps.playerId)
    && m.watchers.get(ps.playerId) === f.fieldId;
}

function controls(m, f, ps) {
  return seated(m, f, ps) && f.players.includes(ps.playerId);
}

// A perfect defender may use the 联防 map even if the two helper seats are full.
// The magazine belongs to this field, never the viewer connection or the previous battle.
function magazine(m, f, ps) {
  if (!seated(m, f, ps) || !f.live || f.battle.finished || !f.battle.getPlayer) return null;
  if (f.kind !== 'unite') return f.players.includes(ps.playerId) ? columbiaGun(f.battle, ps.playerId) : null;
  const result = m.lastResults.get(ps.playerId);
  if (!result || result.perfect === false || result.leaked?.some(l => l && l.counted !== false)) return null;
  if (f.players.includes(ps.playerId)) return columbiaGun(f.battle, ps.playerId);
  const guns = f.supportGuns ??= new Map();
  if (!guns.has(ps.playerId)) guns.set(ps.playerId, createColumbiaGun(ps.playerId, ammoProfile(ps, true)));
  return guns.get(ps.playerId);
}

export function interactiveField(m, f, playerId) {
  const ps = m.players.get(playerId);
  let extra = null;
  if (controls(m, f, ps)) {
    if (ps.bandId === BELLONE) extra = belloneField(f, playerId);
    // The fieldId recurs across rounds. Only a reconnect to the same battle can reuse this id.
    if (hasRoster(ps) || extra) f.battleId ??= `${m.battlePrefix}.${m.round}.${++m._battleSeq}`;
  }
  const gun = magazine(m, f, ps);
  if (gun) {
    f.battleId ??= `${m.battlePrefix}.${m.round}.${++m._battleSeq}`;
    extra = { ...extra, columbia: columbiaSnapshot(f.battle, playerId, gun) };
  }
  return f.battleId ? { ...extra, battleId: f.battleId } : null;
}

export function interactiveSnapshot(m, f, playerId, snap) {
  if (!f.battleId) return snap;
  const ps = m.players.get(playerId);
  const gun = magazine(m, f, ps);
  if (gun) snap = { ...snap, columbia: columbiaSnapshot(f.battle, playerId, gun), battleId: f.battleId };
  if (!controls(m, f, ps)) return snap;
  const live = f.live && !f.battle.finished && !m.paused;
  if (ps.bandId === BELLONE) return belloneSnapshot(f, playerId, snap, live);
  if (!hasRoster(ps) || !live) return snap;
  const data = unitedSnapshot(f.battle, playerId);
  // FieldRunner reuses the base snapshot for other watchers. Never mutate it.
  return data ? { ...snap, united: { ...data, battleId: f.battleId } } : snap;
}

export function interactiveIntent(m, ps, { t, battleId, uid, row, col, dir, type }) {
  if (m.clientCombat || !LIVE.has(m.phase) || m.paused) return fail(ERR.WRONG_PHASE);
  const f = m.fields.find(field => field.battleId && field.battleId === battleId);
  if (!f?.live || f.battle.finished) return fail(ERR.BAD_TARGET);
  if (t === 'g.columbiaFire') {
    const gun = magazine(m, f, ps);
    if (!gun || !gun.ammo) return fail(ERR.BAD_TARGET);
    return fireColumbia(f.battle, ps.playerId, { kind: type, row, col }, gun) ? OK : fail(ERR.BAD_TILE);
  }
  if (!controls(m, f, ps)) return fail(ERR.BAD_TARGET);
  if (t === 'g.belloneMove' && ps.bandId === BELLONE) return moveBellone(f, ps.playerId, row, col);
  if (!hasRoster(ps)) return fail(ERR.BAD_TARGET);
  if (t === 'g.unitedDeploy') return deployUnited(f.battle, ps.playerId, { uid, row, col, dir }) ? OK : fail(ERR.BAD_TILE);
  if (t === 'g.unitedRecall') return recallUnited(f.battle, ps.playerId, { uid }) ? OK : fail(ERR.BAD_TARGET);
  return fail(ERR.BAD_TARGET);
}
