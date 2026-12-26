// Catalogue, layout and prices belong to the selected seat, even from a different lobby season.
import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { t } from '../../../shared/i18n.js';
import { accountError, accountRequest } from '../account.js';
import { data, useData } from '../data.js';
import { chessAvatarUrl, itemIconUrl } from './assetUrls.js';
import { Button, Icon, Modal, Tabs, TextField, confirmDialog, html } from './components.js';
import { Img } from './gameComponents.js';

const compact = s => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
const groups = ['chess', 'items'];
const emptyRange = { chess: [], items: [] };
const groupName = group => group === 'chess' ? t('干员') : t('道具');
const rangeSize = range => range.chess.length + range.items.length;
const rangeHint = () => t('本局每次刷新优先从已选范围抽取。未选的类别不限，缺货时按原规则补位。');

function Product({ row, kind, assets }) {
  const src = kind === 'chess' ? chessAvatarUrl(assets, row) : itemIconUrl(assets, row);
  const price = row.currency === 'renown' ? t('{cost} 声望', { cost: row.price }) : t('{coin} 资金', { coin: row.price });
  return html`<span class="as-art" aria-hidden="true">
      <${Img} src=${src} fallback=${[...row.name][0]} />
    </span>
    <span><b>${row.name}</b><small>${t('{tier} 阶', { tier: row.tier })} · ${price}</small></span>`;
}

