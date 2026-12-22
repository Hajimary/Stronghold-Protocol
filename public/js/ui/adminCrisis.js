// Only opened from the lobby's authenticated administrator panel. All fields, including
// filtered-out rows, share one draft. A save covers both halves and checks the server revision.
import { useEffect, useState } from '../../vendor/hooks.module.js';
import { t, N_ } from '../../../shared/i18n.js';
import { rogueName } from '../../../shared/rogueWave.js';
import { accountError, accountRequest } from '../account.js';
import { ROGUE_THEMES } from '../screens/rogueCodex.js';
import { Button, Modal, Tabs, TextField, confirmDialog, html } from './components.js';
import { Img } from './gameComponents.js';
import { toast } from './toasts.js';

const PAGE_SIZE = 36;
const defaults = () => ({ budgets: {}, lossRate: 1, bountyRate: 1, enemies: {} });
const fields = {
  price: { label: N_('价格'), min: 1, max: 500 },
  unlock: { label: N_('解锁回合'), min: 1, max: 14 },
  limit: { label: N_('每回合限购'), min: 0, max: 60 },
  budget: { label: N_('基础预算'), min: 0, max: 500 },
  lossRate: { label: N_('每扣 1 点生命获得的资金'), min: 0, max: 100, rate: true },
  bountyRate: { label: N_('漏杀悬赏奖励倍率'), min: 0, max: 100, rate: true },
};
const enemyFields = ['price', 'unlock', 'limit'];
const rates = ['lossRate', 'bountyRate'];
const readNumber = (v, { min, max, rate }) => {
  const pattern = rate ? /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/ : /^\d+$/;
  return pattern.test(v) && +v >= min && +v <= max ? Number(v) : null;
};

function override(map, k, v) {
  const copy = { ...map };
  if (v === '') delete copy[k];
  else copy[k] = v;
  return copy;
}

// Normalize only for comparison / submission, preserving in-progress decimals and zeros in the form.
function review(draft) {
  const config = defaults();
  let invalid = '';
  const read = (v, key, label) => {
    const n = readNumber(v, fields[key]);
    if (n === null) invalid ||= [label, t(fields[key].label)].filter(Boolean).join(' · ');
    return n;
  };
  for (const k of rates) config[k] = read(draft[k], k);
  for (const [r, value] of Object.entries(draft.budgets)) config.budgets[r] = read(value, 'budget', t('第 {r} 回合', { r }));
  for (const name of Object.keys(draft.enemies).sort()) {
    const row = draft.enemies[name];
    const rule = {};
    for (const k of enemyFields) if (Object.hasOwn(row, k)) rule[k] = read(row[k], k, name);
    config.enemies[name] = rule;
  }
  return { config, invalid, signature: JSON.stringify(config) };
}

function Value({ field, value, placeholder, label, onEdit }) {
  const spec = fields[field];
  const name = [label, t(spec.label)].filter(Boolean).join(' · ');
  const invalid = value != null && readNumber(value, spec) === null;
  return html`<input class="acx-input" name=${field} type="text" inputmode=${spec.rate ? 'decimal' : 'numeric'}
    aria-label=${name} aria-invalid=${invalid} title=${name + ' · ' + spec.min + '–' + spec.max}
    value=${value ?? ''} placeholder=${placeholder} onInput=${e => onEdit(e.currentTarget.value)} />`;
}

function Funding({ draft, update }) {
  return html`<div class="acx-scroll acx-funding" role="tabpanel">
    <div class="acx-summary">
      <b>${t('基础预算')}</b>
      <span>${t('留空按原波次计算，普通 × 1，精英 × 3。')}</span>
      <span class="num">0 – 500</span>
    </div>
    <div class="acx-rounds">${Array.from({ length: 14 }, (_, i) => {
      const r = i + 1, label = t('第 {r} 回合', { r });
      return html`<label key=${r} data-round=${r}>
        <span>${label}</span>
        <${Value} field="budget" label=${label} value=${draft.budgets[r]} placeholder=${t('自动')}
          onEdit=${v => update({ budgets: override(draft.budgets, r, v) })} />
      </label>`;
    })}</div>
    <div class="acx-summary"><b>${t('下回合奖励')}</b><span>${t('范围 0–100，最多两位小数。')}</span></div>
    <div class="acx-rates">${rates.map(k => html`<label key=${k}>
      <span>${t(fields[k].label)}</span>
      <${Value} field=${k} value=${draft[k]} onEdit=${v => update({ [k]: v })} />
    </label>`)}</div>
  </div>`;
}

