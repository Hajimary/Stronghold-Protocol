// Admins can manage another room from the lobby. Always use that match's catalogue,
// including its version and plugins, and its instance / match / seat identifiers.
import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { BOND_LAYER_CAP, PHASE_NAMES } from '../../../shared/constants.js';
import { isBellonePiece } from '../../../shared/bellone.js';
import { t, N_ } from '../../../shared/i18n.js';
import { accountError, accountRequest } from '../account.js';
import { html, Button, Modal, Tabs, TextField, confirmDialog } from './components.js';
import { toast } from './toasts.js';
import { AdminWave } from './adminWave.js';
import { AdminBounty } from './adminBounty.js';
import { AdminFollowers } from './adminFollowers.js';
import { AdminShop } from './adminShop.js';

const editors = { wave: AdminWave, bounty: AdminBounty, followers: AdminFollowers, shop: AdminShop };

const AREAS = { board: N_('在场'), hand: N_('整备区'), temp: N_('临时整备区'), equipped: N_('已装备') };
const ACTIONS = {
  giveChess: N_('发放干员'), giveItem: N_('发放道具'), remove: N_('移除'), replace: N_('替换干员'),
  promote: N_('晋升精锐'), demote: N_('还原普通'), equip: N_('给干员配发装备'), unequip: N_('卸下装备'), bond: N_('盟约调整'),
};
const timing = (mode) => mode === 'now' ? t('休整期立即生效') : mode === 'restart' ? t('修改后立即重新演算当前战斗') : t('当前阶段仅可查看');
const position = (p) => t(AREAS[p.area]) + ' ' + p.position + (p.holderUid != null ? ' #' + p.holderUid : '');
const label = (p) => p.name + (p.elite ? ' · ' + t('精锐') : '') + (p.uid != null ? ' #' + p.uid : '');

function describe(view, op) {
  const find = (id, uid) => {
    const row = uid != null ? view.pieces.find((p) => p.uid === uid && p.id === id)
      : [...view.chess, ...view.items, ...view.bonds].find((p) => p.id === id);
    return row ? label(row) : id;
  };
  const parts = [t(ACTIONS[op.kind]), find(op.id, op.uid)];
  if (op.newId) parts.push('→ ' + find(op.newId));
  if (op.targetId) parts.push('→ ' + find(op.targetId, op.targetUid));
  if (op.layers != null) parts.push(t('层数') + ' ' + view.bonds.find((b) => b.id === op.id)?.layers + ' → ' + op.layers);
  if (op.kind === 'replace') {
    parts.push(t('替换后装备将退回整备区'));
    if (view.pieces.some((p) => p.uid === op.uid && p.area === 'board')) parts.push(t('优先原位替换，无法部署时回到整备区'));
  }
  return parts.join(' · ');
}

function BondRow({ bond, disabled, apply }) {
  const [layers, setLayers] = useState(String(bond.layers));
  const locked = disabled || bond.disabled || !bond.stackable;
  const valid = /^\d+$/.test(layers) && Number(layers) <= BOND_LAYER_CAP;
  const save = () => apply({ kind: 'bond', id: bond.id, layers: Number(layers) });
  return html`<div class="admin-card admin-row">
    <div class="am-name">
      <b>${bond.name}</b> <span class=${bond.active ? 't-mint' : 't-lo'}>${bond.disabled ? t('本局禁用') : bond.active ? t('已激活') : t('未激活')}</span>
      <small>${t('在场')} ${bond.count}${!bond.stackable ? ' · ' + t('层数叠加已禁用') : ''}</small>
    </div>
    ${bond.stackable ? html`<div class="admin-controls">
      <label class="am-num">${t('层数')}
        <input type="number" inputmode="numeric" min="0" max=${BOND_LAYER_CAP} value=${layers} disabled=${locked}
          aria-label=${bond.name + ' · ' + t('层数')} title=${'0–' + BOND_LAYER_CAP}
          aria-invalid=${!valid} onInput=${(e) => setLayers(e.currentTarget.value)} /></label>
      <${Button} size="sm" variant="primary" disabled=${locked || !valid || Number(layers) === bond.layers} onClick=${save}>${t('应用')}<//>
    </div>` : null}
  </div>`;
}

function PieceRow({ piece, pieces, disabled, apply, pick }) {
  const { uid, id, kind, area, elite, canPromote, canDemote, canEquip } = piece;
  const gear = pieces.filter((p) => p.holderUid === uid).map((p) => p.name);
  const action = (what, picker = false) => html`<${Button} size="sm" disabled=${disabled} variant=${what === 'remove' ? 'danger' : 'secondary'}
    onClick=${() => (picker ? pick : apply)({ kind: what, uid, id })}>${t(ACTIONS[what])}<//>`;
  return html`<div class="admin-card admin-row">
    <div class="am-name"><b>${piece.name}</b> ${elite ? html`<span class="t-amber">${t('精锐')}</span>` : null}
      <small>${position(piece)} · #${uid}</small>
      ${gear.length ? html`<small class="t-mint">${gear.join(' / ')}</small>` : null}
    </div>
    ${isBellonePiece(id) ? null : html`<div class="admin-controls">
      ${kind === 'chess' ? html`
        ${elite && canDemote !== false ? action('demote') : canPromote ? action('promote') : null}
        ${action('replace', true)}` : area === 'equipped' ? action('unequip') : canEquip !== false ? action('equip', true) : null}
      ${action('remove')}
    </div>`}
  </div>`;
}

