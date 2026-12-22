// 危机降临: a server-owned, per-match formation and economy. Exercise both halves
// against the actual generated templates, including re-entry and boss re-pairing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { rogueBattleEnemies } from '../../server/rogue/battle.js';
import { buildBossWave, buildNormalWave, buildUniteWave, withBounties } from '../../server/match/waves.js';
import { bossHpFor, bossWaveFor, normalWaveFor, waveModelKey } from '../../server/match/adminWave.js';
import { bossPoolHp } from '../../server/match/finalAssault.js';
import { addCrisisLoss, crisisWaveView, editCrisisWave, finalizeCrisisWave, restoreCrisisWave, settleCrisisFunds, startCrisisWave } from '../../server/match/crisisWave.js';
import { createRng } from '../../server/sim/rng.js';
import { PHASE } from '../../shared/constants.js';
import { crisisFreeSlots } from '../../shared/crisisSchedule.js';
import { validateC2S } from '../../shared/protocol.js';
import { makeBattle } from '../helpers/battleHarness.js';
import { makeMatch } from './harness.js';

function fixture(version = 'act3autochess@V3_1_1', stageId = 'act3autochess_m02') {
  const gd = new GameData(getVersionData(version), 'mode_multi_abyss');
  const rounds = Object.fromEntries(Object.entries(gd.mode.rounds).map(([key, cfg]) => [key, { ...cfg, combatTimeLimit: 120 }]));
  gd.mode = { ...gd.mode, rounds };
  const factions = ['FLY', 'ELEMENT', 'TIMES', 'DOT'];
  const players = new Map(['p0', 'p1', 'p2'].map(playerId => [playerId, { playerId, bounties: [] }]));
  return { gd, stageId, stage: gd.stage(stageId), rng: createRng(5), factions, players, alivePlayers: () => [...players.values()], lastResults: new Map(),
    crisis: { allowedTypes: factions }, phase: PHASE.PREP };
}

function next(m, round) {
  m.round = round;
  m.wave = buildNormalWave(m.gd, m.rng, m.factions, round);
  startCrisisWave(m);
  return crisisWaveView(m);
}

const edit = (m, op) => editCrisisWave(m, { round: m.round, ...op });
const save = (m, ...rows) => edit(m, { action: 'save', rows });
const adjust = (m, stat, delta) => edit(m, { action: 'adjust', stat, delta });
function rowFor(v, e, count = 1) {
  const { routeIndex } = v.routes.find(r => r.fly === e.fly);
  return { enemyKey: e.enemyKey, count, routeIndex, time: 0.5, interval: 2 };
}
function assertPaced(rows) {
  const times = rows.flatMap(r => Array.from({ length: r.count }, (_, i) => r.time + i * r.interval)).sort((a, b) => a - b);
  assert.ok(times.length <= 60);
  assert.ok(times.every((time, i) => time >= 0 && time < 120 && (!i || time - times[i - 1] >= 2 - 1e-10)));
}
function assertReceipt({ enemies, rows, spent, budget }) {
  const totals = new Map();
  let cost = 0;
  for (const { enemyKey, count } of rows) {
    const entry = enemies.find(e => e.enemyKey === enemyKey);
    assert.ok(entry, enemyKey);
    const total = (totals.get(entry.name) ?? 0) + count;
    assert.ok(entry.limit === null || total <= entry.limit, entry.name);
    totals.set(entry.name, total);
    cost += count * entry.price;
  }
  assert.equal(spent, cost);
  assert.ok(cost <= budget);
}
function budget(gd, wave) {
  let sum = 0;
  for (const s of wave.spawns) if (!s.tag) sum += s.count * (gd.enemy(s.enemyKey).rank === 'ELITE' ? 3 : 1);
  return sum;
}

// Replay a purchased batch through the battle's real route lookup and checkpoint compiler.
function simulateOrder(m, wave, spawn) {
  const { enemyKey, routeIndex, mods } = spawn;
  const h = makeBattle({
    kind: m.round === 14 ? 'boss' : 'normal', stage: m.stage, routes: wave.routes, content: 'none',
    defs: { enemies: { [enemyKey]: m.gd.enemy(enemyKey) } }, enemies: [{ key: enemyKey, routeIndex, mods }],
  });
  h.step();
  const actor = h.enemy(enemyKey);
  assert.ok(actor);
  return { h, actor };
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ': stationary theme units never enter the shop, saved orders or automatic fill', () => {
    const excluded = new Set();
    for (const theme of ['4', '5', '6']) {
      const m = fixture(version);
      const fixed = rogueBattleEnemies(m.gd).filter(e => !e.leader && e.themes.includes(theme)
        && m.gd.enemy(e.enemyKey).stats.moveSpeed === 0);
      // Even a saved price and positive stock from an earlier release must not bring these back.
      m.crisis.balance = { enemies: Object.fromEntries(fixed.map(e => [e.name, { price: 1, limit: 60, unlock: 1 }])) };
      next(m, 6);
      next(m, 7);
      assert.ok(edit(m, { action: 'theme', theme }).ok);
      assert.ok(crisisWaveView(m).enemies.every(e => m.gd.enemy(e.enemyKey).stats.moveSpeed > 0));
      const v = next(m, 8);
      assert.ok(v.eliteCount > 0);
      if (theme === '5') assert.ok(v.enemies.some(e => e.name === '风遁宗师')); // 0.2 is still mobile.
      for (const e of fixed) {
        excluded.add(e.name);
        assert.ok(!v.enemies.some(other => other.name === e.name));
        assert.ok(save(m, rowFor(v, e)).error, e.name);
      }
      assert.equal(crisisWaveView(m).spent, 0);
      finalizeCrisisWave(m);
      const filled = crisisWaveView(m);
      assert.ok(filled.rows.length > 0);
      assert.ok(filled.rows.every(row => m.gd.enemy(row.enemyKey).stats.moveSpeed > 0));
      assertReceipt(filled);
    }
    assert.deepEqual(excluded, new Set(['未装配刀片', '防护背心', '冲击式施术单元', '圣徒像', '圣徒祈祷像', '注亡拟嗣', '饮泣之刺']));
  });

  test(version + ': R1–14 draw one budget, auto-fill only open groups, and preserve the boss', t => {
    const h = makeMatch({ data: getVersionData(version), modeId: 'mode_multi_abyss', difficulty: 'ABYSS',
      humans: 4, crisis: { playerId: 'attack', name: 'Attack' }, fake: true }).start();
    const { m } = h;
    t.after(() => m.dispose());
    for (let r = 1; r <= 14; r++) {
      h.toPrep(r);
      const v = crisisWaveView(m);
      assert.equal(v.timeLimit, 120);
      assert.equal(v.base, budget(m.gd, m.crisis.wave.source));
      assert.equal(v.base, v.normalCount + v.eliteCount * 3);
      assert.equal(v.enemies.some(e => e.rank === 'ELITE'), v.eliteCount > 0);
      assert.equal(v.points, r);
      assert.equal(v.spent, 0);
      assert.ok(v.enemies.every(e => e.types.length && e.types.every(type => m.crisis.allowedTypes.includes(type))));
      startCrisisWave(m); // re-entry must not earn another round point
      finalizeCrisisWave(m);
      const filled = crisisWaveView(m);
      const { spent, rows, points } = filled;
      assert.equal(points, r);
      assert.ok(rows.length > 0);
      assert.equal(spent, v.base);
      assertPaced(rows);
      assertReceipt(filled);
      if (r < 14) {
        const wave = normalWaveFor(m, m.order[0]);
        assert.equal(wave, normalWaveFor(m, m.order[2]));
        assert.equal(wave.spawns.length, rows.length);
      } else {
        for (const field of m.bossWaves) {
          assert.equal(field.wave.spawns.filter(s => s.tag === 'boss').length, 1);
          assert.equal(field.wave.spawns.filter(s => !s.tag).length, rows.length);
        }
      }
    }
    assert.deepEqual(h.logs.error, []);
  });
}