function EnemyRow({ enemy, labels, row, setRow }) {
  const { name, rank, icon, fly, defaultPrice, defaultLimit, defaultVariants } = enemy;
  const elite = rank === 'ELITE';
  // The same name may cover different training and themed forms. Show matching
  // price/cap pairs even while the administrator is editing a shared override.
  const forms = defaultVariants ?? [{ price: defaultPrice, limit: defaultLimit }];
  const fallback = {
    price: forms.every(f => f.price === defaultPrice) ? defaultPrice : '…',
    unlock: 1,
    limit: forms.every(f => f.limit === defaultLimit) ? (defaultLimit ?? '∞') : '…',
  };
  return html`<div class="acx-line" data-name=${name} data-changed=${!!row}>
    <div class="acx-name">
      <${Img} class="acx-icon" src=${icon} fallback=${html`<span class="acx-icon">${name[0]}</span>`} />
      <div><b>${name}</b>
        <small title=${labels}><span class=${elite ? 't-amber' : ''}>${elite ? t('精英') : t('普通')}</span>
          ${fly ? ' · ' + t('飞行') : ''} · ${labels}</small>
        <div class="acx-defaults">${forms.length > 1 ? t('各形态默认值') : t('默认')}
          ${forms.map(f => html`<span data-capped=${f.limit != null}>
            ${t('◆ {price} · 限购 {limit}', { price: f.price, limit: f.limit ?? '∞' })}
          </span>`)}
        </div>
      </div>
    </div>
    ${enemyFields.map(k => html`<${Value} key=${k} field=${k} label=${name} value=${row?.[k]}
      placeholder=${fallback[k]} onEdit=${v => setRow(override(row, k, v))} />`)}
    <${Button} size="sm" disabled=${!row} onClick=${() => setRow({})}
      title=${name + ' · ' + t('恢复默认')}>${t('重置')}<//>
  </div>`;
}

