// Third period only. Apply after content verification and before freezing the data. The two
// halves disagree on some chess ids, so the operator's charId identifies both forms.
import {
  ATTACK_ROUND_BASE_PERCENT, ATTACK_ROUND_PERCENT_PER_LAYER, ATTACK_ROUND_SECONDS, SUPPORT_BASE_DAMAGE,
  SUPPORT_DAMAGE_PER_LAYER, SUPPORT_PERCENT_PER_LAYER, supportBonusPercent,
} from './columbiaAmmo.js';
import { NASTI_LAYERS_PER_POINT } from './columbiaProjects.js';
import { format as chinese } from './i18n.js';
import { installSchwarz, localizeSchwarz } from './columbiaSchwarz.js';

export const COLUMBIA_BOND = 'columbiaShip';
const EFFECT = 'bondeffect_columbia';
const versions = new Set(['act3autochess@V3_1', 'act3autochess@V3_1_1']);
const traitId = (id, elite) => 'garrison_columbia_' + id + (elite ? '_b' : '_a');
const SARIA_COPY = 'garrison_112_b'; // Saria's own prep-end trait in both third-period versions.

function eliteSariaCopy(g, t) {
  const desc = t('身前一格干员若有“休整期结束时”特质，复制为自身特质并触发两次。两次共用该特质的叠层上限，与原干员分开计算。');
  return { ...g, desc, descRaw: desc, bb: { ...g.bb, copy_count: 2 } };
}

function bondText(t) {
  const desc = [
    t('<在场3名不同【哥伦比亚】干员>解锁工程研发。每50层获得1工程点，可强化自己或队友的干员。'),
    t('<在场6名不同【哥伦比亚】干员>解锁开发协议。每场战斗开始时获得1发战术弹药，每满100层额外获得1发，五种弹药共用。在场干员可强化弹药，同名只取最高效果。协防时重置弹药，不再叠层。'),
    t('命中选中地块及周围8格，共9格。回血弹使友方干员每秒回复5%最大生命值，重力弹使敌人减速50%，削弱弹使敌人防御力和法术抗性降低30%，均持续5秒。'),
    t('支援弹造成{base}点基础真实伤害，每层【哥伦比亚】额外增加基础伤害的{per}%。',
      { base: SUPPORT_BASE_DAMAGE, per: SUPPORT_PERCENT_PER_LAYER }),
    t('力量弹使友方干员攻击力+{base}%，每层【哥伦比亚】额外+{per}%，持续{s}秒。同强度刷新时间，不同强度取当前最高值。',
      { base: ATTACK_ROUND_BASE_PERCENT, per: ATTACK_ROUND_PERCENT_PER_LAYER, s: ATTACK_ROUND_SECONDS }),
  ].join('\n');
  // The handbook explains the formula. The match popup also resolves the two current
  // values through the same blackboard parameters as other layer-dependent bonds.
  const effectDescRaw = [
    t('力量弹攻击力<@autochess.dgreen>+{atk}</><@ba.acrem>（受层数影响）</>', { atk: '{0:0.0%}' }),
    t('支援弹真实伤害<@autochess.dgreen>{damage}</><@ba.acrem>（受层数影响，未计迷迭香）</>', { damage: '{1:0}' }),
    desc,
  ].join('\n');
  return { name: t('哥伦比亚'), effectName: t('工程研发与开发协议'), desc, descRaw: desc, effectDesc: desc, effectDescRaw };
}

