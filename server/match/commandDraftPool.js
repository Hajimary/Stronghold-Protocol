// Read-only rows for the player draft and the administrator's next-prep preview.
// The preview changes the time of the draw only. Live unlocks are checked again at delivery.
import { PHASE } from '../../shared/constants.js';

export const paramsOf = b => ({ ...b.bb, ...b.bbStr });
export const skillRows = ps => Object.values(ps.gd.raw.bands || {}).flatMap(b => b.skills || []);

/** Whether a command row's upgrade condition (`unlockType` / `unlockParam`: to its `next` row) holds for the player now. */
export function isUnlocked(ps, s, round = ps.m.round) {
  const [a, b] = s.unlockParam;
  return s.unlockType === 'band_skill_load_by_round' ? round >= Number(a)
    : s.unlockType === 'band_skill_load_by_shop_lv' ? ps.shop.level >= Number(a)
    : s.unlockType === 'band_skill_load_by_coin_cost' ? ps.stats.gold >= Number(a)
    : s.unlockType === 'band_skill_load_by_bond_act_count' ? (ps.bonds[a]?.count || 0) >= Number(b) : false;
}

// Followers open inside onPrepStart, and the dice opens on equip during prep, so this round's
// preparation-start grant has already fired once the phase is PREP or later. [ASSUMED] #1023.
const PREP_STARTED_PHASES = new Set([
  PHASE.PREP, PHASE.COMBAT, PHASE.UNITE, PHASE.SETTLE, PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE, PHASE.RESULT,
]);

function roundGrantMissed(when, buff) {
  const round = Number(paramsOf(buff).round);
  if (!Number.isFinite(round)) return false;
  return when.round > round || (when.round === round && PREP_STARTED_PHASES.has(when.phase));
}

/**
 * The row the draft walk starts on. [ASSUMED] A leading NONE round gate with no buffs is ignored when
 * the next row is ACTIVE and grants `skill_transform_char_up_tier` (昆图斯; official round-1 screenshot,
 * #1023). Other round gates (但书, 信仰搅拌机) stay. Not keyed by band id, name or chess id.
 */
function draftStart(rows) {
  const first = rows[0];
  if (first?.type !== 'NONE' || first.unlockType !== 'band_skill_load_by_round' || (first.buffs || []).length) return first;
  const next = rows.find(r => r.effectId === first.next);
  if (next?.type === 'ACTIVE' && (next.buffs || []).some(b => b.key === 'skill_transform_char_up_tier')) return next;
  return first;
}

/**
 * Whether a resolved ACTIVE or PASSIVE row can still take effect, so the draft may offer it.
 * A PASSIVE with no buffs only sets the opening LP (歌利亚). A row of only
 * `preparation_start_gain_chess_from_round` is out once every listed round has been missed
 * (森蚺, Pith; 芬 stays while any round is still ahead). 追随者们' own prep choice is never a card.
 * A 变约 row stays out unless every other buff is `skill_gain_bond_char` and that bond is playable
 * (歌蕾蒂娅). [ASSUMED] picking that row still applies 变约 through commandBondOverrides.
 */
function draftable(ps, row, when) {
  const buffs = row.buffs || [];
  if (row.type === 'PASSIVE' && buffs.length === 0) return false;
  if (buffs.some(b => b.key === 'gain_band_skill_from_pool_in_prep')) return false;
  const grants = buffs.filter(b => b.key === 'preparation_start_gain_chess_from_round');
  const other = buffs.filter(b => b.key !== 'preparation_start_gain_chess_from_round'
    && b.key !== 'auto_chess_effect_replace' && b.key !== 'gain_band_skill_from_pool_in_prep');
  if (grants.length && other.length === 0 && grants.every(b => roundGrantMissed(when, b))) return false;
  if (!buffs.some(b => b.key === 'auto_chess_effect_replace')) return true;
  const rest = buffs.filter(b => b.key !== 'auto_chess_effect_replace');
  if (!rest.length || rest.some(b => b.key !== 'skill_gain_bond_char')) return false;
  if (typeof ps.m?.bondPlayable !== 'function') return false;
  return rest.every(b => {
    const bond = paramsOf(b).bond;
    return typeof bond === 'string' && bond.length > 0 && ps.m.bondPlayable(bond);
  });
}

/**
 * The row a skill-change draft offers of one strategy's command chain (each 规程 band has one chain).
 * The held chain is left out. Otherwise start at `draftStart` and walk `next` while that row's unlock
 * holds — the same rule as syncCommand — and offer the row the player would hold now when it is ACTIVE
 * or PASSIVE and `draftable`. Official Followers screenshots (PR #940, 2026-11-14) show both ACTIVE and
 * PASSIVE cards. [ASSUMED] one row per chain at that level; exact server weights are unavailable.
 */
function poolRow(ps, band, when, held) {
  const rows = band?.skills || [];
  if (!rows.length) return null;
  if (rows.some(r => r.effectId === held)) return null;
  let cur = draftStart(rows);
  const seen = new Set();
  for (let n = 0; cur?.next && n < 74; n++) {
    if (seen.has(cur.effectId)) break;
    seen.add(cur.effectId);
    if (!isUnlocked(ps, cur, when.round)) break;
    const next = rows.find(r => r.effectId === cur.next) || skillRows(ps).find(r => r.effectId === cur.next);
    if (!next || seen.has(next.effectId)) break;
    cur = next;
  }
  if (!cur || (cur.type !== 'ACTIVE' && cur.type !== 'PASSIVE')) return null;
  if (!draftable(ps, cur, when)) return null;
  return cur;
}

export function commandDraftPool(ps, when = ps.m) {
  // A player who just picked an opening strategy may not have had their first syncCommand yet.
  const held = ps.command?.currentEffectId ?? ps.gd.band(ps.bandId)?.skills?.[0]?.effectId;
  const pool = new Map();
  for (const [id, band] of Object.entries(ps.gd.raw.bands || {})) {
    const row = poolRow(ps, band, when, held);
    if (row) pool.set(id, row);
  }
  return pool;
}