test('the commander buys legal routes in real seconds. Invalid replacement is atomic and clearing refunds', () => {
  const m = fixture();
  const v = next(m, 12);
  const normal = v.enemies.find(e => !e.fly && e.rank === 'NORMAL' && e.limit === null);
  const elite = v.enemies.find(e => e.fly && e.rank === 'ELITE');
  const row = rowFor(v, normal, 2);
  const fly = { ...rowFor(v, elite), time: 4.5 };
  const original = structuredClone(m.wave);
  const before = waveModelKey(m);
  assert.ok(save(m, row, fly).ok);
  assert.notEqual(waveModelKey(m), before);
  const cost = 2 * normal.price + elite.price;
  assert.equal(crisisWaveView(m).spent, cost);
  const wave = normalWaveFor(m);
  assert.equal(wave.spawns[0].time, row.time * m.gd.combatTimeScale);
  assert.equal(wave.spawns[0].interval, row.interval * m.gd.combatTimeScale);
  assert.equal(wave.spawns[0].routeIndex, row.routeIndex);
  assert.equal(wave.spawns[0].preview.faction, normal.types[0]);
  assert.deepEqual(m.wave, original);
  const withAdd = withBounties(m.gd, m.round, wave, [{ id: 'b', card: { enemyKey: row.enemyKey, count: 1, coin: 2 } }], 'p0');
  assert.deepEqual(withAdd.slice(0, 2), wave.spawns);
  assert.equal(withAdd[2].tag, 'bounty');
  for (const bad of [
    { count: 0 }, { count: 1.1 }, { count: 51 }, { enemyKey: 'enemy_forbidden' }, { routeIndex: fly.routeIndex },
    { routeIndex: 999 }, { time: -1 }, { time: 118 }, { interval: NaN }, { mods: { hpMul: 999 } },
  ]) assert.ok(save(m, fly, { ...row, ...bad }).error);
  assert.ok(save(m, ...Array(60).fill({ ...fly, count: 5 })).error);
  assert.ok(edit(m, { action: 'save', round: 11, rows: [] }).error);
  assert.deepEqual(crisisWaveView(m).rows, [row, fly]);
  assert.equal(crisisWaveView(m).spent, cost);
  assert.ok(save(m).ok);
  assert.equal(crisisWaveView(m).spent, 0);
  m.crisis.ready = true;
  assert.ok(save(m, row).error);
});

test('a red gate and waypoints override the template per order, including the actual battle and preview', () => {
  const m = fixture();
  const v = next(m, 1);
  const source = structuredClone(m.wave);
  assert.deepEqual(v.map.starts, [[9, 10], [12, 10]]);
  assert.deepEqual(v.map.ends, [[9, 2]]);
  for (const lane of v.routes) {
    assert.deepEqual(lane.start, [9, 10]); // The original wave only uses the lower gate.
    assert.deepEqual(lane.target, [9, 2]);
    assert.deepEqual(lane.previewPoints, source.routes[lane.routeIndex].checkpoints);
  }
  const walk = rowFor(v, v.enemies.find(e => !e.fly && e.price === 1));
  const upper = { ...walk, time: 4.5, path: [[12, 10], [12, 3]] };
  const fly = { ...rowFor(v, v.enemies.find(e => e.fly && e.price === 1)), time: 2.5, path: [[9, 10], [9, 7], [9, 2]] };
  assert.ok(save(m, upper, fly, walk).ok);
  const wave = normalWaveFor(m);
  assert.deepEqual(m.wave, source);
  assert.equal(wave.spawns[0].preview.gate, 'upper');
  assert.equal(wave.spawns[2].preview.gate, 'lower');
  assert.deepEqual(wave.routes[wave.spawns[2].routeIndex], source.routes[walk.routeIndex]);
  for (const [i, { path }] of [upper, fly].entries()) {
    const spawn = wave.spawns[i];
    assert.deepEqual(spawn.preview.start, path[0]);
    const { h, actor } = simulateOrder(m, wave, spawn);
    assert.deepEqual([actor.spawnY, actor.spawnX], path[0]);
    assert.deepEqual(actor.route.legs.at(-1), { t: 'move', r: 9, c: 2, final: true });
    const [r, c] = path[1];
    assert.ok(h.runUntil(() => Math.abs(actor.x - c) < 0.2 && Math.abs(actor.y - r) < 0.2, 30));
    h.runToEnd(60);
    assert.equal(h.hooksOf('enemyLeak').length, 1);
    assert.deepEqual([actor.y, actor.x], [9, 2]);
  }
  finalizeCrisisWave(m);
  restoreCrisisWave(m);
  assert.deepEqual(crisisWaveView(m).rows, [upper, fly, walk]);
});

