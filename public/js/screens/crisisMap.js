// Draw one batch at a time. Pointer moves only update the local draft. A release submits
// grid coordinates, never executable route steps, and the server repeats the same search.
import { useRef, useState } from '../../vendor/hooks.module.js';
import { t } from '../../../shared/i18n.js';
import { crisisPath } from '../../../shared/crisisRoutes.js';
import { Countdown, html } from '../ui/components.js';

const same = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
const includes = (points, pos) => points.some(p => same(p, pos));
const indexAt = (map, row, col) => (row - map.r0) * (map.c1 - map.c0 + 1) + col - map.c0;

export function cellAt(map, rect, x, y) {
  const col = map.c0 + Math.floor((x - rect.left) * (map.c1 - map.c0 + 1) / rect.width);
  const row = map.r1 - Math.floor((y - rect.top) * (map.r1 - map.r0 + 1) / rect.height);
  if (row < map.r0 || row > map.r1 || col < map.c0 || col > map.c1) return null;
  return map.cells[indexAt(map, row, col)]?.pos ?? null;
}

export function drawPoint(map, lanes, draft, pos, initial) {
  const start = includes(map.starts, pos);
  const end = includes(map.ends, pos);
  let { lane, path } = draft;
  if (end && !same(lane.target, pos)) {
    // Keep the same entrance if the paired field has an equivalent opposite-side template.
    lane = lanes.find(l => same(l.target, pos) && same(l.start, lane.start))
      ?? lanes.find(l => same(l.target, pos));
    if (!lane) return null;
  }
  if (start && initial) path = [pos];
  else {
    let points = path || [lane.start];
    if (same(points.at(-1), pos)) return draft;
    if (includes(map.ends, points.at(-1))) points = points.slice(0, -1);
    const prev = points.findIndex(p => same(p, pos));
    // Dragging back over a previously set point trims the path instead of creating a cycle.
    path = prev >= 0 ? points.slice(0, prev + 1) : [...points, pos];
  }
  if (!crisisPath(map, lane.fly, path, lane.target)) return null;
  return { lane, path };
}

function routeLine(map, lane, path) {
  if (!lane) return [];
  if (path) return crisisPath(map, lane.fly, path, lane.target) || [];
  const points = [lane.start, ...lane.previewPoints];
  if (!same(points.at(-1), lane.target)) points.push(lane.target);
  // A preset may cross a tile twice or have special non-MOVE steps. Draw its actual waypoints.
  return crisisPath(map, lane.fly, points, lane.target) ?? points;
}

function Trail({ map, points, path }) {
  if (points.length < 2) return null;
  const xy = ([r, c]) => [c - map.c0 + 0.5, map.r1 - r + 0.5];
  const coords = points.map(xy);
  const tail = path ? points.findIndex(p => same(p, path.at(-1))) : points.length - 1;
  const line = arr => arr.map(p => p.join(',')).join(' ');
  return html`<svg class="cr-trail" viewBox=${'0 0 ' + (map.c1 - map.c0 + 1) + ' ' + (map.r1 - map.r0 + 1)}
    preserveAspectRatio="none" aria-hidden="true">
    <polyline class="cr-outline" points=${line(coords)} />
    <polyline points=${line(coords.slice(0, tail + 1))} />
    ${tail < points.length - 1 && html`<polyline class="cr-auto" points=${line(coords.slice(tail))} />`}
    ${coords.slice(1).map(([x,y], i) => {
      const [a,b] = coords[i];
      const angle = Math.atan2(y - b, x - a) * 180 / Math.PI;
      return html`<path key=${i} d="M-.08 -.1 L.055 0 L-.08 .1"
        transform=${'translate(' + (a + x) / 2 + ' ' + (b + y) / 2 + ') rotate(' + angle + ')'} />`;
    })}
    ${(path || []).slice(1).map(p => {
      const [x, y] = xy(p);
      return includes(map.ends, p) ? null : html`<circle key=${p.join()} cx=${x} cy=${y} r=".115" />`;
    })}
  </svg>`;
}

function tileLabel(cell, gate) {
  if (gate === 'start') return t('红门');
  if (gate === 'end') return t('目标点');
  if (cell.device === 'crate') return t('障碍箱');
  if (cell.device === 'platform') return t('高台');
  if (cell.device === 'mound') return t('土石结构');
  if (cell.glyph === 'z') return t('加速地带');
  if (cell.glyph === 'm') return t('泥地');
  if (cell.glyph === 'i') return t('源石地板');
  if (cell.glyph === 'w') return t('草丛');
  if (!cell.fly) return t('禁止通行');
  return cell.walk ? t('可通行') : t('仅限飞行');
}

