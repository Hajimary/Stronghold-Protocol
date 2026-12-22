// 危机降临. One commander buys one formation per round. Fields use the original map, with
// validated lanes and modifiers, and keep the scripted boss and all personal additions.
import { ERR, GEO, PHASE, gateOf } from '../../shared/constants.js';
import { createCrisisMap, crisisPath } from '../../shared/crisisRoutes.js';
import { CRISIS_SPAWN_GAP, crisisFreeSlots } from '../../shared/crisisSchedule.js';
import { PLUGIN_ACTION_UNITS, PLUGIN_SPAWN_ENTRIES } from '../../shared/plugins/limits.js';
import { defaultCrisisOffer, isCrisisTroop } from '../crisisPricing.js';
import { rogueBattleEnemies, standalone } from '../rogue/battle.js';
import { projectRows } from './waveRoutes.js';
import { buildUniteWave, classOf, isFlyKey, previewInfo, roundMods } from './waves.js';
import { OK, fail } from './match/common.js';

const MAX_ROWS = PLUGIN_SPAWN_ENTRIES - 4;
const MAX_COUNT = PLUGIN_ACTION_UNITS;
const THEMES = ['1', '3', '4', '5', '6'];
// Whole funds only. Multiply in hundredths so e.g. 100 × 0.29 credits all 29.
const award = (amount, rate = 1) => Math.floor(amount * Math.round(rate * 100) / 100);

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
  const balance = c.balance ?? {};
  const base = balance.budgets?.[m.round] ?? normalCount + eliteCount * 3;
  // Only last round's resolved outcomes carry over. Its unspent balance is discarded.
  const previous = c.wave?.round === m.round - 1 ? c.wave : null;
  const lossBonus = award(previous?.lossAward ?? 0, balance.lossRate);
  const bountyBonus = award(previous?.bountyAward ?? 0, balance.bountyRate);
  const bonus = lossBonus + bountyBonus;
  const budget = base + bonus;
  c.ready = false;
  c.points = (c.points || 0) + 1;
  c.upgrades ??= { hp: 0, atk: 0, def: 0, res: 0, aspd: 0, speed: 0 };
  m.gd.crisisScale = scale => scaleFor(scale, c.upgrades);
  c.wave = {
    source, boss, map: createCrisisMap(m.stage, boss), routes: lanes(source, boss), paths: [],
    round: m.round, base, bonus, budget,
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
    spendLimit: budget, enemies: [...enemies.values()],
    points: c.points, upgrades: { ...c.upgrades }, theme: c.theme ?? null,
    maxRows: MAX_ROWS, maxCount: MAX_COUNT, maxUnits: Math.ceil(timeLimit / CRISIS_SPAWN_GAP),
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
  if (!w || w.round !== m.round || w.draft || w.spent === w.budget) return;
  const draft = { rows: w.rows, spent: w.spent, paths: w.paths };
  const auto = autoRows(m);
  if (!auto.length || !saveRows(w, w.rows.concat(auto))) return;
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
  const sellable = e => isCrisisTroop(e) && (e.rank !== 'ELITE' || c.wave.breakdown.eliteCount > 0);
  const blocked = new Set();
  const byName = new Map();
  for (const [enemyKey, e] of Object.entries(gd.raw.enemies)) {
    if (!e.acTypes?.length || (e.rank !== 'NORMAL' && e.rank !== 'ELITE') || !standalone(gd, enemyKey, e)) continue;
    const name = e.name.trim();
    // Shared names may still be purchased through any unbanned training source.
    // A handbook alias cannot reopen a troop whose every source is banned.
    const types = e.acTypes.filter(t => c.allowedTypes.includes(t));
    if (!types.length) {
      blocked.add(name);
      continue;
    }
    if (!sellable(e)) continue;
    byName.set(name, { enemyKey, name, rank: e.rank, fly: isFlyKey(gd, enemyKey), types, theme: null });
  }
  if (theme) {
    for (const { enemyKey, rank, name, fly, themes } of rogueBattleEnemies(gd)) {
      if (!themes.includes(theme) || (blocked.has(name) && !byName.has(name)) || !sellable(gd.enemy(enemyKey))) continue;
      // The handbook already selected the lowest power among native and imported versions.
      const types = byName.get(name)?.types ?? [];
      byName.set(name, { enemyKey, name, rank, fly, types, theme });
    }
  }
  // Apply one rule per canonical name, after merging the training and theme sources.
  // Choosing a cheaper handbook body cannot reset a stock limit or unlock a banned one.
  const shop = new Map();
  for (const e of byName.values()) {
    const rule = c.balance?.enemies?.[e.name];
    if (rule?.limit === 0 || rule?.unlock > m.round) continue;
    const record = gd.enemy(e.enemyKey);
    const defaults = defaultCrisisOffer(record);
    shop.set(e.enemyKey, { ...e, iconKey: record.iconId ?? e.enemyKey,
      price: rule?.price ?? defaults.price, limit: rule?.limit ?? defaults.limit });
  }
  return shop;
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
function saveRows(w, rows) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return false;
  let spent = 0;
  const bought = new Map();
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
      || !Number.isFinite(interval) || interval > w.timeLimit) return false;
    spent += count * enemy.price;
    const total = (bought.get(enemyKey) ?? 0) + count;
    if (spent > w.budget || (enemy.limit !== null && total > enemy.limit)) return false;
    bought.set(enemyKey, total);
    const path = drawn && lane.target && crisisPath(w.map, enemy.fly, row.path, lane.target);
    if (drawn && !path) return false;
    paths.push(path || null);
    copy.push({ enemyKey, count, time, interval, routeIndex,
      ...(drawn ? { path: row.path.map(p => [p[0], p[1]]) } : {}) });
  }
  if (!crisisFreeSlots(copy, w.timeLimit)) return false;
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