export function AdminShop({ room, player, round, onClose }) {
  useData('assets');
  const assets = data.get('assets');
  const [view, setView] = useState(null);
  const [slots, setSlots] = useState([]);
  const [index, setIndex] = useState(0);
  const [group, setGroup] = useState(null);
  const [range, setRange] = useState(emptyRange);
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const mounted = useRef(false);
  const gate = useRef(false);
  const shop = view?.shop;
  const current = shop?.range ?? emptyRange;
  const boundary = shop?.layout.chess ?? 0;
  const kindOf = i => i < boundary ? 'chess' : 'item';
  const position = i => i < boundary ? i : i - boundary;
  const label = i => (i < boundary ? t('干员') : t('道具')) + ' #' + (position(i) + 1);
  const catalogue = i => (i < boundary ? shop?.chess : shop?.items) ?? [];
  function name(i, id) {
    if (!id) return t('随机抽取');
    if (id === shop.slots[i] && shop.unavailable[i]) return t('{name}（暂不可选）', { name: shop.unavailable[i] });
    return catalogue(i).find(c => c.id === id)?.name ?? id;
  }
  const kind = group ? (group === 'chess' ? 'chess' : 'item') : kindOf(index);
  const rows = group ? (shop?.rangeChoices?.[group] ?? []) : catalogue(index);
  const selected = new Set(group ? range[group] : []);
  const tiers = [...new Set(rows.map(c => c.tier))].sort((a, b) => a - b);
  const search = compact(query);
  const matches = rows.filter(c => (!tier || String(c.tier) === tier)
    && (!search || [c.name, c.id, c.charId, c.trapId].some(v => v && compact(v).includes(search))));
  const dirty = shop && (group
    ? groups.some(key => range[key].length !== current[key].length || range[key].some(id => !current[key].includes(id)))
    : slots.some((id, i) => id !== shop.slots[i]));
  const unavailable = !group && slots.some((id, i) => id && id === shop.slots[i] && shop.unavailable[i]);
  const expired = view && Number.isInteger(round) && round !== view.round;
  const notice = expired ? t('回合已切换，请刷新后重新编辑。') : error;
  const locked = busy || !!notice;
  const title = [group ? t('指定刷新范围') : t('下次商店刷新'), room.code, player.name].join(' · ');
  const discard = async () => !dirty || await confirmDialog({ title: t('放弃未保存的修改？'), okText: t('放弃') });
  const close = async () => {
    if (!gate.current && await discard() && mounted.current) onClose();
  };
  function edit(next) {
    setSlots(next);
    setSaved(false);
  }
  function selectGroup(key) {
    setGroup(key);
    setQuery('');
    setTier('');
  }
  async function switchMode() {
    if (gate.current || !await discard() || !mounted.current) return;
    // Keep the one-shot plan and persistent range independent, even while drafting changes.
    setSlots(shop.slots);
    setRange(current);
    setIndex(0);
    selectGroup(group ? null : 'chess');
    setSaved(false);
  }
  function editRange(next) {
    setRange(next);
    setSaved(false);
  }
  function select(i) {
    if (kindOf(i) !== kind) { setQuery(''); setTier(''); }
    setIndex(i);
  }
  function choose(id) {
    if (!group) return edit(slots.map((prev, i) => i === index ? id : prev));
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    editRange({ ...range, [group]: [...selected] });
  }
  function rangeSummary() {
    return html`<div class="modal__text">
      ${groups.map(key => {
        const ids = range[key];
        const names = ids.slice(0, 4).map(id => shop.rangeChoices[key].find(c => c.id === id)?.name ?? id);
        return html`<p key=${key}>${groupName(key)} · ${current[key].length || t('不限')} → ${ids.length || t('不限')}
          ${names.join(' / ')}${ids.length > names.length ? '…' : ''}</p>`;
      })}
      <p class="t-lo">${rangeHint()}</p>
    </div>`;
  }
  async function run(save = false) {
    if (gate.current || (save && (!dirty || locked || unavailable))) return;
    gate.current = true;
    try {
      if (save) {
        const changes = slots.map((id, i) => id === shop.slots[i] ? null
          : html`<p key=${i}>${label(i)} · ${name(i, shop.slots[i])} → ${name(i, id)}</p>`);
        const hint = slots.some(Boolean) && t('下次手动刷新或回合刷新时生效一次。冻结保留的格子顺延，缺货时随机抽取。');
        if (!await confirmDialog({ title, text: group ? rangeSummary() : html`<div class="modal__text">${changes}
          ${hint ? html`<p class="t-lo">${hint}</p>` : null}</div>`, okText: t('保存修改') })) return;
      } else if (!await discard()) return;
      if (!mounted.current) return;
      setBusy(true);
      setSaved(false);
      setError('');
      const result = await accountRequest('admin/match', {
        code: room.code, roomId: room.roomId, matchNo: room.matchNo, playerId: player.playerId, section: 'shop',
        ...(save ? { phase: view.phase, round: view.round, revision: view.revision,
          op: { kind: 'shop', level: shop.level, refreshSeq: shop.refreshSeq, ...(group ? { range } : { slots }) } } : {}),
      });
      if (!mounted.current) return;
      setView(result);
      setSlots(result.shop?.slots ?? []);
      setRange(result.shop?.range ?? emptyRange);
      setIndex(0);
      setQuery('');
      setTier('');
      setSaved(save);
    } catch (err) {
      if (mounted.current) setError(err?.code === 'STALE_PIECE' ? t('商店已变化，请重新加载后再编辑。') : accountError(err));
    } finally {
      gate.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    run();
    return () => { mounted.current = false; };
  }, []);

  return html`<${Modal} open closeX closeOnBackdrop=${false} class="admin-panel admin-match admin-shop" title=${title} onClose=${close}>
    <div class="admin-row as-bar">
      <${Button} size="sm" icon="chevronLeft" disabled=${busy} onClick=${close}>${t('对局管理')}<//>
      ${shop ? html`<b>${t('商店阶级')} ${shop.level}${shop.frozen ? ' · ' + t('冻结') : ''}</b>` : null}
      ${shop?.rangeChoices && html`<${Button} size="sm" class="as-range" disabled=${locked}
        variant=${!group && rangeSize(current) ? 'primary' : 'secondary'} onClick=${switchMode}>
        ${group ? t('下次商店刷新') : t('指定刷新范围') + (rangeSize(current) ? ' · ' + rangeSize(current) : '')}<//>`}
      <${Button} size="sm" class="as-reload" icon="refresh" loading=${busy} onClick=${() => run()}>${t('重新加载')}<//>
    </div>
    ${notice ? html`<div role="alert" class="t-red">${notice}</div>` : null}
    ${shop ? html`<div class="as-body">
      ${group ? html`<div class="as-pane">
        <${Tabs} size="sm" class="as-groups" value=${group} onChange=${selectGroup}
          items=${groups.map(id => ({ id, label: groupName(id), badge: range[id].length || t('不限'), disabled: locked }))} />
        <div class="am-grid as-slots as-picked" key=${group}>
          ${range[group].map(id => {
            const title = rows.find(c => c.id === id)?.name ?? id;
            return html`<button type="button" class="am-option" key=${id} data-id=${id} disabled=${locked}
              aria-label=${t('移除{name}', { name: title })} onClick=${() => choose(id)}>
              <b>${title}</b><${Icon} name="close" />
            </button>`;
          })}
          ${!selected.size && html`<span class="t-lo">${groupName(group)} · ${t('不限')}</span>`}
        </div>
      </div>` : html`<div class="as-pane">
        <div class="admin-row">
          <b>${label(index)}</b>
          <${Button} size="sm" class="as-random" disabled=${locked || !slots[index]} onClick=${() => choose(null)}>${t('恢复随机')}<//>
        </div>
        <div class="am-grid as-slots">
          ${slots.map((id, i) => html`<button type="button" class="am-option" key=${i} data-slot=${i} data-kind=${kindOf(i)}
            data-index=${position(i)} aria-pressed=${index === i} data-changed=${id !== shop.slots[i]} disabled=${locked}
            onClick=${() => select(i)}>
            <span>${label(i)}</span>
            <b class=${id ? '' : 't-lo'}>${name(i, id)}</b>
          </button>`)}
        </div>
      </div>`}
      <div class="as-pane">
        <div class="as-search">
          <${TextField} size="sm" icon="search" value=${query} onInput=${setQuery} disabled=${locked}
            ariaLabel=${t('搜索中文名或 ID')} placeholder=${t('搜索中文名或 ID')} />
          <select aria-label=${t('阶级')} value=${tier} onChange=${e => setTier(e.currentTarget.value)} disabled=${locked}>
            <option value="">${t('全部')}</option>
            ${tiers.map(n => html`<option key=${n} value=${String(n)}>${t('{tier} 阶', { tier: n })}</option>`)}
          </select>
        </div>
        <div class="am-grid as-options" role="group" aria-label=${group ? groupName(group) : label(index)} key=${group || kind}>
          ${matches.map(c => html`<button type="button" class="am-option" title=${c.id} data-id=${c.id} key=${c.id}
            disabled=${locked || (!group && shop.knight && kind === 'chess' && slots.slice(0, boundary).includes(c.id))}
            aria-pressed=${group ? selected.has(c.id) : c.id === slots[index]} onClick=${() => choose(c.id)}>
            <${Product} row=${c} kind=${kind} assets=${assets} />
            ${selected.has(c.id) && html`<${Icon} name="check" />`}
          </button>`)}
          ${!matches.length ? html`<p role="status">${t('未找到匹配的内容')}</p>` : null}
        </div>
      </div>
    </div>
    <div class="admin-row as-foot">
      <span role="status" class=${saved ? 't-mint' : ''}>${unavailable ? t('请更换暂不可选的商品或恢复随机。')
          : saved ? t('操作成功') : group ? rangeHint() : rangeSize(current) ? t('单次指定可超出刷新范围，其余格子优先从范围内抽取。')
            : t('未指定的格子按原规则刷新。标价不含临时折扣。')}</span>
      <div class="admin-controls">
        <${Button} size="sm" class="as-clear" disabled=${locked || (group ? !rangeSize(range) : !slots.some(Boolean))}
          onClick=${() => group ? editRange(emptyRange) : edit(slots.map(() => null))}>${t('全部清空')}<//>
        <${Button} size="sm" class="as-reset" disabled=${locked || !dirty} onClick=${() => group ? editRange(current) : edit(shop.slots)}>${t('撤销')}<//>
        <${Button} size="sm" class="as-save" variant="primary" disabled=${locked || !dirty || unavailable} onClick=${() => run(true)}>${t('保存修改')}<//>
      </div>
    </div>` : !notice ? html`<p role="status">${busy || !view ? t('加载中…') : t('当前没有可编辑的商店。')}</p>` : null}
  <//>`;
}
