// The battle reports kills, but only the authoritative settlement owns progression.
// No piece state changes when a field is previewed, discarded or replayed.
import { LAST_KNIGHT, isKnightPiece, knightStars } from '../../shared/lastKnight.js';

export function creditKnightKill(ps, uid) {
  if (ps.bandId !== LAST_KNIGHT || !Number.isSafeInteger(uid)) return;
  const piece = ps.find(uid)?.piece;
  if (!isKnightPiece(ps, piece)) return;
  piece.knightKills = (piece.knightKills || 0) + 1;
  rankUpKnight(ps, piece);
}

// Use the original card and its stock count. The only promotion consumes neither copies nor HP.
function rankUpKnight(ps, piece) {
  const rank = knightStars(piece.knightKills);
  if (rank <= (piece.knightStars || 0)) return;
  if (rank >= 2 && !ps.gd.isGolden(piece.id)) {
    const id = ps.gd.goldenIdOf(piece.id);
    if (!id || !ps.gd.chess(id)) return;
    piece.id = id;
    ps._reconcileTokensFor(piece);
    ps.invalidateDeployMap();
  }
  piece.knightStars = rank;
  ps.recompute();
}

export function rankUpKnights(ps) {
  if (ps.bandId !== LAST_KNIGHT) return;
  for (const piece of ps.allChess()) if (isKnightPiece(ps, piece)) rankUpKnight(ps, piece);
}

export function knightView(ps, piece) {
  if (!isKnightPiece(ps, piece)) return null;
  return { knightStars: piece.knightStars || 0, knightKills: piece.knightKills || 0, knightHpPct: piece.knightHpPct ?? 1 };
}
