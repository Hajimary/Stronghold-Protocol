// Crisis orders use field coordinates [row, col], row zero at the bottom. Both the editor and
// the server plan against the stage's initial terrain. Changes to an individual defender's
// devices stay private and are resolved by the normal battle pathfinder at execution time.
import { CRISIS_MAX_POINTS, GEO } from './constants.js';
export { CRISIS_MAX_POINTS };

const OBSTACLES = new Set(['crate', 'platform', 'mound']);
// Boss escorts travel from a central exit to one of the two entrances. Reserved hand tiles
// share the entrances' row. The rest of the teleport sequence belongs to the wave template.
const BOSS_FIELD = { r0: 1, r1: GEO.BOSS_RECT.r1, c0: GEO.FIELD.c0, c1: GEO.COLS - 1 - GEO.FIELD.c0 };

/** The flat cells are in ascending row and column order, including impassable tiles. */
export function createCrisisMap(stage, boss = false) {
  const legend = stage?.tiles ?? stage?.legend;
  if (!legend || !Array.isArray(stage.rows)) return null;
  const { r0, r1, c0, c1 } = boss ? BOSS_FIELD : GEO.FIELD;
  const devices = new Map();
  for (const d of stage.devices || []) {
    if (d.active && d.pos && d.role) devices.set(d.pos.join(','), d.role);
  }
  const starts = [], ends = [], cells = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const pos = [r, c];
      const glyph = stage.rows[r]?.[c];
      const tile = legend[glyph];
      if (!tile) return null;
      const start = tile.tileKey === (boss ? 'tile_telout' : 'tile_start');
      const end = tile.tileKey === (boss ? 'tile_telin' : 'tile_end');
      if (start) starts.push(pos);
      if (end) ends.push(pos);
      const device = devices.get(pos.join(',')) ?? null;
      const usable = !boss || r !== r0 || end;
      const walk = usable && !!tile.groundPassable && !OBSTACLES.has(device);
      const fly = usable && !!tile.flyPassable;
      cells.push({ pos, glyph, walk, fly, device });
    }
  }
  if (!starts.length || !ends.length) return null;
  const map = { r0, r1, c0, c1, starts, ends, cells };
  // A pair can become a solo field after orders are locked. The mirrored first leg must
  // remain legal too, e.g. m05 permits flight at [3, 2] but forbids it at [3, 18].
  if (boss) for (const cell of cells) {
    const [r, c] = cell.pos;
    const mirror = cells[indexOf(map, [r, c0 + c1 - c])];
    cell.walk &&= mirror.walk;
    cell.fly &&= mirror.fly;
  }
  return map;
}

function indexOf(map, pos) {
  if (!Array.isArray(pos) || pos.length !== 2) return -1;
  const [r, c] = pos;
  if (!Number.isInteger(r) || r < map.r0 || r > map.r1 || !Number.isInteger(c) || c < map.c0 || c > map.c1) return -1;
  return (r - map.r0) * (map.c1 - map.c0 + 1) + c - map.c0;
}

// A small four-way grid, including for flyers so a line can never cut across a no-fly corner.
// Fix the neighbour order to make ties identical in the browser and on the server.
function neighbours(map) {
  const width = map.c1 - map.c0 + 1;
  return map.cells.map(({ pos: [r, c] }, i) => {
    const ids = [];
    if (c > map.c0) ids.push(i - 1);
    if (c < map.c1) ids.push(i + 1);
    if (r > map.r0) ids.push(i - width);
    if (r < map.r1) ids.push(i + width);
    return ids;
  });
}

// Prefer a shortest path to each waypoint, but reserve every later click and backtrack
// if an early leg would trap the next one. Limit work on deliberately impossible orders.
function connect(adj, blocked, targets) {
  const route = [targets[0]];
  const distance = new Int16Array(adj.length);
  const queue = new Uint8Array(adj.length);
  let remaining = adj.length * 4;

  // Flood backwards from a reserved destination through unused tiles. A reserved origin
  // is reachable if it neighbours the flood, but may never be crossed by another leg.
  function reachable(from, to, after) {
    distance.fill(-1);
    distance[to] = 0;
    queue[0] = to;
    let found = false, escape = after === undefined;
    for (let head = 0, tail = 1; head < tail; head++) {
      const key = queue[head];
      for (const next of adj[key]) {
        if (next === from) found = true;
        if (next === after) escape = true;
        if (blocked[next] || distance[next] !== -1) continue;
        distance[next] = distance[key] + 1;
        queue[tail++] = next;
      }
    }
    return found && escape;
  }

  function visit(i) {
    if (i === targets.length) return true;
    if (--remaining < 0) return false;
    const here = route[route.length - 1];
    if (!reachable(here, targets[i], targets[i + 1])) return false;
    const options = adj[here].filter(n => distance[n] >= 0).sort((a, b) => distance[a] - distance[b]);
    for (const next of options) {
      const reached = next === targets[i];
      blocked[next] = 1;
      route.push(next);
      if (visit(reached ? i + 1 : i)) return true;
      route.pop();
      if (!reached) blocked[next] = 0;
    }
    return false;
  }
  for (let i = 2; i < targets.length; i++) if (!reachable(targets[i - 1], targets[i])) return null;
  return visit(1) ? route : null;
}

/**
 * Expand clicks or a drag into a contiguous path, including the red gate and final objective.
 * An explicit end constrains the batch to that objective. Without it, accept a clicked end
 * or auto-complete to the nearest reachable one. Invalid, looping and blocked orders fail closed.
 */
export function crisisPath(map, fly, points, end = null) {
  if (!map || typeof fly !== 'boolean' || !Array.isArray(points) || !points.length || points.length > CRISIS_MAX_POINTS) return null;
  const ids = points.map(p => indexOf(map, p));
  const passable = fly ? 'fly' : 'walk';
  if (!map.starts.some(p => indexOf(map, p) === ids[0]) || new Set(ids).size !== ids.length) return null;
  for (const id of ids) if (!map.cells[id]?.[passable]) return null;
  const goals = map.ends.map(p => indexOf(map, p));
  if (ids.slice(0, -1).some(i => goals.includes(i))) return null;
  const chosen = goals.includes(ids.at(-1)) ? ids.pop() : null;
  const fixed = end === null ? chosen : indexOf(map, end);
  if (!ids.length || (fixed !== null && (!goals.includes(fixed) || (chosen !== null && chosen !== fixed)))) return null;
  const adj = neighbours(map);
  let best = null;
  for (const goal of goals) {
    if ((fixed !== null && goal !== fixed) || !map.cells[goal][passable]) continue;
    const blocked = Uint8Array.from(map.cells, cell => cell[passable] ? 0 : 1);
    for (const i of ids) blocked[i] = 1;
    for (const i of goals) blocked[i] = 1;
    const path = connect(adj, blocked, [...ids, goal]);
    if (path && (!best || path.length < best.length)) best = path;
  }
  return best?.map(i => [...map.cells[i].pos]) ?? null;
}
