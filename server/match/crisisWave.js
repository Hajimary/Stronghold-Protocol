// 危机降临. One commander buys one formation per round. Fields use the original map, with
// validated lanes and modifiers, and keep the scripted boss and all personal additions.
import { ERR, GEO, PHASE, gateOf } from '../../shared/constants.js';
import { createCrisisMap, crisisPath } from '../../shared/crisisRoutes.js';
import { PLUGIN_ACTION_UNITS, PLUGIN_SPAWN_ENTRIES, PLUGIN_SPAWN_TOTAL } from '../../shared/plugins/limits.js';
import { rogueBattleEnemies, standalone } from '../rogue/battle.js';
import { projectRows } from './waveRoutes.js';
import { buildUniteWave, classOf, isFlyKey, previewInfo, roundMods } from './waves.js';
import { OK, fail } from './match/common.js';

const MAX_ROWS = PLUGIN_SPAWN_ENTRIES - 4;
const MAX_COUNT = PLUGIN_ACTION_UNITS;
const MAX_UNITS = PLUGIN_SPAWN_TOTAL - 100;
const THEMES = ['1', '3', '4', '5', '6'];
const priceOf = rank => rank === 'NORMAL' ? 1 : rank === 'ELITE' ? 3 : 0;

// [ASSUMED] Equipment augments, independent of the official per-round effects. Each
// level costs one point. The server charges only the delta, so a -1 returns a point.
function scaleFor(base, u) {
  return {
    ...base,
    hpMul: base.hpMul * (1 + u.hp * 0.1),
    atkMul: base.atkMul * (1 + u.atk * 0.05),
    speedMul: base.speedMul * (1 + u.speed * 0.05),
    ...(u.def ? { defMul: 1 + u.def * 0.1 } : {}),
    ...(u.res ? { resAdd: u.res * 5 } : {}),
    ...(u.aspd ? { aspdAdd: (base.aspdAdd || 0) + u.aspd * 5 } : {}),
  };
}

export function startCrisisWave(m) {
  const c = m.crisis;
  if (!c || c.wave?.round === m.round) return;
  const boss = !m.wave;
  const field = m.wave ?? (m.bossWaves.find(g => g.players.length > 1) ?? m.bossWaves[0]).wave;
  const source = originals.get(field)?.source ?? field;
  let normalCount = 0;
  let eliteCount = 0;
  for (const s of source.spawns) {
    if (locked(s)) continue;
    const rank = m.gd.enemy(s.enemyKey)?.rank;
    if (rank === 'NORMAL') normalCount += s.count;
    if (rank === 'ELITE') eliteCount += s.count;
  }
  const base = normalCount * priceOf('NORMAL') + eliteCount * priceOf('ELITE');
  // Only last round's resolved outcomes carry over. Its unspent balance is discarded.
  const previous = c.wave?.round === m.round - 1 ? c.wave : null;
  const lossBonus = previous?.lossAward ?? 0;
  const bountyBonus = previous?.bountyAward ?? 0;
  const bonus = lossBonus + bountyBonus;
  const budget = base + bonus;
  // Even if each manual row buys only one normal enemy, enough rows remain for
  // the server to spend the rest in full batches. Each reserved row frees 49 slots.
  // Even an artificial bonus over the body cap cannot unlock compact elite batches.
  const spendLimit = eliteCount ? budget : Math.min(MAX_UNITS, budget);
  const manualLimit = MAX_ROWS - Math.ceil(Math.max(0, spendLimit - MAX_ROWS) / (MAX_COUNT - 1));
  c.ready = false;
  c.points = (c.points || 0) + 1;
  c.upgrades ??= { hp: 0, atk: 0, def: 0, res: 0, aspd: 0, speed: 0 };
  m.gd.crisisScale = scale => scaleFor(scale, c.upgrades);
  c.wave = {
    source, boss, map: createCrisisMap(m.stage, boss), routes: lanes(source, boss), paths: [],
    round: m.round, base, bonus, budget, spendLimit, manualLimit,
    breakdown: { normalCount, eliteCount, lossBonus, bountyBonus }, lossAward: 0, bountyAward: 0,
    timeLimit: m.gd.combatTimeLimitReal(m.round), spent: 0, rows: [], revision: 0,
  };
  c.wave.enemies = roster(m);
  refresh(m);
}