test('invalid waypoints cannot replace a valid formation or change its budget', () => {
  const m = fixture(undefined, 'act3autochess_m05');
  const v = next(m, 1);
  const row = { ...rowFor(v, v.enemies.find(e => !e.fly && e.price === 1)), path: [[9, 10]] };
  const wire = order => validateC2S({ t: 'g.crisis', op: { action: 'save', round: 1, matchId: 'test', rows: [order] } });
  assert.equal(wire(row), null);
  assert.ok(save(m, row).ok);
  const key = waveModelKey(m);
  const malformed = [{ path: [] }, { path: null }, { path: [[9.5, 10]] }, { path: Array(49).fill([9, 10]) },
    { path: [[9, 10, 1]] }, { steps: [{ t: 'appear', p: [9, 2] }] }];
  for (const patch of malformed) assert.ok(wire({ ...row, ...patch }));
  for (const patch of [
    ...malformed,
    { path: [[9, 9]] }, { path: [[9, 18]] }, { path: [[9, 10], [10, 4]] },
    { path: [[9, 10], [12, 10]] }, // Dead end. Returning from this gate would repeat a tile.
    { path: [[9, 10], [9, 9], [9, 9]] }, { path: [[9, 10], [9, 2], [9, 3]] },
    { routeIndex: v.routes.find(r => r.fly).routeIndex },
  ]) assert.ok(save(m, row, { ...row, time: 2.5, ...patch }).error, JSON.stringify(patch));
  assert.equal(waveModelKey(m), key);
  assert.equal(crisisWaveView(m).spent, 1);
  assert.deepEqual(crisisWaveView(m).rows, [row]);
});

test('a stationary training unit in the source wave still funds a mobile substitute', () => {
  // The original first spawn has no training types. Make it eligible in both runs except for speed.
  for (const moveSpeed of [0.2, 0]) {
    const m = fixture();
    m.round = 1;
    m.wave = buildNormalWave(m.gd, m.rng, m.factions, m.round);
    const { enemyKey } = m.wave.spawns[0];
    const e = m.gd.enemy(enemyKey);
    const troop = { ...e, acTypes: ['DOT'], stats: { ...e.stats, moveSpeed } };
    m.gd.raw = { ...m.gd.raw, enemies: { ...m.gd.raw.enemies, [enemyKey]: troop } };
    startCrisisWave(m);
    const v = crisisWaveView(m);
    assert.equal(v.enemies.some(offer => offer.enemyKey === enemyKey), moveSpeed > 0);
    assert.equal(v.base, budget(m.gd, m.wave));
    finalizeCrisisWave(m);
    const filled = crisisWaveView(m);
    assert.equal(filled.spent, v.base);
    assert.ok(filled.rows.every(row => m.gd.enemy(row.enemyKey).stats.moveSpeed > 0));
  }
});

test('zero elite conversions lock both training and theme elites even with LP and bounty funds', () => {
  const m = fixture();
  // With this seed the real R12 converts elites and R13 converts ordinary units only.
  for (let r = 1; r <= 12; r++) {
    next(m, r);
    if (r === 7) assert.ok(edit(m, { action: 'theme', theme: '6' }).ok);
  }
  const open = crisisWaveView(m);
  assert.ok(open.eliteCount > 0);
  const native = open.enemies.find(e => e.rank === 'ELITE' && !e.theme);
  const imported = open.enemies.find(e => e.rank === 'ELITE' && e.enemyKey.startsWith('enemy_is_'));
  assert.ok(save(m, rowFor(open, native), { ...rowFor(open, imported), time: 2.5 }).ok);
  addCrisisLoss(m, 9);
  m.lastResults.set('p0', { leaked: [{ enemyKey: native.enemyKey, mods: { bountyCoins: 6 } }] });
  settleCrisisFunds(m, null, null);
  const locked = next(m, 13);
  assert.equal(locked.eliteCount, 0);
  assert.equal(locked.budget, locked.normalCount + 15);
  assert.equal(locked.theme, '6');
  assert.ok(locked.enemies.every(e => e.rank === 'NORMAL' && e.price >= 1 && e.price <= 6));
  assert.ok(locked.enemies.some(e => e.price >= 4)); // Price alone does not identify an elite.
  for (const e of [native, imported]) assert.ok(save(m, rowFor(locked, e)).error);
  const normal = locked.enemies.find(e => e.enemyKey.startsWith('enemy_is_'));
  assert.ok(save(m, rowFor(locked, normal)).ok);
  finalizeCrisisWave(m);
  assert.equal(crisisWaveView(m).spent, locked.budget);
  assert.ok(normalWaveFor(m).spawns.every(s => m.gd.enemy(s.enemyKey).rank === 'NORMAL'));
});

