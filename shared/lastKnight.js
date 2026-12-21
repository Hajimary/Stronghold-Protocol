// These are the native knights shared by both halves of Regulation. Equipment
// can grant bond membership, but never changes which operators can rank up.
export const LAST_KNIGHT = 'band_last_knight';
export const KNIGHT_BOND = 'kazimierzShip';
export const KNIGHT_GOALS = Object.freeze([3, 7, 12]);
export const EXTERNAL_COST = 2;
export const KNIGHT_EXCHANGE = 2;
const knights = new Set([
  'char_496_wildmn', 'char_237_gravel', 'char_423_blemsh', 'char_1036_fang2', 'char_430_fartth',
  'char_4064_mlynar', 'char_4098_vvana', 'char_420_flamtl', 'char_1014_nearl2', 'char_4116_blkkgt',
]);

export function isKnight(rec) {
  return !!rec && knights.has(rec.charId) && !rec.isDiy && rec.bonds?.includes(KNIGHT_BOND) === true;
}

export function isKnightPiece(ps, piece) {
  return ps?.bandId === LAST_KNIGHT && piece?.kind === 'chess' && isKnight(ps.gd.chess(piece.id));
}

export function knightStars(kills) {
  return kills >= KNIGHT_GOALS[2] ? 3 : kills >= KNIGHT_GOALS[1] ? 2 : kills >= KNIGHT_GOALS[0] ? 1 : 0;
}

// Rank grants belong to this copy, never the catalogue entry or its equipment.
export function knightRankBond(rec, stars) {
  return stars > 0 && rec?.charId === 'char_420_flamtl' ? 'preciShip' : null;
}
