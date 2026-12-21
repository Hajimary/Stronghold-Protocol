// A private, one-round plan. The moderator chooses rows, never simulation specs or route coordinates.
// Keep the pending and live plans separate: scheduling R+2 during R+1 must not change an R+1 replay.
import { PHASE, gateOf } from '../../shared/constants.js';
import { PLUGIN_ACTION_UNITS, PLUGIN_SPAWN_ENTRIES, PLUGIN_SPAWN_TOTAL } from '../../shared/plugins/limits.js';
import { createRng, deriveSeed } from '../sim/rng.js';
import { bossPairSalt, bossPoolHp, pairPlayers } from './finalAssault.js';
import { buildNormalWave, buildBossWave, classOf, isFlyKey, previewInfo, roundMods } from './waves.js';
import { OK, fail } from './match/common.js';

const pending = new WeakMap();
const active = new WeakMap();
// The whole room damages one pool. A live boss and its pending hidden successor can coexist.
const bossTotals = new WeakMap();
// [ASSUMED] Leave headroom for both rounds' combined damage under the 1e13 report limit.
const MAX_BOSS_HP = 1e12;
const partKeys = new WeakMap();
const multipliers = ['hpMul', 'atkMul', 'defMul', 'resMul', 'speedMul'];
const rowKeys = ['enemyKey', 'count', 'time', 'interval', 'routeIndex'];
const rowOf = ({ enemyKey, count, time, interval, routeIndex }) => ({ enemyKey, count, time, interval, routeIndex });
const defaults = round => ({ scaleRound: round, hpMul: 1, atkMul: 1, defMul: 1, resMul: 1, speedMul: 1, aspdAdd: 0 });
const within = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const exact = (v, keys) => !!v && typeof v === 'object' && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

// Season tables also list friendly summons and scripted boss attachments as direct
// references (effect exclusions or branch entries). They cannot take an independent lane.
const attached = new Set([
  'enemy_9012_acloon', 'enemy_9024_acsgnt', 'enemy_9025_aclts', 'enemy_9026_acltm', 'enemy_9038_achest',
  'enemy_9016_acstmr', 'enemy_9027_acfnca', 'enemy_9028_acfncb',
]);

function standalone(gd, key, enemy) {
  if (!enemy || enemy.hitArea || enemy.tokenOnly || attached.has(key)) return false;
  if (!partKeys.has(gd)) {
    const keys = new Set();
    for (const wave of Object.values(gd.raw.waves || {})) {
      for (const s of wave.spawns || []) if (s.tag === 'part') keys.add(s.key ?? s.enemyKey);
    }
    partKeys.set(gd, keys);
  }
  return !partKeys.get(gd).has(key);
}

// The editor may add a copy of a small leader. The actual encounter and its lanes stay fixed.
function fixed(gd, s) {
  const enemy = gd.enemy(s.enemyKey);
  return !!s.tag || enemy?.rank === 'BOSS' || !standalone(gd, s.enemyKey, enemy);
}

function catalogue(gd) {
  const enemies = [];
  for (const [enemyKey, e] of Object.entries(gd.raw.enemies || {})) {
    if (!enemyKey || enemyKey.length > 256 || !standalone(gd, enemyKey, e)) continue;
    // inactiveEnemies limits random generation. notCountInTotal controls scoring only.
    enemies.push({ enemyKey, name: typeof e.name === 'string' ? e.name : enemyKey, fly: isFlyKey(gd, enemyKey),
      elite: e.rank === 'ELITE', leader: e.rank === 'BOSS' });
  }
  return enemies;
}

// Some introductory waves only have a straight ground route. Offer that same pair
// of gates to flyers, leaving the original indices and shared template untouched.
function editorRoutes(wave, boss) {
  if (boss || wave.routes.some(r => r.motion === 'FLY')) return wave.routes;
  const direct = wave.routes.find(r => r.motion === 'WALK' && !r.checkpoints?.length && r.start && r.end);
  return direct ? [...wave.routes, { motion: 'FLY', start: direct.start, end: direct.end, checkpoints: [] }] : wave.routes;
}

