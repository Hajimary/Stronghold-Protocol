// The two regulation transitions must resolve the same 名片干员 as the waiting room. Both are short snapshots:
// use this browser's choice even before room.card echoes it, and the room's picks for the other seats.
import { data } from '../data.js';
import { CARD_ROSTER } from '../../../shared/cardRoster.js';
import { CARD_KEY, cardStore, cardContext, cardOperators, rosterOperators, seatOperator } from './seatArt.js';

export function introCardData() {
  const backups = data.get('backups');
  const status = data.status(CARD_ROSTER);
  return {
    chess: data.list('chess'), backups, roster: data.getRaw(CARD_ROSTER), myCard: cardStore.get()[CARD_KEY],
    pending: !backups || status === 'idle' || status === 'loading',
  };
}

/** Only a room operator may be drawn at random. A cross-period pick waits for the roster, never a different face. */
export function introOperators(players, seats, { chess, backups, roster, pending = false, myId, myCard }) {
  const list = cardOperators(Array.isArray(chess) ? chess : Object.values(chess || {}), backups);
  const ctx = cardContext(list, { pending, extra: rosterOperators(roster) });
  const byId = new Map((Array.isArray(seats) ? seats : []).filter(Boolean).map(s => [s.playerId, s]));
  return players.map(({ playerId }) => {
    const card = byId.get(playerId)?.card;
    // Bots have no pick but take a default from the same pool on both transitions.
    return seatOperator({ playerId, card }, ctx, { myId, myCard: myCard ?? card })?.chess || null;
  });
}
