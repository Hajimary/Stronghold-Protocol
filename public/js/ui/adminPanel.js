// Lobby account controls. Only the admin panel requests the player directory and live rooms.
// The server authorizes every request and resolves the supplied IDs against current state.
import { useEffect, useState } from '../../vendor/hooks.module.js';
import { NAME_MAX_LEN } from '../../../shared/constants.js';
import { t } from '../../../shared/i18n.js';
import { accountError, accountRequest } from '../account.js';
import { identity } from '../net.js';
import { store, useStore } from '../store.js';
import { copyText } from './clipboard.js';
import { html, Button, Modal, Tabs, TextField, confirmDialog } from './components.js';
import { toast } from './toasts.js';
import { AdminMatch } from './adminMatch.js';
import { AdminCrisis } from './adminCrisis.js';

const PAGE_SIZE = 30;

export function AccountDialog({ user, onClose }) {
  const [busy, setBusy] = useState('');
  const [alias, setAlias] = useState(user.alias || '');
  const [error, setError] = useState('');
  const canSave = !!alias.trim() && alias.trim() !== user.alias;
  const saveAlias = async (reset = false) => {
    if (busy || !user.admin || (reset ? !user.alias : !canSave)) return;
    setError('');
    setBusy(reset ? 'reset' : 'save');
    try {
      const { user: updated } = await accountRequest('admin/alias', { alias: reset ? '' : alias.trim() });
      // The login name and any existing seat stay unchanged. The server names the next seat.
      store.patch('session', { user: updated });
      setAlias(updated.alias || '');
      toast(t('操作成功'), 'success');
    } catch (err) {
      setError(accountError(err));
    } finally {
      setBusy('');
    }
  };
  const copyId = async () => {
    if (await copyText(user.id)) toast(t('已复制账号 ID'), 'success');
    else toast(t('复制失败，请手动复制'), 'warn');
  };
  const logout = async () => {
    if (busy) return;
    setBusy('logout');
    try {
      await accountRequest('logout', {});
      identity.setEntered(false);
      location.reload();
    } catch (err) {
      toast(accountError(err), 'warn');
      setBusy('');
    }
  };
  return html`<${Modal} open closeX class="account-dialog" title=${t('账号信息')} onClose=${() => !busy && onClose()}
    actions=${html`<${Button} icon="copy" onClick=${copyId}>${t('复制账号 ID')}<//>
      <${Button} icon="exit" disabled=${!!busy} loading=${busy === 'logout'} onClick=${logout}>${t('退出登录')}<//>`}>
    <b>${user.name}</b> ${user.admin ? html`<span class="t-mint">${t('管理员')}</span>` : null}
    <div class="selectable">${user.id}</div>
    ${user.admin ? html`<section class="account-alias">
      <${TextField} name="alias" label=${t('对局假名')} placeholder=${user.name} value=${alias}
        maxLength=${NAME_MAX_LEN} disabled=${!!busy} invalid=${!!error}
        onInput=${v => { setAlias(v); setError(''); }} onEnter=${() => saveAlias()}
        hint=${t('下次进房起使用假名，直到恢复原名。登录代号不变。')} />
      ${error ? html`<div class="t-red" role="alert">${error}</div>` : null}
      <div class="admin-controls">
        <${Button} class="account-alias-save" size="sm" variant="primary" disabled=${!!busy || !canSave}
          loading=${busy === 'save'} onClick=${() => saveAlias()}>${t('保存')}<//>
        <${Button} class="account-alias-reset" size="sm" disabled=${!!busy || !user.alias}
          loading=${busy === 'reset'} onClick=${() => saveAlias(true)}>${t('恢复原名')}<//>
      </div>
    </section>` : null}
  <//>`;
}

function UserRow({ user, busy, perform }) {
  const { id, name, email, banned, online, admin } = user;
  const toggle = () => banned
    ? perform('unban', { id }, t('解封'), t('确定解封账号「{name}」？', { name }))
    : perform('ban', { id }, t('封禁'), t('封禁「{name}」后，该账号将立即下线，解封前无法登录。', { name }));
  const disconnect = () => perform('disconnect', { id }, t('强制下线'), t('确定让「{name}」在所有设备上下线？', { name }));
  return html`<section class="admin-card admin-row">
    <div class="admin-user">
      <b>${name}</b> ${admin ? html`<span class="t-amber">${t('管理员')}</span>` : null}
      ${banned ? html`<span class="t-red">${t('已封禁')}</span>`
        : online ? html`<span class="t-mint">${t('在线')}</span>` : html`<span class="t-lo">${t('离线')}</span>`}
      <div class="selectable">${email}</div>
    </div>
    ${!admin ? html`<div class="admin-controls">
      ${!banned ? html`<${Button} size="sm" disabled=${busy} onClick=${disconnect}>${t('强制下线')}<//>` : null}
      <${Button} size="sm" variant=${banned ? 'secondary' : 'danger'} disabled=${busy} onClick=${toggle}>${banned ? t('解封') : t('封禁')}<//>
    </div>` : null}
  </section>`;
}

