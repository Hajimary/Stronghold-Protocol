// 哈洛德's extra garrison effects belong to his third-period trait, not his earlier cards.
export const HAROLD_LAYERS = 150;

export function isHaroldGarrison(chess) {
  const id = chess?.garrisonIds?.[0];
  return chess?.charId === 'char_4114_harold' && (id === 'garrison_89_a' || id === 'garrison_89_b');
}

const NORMAL = Object.freeze({ sp: 1, atkPercent: 10 });
const ELITE = Object.freeze({ sp: 2, atkPercent: 20 });

/** The source's form determines both bonuses, including when the recipient is another operator. */
export function haroldBonuses(elite) {
  return elite ? ELITE : NORMAL;
}