function bond(members, visibleMembers) {
  return {
    bondId: COLUMBIA_BOND, identifier: 27, isCore: true, bondType: 'SEASON', bondOrder: 2,
    powerIdList: ['columbia'], iconId: 'icon_columbiaShip', activeCount: 3, thresholds: [3, 6],
    maxCount: null, thresholdTemplate: 'count_threshold_upward', countMode: 'BOARD', countsHand: false,
    countsGoldenOnly: false, activeType: 'BATTLE', isActiveInDeck: false, noStack: false, weight: 10,
    maxInactiveBondCount: -1, layerMilestones: [], phaseType: 'PEOPLE_COUNT', phaseCounts: [3, 6],
    effectId: EFFECT, effectDescParams: [
      { index: 0, format: '0.0%', base: 'power_base', perStack: 'power_per_stack' },
      { index: 1, format: '0', base: 'support_base', perStack: 'support_per_stack' },
    ],
    bb: {
      power_base: ATTACK_ROUND_BASE_PERCENT / 100, power_per_stack: ATTACK_ROUND_PERCENT_PER_LAYER / 100,
      support_base: SUPPORT_BASE_DAMAGE, support_per_stack: SUPPORT_DAMAGE_PER_LAYER,
    }, bbStr: {}, buffs: [], baseParams: [], perStackParams: [],
    members, visibleMembers, ...bondText(chinese),
  };
}

function effect(b) {
  return {
    effectId: EFFECT, effectType: 'BOND', name: b.effectName, desc: b.effectDesc, descRaw: b.effectDescRaw,
    displayThresholds: b.thresholds, effectDescParams: b.effectDescParams, phaseType: b.phaseType, phaseCounts: b.phaseCounts,
    counterType: 'NONE', continuedRound: -1, decoIconId: null, enemyPrice: 0, buffs: [], params: b.bb, skills: [],
  };
}

// Let the normal dispatcher handle merges and copies of prep-end traits.
function grant(desc, eventType, bb, effectKey = 'SERVER_ADD_BOND', extra = {}) {
  const bbStr = eventType === 'SERVER_PREP_FIN' ? { conditionkey: 'character_target_inboard' } : {};
  return { desc, eventType, effectType: effectKey, effectKey, bb, bbStr: { ...bbStr, bond: COLUMBIA_BOND, ...extra } };
}

const prep = (desc, bb, key, extra = {}) => grant(desc, 'SERVER_PREP_FIN', bb, key, extra);

