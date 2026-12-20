// The battle owner alone receives the mover and the live legal ground tiles. All coordinates
// here are the displayed stage's, including on shared fields. Never transform them as prep tiles.
import { useEffect, useState, useRef } from '../../../vendor/hooks.module.js';
import { actions } from '../../ui/gameActions.js';
import { insideTile } from '../../ui/gameLogic/camera.js';
import { toast } from '../../ui/toasts.js';
import { t } from '../../../../shared/i18n.js';

const ROUTE = Object.freeze({ group: 'belloneRoute', color: 0xffca57, fill: 0.24, line: 0.85 });
const GOAL = Object.freeze({ group: 'belloneGoal', color: 0xffca57, fill: 0.6, line: 1 });
const MOVE = Object.freeze({ group: 'belloneMove', color: 0x4ed8af, fill: 0.34, line: 0.95 });

export function belloneTiles(field, snap) {
  if (field?.belloneMover == null || !field.battleId || field.prep || field.local || field.live === false
      || snap?.fieldId !== field.fieldId || !Array.isArray(snap?.belloneTiles)
      || !snap.units?.some(u => u[0] === field.belloneMover && u[3] > 0)) return [];
  return snap.belloneTiles;
}

// In both renderers a walking enemy can intercept a tile tap. Aim at the ground under the
// pointer, not the unit's position (a large enemy's hitbox may span several tiles).
export function moveTarget(tiles, event, view) {
  return tiles.find(([r, c]) => {
    if (event.row != null) return r === event.row && c === event.col;
    const poly = view.tileScreen(r, c)?.poly;
    return poly && insideTile(event.clientX, event.clientY, poly);
  });
}

export function useBelloneMove({ enabled, field, view, snapshot, closePanels }) {
  const [selection, select] = useState(null);
  const pending = useRef(null);
  const current = () => enabled && field?.belloneMover != null ? snapshot() : null;
  const snap = current();
  const tiles = belloneTiles(field, snap);
  const path = snap?.fieldId === field?.fieldId && Array.isArray(snap?.bellonePath) ? snap.bellonePath : [];
  const armed = !!tiles.length && selection === field;
  const key = armed ? tiles.join(';') : '';
  useEffect(() => {
    if (!armed) {
      if (selection) select(null);
      return;
    }
    view.highlightTiles(tiles, MOVE);
    return () => view.highlightTiles([], MOVE);
  }, [view, key, selection, field]);

  // While choosing a replacement destination, show only the reachable cells.
  useEffect(() => {
    if (armed || !path.length) return;
    view.highlightTiles(path.slice(0, -1), ROUTE);
    view.highlightTiles(path.slice(-1), GOAL);
    return () => { view.highlightTiles([], ROUTE); view.highlightTiles([], GOAL); };
  }, [view, armed, path.join(';')]);

  if (!tiles.length) return null;
  const cancel = () => select(null);
  const toggle = () => {
    closePanels();
    select(!armed && belloneTiles(field, current()).length ? field : null);
  };
  const tap = e => {
    if (e.button === 2 || e.detail) { cancel(); return false; }
    if (e.unitId === field.belloneMover) {
      // Second tap keeps the normal detail card accessible to touch users.
      toggle();
      return !armed;
    }
    if (!armed) return false;
    const target = moveTarget(belloneTiles(field, current()), e, view);
    if (!target) {
      if (e.unitId != null) { cancel(); return false; }
      toast(t('点击高亮地块移动'), 'warn');
      return true;
    }
    cancel();
    if (pending.current !== field) {
      pending.current = field;
      void actions.belloneMove(field.battleId, target[0], target[1]).finally(() => {
        if (pending.current === field) pending.current = null;
      });
    }
    return true;
  };
  return { armed, moving: !!path.length, cancel, toggle, tap };
}
