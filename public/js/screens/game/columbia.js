// Columbia. The server owns the team's allocations and the per-owner, per-field magazine.
// Selecting a round never spends it. The reticle intercepts only the field, not the HUD.
import { useEffect, useLayoutEffect, useRef, useState } from '../../../vendor/hooks.module.js';
import { N_, t } from '../../../../shared/i18n.js';
import { PROJECT_RATES } from '../../../../shared/columbiaProjects.js';
import { ATTACK_ROUND_SECONDS, attackRoundPercent, columbiaHitTiles as hitTiles, isColumbiaRound } from '../../../../shared/columbiaAmmo.js';
import { html, Icon, Modal } from '../../ui/components.js';
import { actions } from '../../ui/gameActions.js';
import { LONG_PRESS_MS } from '../../ui/device.js';
import { insideTile } from '../../ui/gameLogic/camera.js';

const PROJECTS = [
  ['redeploy', N_('快速部署'), N_('再部署时间'), '%'],
  ['hp', N_('生命工程'), N_('生命上限'), '%'],
  ['atk', N_('武器工程'), N_('攻击力'), '%'],
  ['sp', N_('技力工程'), N_('每秒技力'), ''],
  ['def', N_('防护工程'), N_('防御力'), '%'],
  ['aspd', N_('动力工程'), N_('攻击速度'), ''],
];

const available = state => Math.max(0, state.points - state.spent);
const total = levels => PROJECTS.reduce((sum, [id]) => sum + (levels?.[id] || 0), 0);
const amount = (value, unit) => (value > 0 ? '+' : '') + Math.round(value * 100) / 100 + unit;

export function EngineeringButton({ state, onOpen, received }) {
  const points = available(state);
  return html`<button type="button" class="co-open" aria-haspopup="dialog" title=${t('工程研发')}
    onKeyDown=${e => { if (e.key === ' ') e.stopPropagation(); }} onClick=${onOpen}>
    <span>${received ? t('工程支援') : t('工程')}</span>${!received && html`<b class="num">${points}</b>`}
  </button>`;
}

export function EngineeringPanel({ state, players, myId, editable, received, onClose }) {
  const [selected, select] = useState(myId);
  const [waiting, setWaiting] = useState(false);
  const { allocations, levels, caps, bonus } = state;
  const targets = players.filter(p => p.alive !== false || total(allocations[p.playerId]) > 0);
  const target = targets.find(p => p.playerId === (received ? myId : selected)) || targets.find(p => p.playerId === myId);
  if (!target) return null;
  const id = target.playerId;
  const points = available(state);
  const upgrade = async (project, delta) => {
    if (waiting || !editable) return;
    setWaiting(true);
    try { await actions.columbiaEngineer(id, project, delta); }
    finally { setWaiting(false); }
  };
  return html`<${Modal} open closeX title=${t('哥伦比亚 · 工程研发')} onClose=${onClose} class="co-panel" width="min(max(9.3rem, 520px), 94vw)">
    ${received ? html`<p class="co-note">${t('队友为你的全体干员提供以下工程加成。')}</p>` : html`<div class="co-status">
      <strong aria-live="polite">${t('可用工程点')} <b class="num">${points}</b> / ${state.points}</strong>
      <span>${t('{n} 层', { n: state.layers })} · ${t('每 50 层获得 1 点')}</span>
    </div>
    ${bonus?.nasti || bonus?.mechanist ? html`<div class="co-bonus">${t('额外工程点 · 娜斯提 +{n} · 机械师 +{m}，出售时收回', { n: bonus.nasti || 0, m: bonus.mechanist || 0 })}</div>` : null}
    <div class="co-players" role="group" aria-label=${t('选择强化对象')}>
      ${targets.map(p => html`<button key=${p.playerId} type="button" aria-pressed=${p === target}
        title=${p.name} onClick=${() => select(p.playerId)}>
        <span>${p.playerId === myId ? t('自己') : p.name}</span><b class="num">${total(allocations[p.playerId])}</b>
      </button>`)}
    </div>
    <p class="co-note">${state.active ? t('强化所选玩家的全体干员，休整期可退点。') : t('哥伦比亚未激活，已分配的工程点暂不生效。')}</p>`}
    <div class="co-projects">
      ${PROJECTS.map(([project, title, stat, unit]) => {
        const per = PROJECT_RATES[project];
        const mine = allocations[id]?.[project] || 0;
        const cap = caps[project];
        const all = levels[id]?.[project] ?? mine;
        const effect = state.effective?.[id]?.[project] ?? 0;
        return html`<div key=${project} class="co-project" data-project=${project}>
          <div class="co-project__label"><b>${t(title)}</b><span>${t(stat)} ${amount(per * effect, unit)}</span></div>
          <div class="co-progress">
            <div class="co-rate"><span>${t('全队 {n}/{max}', { n: all, max: cap })}</span>
              <span>${t('每级基础 {value}', { value: amount(per, unit) })}</span></div>
            <div aria-hidden="true">${Array.from({ length: cap }, (_, i) =>
              html`<i key=${i} class=${i < mine ? 'is-mine' : i < all ? 'is-team' : ''}></i>`)}</div>
          </div>
          ${received ? null : html`<div class="co-step" role="group" aria-label=${t(title)}>
            <button type="button" disabled=${waiting || !editable || !mine}
              aria-label=${t('减少{project}', { project: t(title) })} onClick=${() => upgrade(project, -1)}><${Icon} name="minus" /></button>
            <b class="num">${mine}</b>
            <button type="button" disabled=${waiting || !editable || !points || !state.active || target.alive === false || all >= cap}
              aria-label=${t('增加{project}', { project: t(title) })} onClick=${() => upgrade(project, 1)}><${Icon} name="plus" /></button>
          </div>`}
        </div>`;
      })}
    </div>
  <//>`;
}