export function CrisisMap({ map, row, lane, lanes, locked, change, boss, deadline }) {
  const gesture = useRef(null);
  const [preview, setPreview] = useState(null);
  const [invalid, setInvalid] = useState(false);
  const [expanded, setExpanded] = useState(false);
  if (!map) return null;
  const editable = !locked && !!lane;
  const draft = preview || { lane, path: row?.path };
  const points = routeLine(map, draft.lane, draft.path);
  const width = map.c1 - map.c0 + 1;
  const height = map.r1 - map.r0 + 1;

  const publish = next => {
    if (!editable || !next) return;
    setInvalid(false);
    change(next.lane.routeIndex, next.path);
  };
  function sample(e, first) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const pos = cellAt(map, e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
    if (!pos || same(g.last, pos)) return;
    g.last = pos;
    if (!first && !g.accepted) return;
    const next = drawPoint(map, lanes, g.draft, pos, first);
    setInvalid(!next);
    if (next) {
      g.accepted = true;
      g.draft = next;
      setPreview(next);
    }
  }
  function start(e) {
    if (!editable || e.button !== 0 || gesture.current || !e.isPrimary) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { id: e.pointerId, draft };
    sample(e, true);
  }
  function finish(e, save) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    if (save) sample(e, false);
    gesture.current = null;
    setPreview(null);
    if (save && g.draft.path && (g.draft.path !== row.path || g.draft.lane !== lane)) publish(g.draft);
  }
  function keyPick(e, pos) {
    if (e.detail || !editable) return;
    const next = drawPoint(map, lanes, draft, pos, true);
    if (next) publish(next);
    else setInvalid(true);
  }
  const hint = !lane ? t('先购买敌人，再点红门或拖动绘制路线。')
    : invalid ? t('无法经过此格，请换一格或撤回。')
      : boss ? t('只绘制随从首段，后续沿用原路线。')
        : t('点红门选择入口，点击或拖动途经格。虚线自动通向目标。');
  return html`<div class=${'cr-map-panel' + (expanded ? ' is-expanded' : '')}
    onKeyDown=${e => { if (e.key === 'Escape') setExpanded(false); }}>
    <div class="cr-row cr-map-tools">
      ${expanded && html`<${Countdown} deadline=${deadline} size="sm" label="" gauge=${false} />`}
      <span class="cr-key"><i></i>${t('红门')}<i></i>${t('目标点')}</span>
      ${lane && html`<b>${lane.fly ? t('空中') : t('地面')}</b>`}
      <button disabled=${!editable || !row?.path} onClick=${() => publish({ lane, path: row.path.length > 1 ? row.path.slice(0, -1) : null })}>${t('撤回一点')}</button>
      <button disabled=${!editable || !row?.path} onClick=${() => publish({ lane, path: null })}>${t('恢复预设')}</button>
      <button aria-expanded=${expanded} onClick=${() => setExpanded(!expanded)}>${expanded ? t('收起地图') : t('放大地图')}</button>
    </div>
    <div class="cr-map" role="group" aria-label=${t('行进路线')} data-custom=${!!draft.path}
      style=${{ '--cols': width, '--rows': height }} onPointerDown=${start} onPointerMove=${e => sample(e, false)}
      onPointerUp=${e => finish(e, true)} onPointerCancel=${e => finish(e, false)} onLostPointerCapture=${e => finish(e, false)}>
      ${map.cells.map(cell => {
        const { pos, glyph } = cell;
        const gate = includes(map.starts, pos) ? 'start' : includes(map.ends, pos) ? 'end' : null;
        const enabled = editable && (lane.fly ? cell.fly : cell.walk) && (gate !== 'end' || lanes.some(l => same(l.target, pos)));
        const title = tileLabel(cell, gate) + ' (' + pos.join(', ') + ')';
        const selected = same(points[0], pos) || same(points.at(-1), pos);
        return html`<button type="button" key=${pos.join()} class="cr-cell" data-pos=${pos.join()} data-gate=${gate}
          data-glyph=${glyph} data-terrain=${cell.walk ? 'road' : cell.fly ? 'high' : 'wall'} data-device=${cell.device}
          style=${{ gridColumn: pos[1] - map.c0 + 1, gridRow: map.r1 - pos[0] + 1 }}
          title=${title} aria-label=${title} aria-pressed=${selected} aria-disabled=${!enabled} tabIndex=${enabled ? 0 : -1}
          onClick=${e => keyPick(e, pos)}>${gate && html`<i />`}</button>`;
      })}
      <${Trail} map=${map} points=${points} path=${draft.path} />
    </div>
    <small role="status" class=${invalid ? 'cr-invalid' : ''}>${hint}</small>
  </div>`;
}