test('all five optional themes open once from R7, without leaders or records from other themes', () => {
  for (const theme of ['1', '3', '4', '5', '6']) {
    const m = fixture();
    next(m, 6);
    assert.ok(edit(m, { action: 'theme', theme }).error);
    const v = next(m, 7);
    assert.ok(edit(m, { action: 'theme', theme: '2' }).error);
    assert.ok(edit(m, { action: 'theme', theme }).ok);
    assert.ok(edit(m, { action: 'theme', theme: '1' }).error);
    const { enemies } = crisisWaveView(m);
    assert.ok(enemies.length > v.enemies.length);
    assert.equal(new Set(enemies.map(e => e.enemyKey)).size, enemies.length);
    assert.equal(new Set(enemies.map(e => e.name)).size, enemies.length);
    if (theme === '6') {
      assert.equal(enemies.filter(e => e.name === '空值体').length, 1);
      assert.ok(!enemies.some(e => e.name.startsWith('空植体')));
      const duck = enemies.find(e => e.name === '空值体（鸭）');
      assert.equal(m.gd.enemy(duck.enemyKey).name, duck.name);
      assert.ok(save(m, { ...rowFor(v, duck), enemyKey: 'enemy_is_2133_shdopl_b_5a76a431b1' }).error);
    }
    const excluded = new Set(Object.values(m.gd.raw.enemies)
      .filter(e => e.acTypes?.length && e.acTypes.every(type => !m.crisis.allowedTypes.includes(type))).map(e => e.name.trim()));
    assert.ok(enemies.every(e => !excluded.has(e.name)));
    const shared = Object.values(m.gd.raw.enemies).filter(e => e.acTypes?.includes('DOT') && e.acTypes.includes('REBORN'));
    assert.ok(shared.length);
    for (const e of shared) assert.deepEqual(enemies.find(x => x.name === e.name)?.types, ['DOT']);
    assert.ok(enemies.every(e => ['ELITE', 'NORMAL'].includes(e.rank) && (e.types.length || e.theme === theme)));
    const extra = enemies.find(e => e.enemyKey.startsWith('enemy_is_'));
    assert.ok(extra && m.gd.enemy(extra.enemyKey));
    const row = rowFor(v, extra);
    assert.ok(save(m, row).ok);
    assert.equal(normalWaveFor(m).spawns[0].enemyKey, row.enemyKey);
    const later = next(m, 8);
    assert.equal(later.theme, theme);
    assert.equal(later.rows.length, 0);
    assert.equal(v.eliteCount, 0);
    assert.ok(later.eliteCount > 0);
    assert.deepEqual(later.enemies.filter(e => e.rank === 'NORMAL'), enemies);
    for (const offer of later.enemies) {
      const base = offer.price - (offer.rank === 'ELITE' ? 3 : 0);
      assert.ok(Number.isInteger(base) && base >= 1 && base <= 6, offer.name);
      assert.ok([null, 1, 2].includes(offer.limit), offer.name);
    }
    const elite = later.enemies.find(e => e.rank === 'ELITE' && e.theme === theme);
    assert.ok(save(m, rowFor(later, elite)).ok);
  }
});

test('upgrades stack on the abyss table, can be reclaimed and persist only within this match', () => {
  const m = fixture();
  next(m, 1);
  assert.ok(adjust(m, 'hp', -1).error);
  assert.ok(adjust(m, 'hp', 1).ok);
  assert.ok(adjust(m, 'hp', 1).error);
  assert.ok(adjust(m, 'hp', -1).ok);
  assert.ok(adjust(m, 'constructor', 1).error);
  assert.ok(adjust(m, 'hp', 2).error);
  for (let r = 2; r <= 6; r++) next(m, r);
  const v = crisisWaveView(m);
  const e = v.enemies.find(x => !x.fly && x.rank === 'NORMAL');
  assert.ok(save(m, rowFor(v, e)).ok);
  for (const stat of ['hp', 'atk', 'def', 'res', 'aspd', 'speed']) assert.ok(adjust(m, stat, 1).ok);
  const { mods } = normalWaveFor(m).spawns[0];
  const base = m.gd.baseEnemyScale(6);
  assert.equal(mods.hpMul, base.hpMul * 1.1);
  assert.equal(mods.atkMul, base.atkMul * 1.05);
  assert.equal(mods.defMul, 1.1);
  assert.equal(mods.resAdd, 5);
  assert.equal(mods.aspdAdd, (base.aspdAdd || 0) + 5);
  assert.equal(mods.speedMul, base.speedMul * 1.05);
  const h = makeBattle({ defs: { enemies: { [e.enemyKey]: m.gd.enemy(e.enemyKey) } }, content: 'none' });
  const enemy = h.spawn(e.enemyKey, { mods });
  assert.equal(enemy.base.res, m.gd.enemy(e.enemyKey).stats.res + 5);
  assert.equal(next(m, 7).points, 1);
  assert.equal(m.gd.enemyScale(7).resAdd, 5);
  assert.deepEqual(fixture().gd.enemyScale(6), base);
});

test('a shared boss pool scales exactly once and departures re-project escort lanes', () => {
  const m = fixture();
  next(m, 13);
  m.wave = null;
  m.round = 14;
  const bossId = 'boss_1';
  const build = solo => bossWaveFor(m, [], buildBossWave(m.gd, m.rng, m.factions, 14, { solo, bossId }));
  m.bossWaves = [{ players: ['p0'], wave: build(true) }, { players: ['p1', 'p2'], wave: build(false) }];
  startCrisisWave(m);
  const v = crisisWaveView(m);
  const e = v.enemies.find(x => !x.fly && x.price === 1);
  const row = { ...rowFor(v, e), routeIndex: v.routes.find(r => !r.fly && r.side === 'R').routeIndex };
  assert.ok(save(m, row).ok);
  const rngState = m.rng.state();
  assert.ok(adjust(m, 'hp', 1).ok);
  assert.ok(adjust(m, 'atk', 1).ok);
  assert.equal(m.rng.state(), rngState);
  assert.equal(bossHpFor(m, bossId, 3), Math.round(bossPoolHp(m.gd, bossId, 3) * 1.1));
  for (const wave of [...m.bossWaves.map(x => x.wave), build(true)]) {
    const leader = wave.spawns.find(s => s.tag === 'boss');
    const escort = wave.spawns.find(s => !s.tag);
    assert.equal(leader.mods.hpMul, undefined);
    assert.equal(leader.mods.atkMul, m.gd.enemyScale(14).atkMul);
    assert.equal(escort.mods.hpMul, m.gd.enemyScale(14).hpMul);
    assert.equal(escort.enemyKey, e.enemyKey);
    assert.notEqual(escort.routeIndex, leader.routeIndex);
    assert.equal(wave.routes[escort.routeIndex].motion, 'WALK');
  }
});