function RoomRow({ room, busy, perform, edit, observe }) {
  const { code, mode, inMatch, players } = room;
  const disband = () => perform('disband', { code, roomId: room.roomId }, t('解散房间'), t('确定解散房间 {code}？所有成员都将离开，当前对局将结束。', { code }));
  const kick = ({ name, playerId }) => perform('kick', { code, playerId }, t('踢出'),
    t('确定将「{name}」踢出房间 {code}？若最后一名玩家离开，房间将解散。', { name, code }));
  return html`<section class="admin-card">
    <div class="admin-row">
      <b class="num">${code}</b>
      <span>${mode === 'solo' ? t('独立模拟') : t('同盟模拟')} · ${inMatch ? t('进行中') : t('等待中')}</span>
      <div class="admin-controls">
        ${inMatch ? html`<${Button} size="sm" icon="eye" variant="primary" disabled=${busy || !observe}
          onClick=${() => observe(room)}>${t('管理员观战')}<//>` : null}
        <${Button} size="sm" variant="danger" disabled=${busy} onClick=${disband}>${t('解散房间')}<//>
      </div>
    </div>
    ${players.map((p) => html`<div key=${p.playerId} class="admin-row">
      <span>${p.name} ${p.host ? html`<span class="t-amber">${t('房主')}</span>` : p.spectator ? t('观战者') : null}</span>
      <div class="admin-controls">
        ${inMatch && !p.spectator ? html`<${Button} size="sm" icon="edit" disabled=${busy}
          onClick=${() => edit({ room, playerId: p.playerId })}>${t('编辑对局')}<//>` : null}
        <${Button} size="sm" disabled=${busy} onClick=${() => kick(p)}>${t('踢出')}<//>
      </div>
    </div>`)}
  </section>`;
}

export function AdminPanel({ onClose }) {
  const observerId = useStore(s => s.connection.status === 'online' && !s.room ? s.me.playerId : null);
  const [tab, setTab] = useState('users');
  const [crisis, setCrisis] = useState(false);
  const [target, setTarget] = useState(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [refresh, setRefresh] = useState(0);
  const [directory, setDirectory] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const users = tab === 'users';
  const rows = directory?.[tab];

  useEffect(() => {
    let current = true;
    setError('');
    accountRequest(`admin/${tab}`).then((data) => {
      if (current) setDirectory(data);
    }).catch((err) => {
      if (current) setError(accountError(err));
    });
    return () => { current = false; };
  }, [tab, refresh]);

  const reload = () => { setDirectory(null); setRefresh((n) => n + 1); };
  // The server sends this connection a private room.state. The regular router and
  // battle viewer take over from there, with no join request or public spectator seat.
  const observe = async ({ code, roomId, matchNo }) => {
    if (!observerId || busy) return;
    setBusy(true);
    try {
      await accountRequest('admin/observe', { code, roomId, matchNo, playerId: observerId });
    } catch (err) {
      setError(accountError(err));
    } finally {
      setBusy(false);
    }
  };
  const changeTab = (next) => {
    if (next === tab || busy) return;
    setDirectory(null);
    setQuery('');
    setLimit(PAGE_SIZE);
    setTab(next);
  };
  const perform = async (action, payload, title, text) => {
    if (busy || !await confirmDialog({ title, text, okText: title, danger: action !== 'unban' })) return;
    setBusy(true);
    try {
      await accountRequest(`admin/${action}`, payload);
      toast(t('操作成功'), 'success');
    } catch (err) {
      toast(accountError(err), 'warn');
    } finally {
      setBusy(false);
      reload();
    }
  };

  if (crisis) return html`<${AdminCrisis} onClose=${() => setCrisis(false)} />`;
  if (target) return html`<${AdminMatch} room=${target.room} playerId=${target.playerId} onClose=${() => { setTarget(null); reload(); }} />`;
  const search = query.trim().toLowerCase();
  const visible = users && search ? rows?.filter((u) => u.name.toLowerCase().includes(search) || u.email.toLowerCase().includes(search)) : rows;
  const page = visible?.slice(0, limit);
  const tabs = [{ id: 'users', label: t('用户管理') }, { id: 'rooms', label: t('房间管理') }];
  return html`<${Modal} open closeX title=${t('管理后台')} class="admin-panel" onClose=${onClose}>
    <div class="admin-row">
      <${Tabs} size="sm" value=${tab} items=${tabs} onChange=${changeTab} />
      <div class="admin-controls">
        <${Button} class="admin-crisis-open" size="sm" icon="edit" disabled=${busy} onClick=${() => setCrisis(true)}>${t('危机降临')}<//>
        <${Button} size="sm" icon="refresh" disabled=${busy || (!rows && !error)} onClick=${reload}>${t('刷新')}<//>
      </div>
    </div>
    ${users ? html`<${TextField} icon="search" value=${query} onInput=${(v) => { setQuery(v); setLimit(PAGE_SIZE); }}
      ariaLabel=${t('搜索代号或邮箱')} placeholder=${t('搜索代号或邮箱')} />` : null}
    <div class="admin-list" role="tabpanel" aria-busy=${busy || (!rows && !error)}>
      ${error ? html`<p role="alert" class="t-red">${error}</p>`
        : !visible ? html`<p role="status">${t('加载中…')}</p>`
        : !visible.length ? html`<p role="status">${users ? t('未找到匹配的用户') : t('暂无房间')}</p>`
        : users ? page.map((u) => html`<${UserRow} key=${u.id} user=${u} busy=${busy} perform=${perform} />`)
        : page.map((room) => html`<${RoomRow} key=${room.roomId} room=${room} busy=${busy} perform=${perform} edit=${setTarget}
          observe=${observerId ? observe : null} />`)}
      ${visible?.length > limit ? html`<${Button} block size="sm" onClick=${() => setLimit(limit + PAGE_SIZE)}>
        ${t('更多')} · ${limit} / ${visible.length}<//>` : null}
    </div>
  <//>`;
}
