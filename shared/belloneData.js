// Local strategy. Derive it from each verified season's own records, without changing the
// generated tables, the original operators or the content index's on-disk hashes.
import { BELLONE, DEMETR, YOUNG, ADVISOR, YOUNG_ELITE, ADVISOR_ELITE } from './bellone.js';
import { format as chinese } from './i18n.js';

const seasons = new Set(['act3autochess@V3_1', 'act3autochess@V3_1_1']);
const diamond = [[-2, 0], [-1, -1], [-1, 0], [-1, 1], [0, -2], [0, -1],
  [0, 0], [0, 1], [0, 2], [1, -1], [1, 0], [1, 1], [2, 0]];

function band(t) {
  const effectName = t('狩猎狼之主');
  const desc = [
    '【' + effectName + '】',
    t('个人目标生命值上限始终为1点。「献身护卫」选择目标时会跳过你。'),
    t('开局获得少主，第3回合获得军师。两人均为六阶，可各装备6件装备，无法通过常规方式精锐。'),
    t('开局、回合自动刷新和手动刷新时，若有符合条件的库存，新刷出的干员中至少有1名不高于调度中心等级的【叙拉古】干员。锁定保留的干员不计入。'),
    t('战斗中点选少主，再点可部署的地面空格即可移动。可穿过友方干员和召唤物，经过时不新增阻挡，不能停在它们所在的格子。军师开启三技能后优先闪身攻击少主范围内的地面敌人。'),
    t('第10回合（极速模拟第5回合）起狩猎扎罗。漏掉他不扣生命，下回合重试。击杀后下次整备两人同时精锐，进入首领回合前未完成则战败。'),
    t('少主每次阵亡，回合结算时额外扣除1点生命。'),
    t('自己无法获得原版伺夜和贝洛内，全房间不再出现加入扎罗的悬赏。'),
  ].join('\n');
  return {
    bandId: BELLONE, sortId: 62, name: t('贝洛内帮'), iconId: 'icon_bellone',
    totalHp: 1, modeTypeList: ['SINGLE', 'MULTI'], inactiveModeIds: ['mode_training_2'],
    bandType: 'BONDRELEVANT', bondIds: ['siracusaShip'],
    effectId: 'aceffect_band_bellone', effectName, desc, descRaw: desc,
    buffs: [], params: {}, skills: [], victorCount: 3, rewardModulus: 1, unlockDesc: '',
  };
}

// Both season 3 halves use Vigil's first trait for weakness damage and the combined
// tooltip, and the second for the actual kill counter. Keep his original rows intact.
const youngTraitIds = elite => elite
  ? ['garrison_bellone_weak_b', 'garrison_bellone_kill_b']
  : ['garrison_bellone_weak_a', 'garrison_bellone_kill_a'];

function youngTraits(records, t) {
  const result = {};
  for (const elite of [false, true]) {
    const form = elite ? 'b' : 'a';
    const weakness = records?.['garrison_75_' + form];
    const kill = records?.['garrison_76_' + form];
    if (weakness?.effectKey !== 'act1autochess_gar_eff_chaos' || kill?.effectKey !== 'act1autochess_gar_event_selfkillenemy') return null;
    const [weakId, killId] = youngTraitIds(elite);
    const owner = elite ? YOUNG_ELITE : YOUNG;
    const cap = elite ? 32 : 16;
    const gain = '+' + kill.bb.bond_add_count;
    const layers = amount => t('每击倒一名敌人使已激活的【叙拉古】【精准】层数{amount}（每回合至多叠加{cap}层）', { amount, cap });
    const copy = (g, garrisonId, prefix) => ({
      ...g, garrisonId, owners: [owner], bbStr: { ...g.bbStr, garrison_key: garrisonId },
      desc: prefix + layers(gain), descRaw: prefix + layers(`<@ba.vup>${gain}</>`),
    });
    result[weakId] = copy(weakness, weakId, t('<战斗中>造成的伤害变为弱点伤害（根据敌人的防御力与法术抗性变换伤害类型）') + '\n');
    result[killId] = { ...copy(kill, killId, t('<战斗中>')), bb: { ...kill.bb, max_add_count_per_battle: cap } };
  }
  return result;
}

