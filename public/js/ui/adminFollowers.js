// A private two-card plan for one player. The lobby's local season can differ from the target room.
import { useEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { t } from '../../../shared/i18n.js';
import { accountError, accountRequest } from '../account.js';
import { Button, Modal, TextField, confirmDialog, html } from './components.js';
import { commandDescription } from './commandDescription.js';
import { RichText } from './gameComponents.js';
import { richTextPlain } from './richText.js';

const compact = value => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
function candidate(c) {
  const text = commandDescription(c.descRaw || c.desc || '', c.bandDescRaw, c.type);
  return { ...c, text, search: compact([c.name, richTextPlain(text), c.bandId, c.effectId].join(' ')) };
}

function Card({ card }) {
  if (!card) return html`<b>${t('随机抽取')}</b>`;
  return html`<span class="af-name">
    <b>${card.name}</b>
    <span>${card.type === 'ACTIVE' ? t('主动') : t('被动')} · ${t('消耗 {n}', { n: card.cost })}</span>
  </span>
  <${RichText} text=${card.text} />`;
}

export function AdminFollowers({ room, player, round, onClose }) {
  const [view, setView] = useState(null);
  const [slots, setSlots] = useState([]);
  const [index, setIndex] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const gate = useRef(false);
  const mounted = useRef(false);
  const draft = view?.followers;
  const cards = useMemo(() => draft?.candidates.map(candidate) ?? [], [draft]);
  const lookup = id => cards.find(c => c.id === id);
  const search = compact(query);
  const matches = cards.filter(c => c.search.includes(search));
  const dirty = draft && slots.some((id, i) => id !== draft.slots[i]);
  const expired = view && Number.isInteger(round) && view.round !== round;
  const notice = expired ? t('回合已切换，请刷新后重新编辑。') : error;
  const title = [t('追随者们'), room.code, player.name, draft && t('第 {r} 回合', { r: draft.round })].filter(Boolean).join(' · ');
  const discard = async () => !dirty || await confirmDialog({ title: t('放弃未保存的修改？'), okText: t('放弃') });
  const close = async () => {
    if (!gate.current && await discard() && mounted.current) onClose();
  };
  function reset(next, success = false) {
    setSlots(next?.slots ?? []);
    setIndex(next?.slots[0] && !next.slots[1] ? 1 : 0);
    setQuery('');
    setSaved(success);
  }
  function choose(id) {
    setSlots(slots.map((old, i) => i === index ? id : old));
    if (id && !slots[1 - index]) setIndex(1 - index);
    setQuery('');
    setSaved(false);
  }
  async function run(save = false) {
    if (gate.current || (save && (!dirty || notice))) return;
    gate.current = true;
    try {
      if (save) {
        const name = id => lookup(id)?.name ?? t('随机抽取');
        const changes = slots.map((id, i) => id === draft.slots[i] ? null
          : html`<p key=${i}>#${i + 1} · ${name(draft.slots[i])} → ${name(id)}</p>`);
        if (!await confirmDialog({ title, text: html`<div class="modal__text">${changes}</div>`, okText: t('保存修改') })) return;
      } else if (!await discard()) return;
      if (!mounted.current) return;
      setBusy(true);
      setError('');
      setSaved(false);
      const result = await accountRequest('admin/match', {
        code: room.code, roomId: room.roomId, matchNo: room.matchNo, playerId: player.playerId, section: 'followers',
        ...(save ? { phase: view.phase, round: view.round, revision: view.revision,
          op: { kind: 'followers', round: draft.round, slots } } : {}),
      });
      if (!mounted.current) return;
      setView(result);
      reset(result.followers, save);
    } catch (err) {
      if (mounted.current) setError(err?.code === 'STALE_PIECE' ? t('指令已变化，请刷新后重选') : accountError(err));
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

  const locked = busy || !!notice;
  const editing = t('编辑选项 {n}', { n: index + 1 });
  return html`<${Modal} open closeX closeOnBackdrop=${false} class="admin-panel admin-match admin-followers" title=${title} onClose=${close}>
    <div class="admin-row af-search">
      <${Button} size="sm" icon="chevronLeft" aria-label=${t('对局管理')} disabled=${busy} onClick=${close}>${t('对局管理')}<//>
      ${draft ? html`<${TextField} size="sm" icon="search" value=${query} onInput=${setQuery} disabled=${locked}
        ariaLabel=${t('搜索名称、说明或 ID')} placeholder=${t('搜索名称、说明或 ID')} />` : null}
      <${Button} size="sm" icon="refresh" aria-label=${t('刷新')} loading=${busy} onClick=${() => run()}>${t('刷新')}<//>
    </div>
    ${notice ? html`<div role="alert" class="t-red">${notice}</div>` : null}
    ${draft ? html`<div class="af-body">
      <div class="af-current">
        <div class="admin-row">
          <b>${editing}</b>
          <${Button} size="sm" class="af-random" disabled=${locked || !slots[index]} onClick=${() => choose(null)}>${t('恢复随机')}<//>
        </div>
        <div class="am-grid af-slots">
          ${slots.map((id, i) => html`<button key=${i} type="button" class="am-option" aria-pressed=${i === index}
            data-changed=${id !== draft.slots[i]} disabled=${locked} onClick=${() => setIndex(i)}>
            <span class="af-number">#${i + 1} · ${id !== draft.slots[i] ? t('已调整') : t('点击替换')}</span>
            <${Card} card=${lookup(id)} />
          </button>`)}
        </div>
      </div>
      <div class="am-grid af-options" aria-label=${editing} role="group">
        ${matches.map(c => html`<button class="am-option" key=${c.id} data-id=${c.id} type="button" title=${c.effectId}
          disabled=${locked || slots.includes(c.id)} onClick=${() => choose(c.id)}>
          <${Card} card=${c} />
          ${slots.includes(c.id) ? html`<small class="t-mint">#${slots.indexOf(c.id) + 1} · ${t('已选择')}</small>` : null}
        </button>`)}
        ${!matches.length ? html`<p role="status">${t('未找到匹配的内容')}</p>` : null}
      </div>
    </div>
    <div class="admin-row af-foot">
      <span role="status" class=${saved ? 't-mint' : ''}>${saved ? t('操作成功') : t('仅下一回合生效，未指定或发牌时不可用的指令将随机抽取。')}</span>
      <div class="admin-controls">
        <${Button} class="af-reset" size="sm" disabled=${locked || !dirty} onClick=${() => reset(draft)}>${t('撤销修改')}<//>
        <${Button} class="af-save" size="sm" variant="primary" disabled=${locked || !dirty} onClick=${() => run(true)}>${t('保存修改')}<//>
      </div>
    </div>` : !notice ? html`<p role="status">${busy || !view ? t('加载中…') : t('当前没有可编辑的追随者指令。')}</p>` : null}
  <//>`;
}
