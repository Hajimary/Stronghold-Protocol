// public/js/ui/showTags.js — the numbers of the official {showtag_value_N} placeholders (§37.201). 规程's 定期存折 and some
// 特质 write a running value into their text; the server sends the player's own pieces' values (server/match/showTags.js:
// piece `showTag`, operator `garrisonTags[garrisonId]`), and everything else — a shop card, the loadout screen, another
// player's piece — shows the record's starting value: the passbook's `value` (0: it grows while held), an upgrading 特质's
// first grant (`count`), a round counter's 0. Never the raw placeholder (the owner's report of 2026-11-14:
// 「装备定期存折的文案错误的把函数写进去了」).

import { t } from '../../../shared/i18n.js';
import { usesFirstBond } from '../../../shared/itemRules.js';
import { isBellonePiece, isYoung } from '../../../shared/bellone.js';
import { HAROLD_LAYERS, haroldBonuses, isHaroldGarrison } from '../../../shared/harold.js';

const SHOW_TAG = /\{showtag_value_(\d+)\}/g;

const num = (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null);

/**
 * Replace each {showtag_value_N} with values[N − 1] (an integer), else the matching fallback, else 0.
 * @param {string|null|undefined} text official rich text
 * @param {Array<number|null|undefined>|null|undefined} values live values (the server's)
 * @param {Array<number|null|undefined>|null|undefined} [fallback] the record's starting values
 * @returns {string}
 */
export function fillShowTags(text, values, fallback = null) {
  if (text == null) return '';
  const s = String(text);
  if (!s.includes('{showtag_value_')) return s;
  return s.replace(SHOW_TAG, (_, n) => {
    const i = Number(n) - 1;
    const live = Array.isArray(values) ? num(values[i]) : null;
    if (live != null) return String(live);
    const start = Array.isArray(fallback) ? num(fallback[i]) : null;
    return String(start ?? 0);
  });
}

/** An item record's starting values: 定期存折 → [params.value]. */
export function itemShowStart(rec) {
  return Array.isArray(rec?.buffs) && rec.buffs.some((b) => b && b.key === 'equip_destory_gain_coin') ? [num(rec.params?.value) ?? 0] : null;
}

/** A 特质 record's starting values: an upgrading one's first grant (`count`); the round counters start at 0. */
export function garrisonShowStart(g) {
  if (g?.effectKey === 'SERVER_ADD_BOND_UPGRADE_LAYER' || g?.effectKey === 'SERVER_GAIN_FREE_REFRESH_UPGRADE_COUNT') return [num(g.bb?.count) ?? 0];
  return null;
}

/** Keep the generated description and append the recruitment rule only for the third period's effect keys. */
export function itemText(rec, piece = null) {
  const base = fillShowTags(rec?.descRaw || rec?.desc || '', piece?.showTag, itemShowStart(rec));
  return usesFirstBond(rec) ? [base, t('【哥伦比亚】成员以哥伦比亚为第一盟约，含同构转职。')].join('\n') : base;
}

/** The text of a 特质 record. The protocol database uses plain text, cards use rich text. */
export function garrisonText(g, piece = null, { plain = false, chess = null } = {}) {
  // §37.467: the local rule differs from the generated text in all six versions.
  if (g?.effectKey === 'SERVER_TRIGGER_FRONT_COUNT' && g.bbStr?.event === 'SERVER_GAIN' && g.bb?.count === 2) {
    return t('<进入休整期时>触发身前一格的其他干员的“获得时”类效果两次');
  }
  const text = plain ? g?.desc : g?.descRaw || g?.desc;
  const base = fillShowTags(text, piece?.garrisonTags?.[g?.garrisonId], garrisonShowStart(g));
  if (isBellonePiece(chess?.chessId) && chess.garrisonIds?.[0] === g?.garrisonId) {
    return [base, ...(isYoung(chess.chessId) ? [
      t('仅可在地面行走，阻挡敌人时停下攻击，清除阻挡后继续移动。阵亡时，回合结算扣除1点生命。'),
      t('【精准】Ⅱ仍提升攻击力，但不提供30%防御穿透和30%法术抗性穿透。'),
      t('狩猎精锐后，生命上限+150%，攻击力+120%，已激活的叙拉古部署攻速加成永久生效。'),
    ] : [
      t('三技能期间优先闪身攻击少主范围内的地面敌人，技能结束后归位。'),
      t('狩猎精锐后，生命上限+200%，技力恢复速度+100%，普攻有15%概率造成180%伤害，与三技能倍率相乘。'),
    ])].join('\n');
  }
  // Extend only Harold's season 3 primary 特质. His separate 获得时 record stays unchanged.
  if (!isHaroldGarrison(chess) || chess.garrisonIds[0] !== g?.garrisonId) return base;
  const { sp, atkPercent } = haroldBonuses(chess.isGolden);
  const up = value => plain ? value : `<@ba.vup>${value}</>`;
  return [base,
    t('<战斗中>以下效果对攻击范围内的友方干员（含自身）生效，多名哈洛德只取最高值'),
    t('【谢拉格】已激活且达到{layers}层时，【谢拉格】干员每次攻击后技力{sp}（含治疗，群攻和多段攻击只计一次）',
      { layers: HAROLD_LAYERS, sp: up(`+${sp}`) }),
    t('【维多利亚】已激活且达到{layers}层时，干员每装备一把维式重锤，攻击力额外{atk}（所有类型均可叠加）',
      { layers: HAROLD_LAYERS, atk: up(`+${atkPercent}%`) }),
  ].join('\n');
}