const ROUNDS = [
  { name: N_('回血弹'), color: 0x60edaf, desc: a => t('每秒回复 {n}% 生命，持续 5 秒', { n: Math.round(a.heal * 100) }) },
  { name: N_('重力弹'), color: 0xc3a5ff, desc: a => t('减速 {n}%，持续 {s} 秒', { n: Math.round(a.slow * 100), s: a.slowDuration })
    + (a.bind ? ' · ' + t('束缚 {s} 秒', { s: a.bind }) : '') },
  { name: N_('削弱弹'), color: 0xffc15c, desc: a => t('防御与法抗 −{n}%，持续 {s} 秒', { n: Math.round(a.weaken * 100), s: a.weakenDuration }) },
  { name: N_('支援弹'), color: 0xff8073, value: a => a.damage, desc: a => t('{n} 真实伤害', { n: a.damage }) },
  { name: N_('力量弹'), color: 0x6eccff, value: a => '+' + attackRoundPercent(a.layers) + '%',
    desc: a => t('攻击力 +{n}%（受层数影响） · {layers} 层 · 持续 {s} 秒',
      { n: attackRoundPercent(a.layers), layers: a.layers, s: ATTACK_ROUND_SECONDS }) },
];

export function magazine(field, snap) {
  if (!field?.battleId || !field.rect || field.local || field.prep || field.live === false) return null;
  if (snap && (snap.fieldId !== field.fieldId || snap.battleId !== field.battleId)) return null;
  const a = (snap || field).columbia;
  return a && Number.isInteger(a.ammo) && a.capacity > 0 ? a : null;
}

export function ammoHotkey(e) {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat || e.isComposing
    || e.target?.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/i.test(e.target?.tagName) || e.target?.closest?.('[role="textbox"]')) return 0;
  const key = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1] || e.key;
  return /^\d$/.test(key) && isColumbiaRound(Number(key)) ? Number(key) : 0;
}

// The camera can show either half of a shared battlefield. These are absolute stage coordinates,
// with tileScreen doing the projection in both renderers. A unit cannot intercept the click.
export function aimTile(rect, view, x, y) {
  for (let r = rect.r0; r <= rect.r1; ++r) for (let c = rect.c0; c <= rect.c1; ++c) {
    const poly = view.tileScreen(r, c)?.poly;
    if (poly && insideTile(x, y, poly)) return [r, c];
  }
  return null;
}

// Blink from the battle event, so every viewer sees accepted impacts and rejected orders never flash.
export function useColumbiaImpacts(view, field, reduced) {
  const listener = useRef(null);
  useLayoutEffect(() => {
    if (!view || !field?.rect || field.prep) return;
    const effects = new Set();
    let seq = 0;
    listener.current = events => {
      for (const e of events) {
        if (e?.[0] !== 'fx' || e[1] !== 'columbia') continue;
        const round = ROUNDS[e[4]?.kind - 1];
        if (!round) continue;
        const style = { group: 'columbiaHit' + (++seq), color: round.color, fill: 0.62, line: 1 };
        const cells = hitTiles(field.rect, e[3], e[2]);
        const show = () => view.highlightTiles(cells, style);
        const hide = () => view.highlightTiles([], style);
        const timers = [];
        const clear = () => {
          timers.forEach(clearTimeout);
          hide();
          effects.delete(clear);
        };
        effects.add(clear);
        show();
        if (!reduced) timers.push(setTimeout(hide, 170), setTimeout(show, 290));
        timers.push(setTimeout(clear, 540));
      }
    };
    return () => { listener.current = null; effects.forEach(clear => clear()); };
  }, [view, field, reduced]);
  return listener;
}