// A configured price need not divide the wallet. Find the highest spend possible
// under both stock and slot limits (e.g. 4+4 beats one at 6 with 8 funds).
// Group equivalent prices before doing bounded change. At most 60 slots × 500 funds.
function bestFill(stock, slots, funds) {
  const supply = new Map();
  for (const [enemy, count] of stock) {
    if (count && enemy.price <= funds) supply.set(enemy.price, (supply.get(enemy.price) ?? 0) + count);
  }
  if (!slots || !supply.size) return [];
  const cap = Math.min(funds, slots * Math.max(...supply.keys()));
  const units = new Uint8Array(cap + 1).fill(slots + 1);
  units[0] = 0;
  const trace = [];
  for (const [price, count] of supply) {
    const used = new Uint8Array(cap + 1);
    let left = Math.min(slots, count, Math.floor(cap / price));
    // Binary groups let each item be considered at most once, scanning downward.
    for (let step = 1; left; step *= 2) {
      const n = Math.min(left, step);
      const cost = n * price;
      left -= n;
      for (let f = cap; f >= cost; f--) {
        if (units[f - cost] + n >= units[f]) continue;
        units[f] = units[f - cost] + n;
        used[f] = used[f - cost] + n;
      }
    }
    trace.push({ price, used });
    if (units[cap] <= slots) break;
  }
  let amount = cap;
  while (units[amount] > slots) amount--;
  const needed = new Map();
  for (const { price, used } of trace.reverse()) {
    needed.set(price, used[amount]);
    amount -= price * used[amount];
  }
  const result = [];
  for (const [enemy, count] of stock) {
    const n = Math.min(count, needed.get(enemy.price) ?? 0);
    for (let i = 0; i < n; i++) result.push({ enemy });
    needed.set(enemy.price, (needed.get(enemy.price) ?? 0) - n);
  }
  return result;
}

// Keep every manual purchase at its chosen time, route and price. Prefer the
// drawn wave, substituting legal units of the same rank when necessary. If a cap
// or price strands funds, compare a fresh composition for the automatic part only.
function autoRows(m) {
  const { gd, crisis: { wave: w } } = m;
  const slots = crisisFreeSlots(w.rows, w.timeLimit);
  if (!slots?.length) return [];
  const funds = w.budget - w.spent;
  const available = [...w.enemies.values()].filter(e => e.price <= funds && w.routes.some(r => r.fly === e.fly));
  const stock = new Map(available.map(e => [e, e.limit ?? slots.length]));
  for (const row of w.rows) {
    const e = w.enemies.get(row.enemyKey);
    if (e.limit !== null && stock.has(e)) stock.set(e, stock.get(e) - row.count);
  }
  const left = new Map(stock);
  let remaining = funds;
  let plan = [];
  for (const source of w.source.spawns) {
    if (!remaining || plan.length === slots.length) break;
    if (locked(source)) continue;
    const rank = gd.enemy(source.enemyKey)?.rank;
    const legal = e => left.get(e) > 0 && e.price <= remaining;
    for (let i = 0; i < source.count && plan.length < slots.length; i++) {
      const exact = w.enemies.get(source.enemyKey);
      const enemy = legal(exact) ? exact : available.find(e => e.rank === rank && e.fly === source.preview.fly && legal(e))
        ?? available.find(e => e.rank === rank && legal(e));
      if (!enemy) break;
      plan.push({ enemy, source, time: (source.time + i * source.interval) / gd.combatTimeScale });
      left.set(enemy, left.get(enemy) - 1);
      remaining -= enemy.price;
    }
  }
  plan.sort((a, b) => a.time - b.time);
  const spend = orders => orders.reduce((n, order) => n + order.enemy.price, 0);
  const fill = bestFill(left, slots.length - plan.length, remaining);
  const alternative = plan.length && spend(fill) < remaining ? bestFill(stock, slots.length, funds) : [];
  plan = spend(alternative) > funds - remaining + spend(fill) ? alternative : plan.concat(fill);

  // Preserve template timings where space permits, always reserving enough
  // later slots. One row per unit already fits the 60-row wire limit.
  const rows = [];
  let cursor = 0;
  for (const [i, { enemy, source, time: wanted }] of plan.entries()) {
    const lanes = w.routes.filter(r => r.fly === enemy.fly);
    const lane = lanes.find(r => r.routeIndex === source?.routeIndex)
      ?? lanes.find(r => r.gate === source?.preview.gate) ?? lanes[i % lanes.length];
    const last = slots.length - (plan.length - i);
    while (cursor < last && slots[cursor] < wanted) cursor++;
    const time = slots[cursor++];
    const prev = rows.at(-1);
    if (prev && prev.enemyKey === enemy.enemyKey && prev.routeIndex === lane.routeIndex && prev.count < MAX_COUNT
      && prev.time + prev.count * CRISIS_SPAWN_GAP === time) prev.count++;
    else rows.push({ enemyKey: enemy.enemyKey, count: 1, routeIndex: lane.routeIndex, time, interval: CRISIS_SPAWN_GAP });
  }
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
