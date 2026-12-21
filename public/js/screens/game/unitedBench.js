// A temporary, owner-only roster. Never edit the prep hand or infer locations from it:
// the server supplies the live legal tiles, cooldowns and battle-space coordinates.
import { useEffect, useRef, useState } from '../../../vendor/hooks.module.js';
import { t } from '../../../../shared/i18n.js';
import { UNITED } from '../../../../shared/united.js';
import { LAST_KNIGHT } from '../../../../shared/lastKnight.js';
import { html, Icon } from '../../ui/components.js';
import { SquareOperatorThumb } from '../../ui/gameComponents.js';
import { actions } from '../../ui/gameActions.js';
import { insideTile } from '../../ui/gameLogic/camera.js';
import { FacingWheel } from '../../ui/facingWheel.js';
import { isHealingRange } from '../../ui/rangeStyle.js';
import { attackRangeGrid } from '../../../../shared/loadoutRecord.js';
import { toast } from '../../ui/toasts.js';

const LEGAL = Object.freeze({ group: 'unitedLegal', color: 0x4ed8af, fill: 0.32, line: 0.9 });
const AIM = Object.freeze({ group: 'unitedAim', color: 0xffca57, fill: 0.58, line: 1 });
const PAGE = 8;

export function unitedState(bandId, field, snap) {
  const u = snap?.united;
  if ((bandId !== UNITED && bandId !== LAST_KNIGHT) || !field?.battleId || field.local || field.prep || field.live === false
      || field.fieldId !== snap?.fieldId || u?.battleId !== field.battleId || !Array.isArray(u.roster)) return null;
  return u;
}

export function unitedTiles(state, uid) {
  const p = state?.roster.find(p => p.uid === uid);
  return p && p.unitId == null && p.cooldown === 0 && state.count < state.cap && Array.isArray(p.tiles) ? p.tiles : [];
}

// Pick the projected ground under a finger, even when a moving enemy or a miner covers the tile.
function hit(view, row, col, e) {
  const poly = view.tileScreen(row, col)?.poly;
  return poly && insideTile(e.clientX, e.clientY, poly);
}

function inBench(el, e) {
  const b = el?.getBoundingClientRect();
  return b && e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
}

