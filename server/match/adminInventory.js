// Private inventory projection and edits for a single seat. The caller owns authorization, the
// match/seat identity, phase gate and battle restart. Validation never changes the round or seat.
import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { isBellonePiece } from '../../shared/bellone.js';
import { isKnightPiece } from '../../shared/lastKnight.js';
import { itemBlockedByUnited } from '../../shared/itemRules.js';
import { parseKey, pieceDir } from './board.js';
import { offBondCounts } from './bondsMeta.js';
import { OK, fail } from './player/common.js';

const fields = {
  bond: ['layers'], giveChess: [], giveItem: [], remove: ['uid'],
  promote: ['uid'], demote: ['uid'], replace: ['uid', 'newId'],
  equip: ['uid', 'targetUid', 'targetId'], unequip: ['uid'],
};
const isId = id => typeof id === 'string' && id.length > 0 && id.length <= 256
  && !['__proto__', 'constructor', 'prototype'].includes(id);
const isUid = uid => Number.isSafeInteger(uid) && uid > 0;
const inRange = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
const nameOf = (rec, id) => typeof rec?.name === 'string' && rec.name ? rec.name : id;
const stackable = (gd, rec) => !(gd.regulationLayers && rec.noStack);

// A DIY slot resolves on the player's view, not the global data. Validate before transformChess:
// the normal transformation retires the old carrier before calling acquireChess.
function availableChess(ps, id) {
  const rec = ps.gd.chess(id);
  return rec && ps.incomingChessId(id) === id && (!rec.isDiy || (rec.diyFor && ps.diyStock.has(ps.gd.baseIdOf(id))))
    && !ps.m.bondChoiceOpen?.() && !ps.m.chessExcluded(rec, ps) ? rec : null;
}

function formChange(ps, piece, elite) {
  const { gd } = ps;
  if ((elite && !ps.permitsElite) || piece.kind !== 'chess' || isBellonePiece(piece.id) || isKnightPiece(ps, piece) || gd.isGolden(piece.id) === elite) return null;
  const base = gd.baseIdOf(piece.id);
  const id = elite ? gd.goldenIdOf(base) : base;
  if (!id || !gd.chess(id) || gd.isGolden(id) !== elite || gd.baseIdOf(id) !== base) return null;
  // A demotion cannot leave an unmerged set of normal copies, or silently consume another piece.
  if (!elite && ps.completesChessMerge(base)) return null;
  const policy = ps._slotPolicy();
  return policy.slotsUsed(piece.items) <= policy.slotCap(gd.equipSlots(id)) ? id : null;
}

/** Return only detached display fields. Do not expose effects, identifiers of other seats or game data objects. */
export function inspectInventory(ps) {
  const { gd } = ps;
  const off = offBondCounts(gd, ps);
  const bonds = [];
  for (const id of gd.bondIds) {
    const rec = gd.bond(id);
    if (!isId(id) || !rec) continue;
    const state = ps.bonds[id] || off?.[id];
    bonds.push({
      id, name: nameOf(rec, id), count: state?.count ?? 0, active: !!state?.active,
      layers: ps.layers[id] ?? 0,
      stackable: stackable(gd, rec), disabled: gd.modeInactiveBonds.has(id),
    });
  }
  const pieces = [];
  function add(piece, area, position, holderUid) {
    if (!piece || (piece.kind !== 'chess' && piece.kind !== 'item')) return;
    const { uid, id, kind } = piece;
    const rec = kind === 'chess' ? ps.fieldRecord(gd.chess(id)) : gd.item(id);
    const name = nameOf(rec, id);
    const row = { uid, id, name, kind, area, position, elite: gd.isGolden(id) };
    if (holderUid != null) row.holderUid = holderUid;
    if (kind === 'item') row.canEquip = area !== 'equipped' && rec?.itemType === 'EQUIP' && !itemBlockedByUnited(rec, ps.bandId);
    else if (row.elite) row.canDemote = !!formChange(ps, piece, false);
    else row.canPromote = !!formChange(ps, piece, true);
    pieces.push(row);
    if (kind === 'chess') for (const item of piece.items) add(item, 'equipped', name, uid);
  }
  for (const [key, p] of ps.board) add(p, 'board', key);
  ps.hand.forEach((p, i) => add(p, 'hand', String(i + 1)));
  ps.temp.forEach((p, i) => add(p, 'temp', String(i + 1)));

  function catalog(records, lookup) {
    const list = [];
    for (const id of Object.keys(records || {})) {
      if (!isId(id)) continue;
      const rec = lookup(id);
      if (rec) list.push({ id, name: nameOf(rec, id), elite: gd.isGolden(id), tier: gd.tierOf(id) });
    }
    return list;
  }
  const chess = catalog(gd.raw.chess, id => ps.fieldRecord(availableChess(ps, id)));
  const items = catalog(gd.raw.items, id => gd.item(id));
  return { bonds, pieces, chess, items };
}