export function crisisWaveView(m) {
  const c = m.crisis;
  if (!c?.wave) return null;
  const { round, base, bonus, budget, spent, rows, routes, timeLimit, enemies } = c.wave;
  return {
    round, base, bonus, budget, spent, ...c.wave.breakdown, timeLimit, rows, routes, map: c.wave.map,
    spendLimit: c.wave.spendLimit, enemies: [...enemies.values()],
    points: c.points, upgrades: { ...c.upgrades }, theme: c.theme ?? null,
    maxRows: c.wave.manualLimit, maxCount: MAX_COUNT, maxUnits: MAX_UNITS,
    autoRows: c.wave.draft ? rows.length - c.wave.draft.rows.length : 0,
  };
}

export function editCrisisWave(m, op) {
  const c = m.crisis;
  if (!c?.wave || c.ready || m.phase !== PHASE.PREP || op?.round !== m.round || c.wave.round !== m.round) return fail(ERR.WRONG_PHASE);
  if (op.action === 'save') {
    if (!saveRows(c.wave, op.rows)) return fail(ERR.BAD_TARGET);
  } else if (op.action === 'adjust') {
    const { stat, delta } = op;
    if (typeof stat !== 'string' || !Object.hasOwn(c.upgrades, stat)
      || (delta !== 1 && delta !== -1) || c.points < delta || c.upgrades[stat] + delta < 0) return fail(ERR.BAD_TARGET);
    c.upgrades[stat] += delta;
    c.points -= delta;
  } else if (op.action === 'theme') {
    if (m.round < 7 || c.theme || !THEMES.includes(op.theme)) return fail(ERR.BAD_TARGET);
    // An already purchased training troop might share the handbook name with a
    // lower-power variant. Keep the order, quantity and lane, never bill it twice.
    const enemies = roster(m, op.theme);
    const byName = new Map([...enemies.values()].map(e => [e.name, e.enemyKey]));
    const rows = c.wave.rows.map(row => ({ ...row, enemyKey: byName.get(c.wave.enemies.get(row.enemyKey).name) }));
    const draft = { ...c.wave, enemies };
    if (!saveRows(draft, rows)) return fail(ERR.BAD_TARGET);
    c.theme = op.theme;
    c.wave = draft;
  } else return fail(ERR.BAD_TARGET);
  refresh(m);
  return OK;
}

export function finalizeCrisisWave(m) {
  const w = m.crisis?.wave;
  if (!w || w.round !== m.round || w.draft || w.spent === w.spendLimit) return;
  const draft = { rows: w.rows, spent: w.spent, paths: w.paths };
  if (!saveRows(w, w.rows.concat(autoRows(m)), true)) return;
  w.draft = draft;
  refresh(m);
}

// Undo only the automatic suffix. A second Ready regenerates it deterministically.
export function restoreCrisisWave(m) {
  const w = m.crisis?.wave;
  if (!w?.draft || w.round !== m.round) return;
  w.rows = w.draft.rows;
  w.paths = w.draft.paths;
  w.spent = w.draft.spent;
  delete w.draft;
  refresh(m);
}

export function addCrisisLoss(m, loss) {
  if (m.crisis?.wave && loss > 0) m.crisis.wave.lossAward += loss;
}

export function settleCrisisFunds(m, plan, uniteResult) {
  const c = m.crisis;
  if (!c?.wave || c.wave.settled) return;
  c.wave.settled = true;
  c.wave.bountyAward = missedBounties(m, plan, uniteResult);
}

// Charge escorts, never the scripted encounter or parts. The leader's life is held
// in the room pool. roundMods(..., true) deliberately leaves out its HP multiplier.
const locked = s => s.tag === 'boss' || s.tag === 'part';
const originals = new WeakMap();

export function crisisBossHp(m, hp) {
  const level = m.crisis?.upgrades?.hp;
  return level ? Math.round(hp * (1 + level * 0.1)) : hp;
}

