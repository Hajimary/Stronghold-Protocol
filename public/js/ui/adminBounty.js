// The selected seat identifies a player in the room. Its public bounty offer belongs to the whole match.
import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { t, N_ } from '../../../shared/i18n.js';
import { accountError, accountRequest } from '../account.js';
import { html, Button, Modal, TextField, confirmDialog } from './components.js';

const pools = { initial: N_('两战悬赏'), boss: N_('首领悬赏'), hunter: N_('单战悬赏') };
const roundName = r => t('第 {r} 回合', { r });
const compact = v => v.normalize('NFKC').toLowerCase().replace(/[\s"'“”‘’·,:、。!?「」『』()《》-]+/gu, '');

function Card({ card }) {
  if (!card) return html`<b>${t('随机抽取')}</b>`;
  return html`<b>${card.enemyName}${card.count > 1 ? ' ×' + card.count : ''}</b>
    <small>${card.name}</small>
    <small>${t('{coin} 资金 · {rounds} 场作战', { coin: card.coin, rounds: card.rounds })}</small>`;
}

function Picker({ draft, index, slots, choose, back }) {
  const [query, setQuery] = useState('');
  const [reward, setReward] = useState('');
  const occupied = new Set(slots.map(id => draft.candidates.find(c => c.id === id)?.enemyKey));
  const rewards = [...new Set(draft.candidates.map(c => c.coin))].sort((a, b) => a - b);
  const search = compact(query);
  const rows = draft.candidates.filter(c => (!reward || String(c.coin) === reward)
    && (!search || [c.enemyName, c.name, c.enemyKey, c.id].some(v => compact(v).includes(search))));
  const selected = draft.candidates.find(c => c.id === slots[index]);
  return html`<div class="admin-row ab-search">
    <${Button} size="sm" icon="chevronLeft" onClick=${back}>${t('返回')}<//>
    <${TextField} size="sm" icon="search" autoFocus value=${query} onInput=${setQuery}
      ariaLabel=${t('搜索中文名或 ID')} placeholder=${t('搜索中文名或 ID')} />
    <select aria-label=${t('资金')} value=${reward} onChange=${e => setReward(e.currentTarget.value)}>
      <option value="">${t('全部')}</option>
      ${rewards.map(coin => html`<option key=${coin} value=${coin}>${t('{coin} 资金', { coin })}</option>`)}
    </select>
  </div>
  <div class="admin-row">
    <b>${roundName(draft.round)} · ${t('第 {n} 张悬赏', { n: index + 1 })} · ${selected?.enemyName ?? t('随机抽取')}</b>
    ${!draft.live && selected ? html`<${Button} size="sm" onClick=${() => choose(null)}>${t('恢复随机')}<//>` : null}
  </div>
  <div class="admin-list">
    <div class="am-grid ab-options">
      ${rows.map(c => html`<button key=${c.id} class="am-option" type="button" title=${c.enemyKey}
        disabled=${occupied.has(c.enemyKey)} onClick=${() => choose(c.id)}>
        <${Card} card=${c} />
        ${occupied.has(c.enemyKey) ? html`<small>${t('已选择')}</small>` : null}
      </button>`)}
    </div>
    ${!rows.length ? html`<p role="status">${t('未找到匹配的内容')}</p>` : null}
  </div>`;
}

export function AdminBounty({ room, player, round, onClose }) {
  const [view, setView] = useState(null);
  const [target, setTarget] = useState(null);
  const [slots, setSlots] = useState([]);
  const [index, setIndex] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const gate = useRef(false);
  const mounted = useRef(false);
  const draft = view?.bounties.find(d => d.round === target);
  const dirty = draft && slots.some((id, i) => id !== draft.slots[i]);
  const expired = view && Number.isInteger(round) && view.round !== round;
  const notice = expired ? t('回合已切换，请刷新后重新编辑。') : error;
  const discard = async () => !dirty || await confirmDialog({ title: t('放弃未保存的修改？'), okText: t('放弃') });
  const back = () => setIndex(null);
  const close = async () => {
    if (index != null && !notice) return back();
    if (!gate.current && await discard() && mounted.current) onClose();
  };
  function select(next) {
    setTarget(next?.round ?? null);
    setSlots(next?.slots ?? []);
    setSaved(false);
    back();
  }
  async function switchRound(e) {
    const next = view.bounties.find(d => d.round === Number(e.currentTarget.value));
    e.currentTarget.value = String(target);
    if (!gate.current && await discard() && mounted.current) select(next);
  }
  async function run(save = false) {
    if (gate.current || (save && (!dirty || notice))) return;
    gate.current = true;
    try {
      if (save) {
        const name = id => draft.candidates.find(c => c.id === id)?.enemyName ?? t('随机抽取');
        const changes = slots.map((id, i) => id === draft.slots[i] ? null
          : html`<p key=${i}>#${i + 1} · ${name(draft.slots[i])} → ${name(id)}</p>`);
        if (!await confirmDialog({ title: [room.code, roundName(target), t('全房间')].join(' · '),
          text: html`<div class="modal__text">${changes}</div>`, okText: t('保存修改') })) return;
      } else if (!await discard()) return;
      if (!mounted.current) return;
      setBusy(true);
      setError('');
      setSaved(false);
      const result = await accountRequest('admin/match', {
        code: room.code, roomId: room.roomId, matchNo: room.matchNo, playerId: player.playerId, section: 'bounty',
        ...(save ? { phase: view.phase, round: view.round, revision: view.revision, op: { kind: 'bounty', round: target, slots } } : {}),
      });
      if (!mounted.current) return;
      setView(result);
      select(result.bounties.find(d => d.round === target) || result.bounties[0]);
      setSaved(save);
    } catch (err) {
      if (mounted.current) setError(err?.code === 'STALE_PIECE' ? t('悬赏已变化，请刷新后重选') : accountError(err));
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

  const choose = next => {
    setSlots(slots.map((id, i) => i === index ? next : id));
    setSaved(false);
    back();
  };
  return html`<${Modal} open closeX closeOnBackdrop=${false} class="admin-panel admin-match admin-bounty"
    title=${[t('编辑悬赏'), room.code, t('全房间')].join(' · ')} onClose=${close}>
    ${draft && index != null && !notice
      ? html`<${Picker} draft=${draft} index=${index} slots=${slots} choose=${choose} back=${back} />`
      : html`<div class="admin-row">
        <${Button} size="sm" icon="chevronLeft" disabled=${busy} onClick=${close}>${t('对局管理')}<//>
        ${draft ? html`<select aria-label=${t('指定回合')} value=${target} disabled=${busy || !!notice} onChange=${switchRound}>
          ${view.bounties.map(d => html`<option key=${d.round} value=${d.round}>
            ${roundName(d.round)} · ${pools[d.pool] ? t(pools[d.pool]) : t('悬赏决策')}${d.live ? ' · ' + t('选择中') : ''}
          </option>`)}
        </select>` : null}
        <${Button} size="sm" icon="refresh" loading=${busy} onClick=${() => run()}>${t('刷新')}<//>
      </div>
      ${notice ? html`<div role="alert" class="t-red">${notice}</div>` : null}
      ${draft ? html`<div class="am-time">
        ${draft.live ? t('点击卡位替换全房间尚未被选走的悬赏。') : t('仅当本轮抽到悬赏决策时生效，未指定的卡位随机抽取。')}
      </div>
      <div class="admin-list">
        <div class="am-grid ab-slots">
          ${slots.map((id, i) => html`<button key=${i} type="button" class="am-option" disabled=${busy || !!notice || draft.taken[i] != null}
            data-changed=${id !== draft.slots[i]} onClick=${() => setIndex(i)}>
            <span class="admin-row"><span class="num">#${i + 1}</span>
              ${draft.taken[i] != null ? t('{name} 已选择', { name: draft.taken[i] })
                : id !== draft.slots[i] ? t('已调整') : t('点击替换')}
            </span>
            <${Card} card=${draft.candidates.find(c => c.id === id)} />
          </button>`)}
        </div>
      </div>
      <div class="admin-row">
        <span role="status" class="t-mint">${saved ? t('操作成功') : ''}</span>
        <div class="admin-controls">
          <${Button} size="sm" disabled=${busy || !dirty} onClick=${() => select(draft)}>${t('撤销修改')}<//>
          <${Button} size="sm" variant="primary" disabled=${busy || !dirty || !!notice}
            onClick=${() => run(true)}>${t('保存修改')}<//>
        </div>
      </div>` : !notice ? html`<p role="status">${busy || !view ? t('加载中…') : t('当前没有可编辑的公共悬赏。')}</p>` : null}`}
  <//>`;
}
