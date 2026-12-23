// Only owned native knights carry a rank (including zero). The same character in a shop,
// handbook or another strategy has no rank. Never infer it from elite art or equipment.
import { KNIGHT_GOALS, isKnight } from '../../../shared/lastKnight.js';
import { N_, t } from '../../../shared/i18n.js';
import { html } from './components.js';

const effects = {
  char_237_gravel: [
    N_('部署时随机眩晕周围8格内1名敌人2秒，自身攻击力+400%，持续5秒。'),
    N_('攻击范围改为周围8格。部署时眩晕范围内所有敌人3秒，自身攻击力+400%，持续7秒。'),
  ],
  char_496_wildmn: [
    N_('部署时向前冲刺最多3格，遇阻即停。对沿途地面敌人造成500%攻击力的物理伤害，使其防御力-10%，持续3秒。将重量≤3的非首领拖至终点。'),
    N_('部署时向前冲刺最多3格，遇阻即停。对沿途地面敌人造成500%攻击力的物理伤害，使其防御力-15%，持续3秒。将重量≤4的非首领拖至终点。'),
  ],
  char_1036_fang2: [
    N_('攻击范围延伸至正前方3格，S2生效期间攻击变为二连击。'),
    N_('攻击范围延伸至正前方3格，S2持续时间+10秒，期间攻击变为三连击。'),
  ],
  char_423_blemsh: [
    N_('技能所需技力减半。'),
    N_('S1、S3立即开启并持续至撤退，S1每次普攻均强化。S2所需技力减半，期间对睡眠敌人造成200%伤害。'),
  ],
  char_4064_mlynar: [
    N_('持有时，队友在联防中每击杀1名你的专属委托目标，击杀者获得1资金。无需部署玛恩纳。'),
    N_('自身每击杀1名敌人，特性蓄力增加5个百分点。技能期间的击杀在技能结束后计入下次蓄力，可继续自然蓄力，最高攻击力+200%。'),
  ],
  char_430_fartth: [
    N_('技能期间，攻击范围额外覆盖其他在场友方卡西米尔干员的攻击范围。'),
    N_('技能期间攻击范围变为全场，同时对最多2名敌人各发动三连击。'),
  ],
  char_420_flamtl: [
    N_('自身获得【精准】。每次开启技能使【卡西米尔】+5层，每回合最多增加20层。'),
    N_('自身获得【精准】。每次开启技能使【卡西米尔】【精准】各+10层，每回合各最多增加30层。攻击无视10%防御力和10%法术抗性。'),
  ],
  char_4098_vvana: [
    N_('自身所属盟约人数各+1。命中范围内敌人时，使范围内生命比例最低的其他友方干员获得30%庇护，持续3秒。'),
    N_('【奥术】人数+2，其他自身所属盟约人数各+1。命中范围内敌人时，使范围内生命比例最低的其他友方干员获得60%庇护，持续3秒。'),
  ],
  char_4116_blkkgt: [
    N_('在场时，所有友方卡西米尔干员（含自身）技能所需技力-5%。'),
    N_('在场时，所有友方卡西米尔干员（含自身）技能所需技力-10%。'),
  ],
  char_1014_nearl2: [
    N_('开启技能时重置己方已撤退或被击倒的【卡西米尔】干员的再部署冷却。'),
    N_('开启技能时重置己方已撤退或被击倒的【卡西米尔】干员的再部署冷却。技能期间每次攻击变为二连击。'),
  ],
};

export function knightTraits(chess, source) {
  const rank = source?.knightStars;
  if (!Number.isInteger(rank) || rank < 0 || rank > KNIGHT_GOALS.length || !isKnight(chess)) return null;
  const text = effects[chess.charId];
  if (!text) return null;
  const kills = Math.max(0, source.knightKills || 0);
  const next = KNIGHT_GOALS[rank];
  const descriptions = [text[0], N_('立即精锐化，保留已选技能。'), text[1]];
  return {
    rank, kills, next,
    rows: KNIGHT_GOALS.map((goal, i) => {
      const replaced = i === 0 && rank === 3 && chess.charId !== 'char_4064_mlynar';
      return { stars: i + 1, goal, active: i < rank && !replaced, replaced, text: t(descriptions[i]) };
    }),
  };
}

export function KnightTraits({ traits }) {
  const { rank, kills, next, rows } = traits;
  return html`<section class="dknight" data-rank=${rank} aria-label=${t('骑士晋升')}>
    <div class="dknight__head">
      <b>${t('骑士晋升')} <span class="dknight__stars" role="img" aria-label=${t('{n}星', { n: rank })}>${'★'.repeat(rank)}${'☆'.repeat(rows.length - rank)}</span></b>
      <span role="status">${next ? t('悬赏经验 {n} / {goal}', { n: kills, goal: next }) : t('悬赏经验 {n} · 已满星', { n: kills })}</span>
    </div>
    <div class="dknight__track" aria-hidden="true"><i style=${{ width: (next ? Math.min(1, kills / next) : 1) * 100 + '%' }} /></div>
    <div class="dknight__note">
      <span>${t('亲手击杀悬赏目标+1，0资金档不计')}</span>
      ${next && html`<b>${t('距{stars}星还差{n}点', { stars: rank + 1, n: next - kills })}</b>`}
    </div>
    ${rows.map(row => html`<div key=${row.stars} class="dknight__row" data-active=${row.active}>
      <div class="dknight__rank">
        <b role="img" aria-label=${t('{n}星', { n: row.stars })}>${'★'.repeat(row.stars)}</b>
        <span>${row.replaced ? t('已替代') : t('{n}点', { n: row.goal })}</span>
      </div>
      <p>${row.active ? html`<span class="dknight__check" role="img" aria-label=${t('已激活')}>✓</span>` : null}${row.text}</p>
    </div>`)}
  </section>`;
}
