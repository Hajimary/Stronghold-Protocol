// The Bellone strategy uses its own chess ids. The original charIds are retained for kits and art.
export const BELLONE = 'band_bellone';
export const DEMETR = 'char_4037_demetr';
export const YOUNG = 'chess_bellone_young_a';
export const ADVISOR = 'chess_bellone_advisor_a';
export const YOUNG_ELITE = 'chess_bellone_young_b';
export const ADVISOR_ELITE = 'chess_bellone_advisor_b';
export const isYoung = id => id === YOUNG || id === YOUNG_ELITE;
export const isAdvisor = id => id === ADVISOR || id === ADVISOR_ELITE;
export const isBellonePiece = id => isYoung(id) || isAdvisor(id);
export const isBelloneOriginal = rec => !isBellonePiece(rec?.chessId)
  && (rec?.charId === 'char_427_vigil' || rec?.charId === DEMETR);

/** Server-run battle results only. No client claim can charge another player's life. */
export function youngLoss(ps, result) {
  const n = result?.youngDeaths;
  return ps?.bandId === BELLONE && Number.isSafeInteger(n) && n > 0 ? n : 0;
}