function lanes(gd, wave, boss) {
  const locked = new Set(wave.spawns.filter(s => fixed(gd, s)).map(s => s.routeIndex));
  // A few official flying escorts follow a scripted WALK path (愧悔魂灵圣杯).
  // Only those enemies can use their exceptional paths, even in a hand-edited wave.
  const scripted = new Map();
  for (const s of wave.spawns) {
    if (isFlyKey(gd, s.enemyKey) !== (wave.routes[s.routeIndex]?.motion === 'FLY')) scripted.set(s.routeIndex, s.enemyKey);
  }
  const routes = [];
  editorRoutes(wave, boss).forEach((route, routeIndex) => {
    if (locked.has(routeIndex) || !['FLY', 'WALK'].includes(route?.motion)) return;
    const onlyEnemy = scripted.get(routeIndex);
    const fly = onlyEnemy ? isFlyKey(gd, onlyEnemy) : route.motion === 'FLY';
    routes.push({ routeIndex, fly, gate: gateOf(route.start, boss), ...(boss ? { side: route.end?.[1] > 10 ? 'R' : 'L' } : {}),
      ...(onlyEnemy ? { onlyEnemy } : {}) });
  });
  return routes.sort((a, b) => Number(!!a.onlyEnemy) - Number(!!b.onlyEnemy));
}

// The same group can switch between a pair and a solo template after another player leaves.
// Resolve both layouts before accepting the save, so a re-pair cannot send a unit down a boss-only path.
function projectRows(rows, source, routes) {
  const mapped = [];
  for (const row of rows) {
    const src = source.find(r => r.routeIndex === row.routeIndex);
    const similar = r => r.fly === src.fly && r.onlyEnemy === src.onlyEnemy && r.gate === src.gate;
    const sameSide = r => similar(r) && r.side === src.side;
    const index = source.filter(sameSide).indexOf(src);
    const choices = routes.filter(sameSide);
    const lane = choices[index] ?? choices[0] ?? routes.find(similar) ?? routes.find(r => r.fly === src.fly && !r.onlyEnemy);
    if (!lane) return null;
    mapped.push({ ...row, routeIndex: lane.routeIndex });
  }
  return mapped;
}

// The most recently saved anchor wins if two previously separate groups are paired together.
function planFor(plans, players) {
  let result;
  for (const [id, plan] of plans || []) if (players.some(p => p.playerId === id)) result = plan;
  return result;
}

function nextField(m, ps) {
  const { gd } = m;
  const round = m.round + 1;
  if (m.disposed || m.ended || m.emergencyFrozen || m.phase === PHASE.RESULT || !ps.alive || ps.left
      || !gd.roundCfg(round) || round > (gd.hiddenRound ?? gd.bossRound)) return null;
  const boss = round === gd.bossRound || round === gd.hiddenRound;
  const hidden = boss && round !== gd.bossRound;
  const players = boss ? pairPlayers(m.alivePlayers(), createRng(deriveSeed(m.seed, bossPairSalt(gd, round))),
    hidden ? null : m.bossPairs).find(g => g.includes(ps)) : [ps];
  if (!players) return null;
  const rng = m.rngWaves.clone();
  const bossId = hidden ? m.hiddenBossId : m.bossId;
  const solo = m.isSolo || players.length === 1;
  const wave = boss ? buildBossWave(gd, rng, m.factions, round, { bossId, solo }) : buildNormalWave(gd, rng, m.factions, round);
  if (!wave.templateId || !wave.routes.length) return null;
  return { players, wave, round, boss, bossId, solo };
}

export function inspectWave(m, ps) {
  const field = nextField(m, ps);
  return field ? fieldView(m, field) : null;
}

