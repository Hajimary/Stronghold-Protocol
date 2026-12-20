// Player-directed four-way walking on the owner's deployment ground. Field coordinates are continuous;
// occupancy, attack range and the tile on which a knocked-out operator falls follow the nearest tile.
import { COLS, MOVE_SCALE } from './constants.js';

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const EPS = 1e-9;

function canEnter(b, u, r, c) {
  return b.grid.inRect(r, c) && b.onOwnBoard(u.player, r, c)
    && b.grid.canStand(r, c) && !b.grid.isObstacle(r, c) && !b.isReservedTile(r, c);
}

// Each node points back to the first route reaching it. The same search drives the highlights and the
// command itself. Order matches the grid's cardinal search, with no smoothing through corners.
function routes(b, u) {
  const start = { r: u.tileR, c: u.tileC, prev: null };
  const queue = [start];
  const seen = new Map([[start.r * COLS + start.c, start]]);
  for (let i = 0; i < queue.length; i++) {
    const prev = queue[i];
    for (const [dr, dc] of DIRS) {
      const r = prev.r + dr, c = prev.c + dc;
      const k = r * COLS + c;
      if (seen.has(k) || !canEnter(b, u, r, c)) continue;
      const node = { r, c, prev };
      seen.set(k, node);
      queue.push(node);
    }
  }
  return seen;
}

export function belloneTargets(b, u) {
  return [...routes(b, u).values()].slice(1).map(({ r, c }) => [r, c]);
}

function routeTo(b, u, r, c) {
  if (!Number.isInteger(r) || !Number.isInteger(c) || !b.grid.inRect(r, c)) return null;
  const end = routes(b, u).get(r * COLS + c);
  if (!end?.prev) return null;
  const path = [];
  for (let node = end; node.prev; node = node.prev) path.push([node.r, node.c]);
  path.reverse();
  // A new order half-way along an edge must turn at a tile centre, never cut a corner.
  if ((u.x !== u.tileC && path[0][0] !== u.tileR) || (u.y !== u.tileR && path[0][1] !== u.tileC)) {
    path.unshift([u.tileR, u.tileC]);
  }
  return path;
}

export function orderBelloneWalk(b, u, r, c) {
  const path = routeTo(b, u, r, c);
  if (!path) return false;
  if (!u.mem.belloneWalk) {
    // One tick listener per controlled unit per battle. Replacing a destination cannot multiply its speed.
    b.on('tick', ({ dt }) => walk(b, u, dt), { owner: u, priority: 100 });
  }
  u.mem.belloneWalk = { path, deploySeq: u.deploySeq };
  return true;
}

function walk(b, u, dt) {
  const state = u.mem.belloneWalk;
  u.moving = false;
  if (!u.alive || !u.deployed || u.deploySeq !== state.deploySeq) {
    state.path = [];
    return;
  }
  // The normal attack loop keeps running. Hold every block until the last enemy is gone, even if a
  // replacement destination has been issued in the meantime. Stuns and binds also suspend the route.
  if (!state.path.length || u.blocking.length || !u.canAct || u.s.flags.noMove) return;
  let distance = u.s.moveSpeed * MOVE_SCALE * dt;
  while (distance > EPS && state.path.length) { // loop-cap: each step consumes a waypoint or the remaining distance
    const [r, c] = state.path[0];
    if ((r !== u.tileR || c !== u.tileC) && !canEnter(b, u, r, c)) {
      // A new device, unit or body may have taken the route. Detour or walk back to this tile's centre.
      const [tr, tc] = state.path.at(-1);
      state.path = routeTo(b, u, tr, tc) ?? [[u.tileR, u.tileC]];
      continue;
    }
    const dx = c - u.x, dy = r - u.y;
    const remaining = Math.abs(dx) + Math.abs(dy);
    const arrives = remaining <= distance + EPS;
    const x = arrives ? c : u.x + Math.sign(dx) * distance;
    const y = arrives ? r : u.y + Math.sign(dy) * distance;
    const row = Math.round(y), col = Math.round(x);
    if ((row !== u.tileR || col !== u.tileC) && !b.relocate(u, row, col)) {
      state.path = [];
      return;
    }
    u.x = x;
    u.y = y;
    if (remaining > EPS) u.moving = true;
    if (!arrives) break;
    distance -= remaining;
    state.path.shift();
  }
}
