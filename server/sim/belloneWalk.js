// Player-directed four-way walking on the owner's deployment ground. A crossing keeps the last
// unshared tile for occupancy and knock-out, but routes and attack range follow the walking unit.
import { COLS, MOVE_SCALE } from './constants.js';

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const EPS = 1e-9;

function access(b, u, r, c) {
  if (!b.grid.inRect(r, c) || !b.onOwnBoard(u.player, r, c)
      || !b.grid.canStand(r, c) || b.grid.isObstacle(r, c)) return null;
  const ally = b.unitAt(r, c);
  if (ally === u || !b.isReservedTile(r, c)) return 'free';
  return ally?.side === 'ally' && ally.deployed && (ally.kind === 'op' || ally.kind === 'token') ? 'through' : null;
}

// Each node points back to the first route reaching it. The same search drives the highlights and the
// command itself. Order matches the grid's cardinal search, with no smoothing through corners.
function routes(b, u) {
  const start = { r: Math.round(u.y), c: Math.round(u.x), prev: null, stop: false };
  const queue = [start];
  const seen = new Map([[start.r * COLS + start.c, start]]);
  for (let i = 0; i < queue.length; i++) {
    const prev = queue[i];
    for (const [dr, dc] of DIRS) {
      const r = prev.r + dr, c = prev.c + dc;
      const k = r * COLS + c;
      if (seen.has(k)) continue;
      const step = access(b, u, r, c);
      if (!step) continue;
      const node = { r, c, prev, stop: step === 'free' };
      seen.set(k, node);
      queue.push(node);
    }
  }
  return seen;
}

export function belloneTargets(b, u) {
  return [...routes(b, u).values()].filter(node => node.stop).map(({ r, c }) => [r, c]);
}

function routeTo(b, u, r, c, recover = false) {
  if (!Number.isInteger(r) || !Number.isInteger(c) || !b.grid.inRect(r, c)) return null;
  const seen = routes(b, u);
  let end = seen.get(r * COLS + c);
  if (!end?.stop) {
    if (!recover) return null;
    // A new occupant or obstacle cut off the destination. Walk back to our own slot if
    // possible, or leave the crossing by the nearest free tile. Never stop on an ally.
    if (!u.mem.belloneWalk.transit) return [[u.tileR, u.tileC]];
    end = seen.get(u.tileR * COLS + u.tileC) ?? [...seen.values()].find(node => node.stop);
    if (!end?.stop) return null;
  }
  const path = [];
  for (let node = end; node.prev; node = node.prev) path.push([node.r, node.c]);
  path.reverse();
  // A new order half-way along an edge must turn at a tile centre, never cut a corner.
  const row = Math.round(u.y), col = Math.round(u.x);
  if ((u.x !== col && path[0][0] !== row) || (u.y !== row && path[0][1] !== col)) {
    path.unshift([row, col]);
  }
  return path;
}

export function orderBelloneWalk(b, u, r, c) {
  const path = routeTo(b, u, r, c);
  if (!path) return false;
  if (!u.mem.belloneWalk) {
    // One tick listener per controlled unit per battle. Replacing a destination cannot multiply its speed.
    b.on('tick', ({ dt }) => walk(b, u, dt), { owner: u, priority: 100 });
    b.on('death', ({ unit }) => {
      if (unit !== u) return;
      u.mem.belloneWalk.path = [];
      u.mem.belloneWalk.transit = null;
      u.moving = false;
    }, { owner: u, priority: 100 });
  }
  u.mem.belloneWalk = { path, deploySeq: u.deploySeq, transit: u.mem.belloneWalk?.transit ?? null };
  return true;
}

function walk(b, u, dt) {
  const state = u.mem.belloneWalk;
  u.moving = false;
  if (!u.alive || !u.deployed || u.deploySeq !== state.deploySeq) {
    state.path = [];
    state.transit = null;
    return;
  }
  // The normal attack loop keeps running. Hold every block until the last enemy is gone, even if a
  // replacement destination has been issued in the meantime. Stuns and binds also suspend the route.
  if (!state.path.length || u.blocking.length || !u.canAct || u.s.flags.noMove) return;
  let distance = u.s.moveSpeed * MOVE_SCALE * dt;
  while (distance > EPS && state.path.length) { // loop-cap: each step consumes a waypoint or the remaining distance
    const [r, c] = state.path[0];
    const fromRow = Math.round(u.y), fromCol = Math.round(u.x);
    const here = r === fromRow && c === fromCol;
    const step = access(b, u, r, c);
    if (!here && (!step || (step === 'through' && state.path.length === 1))) {
      const [tr, tc] = state.path.at(-1);
      const replacement = routeTo(b, u, tr, tc, true);
      if (!replacement) return; // Temporarily surrounded. Retry when an exit opens.
      state.path = replacement;
      continue;
    }
    const dx = c - u.x, dy = r - u.y;
    const remaining = Math.abs(dx) + Math.abs(dy);
    const arrives = remaining <= distance + EPS;
    const x = arrives ? c : u.x + Math.sign(dx) * distance;
    const y = arrives ? r : u.y + Math.sign(dy) * distance;
    const row = Math.round(y), col = Math.round(x);
    if (row !== fromRow || col !== fromCol) {
      if (step === 'through') {
        // Keep both deployment slots intact. Only the range origin follows this intermediate tile.
        state.transit = [row, col];
        b.refreshRange(u);
      } else {
        const prior = state.transit;
        state.transit = null;
        if (!b.relocate(u, row, col)) {
          state.transit = prior;
          return;
        }
      }
    }
    u.x = x;
    u.y = y;
    if (remaining > EPS) u.moving = true;
    if (!arrives) break;
    distance -= remaining;
    state.path.shift();
  }
}
