// Handbook presentation only. Keep the imported and native records intact for the battle simulator.
import { N_, t } from '../../../shared/i18n.js';
import { attackInterval } from '../ui/gameLogic.js';

const RACES = {
  infection: N_('感染生物'), drone: N_('无人机'), sarkaz: N_('萨卡兹'), mutant: N_('宿主'),
  seamonster: N_('海怪'), originiumartscraft: N_('法术造物'), animated: N_('化物'), machine: N_('机械'),
  wildanimal: N_('野生动物'), collapsal: N_('坍缩体'), origen: N_('源石造物'),
};
const IMMUNITIES = {
  stun: N_('晕眩'), silence: N_('沉默'), sleep: N_('沉睡'), frozen: N_('冻结'), levitate: N_('浮空'),
  disarmedCombat: N_('缴械'), feared: N_('恐惧'), attract: N_('吸引'), palsy: N_('麻痹'),
  groundBound: N_('地缚'), teleport: N_('传送'),
};
const DAMAGE = {
  phys: N_('物理'), arts: N_('法术'), heal: N_('治疗'), true: N_('真实伤害'), element: N_('元素伤害'),
};

export const raceNames = e => (e.tags || []).filter(k => RACES[k]).map(k => t(RACES[k]));

export function immunityNames(stats) {
  const keys = Object.keys(stats.immunities || {}).filter(k => stats.immunities[k]);
  return [...new Set([...keys, ...(stats.otherImmunities || [])])].map(k => IMMUNITIES[k] ? t(IMMUNITIES[k]) : k);
}

export function damageNames(e) {
  const s = e.stats || {};
  // Some non-attacking enemies still have a listed damage class. Conversely the battle's
  // physical default for an unclassified import should not appear as a handbook fact.
  const types = s.dmgTypes?.length ? s.dmgTypes : (e.imported || e.applyWay === 'NONE' ? [] : [s.dmgType]);
  return types.filter(k => DAMAGE[k]).map(k => t(DAMAGE[k]));
}

// epResistance reduces gauge fill. epDamageResistance reduces elemental HP damage.
export const STAT_ROWS = [
  ['maxHp', N_('生命值'), 'plus'], ['moveSpeed', N_('移动速度'), 'chevrons'],
  ['atk', N_('攻击力'), 'sword'], ['interval', N_('攻击间隔'), 'hourglass'],
  ['def', N_('防御力'), 'shield'], ['elementDmgRes', N_('元素抗性'), 'snow'],
  ['res', N_('法术抗性'), 'bolt'], ['elementRes', N_('损伤抵抗'), 'warn'],
];

export function statValue(e, key) {
  const s = e.stats || {};
  if (key === 'interval') {
    if (e.applyWay === 'NONE' || e.unset?.includes('bat')) return null;
    return attackInterval(s.bat, s.aspd);
  }
  if (key === 'moveSpeed' && e.unset?.includes('moveSpeed')) return null;
  return s[key] ?? null;
}

// Keep exact numbers for high-HP leaders and sub-second intervals instead of compact HUD notation.
export function statText(key, v) {
  if (!Number.isFinite(v)) return '—';
  if (key === 'interval') return `${Math.round(v * 1000) / 1000}s`;
  return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

export function combatFacts(e) {
  const s = e.stats || {};
  const attacks = e.applyWay !== 'NONE';
  const ranged = attacks && e.applyWay !== 'MELEE' && s.rangeRadius > 0;
  const ground = s.motion !== 'FLY';
  return [
    [t('攻击速度'), attacks ? s.aspd : null],
    [t('基础攻击间隔'), attacks && !e.unset?.includes('bat') ? statText('interval', s.bat) : null],
    [t('攻击半径'), ranged ? t('{n} 格', { n: s.rangeRadius }) : null],
    [t('占用阻挡数'), ground ? s.blockCnt : null],
    [t('嘲讽等级'), s.tauntLevel],
    [t('每秒生命回复'), s.hpRecoveryPerSec],
  ];
}

// Only label defaults for values actually shown on the card. Null intervals and speeds
// are already distinguished from zero by the dash. Damage and targeting are separate.
export function defaultLabels(e) {
  const unset = new Set(e.unset);
  const names = [
    ...STAT_ROWS.filter(([k]) => k === 'elementRes' || k === 'elementDmgRes'),
    ['tauntLevel', N_('嘲讽等级')], ['hpRecoveryPerSec', N_('每秒生命回复')],
    ['massLevel', N_('重量')], ['lpr', N_('目标生命值')], ['motion', N_('行动方式')],
    ['applyWay', N_('攻击方式')],
  ];
  if (e.applyWay !== 'NONE') names.push(['aspd', N_('攻击速度')]);
  if (e.stats?.motion !== 'FLY') names.push(['blockCnt', N_('占用阻挡数')]);
  return names.filter(([key]) => unset.has(key)).map(([, name]) => t(name));
}

// Source names are data, never complete user-controlled URLs.
export function prtsUrl(page) {
  if (typeof page !== 'string' || !page.trim() || /^\.{1,2}$/.test(page.trim())) return null;
  return 'https://prts.wiki/w/' + encodeURIComponent(page.trim().replaceAll(' ', '_'));
}