test('drawn boss escorts retain scripted teleports and mirror the first leg for a solo survivor', () => {
  const m = fixture();
  m.round = 14;
  const build = solo => bossWaveFor(m, [], buildBossWave(m.gd, m.rng, m.factions, m.round, { solo, bossId: 'boss_1' }));
  const pair = build(false), solo = build(true);
  m.bossWaves = [{ players: ['p0', 'p1'], wave: pair }, { players: ['p2'], wave: solo }];
  startCrisisWave(m);
  const v = crisisWaveView(m);
  assert.deepEqual(v.map.starts, [[2, 10], [5, 10]]);
  assert.deepEqual(v.map.ends, [[1, 3], [1, 17]]);
  const lane = v.routes.find(r => !r.fly && r.side === 'L');
  assert.deepEqual(lane.target, [1, 17]);
  assert.deepEqual(lane.previewPoints, []);
  assert.deepEqual(lane.end, [1, 3]);
  const e = v.enemies.find(e => !e.fly && e.price === 1);
  const row = { ...rowFor(v, e), routeIndex: lane.routeIndex, path: [[5, 10], [5, 17]] };
  assert.ok(save(m, { ...row, path: [[5, 10], lane.end] }).error);
  assert.ok(save(m, { ...row, routeIndex: pair.spawns.find(s => s.tag === 'boss').routeIndex }).error);
  assert.ok(save(m, row).ok);
  for (const wave of [...m.bossWaves.map(field => field.wave), build(true)]) {
    const paired = wave.templateId === pair.templateId;
    const leader = wave.spawns.find(s => s.tag === 'boss');
    assert.deepEqual(wave.routes[leader.routeIndex], (paired ? pair : solo).routes[leader.routeIndex]);
    const escort = wave.spawns.find(s => !s.tag);
    const { h, actor } = simulateOrder(m, wave, escort);
    assert.deepEqual([actor.spawnY, actor.spawnX], [5, 10]);
    const { legs } = actor.route;
    assert.deepEqual(legs.at(-1), { t: 'move', r: 1, c: 3, final: true });
    if (paired) {
      assert.deepEqual(legs.slice(-5, -1), [
        { t: 'move', r: 1, c: 17 }, { t: 'disappear' }, { t: 'wait', time: 3 }, { t: 'appear', r: 5, c: 10 },
      ]);
    } else assert.ok(legs.every(l => l.t === 'move'));
    const turn = paired ? 17 : 3;
    assert.ok(h.runUntil(() => Math.abs(actor.x - turn) < 0.2 && Math.abs(actor.y - 5) < 0.2, 30));
    h.runToEnd(120);
    assert.equal(h.hooksOf('enemyLeak').length, 1);
    assert.deepEqual([actor.y, actor.x], [2, 2]); // The last portal still leads to the original blue gate.
  }
});

test('only final unrescued bounties and actual LP debits are credited once, and cash expires', () => {
  for (const scenario of ['alone', 'synthetic', 'saved', 'escaped', 'timeout']) {
    const m = fixture();
    const v = next(m, 1);
    const ps = m.players.get('p0');
    const { enemyKey } = v.enemies.find(e => e.rank === 'NORMAL');
    const leak = { enemyKey, tag: 'bounty', mods: { bountyId: 'b' }, sourcePlayerId: 'p0' };
    ps.bounties.push({ id: 'b', card: { enemyKey, payout: 'kill', coin: 3 } },
      { id: 'p', card: { enemyKey, payout: 'perfect', coin: 9 } });
    m.lastResults.set('p0', { leaked: [leak, { ...leak, mods: { bountyId: 'p' } }, { ...leak, counted: false }] });
    const plan = { leaked: [leak], helpers: [m.players.get('p1')] };
    const unspawned = buildUniteWave(m.gd, [leak], 1, m.wave.timeLimit).spawns.map(({ time, sourcePlayerId, enemyKey, tag }) =>
      ({ time, sourcePlayerId, enemyKey, tag }));
    const result = {
      synthetic: scenario === 'synthetic',
      perPlayer: { p1: { leaked: [{ ...leak, uniteRuntime: true }, ...(scenario === 'escaped' ? [leak] : [])] } },
      unspawned: scenario === 'timeout' ? unspawned : [],
    };
    if (scenario === 'alone') settleCrisisFunds(m, null, null);
    else settleCrisisFunds(m, plan, result);
    settleCrisisFunds(m, plan, result);
    addCrisisLoss(m, 2);
    addCrisisLoss(m, 1);
    const second = next(m, 2);
    assert.equal(second.bonus, scenario === 'saved' ? 3 : 6, scenario);
    assert.equal(second.budget, second.base + second.bonus);
    assert.equal(next(m, 3).bonus, 0, scenario);
  }
});

