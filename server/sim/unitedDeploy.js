// Live deployment for 团结一心 and the knights of 最后的骑士. The prep board itself stays put.
// The battle owns the unit, its clock and the set of legal cells. Coordinates/directions on the
// wire are absolute, including the shifted 联防 board and the right side of a boss field.
import { GEO } from '../../shared/constants.js';
import { UNITED, UNITED_CAP } from '../../shared/united.js';
import { KNIGHT_BOND, LAST_KNIGHT } from '../../shared/lastKnight.js';
import { unitBonds } from './content/support/index.js';
import { meleeOnHighGround } from '../../shared/highGround.js';
import { COLS } from './constants.js';
import { isDir } from './dir.js';

function owner(battle, playerId) {
  const p = battle?.getPlayer?.(playerId);
  return p?.unitedReserves && !p.unitedExit && (p.bandId === UNITED || p.bandId === LAST_KNIGHT) ? p : null;
}

const active = u => u.alive && u.deployed;
// Only actual inventory cards can be dragged back. An equipment grant does not confer a rank
// or give the owner manual control while the guest is standing.
export const returnsOnDefeat = u => u.kind === 'op' && u.player?.bandId === LAST_KNIGHT
  && u.commandReserveFor == null && u.player.knightCards?.has(u.uid) && unitBonds(u).includes(KNIGHT_BOND);
export const knightOperator = u => u.kind === 'op' && u.player?.bandId === LAST_KNIGHT
  && (Number.isInteger(u.knightStars) || u.mem.knightHpPct === 0);
export const manualOperator = u => u.kind === 'op' && (u.player?.bandId === UNITED || knightOperator(u));
const operator = u => u.kind === 'op' && Number.isSafeInteger(u.uid) && u.uid > 0 && u.commandReserveFor == null
  && manualOperator(u);
export const deployLimit = p => p.bandId === UNITED ? UNITED_CAP : p.input.knightCap ?? UNITED_CAP;
const wide = u => u.def.position !== 'MELEE' || meleeOnHighGround(u.def.raw);
export const unitedReady = (b, u) => !u.alive && !u.removed && b.time + 1e-9 >= u.respawnAt;

export function unitedCount(p) {
  let count = 0;
  for (const u of p.units) if (u.kind === 'op' && active(u)) count++;
  return count;
}

function find(p, uid) {
  if (!Number.isSafeInteger(uid) || uid <= 0) return null;
  const u = p.unitedReserves.get(uid) || p.units.find(card => card.uid === uid);
  return u && operator(u) ? u : null;
}

export function resetKnightCooldowns(battle, playerId) {
  const p = owner(battle, playerId);
  if (p?.bandId !== LAST_KNIGHT) return;
  for (const u of [...p.units, ...p.unitedReserves.values()]) {
    if (knightOperator(u) && !u.alive && !u.removed && (u.deploySeq > 0 || u.carry?.withdrawn)
        && Number.isFinite(u.respawnAt) && u.respawnAt > battle.time) u.respawnAt = battle.time;
  }
}

// The match supplies its authoritative terrain classification, including per-player terrain cards.
// Standalone simulations without one fall back to the live stage legend. Occupancy is always live.
function board(b, p) {
  if (p.unitedBoard) return p.unitedBoard;
  const map = new Map();
  const add = (br, bc, cls) => {
    const [r, c] = b.mapTile(p, br, bc);
    if (!b.grid.inRect(r, c) || !b.onOwnBoard(p, r, c)) return;
    if (cls == null) {
      if (b.grid.canStand(r, c)) cls = 'melee';
      else if (b.grid.canStand(r, c, { ranged: true })) cls = 'ranged';
    }
    if (cls === 'melee' || cls === 'ranged') map.set(r * COLS + c, { r, c, cls });
  };
  if (Array.isArray(p.input.unitedTiles)) {
    for (const [r, c, cls] of p.input.unitedTiles) add(r, c, cls);
  } else {
    const R = GEO.FIELD;
    for (let r = R.r0; r <= R.r1; r++) for (let c = R.c0; c <= R.c1; c++) add(r, c);
  }
  return p.unitedBoard = map;
}

function usable(b, tile, ranged) {
  if (!tile || (!ranged && tile.cls !== 'melee')) return false;
  const { r, c } = tile;
  if (b.grid.isObstacle(r, c) && !(ranged && b._elevated?.has(r * COLS + c))) return false;
  return !b.isReservedTile(r, c);
}

/** Owner-only controls. Never include this roster in a public fieldMeta or a shared snapshot. */
export function unitedSnapshot(battle, playerId) {
  const p = owner(battle, playerId);
  if (!p || battle.finished) return null;
  const count = unitedCount(p);
  const cap = deployLimit(p);
  const cache = new Map();
  const options = ranged => {
    if (!cache.has(ranged)) {
      const tiles = [];
      for (const t of board(battle, p).values()) if (usable(battle, t, ranged)) tiles.push([t.r, t.c]);
      cache.set(ranged, tiles);
    }
    return cache.get(ranged);
  };
  const roster = [];
  for (const u of [...p.units, ...p.unitedReserves.values()]) {
    if (!operator(u) || u.removed) continue;
    const on = active(u);
    const remaining = on ? 0 : Math.max(0, u.respawnAt - battle.time);
    const hpPct = !on && knightOperator(u) ? u.mem.knightHpPct ?? u.carry?.hpPct ?? 1 : null;
    roster.push({
      uid: u.uid, id: u.defId, unitId: on ? u.id : null,
      row: on ? u.tileR : null, col: on ? u.tileC : null,
      cooldown: Number.isFinite(remaining) ? Math.ceil(Math.max(0, remaining - 1e-9) / battle.combatSpeed) : null,
      ...(hpPct === 0 ? { hp: 1, hpPct: 1 / u.s.maxHp } : hpPct != null ? { hpPct } : {}),
      tiles: battle.started && count < cap && unitedReady(battle, u) ? options(wide(u)) : [],
    });
  }
  if (p.bandId === LAST_KNIGHT && !roster.length) return null;
  return { roster, count, cap };
}

export function deployUnited(battle, playerId, { uid, row, col, dir } = {}) {
  const p = owner(battle, playerId);
  if (!p || !battle.started || battle.finished || !isDir(dir)
      || !Number.isInteger(row) || !Number.isInteger(col) || !battle.grid.inRect(row, col)) return false;
  const u = find(p, uid);
  if (!u || !unitedReady(battle, u) || unitedCount(p) >= deployLimit(p)
      || !usable(battle, board(battle, p).get(row * COLS + col), wide(u))) return false;
  // Reuse the same battle identity for this card. Once-per-round counters, equipped items and
  // talents survive, and a reconnect sees the latest facing and origin even after a redeployment.
  if (p.unitedReserves.has(uid)) battle._fieldReserve(u, row, col, dir);
  u.homeR = row;
  u.homeC = col;
  u.dir = dir;
  return battle.redeploy(u, { free: true, tile: [row, col] });
}

export function recallUnited(battle, playerId, { uid } = {}) {
  const p = owner(battle, playerId);
  if (!p || !battle.started || battle.finished) return false;
  const u = find(p, uid);
  if (!u || !active(u) || u.removed) return false;
  // A manual recall uses the normal withdrawal clock, but is not a knock-out or an automatic
  // retreat. In particular it must not roll 不屈 and immediately put the card back on the board.
  battle.retreat(u, { reason: 'recall' });
  return true;
}