export function useColumbiaFire({ field, snapshot, enabled, closePanels }) {
  const [selection, setSelection] = useState(null);
  const [pending, setPending] = useState(null);
  const current = () => enabled ? magazine(field, snapshot()) : null;
  const ammo = current();
  const ready = ammo?.ammo > 0 && pending !== field;
  const kind = ready && selection?.field === field ? selection.kind : 0;
  const cancel = () => setSelection(null);
  useEffect(() => { if (!kind && selection) cancel(); }, [kind, field]);
  if (!ammo) return null;
  const select = (type, pointer = null) => {
    if (!ready) return;
    closePanels();
    setSelection({ field, kind: type, pointer });
  };
  const fire = async (row, col) => {
    if (!kind || !(current()?.ammo > 0)) return;
    cancel();
    setPending(field);
    try { await actions.columbiaFire(field.battleId, kind, row, col); }
    finally { setPending(old => old === field ? null : old); }
  };
  const mark = tile => setSelection(s => s && { ...s, touchTile: tile });
  return { kind, ammo, ready, select, cancel, fire, mark, pointer: selection?.pointer, touchTile: selection?.touchTile };
}

export function ColumbiaAim({ field, view, control }) {
  const { kind, fire, cancel, pointer, mark, touchTile } = control;
  const { rect } = field;
  const [hover, setPos] = useState(() => pointer ? aimTile(rect, view, pointer.x, pointer.y) : null);
  // Keep a confirmed touch preview pinned even after pointer capture ends and a browser
  // synthesizes mouseleave/mousemove. It must still match the tile the Fire button commits.
  const pos = touchTile || hover;
  const down = useRef(null);
  const at = e => aimTile(rect, view, e.clientX, e.clientY);
  useLayoutEffect(() => {
    if (!pos) return;
    const style = { group: 'columbiaAim', color: ROUNDS[kind - 1].color, fill: 0.52, line: 1 };
    view.highlightTiles(hitTiles(rect, ...pos), style);
    return () => view.highlightTiles([], style);
  }, [view, kind, pos?.[0], pos?.[1]]);
  // device.js can synthesize contextmenu for a long touch. Only a physical secondary
  // press cancels the aim. Do not consume the following touch on the confirmation button.
  return html`<div class="co-aim" aria-hidden="true" onContextMenu=${e => { if (e.isTrusted) e.preventDefault(); }}
    onPointerDown=${e => {
      if (e.button === 2) { e.preventDefault(); cancel(); return; }
      if (e.button !== 0 || e.isPrimary === false) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      down.current = { id: e.pointerId, at: e.timeStamp, tile: touchTile };
      if (touchTile) mark(null);
      setPos(at(e));
    }}
    onPointerMove=${e => {
      if (touchTile) return;
      const tile = at(e);
      if (tile?.[0] !== pos?.[0] || tile?.[1] !== pos?.[1]) setPos(tile);
    }}
    onPointerLeave=${e => { if (e.pointerType !== 'touch') setPos(null); }}
    onPointerCancel=${() => { down.current = null; cancel(); }}
    onPointerUp=${e => {
      if (e.pointerId !== down.current?.id) return;
      const held = e.timeStamp - down.current.at >= LONG_PRESS_MS;
      const last = down.current.tile;
      down.current = null;
      const tile = at(e);
      // Pointer capture can release over a HUD button or off the board. Never shoot through it.
      if (!tile || document.elementFromPoint(e.clientX, e.clientY) !== e.currentTarget) { cancel(); return; }
      if (e.pointerType === 'touch' && (held || tile[0] !== last?.[0] || tile[1] !== last?.[1])) {
        mark(tile);
        setPos(tile);
      } else fire(...tile);
    }}></div>`;
}

export function ColumbiaBar({ control, united, helping }) {
  const { kind, select, cancel, ammo, ready } = control;
  const selected = ROUNDS[kind - 1];
  return html`<section class=${'co-ammo' + (united && !kind ? ' co-ammo--raised' : '')} aria-label=${t('开发协议')}>
    <div class="co-magazine" aria-live="polite">
      <span>${helping ? t('协防') : t('弹药')}</span>
      <strong class="num">${ammo.ammo}/${ammo.capacity}</strong>
      ${ammo.free > 0 ? html`<small>${t('含免费 {n}', { n: ammo.free })}</small>` : null}
    </div>
    ${ROUNDS.map(({ name, color, desc, value }, i) => html`<button type="button" key=${i} disabled=${!ready} aria-pressed=${kind === i + 1}
      style=${{ '--round': '#' + color.toString(16) }} title=${desc(ammo)} aria-keyshortcuts=${String(i + 1)}
      onClick=${() => kind === i + 1 ? cancel() : select(i + 1)}>
      <kbd>${i + 1}</kbd><b class="co-round"><span>${t(name)}</span>
        ${value ? html`<small class="num">${value(ammo)}</small>` : null}</b></button>`)}
    ${kind ? html`<div class="co-aim-hint" role="status">
      <span>${selected.desc(ammo)}<small>${t('影响瞄准地块及周围 8 格')}</small></span>
      ${control.touchTile ? html`<button class="co-fire" type="button" onClick=${() => control.fire(...control.touchTile)}>${t('发射')}</button>` : null}
      <button type="button" onClick=${cancel}>${t('取消')}</button>
    </div>` : null}
  </section>`;
}