function roster(m, theme = m.crisis.theme) {
  const { gd, crisis: c } = m;
  const sellable = rank => rank === 'NORMAL' || (rank === 'ELITE' && c.wave.breakdown.eliteCount > 0);
  const blocked = new Set();
  const byName = new Map();
  for (const [enemyKey, e] of Object.entries(gd.raw.enemies)) {
    if (!e.acTypes?.length || !priceOf(e.rank) || !standalone(gd, enemyKey, e)) continue;
    const name = e.name.trim();
    // Shared names may still be purchased through any unbanned training source.
    // A handbook alias cannot reopen a troop whose every source is banned.
    const types = e.acTypes.filter(t => c.allowedTypes.includes(t));
    if (!types.length) {
      blocked.add(name);
      continue;
    }
    if (!sellable(e.rank)) continue;
    byName.set(name, { enemyKey, name, rank: e.rank, price: priceOf(e.rank), fly: isFlyKey(gd, enemyKey), types, theme: null });
  }
  if (theme) {
    for (const { enemyKey, rank, name, fly, themes } of rogueBattleEnemies(gd)) {
      if (!sellable(rank) || !themes.includes(theme) || (blocked.has(name) && !byName.has(name))) continue;
      // The handbook already selected the lowest power among native and imported versions.
      const types = byName.get(name)?.types ?? [];
      byName.set(name, { enemyKey, name, rank, price: priceOf(rank), fly, types, theme });
    }
  }
  return new Map([...byName.values()].map(e => [e.enemyKey, e]));
}

// A template provides the motion, the first objective and any scripted crossing.
function firstLeg(route) {
  const cut = route.steps?.findIndex(s => s.t === 'disappear') ?? -1;
  if (cut < 0) return { target: route.end, previewPoints: route.checkpoints ?? [] };
  const moves = route.steps.slice(0, cut).filter(s => s.t === 'move').map(s => s.p);
  return { target: moves.at(-1), previewPoints: moves.slice(0, -1) };
}

function lanes(wave, boss) {
  const reserved = new Set(wave.spawns.filter(locked).map(s => s.routeIndex));
  const seen = new Set();
  const routes = [];
  wave.routes.forEach((r, routeIndex) => {
    if (reserved.has(routeIndex) || !['FLY', 'WALK'].includes(r?.motion)) return;
    const key = JSON.stringify(r);
    if (seen.has(key)) return;
    seen.add(key);
    const { start, end } = r;
    routes.push({ routeIndex, fly: r.motion === 'FLY', gate: gateOf(start, boss), side: boss ? (end[1] > 10 ? 'R' : 'L') : null,
      start, end, ...firstLeg(r) });
  });
  return routes;
}

const rowKeys = ['enemyKey', 'count', 'time', 'interval', 'routeIndex'];
function saveRows(w, rows, complete = false) {
  if (!Array.isArray(rows) || rows.length > (complete ? MAX_ROWS : w.manualLimit)) return false;
  let spent = 0;
  let units = 0;
  const copy = [], paths = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
    const drawn = Object.hasOwn(row, 'path');
    if (Object.keys(row).length !== rowKeys.length + Number(drawn)
        || !rowKeys.every(k => Object.hasOwn(row, k))) return false;
    const { enemyKey, count, time, interval, routeIndex } = row;
    const enemy = w.enemies.get(enemyKey);
    const lane = w.routes.find(r => r.routeIndex === routeIndex);
    if (!enemy || !lane || lane.fly !== enemy.fly
      || !Number.isSafeInteger(count) || count < 1 || count > MAX_COUNT
      || !Number.isFinite(time) || time < 0 || !Number.isFinite(interval) || interval < 0
      || interval > w.timeLimit || time + (count - 1) * interval >= w.timeLimit) return false;
    spent += count * enemy.price;
    units += count;
    if (spent > w.spendLimit || units > MAX_UNITS) return false;
    const path = drawn && lane.target && crisisPath(w.map, enemy.fly, row.path, lane.target);
    if (drawn && !path) return false;
    paths.push(path || null);
    copy.push({ enemyKey, count, time, interval, routeIndex,
      ...(drawn ? { path: row.path.map(p => [p[0], p[1]]) } : {}) });
  }
  // Even unusually high bounty totals can be spent in compact elite batches.
  const balance = w.spendLimit - spent;
  const minimum = w.breakdown.eliteCount ? Math.floor(balance / 3) + balance % 3 : balance;
  if ((complete && balance !== 0) || units + minimum > MAX_UNITS) return false;
  // Full replacement: removing a row refunds it. Bad drafts cannot partially debit the wallet.
  w.spent = spent;
  w.rows = copy;
  w.paths = paths;
  return true;
}