// Each entry returns the extra trait only. Self/active-bond effects already process the
// expanded membership. Their notes, engineering and artillery bonuses have no second trigger.
const traits = {
  char_347_jaksel: (t, k) => ({
    desc: t('<战斗中>每完成4次普通攻击，使已激活的【哥伦比亚】层数+{n}（每回合至多叠加{cap}层）', { n: k, cap: 4 * k }),
    eventType: 'IN_BATTLE', effectType: 'ADD_BOND', effectKey: 'columbia_basic_attack',
    bb: { check_cnt: 4, bond_add_count: k, max_add_count_per_battle: 4 * k },
    bbStr: { bond_type: 'bond_by_id', bond_id: COLUMBIA_BOND, bond_add_type: 'by_count' },
  }),
  char_274_astesi: t => grant(t('<合成精锐时>【哥伦比亚】层数+10'), 'SERVER_MERGE', { count: 10 }),
  char_484_robrta: (t, k) => prep(
    t('<休整期结束时>同一行每有1名干员，使已激活的【哥伦比亚】层数+{n}（至多叠加{cap}层）', { n: 2 * k, cap: 6 * k }),
    { multi: 2 * k, max: 6 * k }, 'SERVER_ADD_BOND_METHOD', { add_method: 'same_row' }),
  char_1047_halo2: (t, k) => {
    const bb = { count: 3, layer: 2 * k, max: 18 * k };
    return prep(t('<休整期结束时>本回合每消耗{count}资金，使已激活的【哥伦比亚】层数+{layer}（每回合至多叠加{max}层）', bb),
      bb, 'SERVER_ADD_BOND_ROUND_COIN_COST');
  },
  char_488_buildr: t => t('【哥伦比亚】激活后也计入自身及身后干员的已激活盟约。'),
  char_135_halo: t => t('【哥伦比亚】激活后也可成为层数最多的盟约。'),
  char_264_f12yin: (t, k) => t('<在场时>自己研发的生命工程和防护工程效果+{n}%。', { n: k * 25 }),
  char_4230_mcnist: (t, k) => research(t, k === 2 ? 100 : 150),
  char_1031_slent2: (t, k) => t('回血弹每秒回复量提升至最大生命值的{n}%。', { n: k === 2 ? 10 : 7 }),
  char_391_rosmon: (t, k) => t('支援弹的真实伤害提高{n}%。', { n: supportBonusPercent(k) }),
  char_202_demkni: (t, k) => {
    if (k === 1) return t('削弱弹使敌人防御力和法术抗性降低40%。');
    const bb = { aspd: 20, duration: 10 };
    return {
      desc: [
        t('<开启技能时>自身和周围8格内的友方干员攻速+{aspd}。一、二技能持续{duration}秒，三技能持续到技能结束。重复触发不叠加。', bb),
        t('削弱弹使敌人防御力和法术抗性降低50%，持续时间延长2秒。'),
      ].join('\n'),
      eventType: 'IN_BATTLE', eventTypeDesc: t('哥伦比亚'), effectType: 'GAIN_BUFF', effectKey: 'columbia_skill_aspd',
      bb, bbStr: {},
    };
  },
  char_249_mlyss: (t, k) => t('战斗开始时若有战术弹药，额外获得{n}次免费发射机会。协防时重置。', { n: k }),
  char_340_shwaz: t => {
    const layers = 5, percent = 2;
    return {
      desc: [
        t('<在场时>自己研发的武器工程效果+20%。'),
        t('<战斗中>【哥伦比亚】每满{layers}层，自身普通攻击和技能造成的伤害+{percent}%。', { layers, percent }),
      ].join('\n'),
      eventType: 'IN_BATTLE', eventTypeDesc: t('哥伦比亚'), effectType: 'GAIN_BUFF', effectKey: 'columbia_attack_damage',
      bb: { divide_num: layers, damage_scale_per_stack: percent / 100 }, bbStr: { bond_id: COLUMBIA_BOND },
    };
  },
  // DIY: keep original factions and 协防干员.
  char_4212_nasti: t => t('持有时，【哥伦比亚】永久层数每满{n}层，额外获得1工程点，计入获得前的层数。整备区生效，同名只计一次，出售最后一名时收回。',
    { n: NASTI_LAYERS_PER_POINT }),
  char_4229_aphris: (t, k) => t('<在场时>自己研发的动力工程效果+20%。战术弹药每击杀1名攻击范围内的敌人，【哥伦比亚】层数+{n}（每回合至多叠加{cap}层）。', { n: k, cap: k * 10 }),
  char_4048_doroth: t => t('重力弹额外束缚敌人1秒。'),
  char_134_ifrit: t => t('削弱弹持续时间额外延长2秒。'),
  char_248_mgllan: (t, k) => t('重力弹命中敌人时，【哥伦比亚】层数+{n}（每发计一次，每回合至多叠加{cap}层）。', { n: k * 2, cap: k * 10 }),
};
export const COLUMBIA_IDS = Object.freeze(Object.keys(traits));

function research(t, n) {
  return t('持有期间【哥伦比亚】每累计获得{n}层，额外获得1工程点。整备区生效，同名只计一次，不追溯，出售后撤回奖励。', { n });
}

function trait(charId, elite, owners, t) {
  const row = traits[charId](t, elite ? 2 : 1);
  const note = typeof row === 'string';
  const desc = note ? row : row.desc;
  return {
    garrisonId: traitId(charId, elite), columbiaTrait: charId, charLevel: 0, owners,
    eventTypeDesc: note ? t('哥伦比亚') : t('持续叠加'), eventTypeIcon: 'icon_bond',
    battleRuneKey: null, descRaw: desc,
    ...(note ? { desc, eventType: 'NONE', effectType: 'NONE', effectKey: 'NONE', bb: {}, bbStr: {} } : row),
  };
}

// The first bond controls regulation recruitment and the shop watermark. Preserve all other bonds in order.
const withBond = rec => [COLUMBIA_BOND, ...rec.bonds.filter(id => id !== COLUMBIA_BOND)];