test('a commander reconnect restores the draft. Real settlement pays the source bounty and clamps loss to remaining LP', t => {
  const h = makeMatch({
    data: getVersionData('act3autochess@V3_1_1'), modeId: 'mode_multi_abyss', difficulty: 'ABYSS', humans: 4,
    crisis: { playerId: 'attack', name: 'Attack' }, fake: true,
    script: b => b.round !== 1 ? {} : b.kind === 'normal' ? { leaks: { p_0: b.spawns.length } }
      : { survivors: { p_0: b.spawns.filter(s => s.sourcePlayerId === 'p_0').length } },
  }).start();
  const { m } = h;
  t.after(() => m.dispose());
  h.toPrep(1);
  const send = (op, playerId = 'attack') => m.handle(playerId, {
    t: 'g.crisis', op: { matchId: m.crisis.id, round: m.round, ...op },
  });
  const v = crisisWaveView(m);
  const e = v.enemies.find(x => x.rank === 'NORMAL' && !x.fly);
  const row = { ...rowFor(v, e), path: [[12, 10]] };
  const purchase = { action: 'save', rows: [row] };
  assert.ok(send(purchase, 'p_0').error);
  assert.ok(send(purchase).ok);
  assert.ok(send({ action: 'adjust', stat: 'hp', delta: 1 }).ok);
  assert.ok(send({ action: 'ready', ready: true }).ok);
  const completed = crisisWaveView(m);
  assert.equal(completed.spent, completed.budget);
  assert.ok(completed.autoRows > 0);
  assert.deepEqual(completed.rows[0], row);
  assert.ok(send({ action: 'ready', ready: false }).ok);
  m.onDisconnect('attack');
  assert.ok(send({ action: 'save', rows: [] }).error);
  const n = h.allTo('attack', 'm.crisis').length;
  m.onReconnect('attack');
  assert.equal(h.allTo('attack', 'm.crisis').length, n + 1);
  const resumed = h.lastTo('attack', 'm.crisis');
  assert.deepEqual(resumed.rows, [row]);
  assert.equal(resumed.spent, e.price);
  assert.equal(resumed.points, 0);
  assert.equal(resumed.upgrades.hp, 1);
  assert.equal(h.allTo('p_0', 'm.crisis').length, 0);
  const ps = h.ps('p_0');
  ps.bounties.push({ id: 'b', card: { enemyKey: e.enemyKey, payout: 'kill', count: 1, coin: 3 }, roundsLeft: 1 });
  ps.lp = 1;
  h.toPrep(2);
  assert.equal(crisisWaveView(m).bonus, 4); // 1 remaining LP, 3 bounty, no carry
  assert.equal(crisisWaveView(m).lossBonus, 1);
  assert.equal(crisisWaveView(m).bountyBonus, 3);
  assert.ok(send({ ...purchase, round: 1 }).error);
  h.toPrep(3);
  assert.equal(crisisWaveView(m).bonus, 0);
  assert.deepEqual(h.logs.error, []);
});

test('all final encounter layouts support every sold path in solo and pair form, without billing the leader', () => {
  for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
    for (const [bossId] of fixture(version).gd.bossWeights()) {
      const m = fixture(version);
      m.round = 14;
      const build = solo => bossWaveFor(m, [], buildBossWave(m.gd, m.rng, m.factions, m.round, { solo, bossId }));
      const pair = build(false);
      const solo = build(true);
      m.bossWaves = [{ players: ['p0'], wave: solo }, { players: ['p1', 'p2'], wave: pair }];
      startCrisisWave(m);
      const v = crisisWaveView(m);
      assert.equal(v.base, budget(m.gd, pair));
      assert.deepEqual(new Set(v.routes.map(r => r.fly)), new Set([false, true]));
      for (const { routeIndex, fly } of v.routes) {
        const e = v.enemies.find(x => x.fly === fly && x.price === 1);
        assert.ok(save(m, { ...rowFor(v, e), routeIndex }).ok);
        for (const { wave } of m.bossWaves) {
          const s = wave.spawns.find(r => !r.tag);
          assert.ok(s, version + ' ' + bossId);
          assert.equal(wave.routes[s.routeIndex].motion, fly ? 'FLY' : 'WALK');
          assert.ok(!wave.spawns.some(r => r.tag && r.routeIndex === s.routeIndex));
        }
      }
    }
  }
});

test('auto-fill uses only free times up to 60 units. Undo keeps R7 and its orders', () => {
  for (const bonus of [0, 131, 394, 507]) {
    const m = fixture();
    next(m, 6);
    addCrisisLoss(m, bonus);
    next(m, 7);
    assert.ok(edit(m, { action: 'theme', theme: '5' }).ok);
    assert.ok(adjust(m, 'speed', 1).ok);
    const v = crisisWaveView(m);
    const e = v.enemies.find(x => x.price === 1 && x.limit === null && x.enemyKey.startsWith('enemy_is_'));
    const n = Math.min(v.budget - 1, v.maxRows - 1);
    const rows = Array.from({ length: n }, (_, i) => ({ ...rowFor(v, e), time: i * 2 }));
    assert.ok(save(m, ...rows).ok);
    const draft = crisisWaveView(m);
    assert.equal(draft.spent, n);
    assert.ok(save(m, ...rows, ...Array(v.maxRows - n + 1).fill(rows[0])).error);
    finalizeCrisisWave(m);
    const final = crisisWaveView(m);
    // Either just one fund or one time slot remains. Take the highest affordable offer.
    assert.equal(final.maxUnits, 60);
    const affordable = v.enemies.filter(x => x.price <= v.budget - n);
    assert.equal(final.spent, n + Math.max(...affordable.map(x => x.price)));
    assertReceipt(final);
    assert.deepEqual(final.rows.slice(0, n), rows);
    assert.equal(final.autoRows, final.rows.length - n);
    assert.ok(final.rows.length <= 60 && final.autoRows > 0);
    assertPaced(final.rows);
    assert.ok(final.rows.reduce((s, r) => s + r.count, 0) <= final.maxUnits);
    assert.ok(final.rows.every(r => r.time + (r.count - 1) * r.interval < final.timeLimit));
    finalizeCrisisWave(m);
    assert.deepEqual(crisisWaveView(m), final);
    restoreCrisisWave(m);
    assert.deepEqual(crisisWaveView(m), draft);
    finalizeCrisisWave(m);
    assert.deepEqual(crisisWaveView(m), final);
  }
});