function pieces(chess, t) {
  const result = {};
  for (const [original, base, elite, identifier] of [
    ['chess_char_3_14', YOUNG, YOUNG_ELITE, 10001],
    ['chess_char_5_13', ADVISOR, ADVISOR_ELITE, 10003],
  ]) {
    const young = base === YOUNG;
    const normal = chess[original + '_a'];
    const stats = young
      ? { ...normal?.stats, maxHp: 3138, atk: 652, def: 270, res: 5, moveSpeed: 2 }
      : normal?.stats;
    for (const golden of [false, true]) {
      const rec = golden ? chess[original + '_b'] : normal;
      const skill = rec?.skills?.find(s => s.index === 2);
      if (!skill || rec.charId !== (young ? 'char_427_vigil' : DEMETR)) return null;
      const chessId = golden ? elite : base;
      // Both forms have the same base stats. Promotion changes the original ability levels
      // and the Bellone battle modifiers, without a second increase from the normal elite stat line.
      const fixedSkill = { ...skill, isDefault: true };
      result[chessId] = {
        ...rec, chessId, baseId: base, goldenId: elite, identifier: Number(identifier) + Number(golden),
        name: young ? t('少主') : t('军师'), tier: 6, equipSlotNum: 6,
        kitRef: young ? 'chess_char_3_19_a' : DEMETR,
        visible: false, isHidden: true, chessType: 'PRESET', backup: null,
        price: 0, sellPrice: 0, upgradeNum: 0, upgradeChessId: null,
        skill: fixedSkill, skills: [fixedSkill], assets: { ...rec.assets, skillIcon: skill.iconId },
        stats, statsBase: stats, potDown: normal.potDown, modules: null,
        ...(young ? { garrisonIds: youngTraitIds(golden), rangeGrid: diamond, rangeId: 'bellone_diamond', position: 'MELEE' } : {}),
      };
    }
  }
  return result;
}

/** Call after verification, before freezing / indexing. No generated objects are mutated. */
export function installBellone(data) {
  if (!seasons.has(data.config?.version?.id) || !data.chess || !data.bands || data.bands[BELLONE]) return;
  const added = pieces(data.chess, chinese);
  const traits = youngTraits(data.garrisons, chinese);
  if (!added || !traits) return;
  data.chess = { ...data.chess, ...added };
  data.garrisons = { ...data.garrisons, ...traits };
  const wolf = data.tokens?.token_10028_vigil_wolf;
  if (wolf?.variants?.chess_char_3_14_b) {
    const variants = { ...wolf.variants, [YOUNG]: wolf.variants.chess_char_3_14_a, [YOUNG_ELITE]: wolf.variants.chess_char_3_14_b };
    data.tokens = { ...data.tokens, [wolf.tokenId]: { ...wolf, variants, owners: [...wolf.owners, YOUNG, YOUNG_ELITE] } };
  }
  data.bands = { ...data.bands, [BELLONE]: band(chinese) };
}

export function installBelloneFiles(values) {
  const data = { config: values.get('config'), chess: values.get('chess'), garrisons: values.get('garrisons'),
    bands: values.get('bands'), tokens: values.get('tokens') };
  installBellone(data);
  if (data.bands === values.get('bands')) return;
  values.set('chess', data.chess);
  values.set('garrisons', data.garrisons);
  values.set('bands', data.bands);
  if (data.tokens) values.set('tokens', data.tokens);
}

/** Reuse localized originals for skill descriptions, talents, etc. */
export function localizeBellone(name, records, t) {
  if (name === 'bands' && records?.[BELLONE]) return { ...records, [BELLONE]: band(t) };
  if (name === 'chess' && records?.[YOUNG]) return { ...records, ...pieces(records, t) };
  if (name === 'garrisons' && records?.[youngTraitIds(false)[0]]) return { ...records, ...youngTraits(records, t) };
  return records;
}