function editBond(ps, { id, layers }, apply) {
  const { gd } = ps;
  const rec = gd.bond(id);
  if (!rec || gd.modeInactiveBonds.has(id) || !stackable(gd, rec)) return fail('BAD_TARGET');
  if (!inRange(layers, BOND_LAYER_CAP)) return fail('INVALID_EDIT');
  if (!apply) return OK;
  const before = ps.layers[id] ?? 0;
  // Increases keep the ordinary milestone hooks. Lowering the persistent balance does not
  // rewrite gains pending settlement, temporary layers or rewards that already fired.
  if (layers > before) {
    if (ps.addLayers(id, layers - before, { reason: 'admin' }) !== layers - before) return fail('EDIT_FAILED');
  } else {
    ps.layers[id] = layers;
    ps.recompute();
  }
  return OK;
}

function replaceChess(ps, loc, newId) {
  const dir = pieceDir(loc.piece);
  const gained = ps.transformChess(loc.piece, newId);
  if (!gained) return fail('EDIT_FAILED');
  // A transformation returns equipment and removes the old summons. Redeploy its result
  // (possibly an elite from a merge) to the same tile when legal. Never swap out another
  // operator placed by a gain hook. An incompatible result keeps its normal gain location.
  if (loc.area === 'board' && !ps.board.has(loc.key)) {
    const next = ps.find(gained.uid);
    const [row, col] = parseKey(loc.key);
    if (next) ps._moveChessToBoard(next, row, col, dir);
  }
  return OK;
}

// Administrative removal does not sell the operator or trigger a destruction reward.
function removePiece(ps, loc) {
  const { piece } = loc;
  ps._detach(loc);
  if (piece.kind === 'chess') {
    ps.removeTokensOf(piece.uid);
    ps.returnCopies(piece);
    for (const it of piece.items) ps.stow(it, { allowTemp: true });
    piece.items = [];
    ps.checkItemMerges();
  } else {
    ps.releaseItemStock(piece);
  }
  ps.recompute();
}

function equip(ps, loc, { targetUid, targetId }, apply) {
  if (!isUid(targetUid) || !isId(targetId)) return fail('INVALID_EDIT');
  const target = ps.find(targetUid);
  if (!target || target.piece.id !== targetId) return fail('STALE_PIECE');
  const result = ps._equipItem(loc.piece.uid, targetUid, null, { noReplace: true, preview: !apply });
  return result.ok ? OK : fail('BAD_TARGET');
}

/** Validate without mutating on preview. Apply only to the exact piece and form originally selected. */
export function editInventory(ps, op, apply = false) {
  if (!op || typeof op !== 'object' || Array.isArray(op) || typeof op.kind !== 'string'
    || !Object.hasOwn(fields, op.kind) || !isId(op.id) || typeof apply !== 'boolean') return fail('INVALID_EDIT');
  const { kind, id, uid } = op;
  if (Object.keys(op).some(k => k !== 'kind' && k !== 'id' && !fields[kind].includes(k))) return fail('INVALID_EDIT');
  if (kind === 'bond') return editBond(ps, op, apply);
  if (kind === 'giveChess') {
    if (!availableChess(ps, id)) return fail('BAD_TARGET');
    return !apply || ps.acquireChess(id, { source: 'grant' }) ? OK : fail('EDIT_FAILED');
  }
  if (kind === 'giveItem') {
    if (!ps.gd.item(id)) return fail('BAD_TARGET');
    // Same bookkeeping as a displayed shop card, including debt for overdrawn copies.
    return !apply || ps.acquireItem(id, { source: 'grant', displayed: true }) ? OK : fail('EDIT_FAILED');
  }
  if (!isUid(uid)) return fail('INVALID_EDIT');
  const loc = ps.find(uid);
  if (!loc || loc.piece.id !== id) return fail('STALE_PIECE');
  if (isBellonePiece(id)) return fail('BAD_TARGET');
  const { piece } = loc;
  if (piece.kind !== 'chess' && piece.kind !== 'item') return fail('BAD_TARGET');
  if (kind === 'remove') {
    if (apply) removePiece(ps, loc);
    return OK;
  }
  if (kind === 'equip') return equip(ps, loc, op, apply);
  if (kind === 'unequip') {
    if (piece.kind !== 'item' || loc.area !== 'equipped') return fail('BAD_TARGET');
    if (apply) {
      ps._detach(loc);
      ps.stow(piece, { allowTemp: true });
      ps.checkItemMerges();
      ps.recompute();
    }
    return OK;
  }
  if (piece.kind !== 'chess') return fail('BAD_TARGET');
  if (kind === 'replace') {
    if (!isId(op.newId)) return fail('INVALID_EDIT');
    if (id === op.newId || !availableChess(ps, op.newId)) return fail('BAD_TARGET');
    return apply ? replaceChess(ps, loc, op.newId) : OK;
  }
  const nextId = formChange(ps, piece, kind === 'promote');
  if (!nextId) return fail('BAD_TARGET');
  if (!apply) return OK;
  if (kind === 'promote') {
    if (!ps.promote(piece)) return fail('EDIT_FAILED');
  } else {
    const extra = Math.max(0, piece.poolCopies - 1);
    if (extra) ps.poolOf(nextId).give(nextId, extra);
    piece.poolCopies -= extra;
    piece.id = nextId;
  }
  ps._reconcileTokensFor(piece);
  ps.invalidateDeployMap();
  ps.recompute();
  return OK;
}