const PAGE = 36;
function Catalogue({ view, picker, disabled, apply, back }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const { kind } = picker;
  const equipment = kind === 'equip';
  const rows = equipment ? view.pieces.filter((p) => p.kind === 'chess') : kind === 'giveItem' ? view.items : view.chess;
  const visible = rows.filter((p) => matches(p, query) && !(kind === 'replace' && picker.id === p.id));
  const choose = ({ id, uid }) => apply(equipment ? { ...picker, targetUid: uid, targetId: id }
    : kind === 'replace' ? { ...picker, newId: id } : { kind, id });
  const source = view.pieces.find((p) => p.uid === picker.uid && p.id === picker.id);
  return html`<div class="admin-row">
    <${Button} size="sm" icon="chevronLeft" onClick=${back}>${t('返回')}<//>
    <b>${t(ACTIONS[kind])} ${source ? ' · ' + label(source) : ''}</b>
    <${TextField} size="sm" icon="search" placeholder=${t('搜索中文名或 ID')} ariaLabel=${t('搜索中文名或 ID')}
      value=${query} onInput=${(q) => { setQuery(q); setLimit(PAGE); }} />
  </div>
  <div class="admin-list" role="tabpanel">
    <div class="am-grid">
      ${visible.slice(0, limit).map((p) => html`<button key=${p.uid ?? p.id} type="button" class="am-option" title=${p.id}
        disabled=${disabled || (picker.uid != null && !source)} onClick=${() => choose(p)}>
        <b>${p.name}</b>
        <small>${equipment ? position(p) + ' · #' + p.uid : t('{tier} 阶', { tier: p.tier })}
          ${p.elite ? html`<span class="t-amber">${t('精锐')}</span>` : null}</small>
      </button>`)}
    </div>
    ${!visible.length ? html`<p role="status">${t('未找到匹配的内容')}</p>` : null}
    ${visible.length > limit ? html`<${Button} block size="sm" onClick=${() => setLimit(limit + PAGE)}>${t('更多')} · ${limit} / ${visible.length}<//>` : null}
  </div>`;
}

function matches(row, query) {
  const term = query.trim().toLowerCase();
  return !term || [row.name, row.id, row.position, row.uid].some((v) => String(v ?? '').toLowerCase().includes(term));
}

function Inventory({ view, busy, execute }) {
  const [tab, setTab] = useState('bonds');
  const [query, setQuery] = useState('');
  const [picker, pick] = useState(null);
  const tabs = [{ id: 'bonds', label: t('盟约') }, { id: 'chess', label: t('干员') }, { id: 'item', label: t('道具') }];
  const changeTab = (id) => { if (!busy) { setTab(id); setQuery(''); pick(null); } };
  const disabled = busy || view.mode === 'read';
  const apply = async (op) => {
    if (await execute({ op, round: view.round, phase: view.phase, revision: view.revision })) {
      if (picker) setQuery('');
      pick(null);
    }
  };
  const rows = tab === 'bonds' ? view.bonds : view.pieces.filter((p) => p.kind === tab);
  const visible = rows.filter((p) => matches(p, query));
  const give = tab === 'chess' ? 'giveChess' : 'giveItem';
  return html`<${Tabs} size="sm" items=${tabs} value=${tab} onChange=${changeTab} />
    ${picker ? html`<${Catalogue} view=${view} picker=${picker} apply=${apply} disabled=${disabled} back=${() => pick(null)} />`
      : html`<div class="admin-row">
        <${TextField} size="sm" icon="search" value=${query} onInput=${setQuery} ariaLabel=${t('搜索中文名或 ID')} placeholder=${t('搜索中文名或 ID')} />
        ${tab !== 'bonds' ? html`<${Button} size="sm" icon="plus" variant="primary" disabled=${disabled} onClick=${() => pick({ kind: give })}>${t(ACTIONS[give])}<//>` : null}
      </div>
      <div class="admin-list" key=${tab} role="tabpanel">
        ${visible.map((p) => tab === 'bonds'
          ? html`<${BondRow} key=${p.id + ':' + p.layers} bond=${p} disabled=${disabled} apply=${apply} />`
          : html`<${PieceRow} key=${p.uid} piece=${p} pieces=${view.pieces} disabled=${disabled} apply=${apply} pick=${pick} />`)}
        ${!visible.length ? html`<p role="status">${t('未找到匹配的内容')}</p>` : null}
      </div>`}
  `;
}

// The lobby already has a room descriptor; the in-game shield resolves the same
// descriptor once. Never transfer an open editor to another match on refresh.
export function AdminMatch({ room: initialRoom, code, playerId, phase, round, onClose }) {
  const [editor, setEditor] = useState(null);
  const [room, setRoom] = useState(initialRoom);
  const [selected, setSelected] = useState(playerId);
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const gate = useRef(false);
  const active = useRef(false);
  const lastPhase = useRef(null);
  const players = room?.players.filter((p) => !p.spectator) || [];
  const player = players.find((p) => p.playerId === selected);
  const execute = async (change = {}, nextId = selected) => {
    if (gate.current) return false;
    gate.current = true;
    setBusy(true);
    try {
      if (change.op) {
        const op = change.op;
        if (!await confirmDialog({ title: t('对局管理') + ' · ' + player.name,
          text: describe(view, op) + ' · ' + timing(view.mode), danger: view.mode === 'restart' || op.kind === 'remove' || op.kind === 'replace' })
            || !active.current) return false;
      }
      setError('');
      const match = room || (await accountRequest('admin/rooms')).rooms.find((r) => r.code === code && r.inMatch);
      if (!active.current) return false;
      const seats = match?.players.filter((p) => !p.spectator);
      const target = seats?.find((p) => p.playerId === nextId) || (!room && seats?.[0]);
      if (!target) throw Object.assign(new Error(), { code: 'NOT_FOUND' });
      setRoom(match);
      setSelected(target.playerId);
      if (target.playerId !== selected) setView(null);
      const updated = await accountRequest('admin/match', {
        code: match.code, roomId: match.roomId, matchNo: match.matchNo, playerId: target.playerId, ...change,
      });
      if (!active.current) return false;
      setView(updated);
      if (change.op) toast(t('操作成功'), 'success');
      return true;
    } catch (err) {
      if (active.current) setError(accountError(err));
      return false;
    } finally {
      gate.current = false;
      if (active.current) setBusy(false);
    }
  };

  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // A phase can change while confirmation is open. Once the operation finishes
  // (or is cancelled), fetch that phase without losing the selected player.
  useEffect(() => {
    const key = phase + '/' + round;
    if (editor || busy || gate.current || lastPhase.current === key) return;
    lastPhase.current = key;
    execute();
  }, [phase, round, busy, editor]);
  if (editor && room && player) return html`<${editors[editor]} room=${room} player=${player} round=${round}
    onClose=${() => { lastPhase.current = null; setEditor(null); }} />`;
  return html`<${Modal} open closeX class="admin-panel admin-match" title=${t('对局管理') + ' · ' + (room?.code || code)} onClose=${onClose}>
    <div class="admin-row">
      ${initialRoom ? html`<${Button} size="sm" icon="chevronLeft" onClick=${onClose}>${t('房间管理')}<//>` : null}
      ${players.length ? html`<select aria-label=${t('选择玩家')} value=${selected} disabled=${busy}
        onChange=${(e) => execute({}, e.currentTarget.value)}>
        ${players.map((p) => html`<option key=${p.playerId} value=${p.playerId}>${p.name}</option>`)}
      </select>` : null}
      ${view ? html`<span class="num">${t('第 {r} 回合', { r: view.round })} · ${t(PHASE_NAMES[view.phase])}</span>` : null}
      ${player ? html`<${Button} size="sm" icon="edit" variant="primary" disabled=${busy}
        onClick=${() => setEditor('wave')}>${t('编辑下一波')}<//>` : null}
      ${player ? html`<${Button} size="sm" icon="edit" disabled=${busy}
        onClick=${() => setEditor('bounty')}>${t('编辑悬赏')}<//>` : null}
      ${player && view?.canEditShop ? html`<${Button} size="sm" icon="edit" class="am-shop" disabled=${busy || !!error}
        onClick=${() => setEditor('shop')}>${t('下次商店刷新')}<//>` : null}
      ${player && view?.canEditFollowers ? html`<${Button} size="sm" icon="edit" disabled=${busy}
        onClick=${() => setEditor('followers')}>${t('追随者们')}<//>` : null}
      <${Button} size="sm" icon="refresh" loading=${busy} onClick=${() => execute()}>${t('刷新')}<//>
    </div>
    ${error ? html`<div class="t-red" role="alert">${error}</div>` : null}
    ${view ? html`<div role="status" class=${'am-time am-time--' + view.mode}>${t('仅限本局')} · ${timing(view.mode)}</div>
      <${Inventory} key=${selected} view=${view} busy=${busy || !!error} execute=${execute} />`
      : !error ? html`<div role="status">${t('加载中…')}</div>` : null}
  <//>`;
}