test('a single clock protects every gate and enemy type, including auto-fill between off-grid orders', () => {
  const m = fixture();
  // Sufficient for all 60 slots even at the most expensive normal price.
  m.crisis.balance = { budgets: { 1: 360 } };
  const v = next(m, 1);
  const walk = { ...rowFor(v, v.enemies.find(e => !e.fly && e.limit === null), 2), time: 0, interval: 8, path: [[12, 10]] };
  const flyer = v.enemies.find(e => e.fly && e.limit === null);
  const fly = { ...rowFor(v, flyer), time: 4.5, path: [[9, 10]] };
  assert.ok(save(m, { ...walk, interval: 1.99 }).error);
  assert.ok(save(m, fly, walk).ok);
  const before = crisisWaveView(m);
  for (const time of [0, 1.99, 3, 6.5, 7, 8, 9.9]) {
    assert.ok(save(m, walk, { ...fly, time }, fly).error, String(time));
    assert.deepEqual(crisisWaveView(m), before);
  }
  assert.ok(save(m, walk, { ...fly, count: 3, time: 2, interval: 3 }).error); // last flyer at 8
  finalizeCrisisWave(m);
  const final = crisisWaveView(m);
  assert.deepEqual(final.rows.slice(0, 2), [fly, walk]);
  assertPaced(final.rows);
  assert.equal(final.rows.reduce((n, row) => n + row.count, 0), 59);
  assertReceipt(final);
  assert.equal(crisisFreeSlots(final.rows, 120).length, 0);
  restoreCrisisWave(m);
  assert.deepEqual(crisisWaveView(m), before);
  const full = Array.from({ length: 60 }, (_, i) => ({ ...fly, time: i * 2 }));
  assert.ok(save(m, ...full).ok);
  finalizeCrisisWave(m);
  assert.deepEqual(crisisWaveView(m).rows, full);
  assert.equal(crisisWaveView(m).spent, 60 * flyer.price);
  assert.equal(next(m, 2).bonus, 0);
});

test('shop rules charge the server price, limit the whole order, respect unlocks and scale only actual awards', () => {
  const sample = next(fixture(), 1);
  const [first, second, third] = sample.enemies;
  const m = fixture();
  m.crisis.balance = {
    budgets: { 1: 20, 2: 0 }, lossRate: 0.29, bountyRate: 0.5,
    enemies: { [first.name]: { price: 5, limit: 2 }, [second.name]: { unlock: 2 }, [third.name]: { limit: 0 } },
  };
  const v = next(m, 1);
  const e = v.enemies.find(a => a.enemyKey === first.enemyKey);
  assert.equal(e.price, 5);
  assert.equal(e.limit, 2);
  assert.ok(e.iconKey);
  assert.ok(!v.enemies.some(a => a.name === second.name || a.name === third.name));
  assert.equal(v.base, 20);
  for (const locked of [second, third]) assert.ok(save(m, rowFor(v, locked)).error);
  const row = rowFor(v, e);
  assert.ok(save(m, row, { ...row, time: 2.5 }).ok);
  assert.equal(crisisWaveView(m).spent, 10);
  assert.ok(save(m, row, { ...row, count: 2, time: 2.5 }).error);
  assert.ok(save(m, { ...row, price: 1 }).error);
  assert.equal(crisisWaveView(m).spent, 10);
  finalizeCrisisWave(m);
  const final = crisisWaveView(m);
  assert.equal(final.spent, 20);
  assert.equal(final.rows.filter(r => r.enemyKey === e.enemyKey).reduce((n, r) => n + r.count, 0), 2);
  assertPaced(final.rows);
  addCrisisLoss(m, 1);
  addCrisisLoss(m, 99);
  m.lastResults.set('p0', { leaked: [{ enemyKey: e.enemyKey, mods: { bountyCoins: 7 } }] });
  settleCrisisFunds(m, null, null);
  const nextRound = next(m, 2);
  assert.ok(nextRound.enemies.some(a => a.name === second.name));
  assert.equal(nextRound.base, 0);
  assert.equal(nextRound.lossBonus, 29);
  assert.equal(nextRound.bountyBonus, 3);
  assert.equal(nextRound.budget, 32);
  assert.equal(nextRound.enemies.some(a => a.rank === 'ELITE'), false);
  assert.ok(save(m, { ...row, count: 2 }).ok);
});

test('auto-fill finds affordable combinations and leaves unspendable change, even with all units disabled', () => {
  const sample = next(fixture(), 1);
  const [a, b] = sample.enemies;
  for (const [base, limit, expected] of [[8, 2, 8], [9, 2, 8], [10, 2, 10], [14, 1, 10], [100, 0, 0]]) {
    const m = fixture();
    const enemies = Object.fromEntries(sample.enemies.map(e => [e.name, { limit: 0 }]));
    enemies[a.name] = { price: 6, limit: Math.min(1, limit) };
    enemies[b.name] = { price: 4, limit };
    m.crisis.balance = { budgets: { 1: base }, enemies };
    next(m, 1);
    finalizeCrisisWave(m);
    const v = crisisWaveView(m);
    assert.equal(v.spent, expected);
    assert.ok(v.rows.every(r => [a.enemyKey, b.enemyKey].includes(r.enemyKey)));
    assertPaced(v.rows);
    assert.equal(next(m, 2).bonus, 0);
  }
});

function themedShop(balance) {
  const m = fixture();
  m.crisis.balance = balance;
  next(m, 6);
  next(m, 7);
  assert.ok(edit(m, { action: 'theme', theme: '6' }).ok);
  return m;
}