export function UnitedBench({ state, current, view, host, ownerId, shown, record, closePanels }) {
  const [page, setPage] = useState(0);
  const [selected, select] = useState(null);
  const [facing, face] = useState(null);
  const [ghost, setGhost] = useState(null);
  const tray = useRef(null);
  const pointer = useRef(null);
  const pending = useRef(new Set());
  const live = useRef(null);
  const bench = state.roster.filter(p => p.unitId == null);
  const last = Math.max(0, Math.ceil(bench.length / PAGE) - 1);
  const index = Math.min(last, page);
  const tiles = unitedTiles(state, selected);
  const choosing = facing && tiles.some(([r, c]) => r === facing.row && c === facing.col);
  const armed = selected != null && tiles.length > 0;
  const clear = () => {
    pointer.current = null;
    select(null);
    face(null);
    setGhost(null);
  };
  const send = (uid, command) => {
    clear();
    if (pending.current.has(uid)) return;
    pending.current.add(uid);
    void command().finally(() => pending.current.delete(uid));
  };
  const commit = (dir) => {
    const s = current();
    if (!facing || !unitedTiles(s, selected).some(([r, c]) => r === facing.row && c === facing.col)) return clear();
    send(selected, () => actions.unitedDeploy(s.battleId, selected, facing.row, facing.col, dir));
  };
  const aim = (uid, e) => {
    const tile = unitedTiles(current(), uid).find(([r, c]) => hit(view, r, c, e));
    if (!tile) { clear(); toast(t('无法部署在该位置'), 'warn'); return; }
    const p = bench.find(p => p.uid === uid);
    if (!p) return clear();
    const rec = record(p.id);
    face({ row: tile[0], col: tile[1], grid: rec && attackRangeGrid(rec), healing: isHealingRange(rec), name: shown(p.id)?.name });
  };
  const pickup = (p, e) => {
    if (pointer.current || pending.current.has(p.uid) || !unitedTiles(current(), p.uid).length) return;
    closePanels();
    if (e) {
      e.preventDefault();
      pointer.current = { id: e.pointerId, touch: e.pointerType === 'touch', uid: p.uid, x: e.clientX, y: e.clientY, toggle: selected === p.uid };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* window listeners still handle release */ }
    }
    select(!e && selected === p.uid ? null : p.uid);
  };
  live.current = { selected, facing, current, closePanels, aim, clear, send };

  useEffect(() => {
    if (page > last) setPage(last);
    if (selected != null && (!armed || (facing && !choosing))) clear();
  }, [page, last, selected, armed, facing, choosing]);
  useEffect(() => {
    if (!armed || choosing) return;
    view.highlightTiles(tiles, LEGAL);
    return () => view.highlightTiles([], LEGAL);
  }, [view, armed, choosing, tiles.join(';')]);
  useEffect(() => {
    if (!ghost?.tile) return;
    view.highlightTiles([ghost.tile], AIM);
    return () => view.highlightTiles([], AIM);
  }, [view, ghost?.tile?.join(',')]);

  useEffect(() => {
    let press = null;
    const beginRecall = (p, e) => {
      // A stationary press keeps the ordinary inspect action.
      pointer.current = { id: e.pointerId, uid: p.uid, x: e.clientX, y: e.clientY, unitId: p.unitId };
    };
    const down = e => {
      press = null;
      const L = live.current;
      if (e.button !== 0 || e.isPrimary === false || pointer.current || L.facing) return;
      if (L.selected != null) {
        // Intercept before both Pixi and the DOM fallback open an enemy detail card.
        e.stopPropagation();
        e.preventDefault();
        L.aim(L.selected, e);
        return;
      }
      const p = L.current()?.roster.find(p => p.unitId != null && hit(view, p.row, p.col, e));
      if (p) beginRecall(p, e);
      else press = e;
    };
    // Both renderers also pick a unit by its visible body above its tile on pointerdown.
    // Prefer the tile when overlapping, so a crowd of miners cannot block a recall.
    const off = view.on('pieceClick', e => {
      if (!press || e?.unitId == null || press.clientX !== e.clientX || press.clientY !== e.clientY) return;
      const p = live.current.current()?.roster.find(p => p.unitId === e.unitId);
      if (p) beginRecall(p, press);
      press = null;
    });
    const move = e => {
      const d = pointer.current;
      if (!d || e.pointerId !== d.id) return;
      const L = live.current;
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
        d.moved = true;
        L.closePanels();
      }
      const s = L.current();
      const p = s?.roster.find(p => p.uid === d.uid);
      const recall = d.unitId != null;
      if (!p || (recall ? p.unitId !== d.unitId : !unitedTiles(s, d.uid).length)) return L.clear();
      const tile = recall ? null : unitedTiles(s, d.uid).find(([r, c]) => hit(view, r, c, e));
      setGhost({ id: p.id, recall, over: inBench(tray.current, e), tile, x: e.clientX, y: e.clientY });
    };
    const release = e => {
      if (e.pointerId === press?.pointerId) press = null;
      const d = pointer.current;
      if (!d || e.pointerId !== d.id) return;
      pointer.current = null;
      setGhost(null);
      const L = live.current;
      if (e.type === 'pointercancel') return L.clear();
      if (!d.moved) { if (d.toggle) L.clear(); return; }
      if (d.unitId != null) {
        const s = L.current();
        if (inBench(tray.current, e) && s?.roster.some(p => p.uid === d.uid && p.unitId === d.unitId)) {
          L.send(d.uid, () => actions.unitedRecall(s.battleId, d.uid));
        }
      } else if (inBench(tray.current, e)) L.clear();
      else L.aim(d.uid, e);
    };
    const cancel = () => live.current.clear();
    const key = e => {
      if (e.key === 'Escape' && !live.current.facing && (pointer.current || live.current.selected != null)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancel();
      }
    };
    host.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
    return () => {
      off();
      host.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
    };
  }, [view, host]);

  const turn = delta => { clear(); setPage(index + delta); };
  const thumb = id => html`<${SquareOperatorThumb} id=${id} rec=${shown(id)} ownerId=${ownerId} />`;
  return html`
    <section ref=${tray} class=${'united-bench' + (ghost?.recall && ghost.over ? ' is-receiving' : '')}
        aria-label=${t('整备区')} title=${t('拖上战场部署，拖回整备区撤退')}
        onContextMenu=${e => { e.preventDefault(); if (!pointer.current?.touch) clear(); }}>
      <div class="united-bench__count"><span>${t('整备区')}</span><b class="num">${state.count}/${state.cap}</b></div>
      ${!bench.length ? html`<span class="united-bench__empty">${t('将干员拖到这里撤退')}</span>` : null}
      ${last ? html`<button class="united-bench__page" disabled=${!index} aria-label=${t('上一页')} onClick=${() => turn(-1)}><${Icon} name="chevronLeft" /></button>` : null}
      ${bench.slice(index * PAGE, (index + 1) * PAGE).map(p => {
        const name = shown(p.id)?.name || t('干员');
        const blocked = p.cooldown > 0 ? t('再部署') + ' ' + p.cooldown + 's'
          : state.count >= state.cap ? t('已达到部署上限') : !p.tiles?.length ? t('无法部署在该位置') : '';
        const hpWidth = Number.isFinite(p.hpPct) ? Math.max(1, Math.round(p.hpPct * 100)) + '%' : '';
        const exactHp = p.hp === 1 ? '1 HP' : '';
        const label = [name, exactHp || hpWidth, blocked].filter(Boolean).join(' · ');
        // Several touch browsers also fire a detail=0 click after the pointer press.
        // Only keyboard activation should call pickup without a pointer.
        return html`<button key=${p.uid} type="button" class="united-bench__op" data-uid=${p.uid}
            aria-pressed=${p.uid === selected} title=${label} aria-label=${label} disabled=${!!blocked}
            onPointerDown=${e => { if (e.button === 0 && e.isPrimary !== false) pickup(p, e); }}
            onClick=${e => { if (!e.detail && !e.pointerType) pickup(p); }}>
          ${thumb(p.id)}
          ${p.cooldown > 0 ? html`<b class="united-bench__cd num">${p.cooldown}</b>` : null}
          ${hpWidth ? html`<span class="united-bench__hp" style=${{ width: hpWidth }}></span>` : null}
          ${exactHp && !armed ? html`<span class="united-bench__exact" aria-hidden="true">${exactHp}</span>` : null}
        </button>`;
      })}
      ${last ? html`<button class="united-bench__page" disabled=${index === last} aria-label=${t('下一页')} onClick=${() => turn(1)}><${Icon} name="chevronRight" /></button>` : null}
      ${armed && !choosing && !ghost ? html`<button class="united-bench__cancel" onClick=${clear}>${t('选择部署地块')} · ${t('取消')}</button>` : null}
    </section>
    ${ghost ? html`<div class="united-ghost" aria-hidden="true" style=${{ left: ghost.x + 'px', top: ghost.y + 'px' }}>${thumb(ghost.id)}</div>` : null}
    ${choosing ? html`<${FacingWheel} battle=${true} view=${view} ...${facing} onCommit=${commit} onCancel=${clear} />` : null}
  `;
}