function refreshLeader(s, scale) {
  return locked(s) ? { ...s, mods: { ...roundMods(scale, s.tag === 'boss'), slot: s.mods.slot } } : s;
}

// A pair enters the first teleporter on the opposite side from its final objective.
// A solo survivor may use the mirrored half of the same field. Only the first leg is drawn.
function customRoute(template, path) {
  const target = firstLeg(template).target;
  const cells = target[1] === path.at(-1)[1] ? path
    : path.map(([r, c]) => [r, GEO.COLS - 1 - c]);
  const { motion, end, steps } = template;
  const cut = steps?.findIndex(s => s.t === 'disappear') ?? -1;
  const route = { motion, start: cells[0], end, checkpoints: cells.slice(1, -1) };
  if (cut >= 0) {
    const tail = steps.slice(cut);
    route.steps = [...cells.slice(1).map(p => ({ t: 'move', p })), ...tail];
    route.checkpoints.push(target, ...tail.filter(s => s.t === 'move').map(s => s.p));
  }
  return route;
}

function purchases(m, source) {
  const { gd, crisis: { wave: w } } = m;
  const rows = w.boss && source.templateId !== w.source.templateId
    ? projectRows(w.rows, w.routes, lanes(source, true)) : w.rows;
  const scale = gd.enemyScale(m.round);
  const fixed = source.spawns.filter(locked).map(s => refreshLeader(s, scale));
  const speed = gd.combatTimeScale;
  const routes = source.routes.slice();
  const spawns = (rows ?? []).map(({ enemyKey, routeIndex, count, time, interval }, i) => {
    const path = w.paths[i];
    if (path) routeIndex = routes.push(customRoute(routes[routeIndex], path)) - 1;
    return {
      enemyKey, routeIndex, count, time: time * speed, interval: interval * speed,
      mods: { ...roundMods(scale), slot: classOf(gd, enemyKey) },
      preview: { ...previewInfo(gd, enemyKey, routes[routeIndex], false, w.boss),
        faction: w.enemies.get(enemyKey).types[0] ?? null },
    };
  });
  // No template action index: bounties keep their own original window, never re-time a purchase.
  return { ...source, routes, spawns: fixed.concat(spawns), actions: [], pick: null, entries: { ground: null, fly: null } };
}

export function crisisBossWave(m, source, override) {
  // PREP edits must not draw another boss wave or re-pair players. Keep the original
  // template, including when the moderator has an explicit plan for a specific field.
  const w = m.crisis.wave;
  let result = source;
  if (w?.round === m.round) {
    if (override) {
      const scale = m.gd.enemyScale(m.round);
      result = override({ ...source, spawns: source.spawns.map(s => refreshLeader(s, scale)) });
    } else result = purchases(m, source);
  }
  originals.set(result, { source, override });
  return result;
}

function refresh(m) {
  const w = m.crisis.wave;
  w.revision++;
  if (!w.boss) w.normal = purchases(m, w.source);
  else for (const field of m.bossWaves) {
    const orig = originals.get(field.wave);
    field.wave = crisisBossWave(m, orig?.source ?? field.wave, orig?.override);
  }
}

