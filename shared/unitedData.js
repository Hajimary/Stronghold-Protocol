// Local additions follow verification of the official records on both the server and client.
import { format as chinese } from './i18n.js';
import { UNITED, UNITED_LP } from './united.js';

const seasons = new Set(['act3autochess@V3_1', 'act3autochess@V3_1_1']);

function band(t) {
  const effectName = t('矿工游击队');
  const body = [
    '【' + effectName + '】',
    t('每场战斗从蓝门派出5名矿工。个人生命每少1点，增派2名。矿工无法接受治疗或回复生命。首次受到致命伤害时保留1点个人生命。'),
    t('矿工自动迎敌，各阻挡1名地面敌人。整队计作1名【乌萨斯】干员。场上和整备区每有1名1至3阶干员，所有矿工的生命值+10%，攻击力+6%。'),
    t('未被阻挡的地面敌人越接近蓝门，自动回防的矿工越多。'),
    t('进入休整期时，将上回合新增【乌萨斯】临时层数的30%转为固定层数，向下取整，联防不计。'),
    t('调度中心最高3级，干员无法精锐。战斗中可免费部署、拖回干员，同时最多部署10名。撤回或阵亡后须等待再部署冷却。'),
    t('矿工和召唤物不占名额。战斗中沿用整备结束时的盟约，下一次整备恢复原布阵。'),
    t('参与联防时增援一整队矿工。联防每漏1名敌人，自己也失去1点生命，受每回合扣血上限限制。'),
  ].join('\n');
  const hint = t('如果并没有背水一战的话……');
  return {
    bandId: UNITED, sortId: 63, name: t('团结一心'), iconId: 'icon_united',
    totalHp: UNITED_LP, modeTypeList: ['SINGLE', 'MULTI'], inactiveModeIds: ['mode_training_2'],
    bandType: 'BONDRELEVANT', bondIds: ['ursusShip'],
    effectId: 'aceffect_band_united', effectName,
    desc: `${body}\n${hint}`, descRaw: `${body}\n<@autochess.red>${hint}</>`,
    buffs: [], params: {}, skills: [], victorCount: 3, rewardModulus: 1, unlockDesc: '',
  };
}

export function installUnited(data) {
  if (!seasons.has(data.config?.version?.id) || !data.bands || data.bands[UNITED]) return;
  data.bands = { ...data.bands, [UNITED]: band(chinese) };
}

export function installUnitedFiles(values) {
  const data = { config: values.get('config'), bands: values.get('bands') };
  installUnited(data);
  if (data.bands !== values.get('bands')) values.set('bands', data.bands);
}

export function localizeUnited(name, records, t) {
  if (name === 'bands' && records?.[UNITED]) return { ...records, [UNITED]: band(t) };
  return records;
}