export function applyColumbiaRoster(data) {
  if (!versions.has(data.config?.version?.id) || !data.bonds || data.bonds[COLUMBIA_BOND] || !data.chess || !data.garrisons) return;
  const chess = { ...data.chess }, garrisons = { ...data.garrisons };
  installSchwarz(data, chess);
  if (garrisons[SARIA_COPY]?.effectKey === 'SERVER_FRONT_SAME_EFFECT_PREP_FIN') {
    garrisons[SARIA_COPY] = eliteSariaCopy(garrisons[SARIA_COPY], chinese);
  }
  const members = [], visibleMembers = [];
  for (const rec of Object.values(chess)) {
    if (rec.isDiy || !Object.hasOwn(traits, rec.charId)) continue;
    const g = trait(rec.charId, rec.isGolden, [rec.chessId], chinese);
    garrisons[g.garrisonId] = g;
    const garrisonIds = rec.garrisonIds.includes(g.garrisonId) ? rec.garrisonIds : [...rec.garrisonIds, g.garrisonId];
    chess[rec.chessId] = { ...rec, bonds: withBond(rec), garrisonIds };
    if (!rec.isGolden) {
      members.push(rec.chessId);
      if (rec.visible && !rec.isHidden) visibleMembers.push(rec.chessId);
    }
  }
  const diy = data.backups?.diy;
  if (diy?.operators) {
    const operators = { ...diy.operators };
    for (const charId of COLUMBIA_IDS) {
      const op = operators[charId];
      if (!op) continue;
      const columbiaTraits = [false, true].map(elite => {
        const g = trait(charId, elite, [], chinese);
        garrisons[g.garrisonId] = g;
        return g.garrisonId;
      });
      operators[charId] = { ...op, bonds: withBond(op), columbiaTraits };
    }
    data.backups = { ...data.backups, diy: { ...diy, operators } };
  }
  // Both ranks of 佣兵名牌 grant membership only through the existing 变形同构体 pairing.
  if (data.items) {
    const items = { ...data.items };
    for (const id of ['chess_item_5_08_e_a', 'chess_item_5_08_e_b']) {
      if (items[id]?.trapId === 'trap_1141_acarm141') items[id] = { ...items[id], giveBondId: COLUMBIA_BOND };
    }
    data.items = items;
  }
  const b = bond(members, visibleMembers);
  data.bonds = { ...data.bonds, [COLUMBIA_BOND]: b };
  if (data.effects) data.effects = { ...data.effects, [EFFECT]: effect(b) };
  data.chess = chess;
  data.garrisons = garrisons;
  if (data.config.modes) {
    const modes = { ...data.config.modes };
    for (const [key, mode] of Object.entries(modes)) {
      if (!Array.isArray(mode.activeBondIds) || mode.inactiveBondIds?.includes(COLUMBIA_BOND) || mode.activeBondIds.includes(COLUMBIA_BOND)) continue;
      modes[key] = { ...mode, activeBondIds: [...mode.activeBondIds, COLUMBIA_BOND] };
    }
    data.config = { ...data.config, modes };
  }
}

export function installColumbiaFiles(values) {
  const data = Object.fromEntries(values);
  applyColumbiaRoster(data);
  for (const key of ['config', 'chess', 'bonds', 'garrisons', 'effects', 'backups', 'items']) {
    if (data[key] !== values.get(key)) values.set(key, data[key]);
  }
}

export function localizeColumbia(name, records, t, getBackups = null) {
  if (name === 'chess') return localizeSchwarz(records, getBackups);
  if (name === 'bonds' && records?.[COLUMBIA_BOND]) {
    return { ...records, [COLUMBIA_BOND]: { ...records[COLUMBIA_BOND], ...bondText(t) } };
  }
  if (name === 'effects' && records?.[EFFECT]) return { ...records, [EFFECT]: effect({ ...bond([], []), ...bondText(t) }) };
  if (name !== 'garrisons' || !records?.[traitId(COLUMBIA_IDS[0], false)]) return records;
  const out = { ...records };
  if (records[SARIA_COPY]?.bb?.copy_count === 2) out[SARIA_COPY] = eliteSariaCopy(records[SARIA_COPY], t);
  for (const id of COLUMBIA_IDS) for (const elite of [false, true]) {
    const key = traitId(id, elite);
    if (records[key]) out[key] = trait(id, elite, records[key].owners, t);
  }
  return out;
}