// Spend any balance, including an empty or disconnected draft. Keep the manual
// rows verbatim. [ASSUMED] Mirror host timings and lanes with legal substitutes,
// then fill the remainder in batches. No extra RNG draws or automatic theme pick.
function autoRows(m) {
  const { gd, crisis: { wave: w } } = m;
  const enemies = [...w.enemies.values()];
  const rows = [];
  let funds = w.spendLimit - w.spent;
  const capacity = MAX_UNITS - w.rows.reduce((sum, row) => sum + row.count, 0);
  const add = (e, count, lane, time, interval) => {
    const start = Math.min(time, w.timeLimit / 2);
    rows.push({ enemyKey: e.enemyKey, count, routeIndex: lane.routeIndex, time: start,
      interval: count > 1 ? Math.min(interval, (w.timeLimit - start) / count) : 0 });
    funds -= count * e.price;
  };
  if (funds <= capacity) {
    for (const s of w.source.spawns) {
      if (!funds || w.rows.length + rows.length + Math.ceil(funds / MAX_COUNT) >= MAX_ROWS) break;
      if (locked(s)) continue;
      const rank = gd.enemy(s.enemyKey)?.rank;
      const e = w.enemies.get(s.enemyKey) ?? enemies.find(x => x.rank === rank && x.fly === s.preview.fly)
        ?? enemies.find(x => x.rank === rank);
      if (!e || e.price > funds) continue;
      const lane = w.routes.find(r => r.routeIndex === s.routeIndex && r.fly === e.fly)
        ?? w.routes.find(r => r.fly === e.fly && r.gate === s.preview.gate) ?? w.routes.find(r => r.fly === e.fly);
      const count = Math.min(s.count, Math.floor(funds / e.price));
      if (lane) add(e, count, lane, s.time / gd.combatTimeScale, s.interval / gd.combatTimeScale);
    }
  }
  const batch = (price, units) => {
    const e = enemies.find(x => x.price === price && w.routes.some(r => r.fly === x.fly));
    if (!e) return;
    const lanes = w.routes.filter(r => r.fly === e.fly);
    for (let n = 0; n < units; n += MAX_COUNT) {
      add(e, Math.min(units - n, MAX_COUNT), lanes[rows.length % lanes.length], 0, 1);
    }
  };
  if (funds > capacity && w.breakdown.eliteCount) batch(3, Math.floor(funds / 3));
  if (funds) batch(1, funds);
  return rows;
}

function missedBounties(m, plan, uniteResult) {
  let funds = 0;
  function credit(ps, leak) {
    if (!ps || !leak || leak.counted === false || leak.uniteRuntime) return;
    const id = leak.mods?.bountyId;
    if (!id) {
      if (leak.mods?.bountyCoins > 0) funds += Math.trunc(leak.mods.bountyCoins);
      return;
    }
    const b = ps.bounties.find(x => x.id === id);
    if (!b?.card || b.card.enemyKey !== leak.enemyKey || b.card.payout === 'perfect') return;
    const coin = b.knight && !b.claimed ? b.reward : b.card.coin;
    if (coin > 0) funds += Math.trunc(coin);
  }
  const ran = plan && uniteResult && !uniteResult.synthetic;
  for (const ps of m.alivePlayers()) {
    for (const leak of m.lastResults.get(ps.playerId)?.leaked || []) {
      // A real helper battle takes ownership of the attempted re-entries. Only
      // survivors and unspawned re-entries below can pay the commander.
      if (!ran || !m.gd.enemy(leak.enemyKey)) credit(ps, leak);
    }
  }
  if (ran) {
    for (const result of Object.values(uniteResult.perPlayer || {})) {
      for (const leak of result.leaked || []) credit(m.players.get(leak.sourcePlayerId), leak);
    }
    if (uniteResult.unspawned?.length) {
      // A timeout report omits mods. Recover the original contract from the same
      // deterministic queue, including repeated contracts for one enemy.
      const { spawns } = buildUniteWave(m.gd, plan.leaked, plan.helpers.length, m.wave.timeLimit);
      for (const u of uniteResult.unspawned) {
        const i = spawns.findIndex(s => s.enemyKey === u.enemyKey && s.sourcePlayerId === u.sourcePlayerId && s.time === u.time);
        if (i !== -1) credit(m.players.get(u.sourcePlayerId), spawns.splice(i, 1)[0]);
      }
    }
  }
  return funds;
}
