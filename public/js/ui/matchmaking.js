// The room snapshot is authoritative. Elapsed time and the vote countdown use the
// same clock as the match. Never issue a start or a timeout on a local timer.
import { useRef, useState } from '../../vendor/hooks.module.js';
import { html, Button, Icon, Modal, Tooltip, useTicker } from './components.js';
import { toastError } from './toasts.js';
import { net } from '../net.js';
import { selectRoute, serverNow, useStore } from '../store.js';
import { t } from '../../../shared/i18n.js';

function unavailable(room, facts) {
  if (!facts.isHost) return t('由创建者发起');
  const c = room.content;
  if (room.test || facts.modded || c?.plugins?.length || c?.vs || c?.trusted || c?.rules || c?.modeId) {
    return t('仅无插件的普通同盟可匹配');
  }
  if (facts.occupied.some((s) => s.isBot) || facts.spectators.length) return t('请先移除 AI 队友和观战者');
  if (room.versionVote) return t('切换版本投票进行中，请等投票结束');
  if (!facts.contentReady || facts.humans.some((s) => !s.connected)) return t('等待所有博士连接并载入数据');
  return '';
}

function elapsed(since) {
  const seconds = Math.max(0, Math.floor((serverNow() - since) / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

export function MatchmakingToggle({ room, facts, disabled, onToggle }) {
  const active = room.matchmaking;
  const crisis = room.difficulty === 'CRISIS';
  useTicker(active ? 250 : 0);
  const reason = active && facts.isHost ? '' : unavailable(room, facts);
  const title = active ? (facts.isHost ? t('取消匹配') : t('匹配中')) : t('匹配队友');
  const hint = active || disabled ? null : reason || (crisis ? t('房主为敌方，匹配时随机分配') : t('匹配相同版本、难度和设置的队友，满 4 人自动开始。'));
  return html`<${Tooltip} class="rs-search" placement="bottom" text=${hint}>
    <label class=${`rs-search__toggle${active ? ' is-on' : ''}${reason || disabled ? ' is-locked' : ''}`}>
      <input type="checkbox" checked=${!!active} disabled=${!!reason || disabled} aria-label=${title}
        data-testid="room-matchmaking" onChange=${() => onToggle(!active)} />
      <span class="rs-search__text"><b>${title}</b><small>${crisis ? t('满 5 人自动开始') : t('满 4 人自动开始')}</small></span>
      ${active ? html`<b class="rs-search__timer num" role="timer">${elapsed(active.since)}</b>` : null}
    </label>
  <//>`;
}

// A freshly sampled server clock can be a few milliseconds behind the vote's creation.
const secondsLeft = (until) => Math.min(15, Math.max(0, Math.ceil((until - serverNow()) / 1000)));

export function MatchmakingStatus({ room, facts }) {
  const vote = room.matchmaking.vote;
  useTicker(vote ? 250 : 0);
  if (!vote) return html`<span>${room.difficulty === 'CRISIS' ? t('匹配中 · 至少 2 人可投票开始，不补 AI') : t('匹配中 · 未满 4 人可全员同意直接开始')}</span>`;
  const seconds = secondsLeft(vote.until);
  return html`<span>${t('直接开始投票：{agreed}/{total}', { agreed: vote.yes.length, total: facts.humans.length })}
    <span class="rs-search__timer num" role="timer"><${Icon} name="hourglass" />${seconds}s</span></span>`;
}

// Mount at the app root so the vote stays visible over loadout, statistics and other room dialogs.
export function MatchStartVote() {
  const room = useStore((s) => s.room?.matchmaking?.vote && s.connection.status === 'online'
    && selectRoute(s) === 'room' ? s.room : null);
  const me = useStore((s) => s.me.playerId);
  if (!room || !room.seats.some((s) => s && !s.isBot && s.playerId === me)) return null;
  const vote = room.matchmaking.vote;
  if (vote.yes.includes(me)) return null;
  const name = room.seats.find((s) => s?.playerId === vote.by)?.name || t('博士');
  return html`<${MatchStartPrompt} crisis=${room.difficulty === 'CRISIS'} key=${vote.until} name=${name} until=${vote.until} />`;
}

function MatchStartPrompt({ name, until, crisis }) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useTicker(250);
  const seconds = secondsLeft(until);
  if (!seconds) return null;
  const answer = async (agree) => {
    if (pending.current || !secondsLeft(until)) return;
    pending.current = true;
    setBusy(true);
    try { await net.request('room.matchStart', { agree, until }); }
    catch (err) { toastError(err); pending.current = false; setBusy(false); }
  };
  return html`<${Modal} open class="rs-start-vote" veilClass="rs-start-veil" closeOnBackdrop=${false}
    title=${t('「{name}」提议直接开始', { name })}
    actions=${html`<${Button} disabled=${busy} onClick=${() => answer(false)} data-testid="match-decline">${t('拒绝')}<//>
      <${Button} variant="primary" disabled=${busy} onClick=${() => answer(true)} data-testid="match-agree">${t('同意')}<//>`}>
    <p tabindex="-1" data-autofocus>${crisis ? t('全员同意后随机选出一名玩家作为敌方，其余玩家为卫戍，不补 AI。拒绝或超时将继续匹配。') : t('全员同意后以当前阵容开始，不补 AI。拒绝或超时将继续匹配。')}</p>
    <div class="rs-search__timer num" role="timer"><${Icon} name="hourglass" />${seconds}s</div>
  <//>`;
}
