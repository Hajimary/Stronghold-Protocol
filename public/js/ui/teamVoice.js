import { useLayoutEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { t } from '../../../shared/i18n.js';
import { TeamChannel } from '../voice/channel.js';
import { net } from '../net.js';
import { html, Icon } from './components.js';
import { settingsStore, useSettings } from './settings.js';
import { hotkeyLabel, isPushToTalkKey } from './gameLogic/shortcuts.js';
import { toast } from './toasts.js';

function voiceError(error) {
  if (error === 'denied') return t('麦克风权限已关闭，请在浏览器中允许使用麦克风。');
  if (error === 'unsupported') return t('语音不可用，请使用支持麦克风的浏览器并通过 HTTPS 打开游戏。');
  return t('无法使用麦克风，请检查设备后重试。');
}

const editing = target => target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"]');

// A single listener spans ban, draft, prep, combat and watching a teammate. Never resume a held key.
function controls(channel, root, close) {
  const release = () => channel.release();
  const unlock = () => channel.unlock();
  const down = e => {
    if (!e.isTrusted || e.defaultPrevented || !channel.active || e.ctrlKey || e.metaKey || e.altKey || e.isComposing
      || document.hidden || editing(e.target) || document.querySelector('.settings-modal, .set-key.is-waiting')
      || !isPushToTalkKey(e, settingsStore.get().keys)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) channel.start(e.code || e.key);
  };
  const up = e => channel.release(e.code || e.key);
  const focus = e => { if (editing(e.target) || e.target?.closest?.('.settings-modal')) release(); };
  const pointer = e => {
    if (!root.contains(e.target)) close();
    unlock();
  };
  const hooks = [
    [window, 'pointerdown', pointer], [window, 'keydown', unlock], [window, 'keydown', down], [window, 'keyup', up],
    [window, 'blur', e => { if (e.target === window) release(); }], [window, 'pagehide', release], [document, 'visibilitychange', release],
    [document, 'focusin', focus],
  ];
  for (const [target, type, fn] of hooks) target.addEventListener(type, fn, true);
  return () => { for (const [target, type, fn] of hooks) target.removeEventListener(type, fn, true); };
}

export function TeamVoice({ matchId, me, players }) {
  const channel = useRef(null);
  const root = useRef(null);
  const [status, setStatus] = useState({ enabled: true, mic: 'off', speaking: [], muted: new Set() });
  const [open, setOpen] = useState(false);
  const key = hotkeyLabel(useSettings().keys.pushToTalk);
  const peers = players.filter(p => p.playerId !== me && !p.isBot && p.connected);
  useLayoutEffect(() => {
    const voice = channel.current = new TeamChannel(net, matchId, me, state => {
      if (state.error) toast(voiceError(state.error), 'warn');
      setStatus(state);
    });
    const remove = controls(voice, root.current, () => setOpen(false));
    return () => { remove(); voice.destroy(); channel.current = null; };
  }, [matchId, me]);
  useLayoutEffect(() => { channel.current.setPeers(peers.map(p => p.playerId)); }, [players, matchId, me]);
  const start = e => {
    if (!e.isTrusted || e.button !== 0 || document.hidden) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    channel.current.start(e.pointerId);
  };
  const end = e => channel.current?.release(e.pointerId);
  const speaking = peers.filter(p => status.speaking.includes(p.playerId));
  const hint = t('按住 {key} 说话，松开关麦', { key });
  const toggle = status.enabled ? t('退出语音') : t('加入语音');
  const label = status.mic === 'on' ? t('正在说话') : status.mic === 'waiting' ? t('正在开麦…') : t('按住说话');
  return html`<section class="team-voice" ref=${root} data-mic=${status.mic} data-active=${!!status.active}
    aria-label=${t('卫戍队内语音')}>
    <button type="button" class="tv-talk" title=${hint} aria-label=${hint} aria-pressed=${status.mic === 'on'}
      onPointerDown=${start} onPointerUp=${end} onPointerCancel=${end} onLostPointerCapture=${end}
      onContextMenu=${e => e.preventDefault()} disabled=${!status.active}>
      <${Icon} name=${status.mic === 'waiting' ? 'hourglass' : 'mic'} />
      <kbd>${key}</kbd><span>${label}</span>
    </button>
    <button type="button" class="tv-menu" title=${t('卫戍队内语音')} aria-label=${t('卫戍队内语音')}
      aria-expanded=${open} onClick=${() => setOpen(!open)}>
      <${Icon} name=${!status.enabled ? 'wifiOff' : status.locked ? 'play' : 'users'} />
    </button>
    ${open ? html`<div class="tv-panel">
      <div><strong>${t('卫戍队内语音')}</strong><button type="button" class="tv-toggle"
        onClick=${() => channel.current.toggle()}>${toggle}</button></div>
      <p>${hint}</p>
      ${peers.map(p => {
        const muted = status.muted.has(p.playerId);
        return html`<div key=${p.playerId} data-speaking=${status.speaking.includes(p.playerId)}>
          <${Icon} name="signal" /><span>${p.name}</span>
          <button type="button" aria-pressed=${muted} onClick=${() => channel.current.mute(p.playerId)}>
            ${muted ? t('取消静音') : t('静音')}</button></div>`;
      })}
    </div>` : speaking.length > 0 && html`<div class="tv-speakers">
      ${speaking.map(p => html`<span key=${p.playerId}><${Icon} name="signal" />${p.name}</span>`)}
    </div>`}
  </section>`;
}