test('default stock is shared by both gates and automatic reinforcements, including R7 theme units', () => {
  const sample = next(themedShop(), 8);
  // Both reach the highest base tier on stats. Only the attacking giant meets the one-unit cap.
  const giant = sample.enemies.find(e => e.name === '泥岩巨像');
  const ingot = sample.enemies.find(e => e.name === '赤金条');
  assert.deepEqual([giant.rank, giant.price, giant.limit], ['ELITE', 9, 1]);
  assert.deepEqual([ingot.rank, ingot.price, ingot.limit], ['NORMAL', 6, null]);
  const cannon = '集团军重型火炮', gunner = '战场深视炮手';
  // Isolate one native and one imported offer. Excess funds must not replenish either stock.
  const disabled = sample.enemies.filter(e => ![cannon, gunner].includes(e.name));
  const m = themedShop({ budgets: { 8: 40 }, enemies: Object.fromEntries(disabled.map(e => [e.name, { limit: 0 }])) });
  const v = next(m, 8);
  const normal = v.enemies.find(e => e.name === cannon);
  const elite = v.enemies.find(e => e.name === gunner);
  assert.deepEqual([normal.rank, normal.price, normal.limit], ['NORMAL', 6, 1]);
  assert.deepEqual([elite.rank, elite.price, elite.limit, elite.theme], ['ELITE', 8, 2, '6']);
  const lower = rowFor(v, elite);
  const upper = { ...lower, routeIndex: v.routes.find(r => !r.fly && r.gate === 'upper').routeIndex, time: 2.5 };
  const heavy = { ...rowFor(v, normal), time: 4.5 };
  assert.notEqual(lower.routeIndex, upper.routeIndex);
  assert.ok(save(m, { ...lower, count: 3 }).error);
  assert.ok(save(m, lower, upper, heavy).ok);
  const full = crisisWaveView(m);
  assert.equal(full.spent, 22);
  assert.ok(save(m, lower, upper, heavy, { ...lower, time: 6.5 }).error);
  assert.ok(save(m, lower, upper, heavy, { ...heavy, time: 6.5 }).error);
  assert.deepEqual(crisisWaveView(m), full);
  assert.ok(save(m, lower).ok);
  finalizeCrisisWave(m);
  const filled = crisisWaveView(m);
  assert.equal(filled.spent, 22);
  assert.deepEqual(filled.rows[0], lower);
  assertPaced(filled.rows);
  assertReceipt(filled);
  restoreCrisisWave(m);
  assert.equal(crisisWaveView(m).spent, 8);
  assert.deepEqual(crisisWaveView(m).rows, [lower]);
});

test('admin prices preserve default caps unless explicitly raised, and discounted elites still need conversions', () => {
  const m = themedShop({
    budgets: { 7: 90, 8: 90 },
    enemies: {
      '集团军重型火炮': { price: 2 },
      '战场深视炮手': { price: 1, limit: 60, unlock: 1 },
      '萨卡兹枯朽吞噬者': { limit: 60 },
    },
  });
  const locked = crisisWaveView(m);
  const cannon = locked.enemies.find(e => e.name === '集团军重型火炮');
  assert.deepEqual([cannon.price, cannon.limit], [2, 1]);
  assert.ok(save(m, rowFor(locked, cannon, 2)).error);
  assert.equal(locked.eliteCount, 0);
  assert.ok(locked.enemies.every(e => e.rank === 'NORMAL'));
  const open = next(m, 8);
  assert.ok(open.eliteCount > 0);
  const gunner = open.enemies.find(e => e.name === '战场深视炮手');
  const devourer = open.enemies.find(e => e.name === '萨卡兹枯朽吞噬者');
  assert.deepEqual([gunner.rank, gunner.price, gunner.limit], ['ELITE', 1, 60]);
  assert.deepEqual([devourer.price, devourer.limit], [8, 60]);
  // Sixty is the entire timeline, split across batches because one batch holds at most fifty.
  const first = { ...rowFor(open, gunner, 50), time: 0 };
  const second = { ...rowFor(open, gunner, 10), time: 100 };
  assert.ok(save(m, first, second).ok);
  assert.equal(crisisWaveView(m).spent, 60);
  assert.ok(save(m, rowFor(open, devourer, 3)).ok);
  assert.equal(crisisWaveView(m).spent, 24);
});

test('a theme uses its actual icon, applies per-name pricing, total limits and the original elite lock', () => {
  const reference = fixture();
  next(reference, 6);
  next(reference, 7);
  assert.ok(edit(reference, { action: 'theme', theme: '6' }).ok);
  const duck = crisisWaveView(reference).enemies.find(e => e.name === '空值体（鸭）');
  for (const unlock of [7, 8]) {
    const m = fixture();
    m.crisis.balance = { budgets: { 7: 100 }, enemies: { [duck.name]: { price: 7, limit: 1, unlock } } };
    next(m, 6);
    next(m, 7);
    assert.ok(edit(m, { action: 'theme', theme: '6' }).ok);
    const v = crisisWaveView(m);
    assert.equal(v.eliteCount, 0);
    assert.ok(v.enemies.every(e => e.rank === 'NORMAL'));
    const entry = v.enemies.find(e => e.name === duck.name);
    const row = rowFor(v, duck);
    if (unlock === 8) {
      assert.ok(!entry);
      assert.ok(save(m, row).error);
    } else {
      assert.equal(entry.iconKey, m.gd.enemy(duck.enemyKey).iconId);
      assert.ok(!entry.iconKey.startsWith('enemy_is_'));
      assert.ok(save(m, row).ok);
      assert.equal(crisisWaveView(m).spent, 7);
      assert.ok(save(m, row, { ...row, time: 2.5 }).error);
    }
    finalizeCrisisWave(m);
    assertPaced(crisisWaveView(m).rows);
    assert.equal(crisisWaveView(m).rows.filter(r => r.enemyKey === duck.enemyKey).length, unlock === 7 ? 1 : 0);
  }
});

test('the last timeline slot precedes the timeout tick, including decimal arithmetic', () => {
  const row = (count, time, interval) => ({ count, time, interval });
  assert.equal(crisisFreeSlots([row(4, 0.3, 39.9)], 120), null);
  assert.equal(crisisFreeSlots([row(1, 119.99, 2)], 120), null);
  assert.ok(crisisFreeSlots([row(1, 119.9, 2)], 120));
  assert.equal(crisisFreeSlots([row(1, 1.99, 2)], 120).length, 58);
  assert.equal(crisisFreeSlots([row(1, 0, 0), row(1, 1.99, 0)], 120), null);
});