function fieldView(m, field) {
  const { gd } = m;
  const { wave, players, round, boss } = field;
  const plan = planFor(pending.get(m), players);
  const hp = bossTotals.get(m)?.get(round) ?? null;
  const curve = Object.keys(gd.mode.rounds).map(Number).filter(r => Number.isSafeInteger(r) && r > 0 && gd.roundCfg(r))
    .map(r => {
      const { hpMul, atkMul, speedMul, aspdAdd = 0 } = gd.enemyScale(r);
      return { round: r, hpMul, atkMul, speedMul, aspdAdd };
    });
  return {
    round, boss, difficulty: gd.difficulty, edited: !!plan || hp !== null, curve, scale: plan ? { ...plan.scale } : defaults(round),
    ...(boss ? { bossHealth: {
      name: gd.boss(field.bossId)?.name || field.bossId,
      defaultHp: bossPoolHp(gd, field.bossId, m.alivePlayers().length),
      hp, maxHp: MAX_BOSS_HP,
    } } : {}),
    rows: plan ? plan.layouts.get(wave.templateId).map(rowOf) : wave.spawns.filter(s => !fixed(gd, s)).map(rowOf),
    routes: lanes(gd, wave, boss), enemies: catalogue(gd),
    timeLimit: boss ? (gd.bossLevelTime(round) || gd.bossOvertimeAfterReal) * gd.combatTimeScale : wave.timeLimit,
    // Leave room in the simulation for the leader, parts, personal bounties, hunt and mid-fight summons.
    maxRows: boss ? PLUGIN_SPAWN_ENTRIES - 4 : PLUGIN_SPAWN_ENTRIES,
    maxTotal: PLUGIN_SPAWN_TOTAL - 100,
  };
}

function validScale(scale, view) {
  return exact(scale, ['scaleRound', ...multipliers, 'aspdAdd']) && view.curve.some(c => c.round === scale.scaleRound)
    && multipliers.every(k => within(scale[k], 0.1, 10)) && within(scale.aspdAdd, -90, 300);
}

function validRows(rows, view) {
  if (!Array.isArray(rows) || rows.length > view.maxRows) return false;
  let total = 0;
  for (const row of rows) {
    if (!exact(row, rowKeys) || !Number.isInteger(row.count) || !within(row.count, 1, PLUGIN_ACTION_UNITS)
        || !within(row.time, 0, view.timeLimit) || !within(row.interval, 0, view.timeLimit)
        || row.time + row.interval * (row.count - 1) >= view.timeLimit) return false;
    const enemy = view.enemies.find(e => e.enemyKey === row.enemyKey);
    if (!enemy || !view.routes.some(r => r.routeIndex === row.routeIndex && r.fly === enemy.fly
        && (!r.onlyEnemy || r.onlyEnemy === row.enemyKey))) return false;
    total += row.count;
  }
  return total <= view.maxTotal;
}

/** An explicit total already includes every field and player. Never apply a headcount factor to it. */
export function bossHpFor(m, bossId, aliveCount, round = m.round) {
  return bossTotals.get(m)?.get(round) ?? bossPoolHp(m.gd, bossId, aliveCount);
}

function editBossHp(m, ps, op) {
  if (op.scope !== 'room' || !exact(op, ['kind', 'scope', 'action', 'hp'])
      || (op.hp !== null && (!Number.isSafeInteger(op.hp) || !within(op.hp, 1, MAX_BOSS_HP)))) return fail('INVALID_EDIT');
  const field = nextField(m, ps);
  if (!field?.boss) return fail('WRONG_PHASE');
  const totals = bossTotals.get(m) || new Map();
  if (op.hp === null) totals.delete(field.round);
  else totals.set(field.round, op.hp);
  if (totals.size) bossTotals.set(m, totals);
  else bossTotals.delete(m);
  return OK;
}