function EnemyRules({ info, rules, update }) {
  const [query, setQuery] = useState('');
  const [source, setSource] = useState('');
  const [rank, setRank] = useState('');
  const [changed, setChanged] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { enemies, typeNames = {} } = info;
  const types = [...new Set(enemies.flatMap(e => e.types))].sort();
  const typeLabel = id => typeNames[id] || id;
  const themeLabel = id => ROGUE_THEMES[id] ? t(ROGUE_THEMES[id]) : id;
  const text = s => rogueName(s.trim().normalize('NFKC')).toLowerCase();
  const needle = text(query);
  const visible = enemies.filter(e => (!rank || rank === e.rank)
    && (!changed || Object.hasOwn(rules, e.name))
    && (!needle || text(e.name).includes(needle))
    && (!source || e.types.some(id => 't' + id === source) || e.themes.some(id => 'r' + id === source)));
  const setFilter = (set, value) => { set(value); setLimit(PAGE_SIZE); };
  return html`<div class="acx-filter">
    <${TextField} icon="search" value=${query} onInput=${v => setFilter(setQuery, v)}
      ariaLabel=${t('搜索敌人')} placeholder=${t('搜索敌人')} />
    <select aria-label=${t('敌人分类')} value=${source} onChange=${e => setFilter(setSource, e.currentTarget.value)}>
      <option value="">${t('全部分类')}</option>
      <optgroup label=${t('战术特训敌人')}>${types.map(id => html`<option key=${id} value=${'t' + id}>${typeLabel(id)}</option>`)}</optgroup>
      <optgroup label=${t('集成战略')}>${Object.keys(ROGUE_THEMES).map(id =>
        html`<option key=${id} value=${'r' + id}>${themeLabel(id)}</option>`)}</optgroup>
    </select>
    <select aria-label=${t('筛选')} value=${rank} onChange=${e => setFilter(setRank, e.currentTarget.value)}>
      <option value="">${t('全部')}</option><option value="NORMAL">${t('普通')}</option><option value="ELITE">${t('精英')}</option>
    </select>
    <label><input type="checkbox" checked=${changed} onChange=${() => setFilter(setChanged, !changed)} />${t('仅看已调整')}</label>
  </div>
  <div class="acx-scroll" role="tabpanel" key=${JSON.stringify([query, source, rank, changed])}>
    <div class="acx-hint">${t('默认价按强度计算。手填价格即同名各形态的最终价，清空恢复默认。限购填 0 禁用，填 60 放宽至全队上限。')}</div>
    <div class="acx-line acx-columns">
      <span>${t('敌人')} · ${visible.length} / ${enemies.length}</span>
      ${enemyFields.map(k => html`<span key=${k}>${t(fields[k].label)}</span>`)}
    </div>
    ${visible.slice(0, limit).map(e => html`<${EnemyRow} key=${e.name} enemy=${e}
      labels=${[...e.types.map(typeLabel), ...e.themes.map(themeLabel)].join(' · ')} row=${rules[e.name]}
      setRow=${row => update({ enemies: override(rules, e.name, Object.keys(row).length ? row : '') })} />`)}
    ${!visible.length ? html`<p role="status">${t('未找到匹配的内容')}</p>` : null}
    ${visible.length > limit ? html`<${Button} block size="sm" onClick=${() => setLimit(limit + PAGE_SIZE)}>
      ${t('更多')} · ${limit} / ${visible.length}<//>` : null}
  </div>`;
}

export function AdminCrisis({ onClose }) {
  const [tab, setTab] = useState('budget');
  const [info, setInfo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('load');
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);

  const { config, invalid, signature } = draft ? review(draft) : {};
  const dirty = !!draft && signature !== review(info.config).signature;
  const saveable = dirty && !invalid && !stale && !busy;
  const scope = t('第三期上下半共用，保存后仅对全服新对局生效。');
  const request = async (save = false) => {
    setBusy(save ? 'save' : 'load');
    setError('');
    try {
      const response = save
        ? await accountRequest('admin/crisis/save', { revision: info.revision, config })
        : await accountRequest('admin/crisis');
      setInfo(response);
      setDraft(response.config);
      setStale(false);
      if (save) toast(t('操作成功'), 'success');
    } catch (e) {
      if (e.code === 'STALE_CONFIG') setStale(true);
      else setError(accountError(e));
    } finally {
      setBusy('');
    }
  };
  useEffect(() => { request(); }, []);
  const leave = async action => {
    if (busy === 'save') return;
    if (!dirty || await confirmDialog({ title: t('放弃未保存的修改？'), okText: t('放弃'), danger: true })) action();
  };
  const save = async () => {
    if (saveable && await confirmDialog({ title: t('应用到全服'), text: scope, okText: t('保存修改') })) await request(true);
  };
  const update = patch => {
    setDraft({ ...draft, ...patch });
    setError('');
  };
  const reset = async () => {
    if (await confirmDialog({ title: t('全部恢复默认'), text: t('清空所有敌人和资金调整，保存后生效。'), danger: true })) update(defaults());
  };

  const tabs = [{ id: 'budget', label: t('回合资金') }, { id: 'enemies', label: t('敌人设置'), badge: draft && Object.keys(draft.enemies).length }];
  const problem = error || (stale ? t('全服配置已变化，请刷新后重试。') : invalid ? invalid + ' · ' + t('设置值须符合范围和步长。') : '');
  return html`<${Modal} open closeX class="admin-panel admin-crisis" onClose=${() => leave(onClose)}
    title=${t('危机降临') + ' · ' + t('全服设置')}
    actions=${html`<div class="acx-status" role=${problem ? 'alert' : 'status'}>
        ${problem ? html`<span class="t-red">${problem}</span>` : busy === 'load' ? t('加载中…')
          : html`<span>v${info?.revision} ${dirty ? ' · ' + t('未保存') : ''}</span>`}
      </div>
      <${Button} size="sm" class="acx-reset" disabled=${!!busy || !draft || signature === review(defaults()).signature}
        onClick=${reset}>${t('全部恢复默认')}<//>
      <${Button} size="sm" class="acx-save" variant="primary" disabled=${!saveable}
        loading=${busy === 'save'} onClick=${save}>${t('应用到全服')}<//>`}>
    <div class="admin-row">
      <${Tabs} size="sm" value=${tab} items=${tabs} onChange=${setTab} />
      <small>${scope}</small>
      <${Button} size="sm" class="acx-refresh" icon="refresh" disabled=${!!busy}
        onClick=${() => leave(() => request())}>${t('刷新')}<//>
    </div>
    ${draft ? html`<fieldset class="acx-content" disabled=${!!busy}>
      ${tab === 'budget' ? html`<${Funding} draft=${draft} update=${update} />`
        : html`<${EnemyRules} info=${info} rules=${draft.enemies} update=${update} />`}
    </fieldset>` : null}
  <//>`;
}
