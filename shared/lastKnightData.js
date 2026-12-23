// Third-season additions are applied after official file verification on both endpoints.
import { format as chinese } from './i18n.js';
import { LAST_KNIGHT, KNIGHT_BOND, KNIGHT_GOALS } from './lastKnight.js';

const versions = new Set(['act3autochess@V3_1', 'act3autochess@V3_1_1']);

function band(t, totalHp) {
  const effectName = t('骑士精神');
  const [one, two, three] = KNIGHT_GOALS;
  const desc = [
    '【' + t('废除商业协议') + '】',
    t('开局获得6声望，本局启用卡西米尔。常规商店只招募卡西米尔干员，每人限一名，消耗原价两倍的声望。空缺的干员格改售装备。'),
    t('完美防御获得3声望，协防每累计击杀30名敌人获得1声望。1资金可兑换1声望，2声望可兑换1资金。'),
    '【' + effectName + '】',
    t('整备区的【卡西米尔】干员也计入其所属的全部盟约，包括通过装备获得【卡西米尔】的干员。'),
    t('普通回合从0至5资金中任选一档，目标每轮出现，包含首领战。0档为普通源石虫。其余为专属委托，己方击杀获得1声望，首杀另领赏金。联防不消耗首杀赏金。持有一星及以上玛恩纳时，协防击杀者每个目标另得1资金。'),
    '【' + t('骑士晋升') + '】',
    t('每位骑士亲手击杀{one}、{two}、{three}个悬赏目标时立即升星。一星解锁特殊能力，二星精锐化，三星强化能力。', { one, two, three }),
    t('整备区的骑士可免费部署。在场骑士跨回合保留生命比例。骑士主动撤退或【卡西米尔】干员被击倒离场后，满血回到待部署栏，冷却结束后可手动部署。六人【卡西米尔】不再自动部署替补。'),
    '【' + t('外部骑士招募') + '】',
    t('花费2声望刷新外部招募，用资金招募卡西米尔以外的干员。'),
  ].join('\n');
  return {
    bandId: LAST_KNIGHT, sortId: 64, name: t('最后的骑士'), iconId: 'icon_last_knight',
    totalHp, modeTypeList: ['SINGLE', 'MULTI'], inactiveModeIds: ['mode_training_2'],
    bandType: 'BONDRELEVANT', bondIds: [KNIGHT_BOND],
    effectId: 'aceffect_band_last_knight', effectName, desc, descRaw: desc,
    buffs: [], params: {}, skills: [], victorCount: 3, rewardModulus: 1, unlockDesc: '',
  };
}

export function installLastKnight(data) {
  if (!versions.has(data.config?.version?.id) || !data.bands || data.bands[LAST_KNIGHT]) return;
  data.bands = { ...data.bands, [LAST_KNIGHT]: band(chinese, data.config.economy.defaultStartLp) };
}

export function installLastKnightFiles(values) {
  const data = { config: values.get('config'), bands: values.get('bands') };
  installLastKnight(data);
  if (data.bands !== values.get('bands')) values.set('bands', data.bands);
}

export function localizeLastKnight(name, records, t) {
  if (name === 'bands' && records?.[LAST_KNIGHT]) return { ...records, [LAST_KNIGHT]: band(t, records[LAST_KNIGHT].totalHp) };
  return records;
}