export function editWave(m, ps, op) {
  if (op?.kind === 'wave' && op.action === 'bossHp') return editBossHp(m, ps, op);
  if (op?.kind !== 'wave' || !['room', 'player'].includes(op.scope) || !['reset', 'save'].includes(op.action)) return fail('INVALID_EDIT');
  const save = op.action === 'save';
  const keys = ['kind', 'scope', 'action'];
  if (save) keys.push('rows', ...(Object.hasOwn(op, 'scale') ? ['scale'] : []));
  if (!exact(op, keys)) return fail('INVALID_EDIT');
  const field = nextField(m, ps);
  if (!field) return fail('WRONG_PHASE');
  let plan;
  if (save) {
    const view = fieldView(m, field);
    const scale = Object.hasOwn(op, 'scale') ? op.scale : defaults(field.round);
    if (!validScale(scale, view) || !validRows(op.rows, view)) return fail('INVALID_EDIT');
    const rows = op.rows.map(rowOf);
    const layouts = new Map([[field.wave.templateId, rows]]);
    if (field.boss && !m.isSolo) {
      const alt = buildBossWave(m.gd, m.rngWaves.clone(), m.factions, field.round, { bossId: field.bossId, solo: !field.solo });
      if (alt.templateId !== field.wave.templateId) {
        const projected = projectRows(rows, view.routes, lanes(m.gd, alt, true));
        if (!projected) return fail('INVALID_EDIT');
        layouts.set(alt.templateId, projected);
      }
    }
    plan = { layouts, scale: { ...scale } };
  }
  // All-field saves apply one copy to each field, including those of AI players. A player save follows that
  // seat if a departure changes the pairing. Both projected partners inspect and overwrite the same editor.
  const plans = pending.get(m) || new Map();
  if (op.scope === 'room') {
    plans.clear();
    if (save) for (const p of m.alivePlayers()) plans.set(p.playerId, plan);
  } else {
    for (const p of field.players) plans.delete(p.playerId);
    if (save) plans.set(ps.playerId, plan);
  }
  if (plans.size) pending.set(m, plans);
  else pending.delete(m);
  return OK;
}

/** Consume the pending plan exactly once, including when the test console jumps over its target. */
export function startWaveRound(m, previousRound) {
  const total = bossTotals.get(m)?.get(m.round);
  if (total != null && m.round === previousRound + 1) bossTotals.set(m, new Map([[m.round, total]]));
  else bossTotals.delete(m);
  active.delete(m);
  const plans = pending.get(m);
  if (!plans) return;
  pending.delete(m);
  if (m.round === previousRound + 1) active.set(m, plans);
}

function applyPlan(m, wave, plan) {
  const { gd } = m;
  const rows = plan.layouts.get(wave.templateId);
  const { scale } = plan;
  const boss = !Number.isFinite(wave.timeLimit);
  const routes = rows.some(r => r.routeIndex >= wave.routes.length) ? editorRoutes(wave, boss) : wave.routes;
  const mods = roundMods(gd.enemyScale(scale.scaleRound));
  for (const k of multipliers) if (scale[k] !== 1) mods[k] = (mods[k] ?? 1) * scale[k];
  if (scale.aspdAdd) mods.aspdAdd = (mods.aspdAdd ?? 0) + scale.aspdAdd;
  const original = wave.spawns.filter(s => !fixed(gd, s));
  const edited = rows.map(row => {
    // Keep exact original actions eligible for the standard bounty insertion and retiming. A new action
    // owns its timing and has no template index from which withBounties could restore the old count.
    const index = original.findIndex(s => rowKeys.every(k => row[k] === s[k]));
    if (index !== -1) {
      const [s] = original.splice(index, 1);
      return { ...s, mods: { ...mods, slot: s.mods.slot } };
    }
    const extra = { ...mods, slot: classOf(gd, row.enemyKey) };
    if (gd.enemy(row.enemyKey).rank === 'BOSS') extra.independentLeader = true;
    return { ...row, mods: extra, preview: previewInfo(gd, row.enemyKey, routes[row.routeIndex], false, boss) };
  });
  const spawns = [];
  let i = 0;
  for (const s of wave.spawns) {
    if (fixed(gd, s)) spawns.push(s);
    else if (i < edited.length) spawns.push(edited[i++]);
  }
  spawns.push(...edited.slice(i));
  const retained = new Set(spawns.map(s => s.actionIndex));
  return { ...wave, routes, spawns, actions: wave.actions.filter(a => retained.has(a.index)) };
}

export function normalWaveFor(m, ps) {
  const plan = ps && active.get(m)?.get(ps.playerId);
  if (!plan || !m.wave) return m.wave;
  // Like m.wave, this shared template is read-only. Personal additions are built anew in each field.
  plan.normalWave ??= applyPlan(m, m.wave, plan);
  return plan.normalWave;
}

export function bossWaveFor(m, players, wave) {
  const plan = planFor(active.get(m), players);
  return plan ? applyPlan(m, wave, plan) : wave;
}

export const waveModelKey = (m, ps) => active.has(m) && ps ? '|' + ps.playerId : '';
