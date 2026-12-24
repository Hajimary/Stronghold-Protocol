// Active effects list (m.private.effects: band / 机变 / team / item / garrison effects with counters):
// compact icon column at the right edge, rich-text tooltip per effect. `counterText` (a 悬赏's "还剩 N 场作战", user
// playtest #6 item 4) replaces the bare counter in the tooltip's kind line.

import { html, Tooltip, MicroLabel } from './components.js';
import { Img, RichText, GIcon } from './gameComponents.js';
import { effectIconUrl } from './assetUrls.js';
import { bandArtClass } from '../strategyArt.js';
import { data } from '../data.js';
import { t, tName, N_ } from '../../../shared/i18n.js';
import { sentText } from './lang.js';
import { StrategyProgress, strategyProgressModel } from './strategyProgress.js';
import { commandDisplayText } from '../../../shared/commandDisplay.js';
import { UNITED } from '../../../shared/united.js';
import { COLUMBIA_BOND } from '../../../shared/columbiaRoster.js';
import { bondEffectRecord } from './bondEffect.js';
import { formatBondEffect } from './richText.js';

const KIND = { band: N_('策略'), choice: N_('机变'), team: N_('团队增益'), item: N_('道具'), garrison: N_('特质') };

/**
 * A 悬赏's counter line in the current language: the battles its enemies still come for (server/match/player/views.js
 * sends the same Chinese text as `counterText` beside the count; a multi-round card has no count).
 * @param {{ counter?: number|null }} e
 */
export const bountyCounterText = (e) => (e.counter == null ? t('之后的每场作战') : t('还剩 {left} 场作战', { left: e.counter }));

/** Data files whose records an effect entry copies its name / description from (by its id or icon id). */
const SOURCES = ['effects', 'bands', 'items', 'garrisons'];

/**
 * An effect entry's description in the current language (the server copies a record's Chinese text: an effect's, a
 * strategy's, an item's, a 特质's — sentText; a reworded one, such as a multi-round 悬赏's, stays as sent).
 * @param {{ id?: string, iconId?: string, iconKind?: string, desc?: string, descRef?: any }} e
 * @param {any[]|null} [bonds] Live bond entries for the player whose strategy is being shown.
 */
export function effectDesc(e, bonds = null) {
  const desc = e.desc || '';
  const ref = e.descRef;
  if (ref?.kind === 'knightBounty') return ref.claimed ? t('每场出现 1 名。首次赏金已领取，击杀获得 1 声望。')
    : t('本场起每场出现 1 名。每次击杀获得 1 声望，首杀额外获得 {coin} 资金。', { coin: ref.coin });
  if (ref?.kind === 'bandSkill') {
    const band = typeof ref.bandId === 'string' ? data.lookup('bands', ref.bandId) : null;
    const skill = band?.skills?.find((s) => s?.effectId === ref.effectId) || null;
    if (skill) return commandDisplayText(skill.descRaw || skill.desc || desc);
  }
  if (ref?.kind === 'effect') {
    const effect = typeof ref.effectId === 'string' ? data.lookup('effects', ref.effectId) : null;
    if (effect) return effect.descRaw || effect.desc || desc;
  }
  if (ref?.kind === 'bondEffect') {
    const bond = typeof ref.bondId === 'string' ? data.lookup('bonds', ref.bondId) : null;
    const effect = typeof ref.effectId === 'string' ? data.lookup('effects', ref.effectId) : null;
    // 裁度's replacement row can come from a start-of-battle snapshot. Follow the same permanent
    // and temporary layers as its bond popup, including when watching someone else's field.
    const artillery = ref.bondId === COLUMBIA_BOND;
    const live = (artillery || ref.bondId === 'siracusaShip') && bonds?.find(b => b.bondId === ref.bondId);
    const layers = live ? (live.layers ?? 0) + (artillery ? 0 : live.tempLayers ?? 0) : ref.layers;
    if (bond && effect) return formatBondEffect(bondEffectRecord(bond, effect, layers), layers);
  }
  if (!desc) return desc;
  // Both the player and spectator columns receive the plain strategy description.
  if (e.iconKind === 'band') {
    const united = data.lookup('bands', UNITED);
    if (united && e.id === united.effectId) return united.descRaw || desc;
  }
  for (const file of SOURCES) {
    for (const id of [e.id, e.iconId]) {
      const raw = typeof id === 'string' && id ? data.lookupRaw(file, id) : null;
      if (!raw) continue;
      const loc = data.lookup(file, id) || raw;
      for (const k of ['descRaw', 'desc']) {
        const v = sentText(desc, raw[k], loc[k]);
        if (v !== desc) return v;
      }
    }
  }
  return desc;
}

/** @param {{ effects: any[], command?: any, bonds?: any[]|null }} props */
export function EffectsList({ effects, command = null, bonds = null }) {
  const list = (Array.isArray(effects) ? effects : []).filter((e) => e && (e.name || e.desc));
  if (!list.length) return null;
  const m = data.get('assets');
  return html`<div class="effects" aria-label=${t('生效中的效果')}>
    <${MicroLabel}>EFFECTS</${MicroLabel}>
    ${list.slice(0, 10).map((e, i) => {
      const key = e.viewKey ?? e.id ?? i;
      const commandId = command?.props?.command?.effectId;
      // One control, on the live command row. Other band rows (a replacement, a retained passive) stay plain icons.
      // A row without `command: false` still takes the control when no effect id is known (older strategy rows).
      const commandControl = e.iconKind === 'band' && e.command !== false && (!commandId || commandId === e.id) ? command : null;
      const progress = strategyProgressModel(e);
      return html`<div class="effects__row" key=${key}>${commandControl}
        ${progress ? html`<span class="effect__progress num">${progress.badge}</span>` : null}
        <${Tooltip} key=${key} placement="bottom" text=${html`<div class="efftip">
        <b>${tName(e.name) || t('效果')}</b><span class="efftip__kind">${t(KIND[e.iconKind] || '')}${e.counterText ? ` · ${bountyCounterText(e)}` : e.counter != null ? ` · ${e.counter}` : ''}</span>
        <${RichText} as="p" text=${effectDesc(e, bonds)} />
        <${StrategyProgress} effect=${e} />
      </div>`}>
      <span class=${`effect effect--${e.iconKind || 'x'} ${e.iconKind === 'band' ? bandArtClass(e.iconId) : ''}`.trim()}>
        <${Img} src=${effectIconUrl(m, e)} fallback=${html`<${GIcon} name="bolt" />`} />
        ${e.counter != null && e.counter !== '' ? html`<b class="effect__n num">${e.counter}</b>` : null}
      </span>
    <//></div>`;
    })}
  </div>`;
}
