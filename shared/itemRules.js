// shared/itemRules.js — item restrictions the official text states and the match enforces.
// Pure ESM: the data build, the server and the browser share one predicate.

import { isBellonePiece } from './bellone.js';
import { UNITED } from './united.js';
import { LAST_KNIGHT, isKnight } from './lastKnight.js';

/** Third-period items that recruit by the target's first bond, including both communicator grades. */
const FIRST_BOND_KEYS = new Set(['equip_destory_first_bond_char', 'use_equip_spe_goods_first_bond', 'equip_use_main_bond']);
export const usesFirstBond = item => FIRST_BOND_KEYS.has(item?.buffs?.[0]?.key);

// Reject these effects before consuming the item or replacing equipment on a full carrier.
const LOCKED_CARRIER_EFFECTS = new Set([
  'use_equip_upgrade_char', 'equip_round_start_upgrade_char', 'char_chess_transformation_equip',
  'use_equip_recruit_new_char_and_give_char_to_player_most_bond', 'use_equip_give_char_to_player_most_bond',
  'equip_tier_recr_gift', 'sell_char_count_gain_equip_owner_original',
]);

export function itemBlockedByBellone(item, chessId) {
  return isBellonePiece(chessId) && Array.isArray(item?.buffs)
    && item.buffs.some(b => LOCKED_CARRIER_EFFECTS.has(b?.key));
}

/** Both Doctor's Projection grades must be refused before consuming the item or removing equipment. */
export function itemBlockedByUnited(item, bandId) {
  return bandId === UNITED && promotesOperator(item);
}

export function itemBlockedByKnight(item, bandId, chessRec) {
  return bandId === LAST_KNIGHT && isKnight(chessRec) && promotesOperator(item);
}

function promotesOperator(item) {
  return Array.isArray(item?.buffs)
    && item.buffs.some(b => b?.key === 'use_equip_upgrade_char' || b?.key === 'equip_round_start_upgrade_char');
}

/** Official sentences 「无法装备给自编干员」 (later seasons) and 「无法装备给自选干员」 (act1). */
export const NO_DIY_RE = /无法装备给自[编选]干员/;

/**
 * Whether an item's Chinese effect text forbids a 自选 / 自编 carrier.
 * @param {unknown} desc
 * @param {unknown} descRaw
 * @returns {boolean}
 */
export function itemTextForbidsDiy(desc, descRaw) {
  return NO_DIY_RE.test(typeof desc === 'string' ? desc : '') || NO_DIY_RE.test(typeof descRaw === 'string' ? descRaw : '');
}

/**
 * Whether this item must not be equipped on a 自选 operator.
 * `noDiy` is the build-time flag (it survives a locale overlay). The text check covers data built before the flag
 * and a plugin item that copies the official sentence into its Chinese description.
 * @param {any} item
 * @returns {boolean}
 */
export function itemForbidsDiy(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.noDiy === true) return true;
  return itemTextForbidsDiy(item.desc, item.descRaw);
}

/**
 * A chess record that is a 自选 slot or a composed 自选 piece (`diyFor` is the slot).
 * @param {any} rec
 * @returns {boolean}
 */
export function chessIsDiy(rec) {
  return !!(rec && (rec.isDiy === true || typeof rec.diyFor === 'string'));
}

/** Official per-form equipment capacity; ordinary records inherit the mode's default (normally 2). */
export function equipmentCapacity(rec, fallback = 2) {
  const slots = rec?.equipSlotNum;
  if (Number.isInteger(slots) && slots > 0) return slots;
  return Number.isInteger(fallback) && fallback > 0 ? fallback : 2;
}
