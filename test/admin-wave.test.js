// The version host uses the same Match request and response as the main process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { bossPoolHp } from '../server/match/finalAssault.js';
import { buildUniteWave } from '../server/match/waves.js';
import { restartCombat } from '../server/match/adminRestart.js';
import { aiDigest } from '../server/match/aiDigest.js';
import { validHostMessage } from '../server/match/host/ipc.js';
import { createBattleFromSpec } from '../server/sim/spec.js';
import { BELLONE } from '../shared/bellone.js';
import { WOLF_LORD, isHuntTarget } from '../shared/belloneHunt.js';
import { VERSIONS } from '../shared/versions.js';
import { makeMatch } from './match/harness.js';

const versions = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const actor = 'Moderator';
const section = 'wave';
const read = (m, ps) => m.adminMatch(ps.playerId, { actor, section });
const save = (rows, scope = 'player', scale) => ({ kind: 'wave', action: 'save', scope, rows, ...(scale && { scale }) });
const reset = (scope = 'player') => ({ kind: 'wave', action: 'reset', scope });
const write = (m, ps, { phase, round, revision }, op) => m.adminMatch(ps.playerId, { actor, section, phase, round, revision, op });
const shape = ({ enemyKey, count, time, interval, routeIndex }) => ({ enemyKey, count, time, interval, routeIndex });
const scale = { scaleRound: 10, hpMul: 1.5, atkMul: 2, defMul: 3, resMul: 0.5, speedMul: 1.25, aspdAdd: 23 };

function fixture(t, { version = versions[1], round = 1, ...opts } = {}) {
  const audit = [];
  const h = makeMatch({ data: getVersionData(version), seed: 137, humans: 2, instant: false,
    clientCombat: true, clients: false, log: { info: line => audit.push(line) }, ...opts });
  const { m } = h;
  t.after(() => {
    m.dispose();
    h.sched.dispose();
    assert.deepEqual(h.logs.error, []);
  });
  // Start after the strategy draft to isolate the editable wave from personal modifiers.
  for (const ps of m.order) ps.lp = 20;
  m.startRound(round);
  h.toPrep(round);
  return { h, m, audit };
}

function row(view, fly = false) {
  const route = view.wave.routes.find(r => r.fly === fly && !r.onlyEnemy);
  assert.ok(route, fly ? 'missing general flight lane' : 'missing general ground lane');
  const enemyKey = fly ? 'enemy_1005_yokai' : 'enemy_1009_lurker';
  assert.ok(view.wave.enemies.some(e => e.enemyKey === enemyKey && e.fly === fly));
  return { enemyKey, time: fly ? 5 : 0, count: fly ? 2 : 3, interval: 1.5, routeIndex: route.routeIndex };
}

const gun = 'enemy_9017_achunt';

for (const { id: version } of VERSIONS) {
  test(version + ' offers independent leaders and inactive enemies, excluding giants, summons and parts even on direct save', t => {
    const { m } = fixture(t, { version, modeId: 'mode_multi_funny', difficulty: 'FUNNY' });
    const [a] = m.order;
    const view = read(m, a);
    const candidates = new Map(view.wave.enemies.map(e => [e.enemyKey, e]));
    const inactive = 'enemy_1112_emppnt';
    assert.ok(m.gd.inactiveEnemies.has(inactive));
    assert.ok(!view.wave.rows.some(s => s.enemyKey === inactive));
    assert.equal(candidates.get(inactive)?.fly, true);
    for (const key of [gun, WOLF_LORD, 'enemy_1001_bigbo']) assert.equal(candidates.get(key)?.leader, true, key);
    const rejected = Object.entries(m.gd.raw.enemies).filter(([, e]) => e.hitArea).map(([key]) => key);
    assert.ok(rejected.length);
    rejected.push('enemy_1069_icebrk_2', 'enemy_9012_acloon', 'enemy_9014_acstma', 'enemy_9018_actrpa',
      'enemy_9016_acstmr', 'enemy_9023_acdums');
    if (versions.includes(version)) rejected.push('enemy_9024_acsgnt', 'enemy_9025_aclts', 'enemy_9026_acltm',
      'enemy_9027_acfnca', 'enemy_9028_acfncb', 'enemy_9038_achest');
    // Some seasons do not count this enemy on the HUD, but it can still appear independently.
    const balloon = 'enemy_10040_cnvbln';
    assert.equal(candidates.has(balloon), !!m.gd.enemy(balloon));
    for (const enemyKey of rejected) {
      const def = m.gd.enemy(enemyKey);
      assert.ok(def, enemyKey);
      assert.ok(!candidates.has(enemyKey), enemyKey);
      const forged = { ...row(view, def.isFlyEnemy ?? (def.stats.motion === 'FLY')), enemyKey };
      assert.equal(write(m, a, view, save([forged])).error, 'INVALID_EDIT', enemyKey);
    }
    assert.equal(read(m, a).revision, view.revision);
    const rows = [{ ...row(view), enemyKey: gun }, { ...row(view, true), enemyKey: inactive }];
    assert.deepEqual(write(m, a, view, save(rows)).wave.rows, rows);
  });
}

for (const [version, modeId, hasAir] of [
  ['act1autochess@V1_1', 'mode_training_1', true],
  ['act2autochess', 'mode_training_1', false],
  ['act3autochess@V3_1_1', 'mode_training_2', false],
]) {
  test(version + ' training accepts flyers without modifying the template or replacing existing lanes', t => {
    const { h, m } = fixture(t, { version, modeId, mode: 'solo', difficulty: 'TRAINING', humans: 1 });
    const [a] = m.order;
    const template = m.gd.wave(m.gd.roundCfg(2).template);
    const original = structuredClone(template.routes);
    assert.equal(original.some(r => r.motion === 'FLY'), hasAir);
    const view = read(m, a);
    const fly = { ...row(view, true), time: 0, count: 1 };
    assert.equal(write(m, a, view, save([fly])).ok, true);
    m.startRound(2);
    h.toPrep(2);
    assert.equal(m.nextEnemiesFor(a)[0].fly, true);
    m.startCombat();
    const { spec } = m.fields[0];
    assert.deepEqual(template.routes, original);
    assert.deepEqual(spec.routes.slice(0, original.length), original);
    assert.equal(spec.routes[fly.routeIndex].motion, 'FLY');
    if (hasAir) assert.equal(spec.routes.length, original.length);
    const battle = createBattleFromSpec(spec, m.ds);
    battle.step();
    assert.equal(battle.enemies[0].defId, fly.enemyKey);
    assert.equal(battle.enemies[0].isFlying, true);
    assert.deepEqual(battle.errors, []);
  });
}

for (const version of versions) {
  test(version + ' saves one private R+1 plan in prep, with a matching preview and scaled client simulation', t => {
    const { h, m, audit } = fixture(t, { version, spectators: ['viewer'] });
    const [a, b] = m.order;
    const before = m.nextEnemiesFor(a);
    const state = m.rngWaves.state();
    const view = read(m, a);
    assert.equal(view.wave.round, 2);
    assert.equal(view.wave.boss, false);
    assert.ok(validHostMessage({ type: 'reply', matchId: 'one', id: 1, result: view }));
    const rows = [row(view), row(view, true)];
    const traffic = [h.sent.length, h.bc.length];
    const result = write(m, a, view, save(rows, 'player', scale));
    assert.equal(result.ok, true);
    assert.equal(result.revision, view.revision + 1);
    assert.deepEqual(result.wave.rows, rows);
    assert.deepEqual(result.wave.scale, scale);
    assert.deepEqual(read(m, b).wave.rows, view.wave.rows);
    assert.deepEqual([h.sent.length, h.bc.length], traffic);
    assert.ok(audit.some(line => line.includes(actor) && line.includes('wave')));
    assert.deepEqual(m.nextEnemiesFor(a), before);
    assert.equal(m.rngWaves.state(), state);
    assert.equal(write(m, b, view, reset('room')).error, 'STALE_PIECE');

    m.startRound(2);
    h.toPrep(2);
    assert.equal(write(m, a, result, reset()).error, 'STALE_MATCH');
    assert.deepEqual(m.nextEnemiesFor(a).map(s => [s.enemyKey, s.t, s.count, s.fly]),
      rows.map((s, i) => [s.enemyKey, s.time, s.count, i === 1]));
    assert.deepEqual(m.prepFieldMeta(a).nextEnemies, m.nextEnemiesFor(a));
    assert.deepEqual(m._normalOpts(a, { preview: true }).spawns.map(shape), rows);
    const baseline = m._normalOpts(b, { preview: true });
    assert.deepEqual(baseline.spawns.map(shape), view.wave.rows);
    m.startCombat();
    const [own, other] = m.fields;
    assert.deepEqual(other.spec.spawns.map(shape), baseline.spawns.map(shape));
    assert.deepEqual(own.spec.spawns.map(shape), rows);
    const battle = createBattleFromSpec(own.spec, m.ds);
    battle.step();
    const enemy = battle.enemies[0];
    const stats = m.gd.enemy(rows[0].enemyKey).stats;
    const template = m.gd.enemyScale(scale.scaleRound);
    assert.equal(enemy.defId, rows[0].enemyKey);
    const actual = enemy.base;
    assert.ok(Math.abs(actual.maxHp - stats.maxHp * template.hpMul * scale.hpMul) < 1e-6);
    assert.ok(Math.abs(actual.atk - stats.atk * template.atkMul * scale.atkMul) < 1e-6);
    assert.equal(actual.def, stats.def * scale.defMul);
    assert.equal(actual.res, stats.res * scale.resMul);
    assert.equal(actual.moveSpeed, stats.moveSpeed * template.speedMul * scale.speedMul);
    assert.equal(actual.aspd, stats.aspd + (template.aspdAdd || 0) + scale.aspdAdd);
    assert.deepEqual(battle.errors, []);
  });
}

test('saving across prep → combat never restarts a field, notifies a player or changes later rounds', t => {
  const { h, m } = fixture(t, { clientCombat: false, fake: true, bots: 1 });
  const [a, b, bot] = m.order;
  const draft = read(m, a);
  const rows = [row(draft)];
  assert.ok(h.drive(() => m.phase === 'COMBAT'));
  const fields = m.fields;
  const runner = m.runner;
  const traffic = [h.sent.length, h.bc.length];
  const applied = write(m, a, draft, save(rows, 'room'));
  assert.equal(applied.ok, true);
  assert.deepEqual(read(m, b).wave.rows, rows);
  assert.equal(read(m, bot).error, 'NOT_FOUND');
  assert.equal(m.runner, runner);
  assert.equal(m.fields, fields);
  assert.ok(fields.every(f => f.live));
  assert.deepEqual([h.sent.length, h.bc.length], traffic);
  h.toPrep(2);
  for (const ps of m.order) assert.deepEqual(m._normalOpts(ps, { preview: true }).spawns.map(shape), rows);
  const next = read(m, a).wave;
  assert.equal(next.round, 3);
  assert.equal(next.edited, false);
  h.toPrep(3);
  assert.deepEqual(m._normalOpts(a).spawns.map(shape), next.rows);
});

test('reset restores the original plan and scaling, and invalid batches never partially replace a plan', t => {
  const { m } = fixture(t);
  const [a, b] = m.order;
  const initial = read(m, a);
  const ground = row(initial);
  const plan = write(m, a, initial, save([ground], 'room', scale));
  assert.equal(plan.ok, true);
  const badRows = [
    { enemyKey: 'unknown' }, { enemyKey: 'enemy_9021_acduml' }, { count: 0 }, { count: 1.5 }, { count: 51 },
    { routeIndex: -1 }, { routeIndex: row(initial, true).routeIndex }, { tag: 'boss' }, { mods: { hpMul: 2 } },
    { time: -1 }, { interval: -0.5 }, { time: plan.wave.timeLimit - 1, count: 3, interval: 1 },
  ];
  const invalid = [
    ...badRows.map(change => save([ground, { ...ground, ...change }], 'room')),
    ...[{ scaleRound: 99 }, { hpMul: 0 }, { speedMul: 10.1 }, { aspdAdd: -91 }, { aspdAdd: 301 }]
      .map(change => save([ground], 'room', { ...scale, ...change })),
    save(Array(plan.wave.maxRows + 1).fill(ground)), save(Array(13).fill({ ...ground, count: 50, interval: 0 })),
    save([ground], 'other'), { ...reset(), rows: [ground] },
  ];
  for (const op of invalid) assert.ok(write(m, a, plan, op).error, JSON.stringify(op));
  assert.equal(read(m, a).revision, plan.revision);
  assert.deepEqual(read(m, b).wave.rows, [ground]);
  const restored = write(m, a, plan, reset());
  assert.deepEqual(restored.wave.rows, initial.wave.rows);
  assert.deepEqual(restored.wave.scale, initial.wave.scale);
  assert.equal(restored.wave.edited, false);
  assert.equal(read(m, b).wave.edited, true);
  assert.equal(write(m, a, restored, reset('room')).ok, true);
  assert.deepEqual(read(m, b).wave.rows, initial.wave.rows);
  assert.equal(read(m, b).wave.edited, false);
});

test('normal and boss plans reserve room for protected enemies even at the editable limit', t => {
  for (const round of [1, 13]) {
    const { m } = fixture(t, { round });
    const [a] = m.order;
    const view = read(m, a);
    assert.equal(view.wave.maxTotal, 500);
    const spawn = { ...row(view), interval: 0 };
    const rows = Array(10).fill({ ...spawn, count: 50 });
    const full = write(m, a, view, save(rows));
    assert.equal(full.ok, true);
    assert.equal(write(m, a, full, save([...rows, { ...spawn, count: 1 }])).error, 'INVALID_EDIT');
    assert.deepEqual(read(m, a).wave.rows, rows);
  }
});

test('native waves with attached units or flying escorts on scripted ground lanes can be saved unchanged', t => {
  for (const [seed, round, key] of [[3, 10, 'enemy_1197_sfshu_2'], [14, 13, 'enemy_1430_lrrook']]) {
    const { m } = fixture(t, { modeId: 'mode_multi_funny', difficulty: 'FUNNY', seed, round });
    const [a] = m.order;
    const view = read(m, a);
    assert.ok(view.wave.rows.some(s => s.enemyKey === key));
    if (view.wave.boss) {
      const scripted = view.wave.routes.find(r => r.onlyEnemy === key);
      assert.ok(scripted);
      const wrongEscort = { ...row(view, true), routeIndex: scripted.routeIndex };
      assert.equal(write(m, a, view, save([wrongEscort])).error, 'INVALID_EDIT');
    }
    const result = write(m, a, view, save(view.wave.rows, 'room', view.wave.scale));
    assert.equal(result.ok, true);
    assert.deepEqual(result.wave.rows, view.wave.rows);
    assert.deepEqual(result.wave.scale, view.wave.scale);
  }
});

test('the Wolf Lord hunt and personal bounty keep their own tags, owner, rewards and native scaling', t => {
  const { m, h } = fixture(t, { round: 9 });
  const [a, b] = m.order;
  a.bandId = BELLONE;
  a.lp = 1;
  const view = read(m, a);
  const spawn = { ...row(view), enemyKey: WOLF_LORD };
  assert.equal(write(m, a, view, save([spawn], 'player', { ...scale, hpMul: 4 })).ok, true);
  m.startRound(10);
  h.toPrep(10);
  a.bounties = [{ id: 'personal', card: { enemyKey: 'enemy_1007_slime', count: 2, coin: 3 } }];
  const { spawns } = m._normalOpts(a);
  assert.deepEqual(spawns.filter(isHuntTarget).map(s => [s.ownerPlayerId, s.count, s.countInTotal]), [[a.playerId, 1, false]]);
  const bounties = spawns.filter(s => s.tag === 'bounty');
  assert.equal(bounties.reduce((n, s) => n + s.count, 0), 2);
  assert.ok(bounties.every(s => s.bounty.ownerPlayerId === a.playerId && s.bounty.coins === 3 && s.mods.bountyId === 'personal'));
  assert.ok(spawns.filter(s => s.tag).every(s => s.mods.hpMul === m.gd.enemyScale(10).hpMul));
  const extra = spawns.filter(s => s.enemyKey === WOLF_LORD && !s.tag);
  assert.deepEqual(extra.map(shape), [spawn]);
  assert.equal(extra[0].mods.independentLeader, true);
  assert.equal(extra[0].mods.hpMul, m.gd.enemyScale(10).hpMul * 4);
  assert.ok(!extra[0].bounty && !extra[0].mods.bountyId);
  assert.ok(spawns.filter(s => s.tag).every(s => !s.mods.independentLeader));
  assert.equal(m.nextEnemiesFor(a).filter(isHuntTarget).length, 1);
  assert.equal(m.nextEnemiesFor(b).some(isHuntTarget), false);
});

test('an extra copy of the current leader takes its own damage and cannot replace the native boss lane or pool', t => {
  const { m, h } = fixture(t, { round: 13 });
  m.bossId = 'boss_2';
  const [a] = m.order;
  const view = read(m, a);
  const native = m.gd.wave(m.gd.roundCfg(14).bossTemplates[m.bossId]).spawns.find(s => s.tag === 'boss');
  assert.equal(native.key, gun);
  const copy = { ...row(view), enemyKey: gun, count: 1 };
  assert.equal(write(m, a, view, save([{ ...copy, routeIndex: native.routeIndex }])).error, 'INVALID_EDIT');
  assert.equal(write(m, a, view, save([copy])).ok, true);
  m.startRound(14);
  h.toPrep(14);
  m.startFinalAssault(false);
  const { spec } = m.fields[0];
  const added = spec.spawns.find(s => s.enemyKey === gun && !s.tag);
  assert.deepEqual(shape(added), copy);
  assert.equal(added.mods.independentLeader, true);
  const battle = createBattleFromSpec(spec, m.ds);
  battle.step();
  const guns = battle.enemies.filter(e => e.defId === gun);
  assert.equal(guns.length, 2);
  const boss = guns.find(e => e.isBoss);
  const extra = guns.find(e => !e.isBoss);
  assert.equal(boss.bossPool, battle.sharedBoss);
  assert.ok(!boss.mods.independentLeader && !extra.bossPool && extra.counted);
  const hp = extra.hp, pool = battle.sharedBoss.hp;
  battle.dealDamage({ source: null, target: extra, type: 'true', amount: 25 });
  assert.equal(extra.hp, hp - 25);
  assert.equal(battle.sharedBoss.hp, pool);
  assert.deepEqual(battle.errors, []);
});

test('a solo FAST empty wave has no ordinary enemies but the hunt and a paid bounty still spawn', t => {
  const { m, h } = fixture(t, { mode: 'solo', humans: 1, difficulty: 'FAST', modeId: 'mode_single_funny', round: 4 });
  const [a] = m.order;
  a.bandId = BELLONE;
  a.lp = 1;
  const result = write(m, a, read(m, a), save([]));
  assert.equal(result.ok, true);
  assert.deepEqual(result.wave.rows, []);
  m.startRound(5);
  h.toPrep(5);
  a.bounties = [{ id: 'paid', card: { enemyKey: 'enemy_1007_slime', count: 1, coin: 3 } }];
  const { spawns } = m._normalOpts(a);
  assert.equal(spawns.length, 2);
  assert.ok(spawns.some(isHuntTarget));
  assert.ok(spawns.some(s => s.tag === 'bounty' && s.mods.bountyId === 'paid'));
  assert.equal(m.nextEnemiesFor(a).length, 2);
});

test('clearing an entire wave lets all clients finish the round without leaks', t => {
  const { m, h } = fixture(t, { clients: true });
  const [a] = m.order;
  assert.equal(write(m, a, read(m, a), save([], 'room')).ok, true);
  m.startRound(2);
  h.toPrep(2);
  for (const ps of m.order) assert.deepEqual(m.nextEnemiesFor(ps), []);
  const hp = m.order.map(ps => ps.lp);
  m.startCombat();
  h.toPrep(3);
  assert.deepEqual(m.order.map(ps => ps.lp), hp);
  assert.deepEqual(h.logs.warn, []);
});

test('a room-wide boss edit maps escorts onto valid routes for both the paired and solo fields', t => {
  const { m, h } = fixture(t, { humans: 3, round: 13 });
  const [a] = m.order;
  const view = read(m, a);
  const rows = [row(view), row(view, true)];
  assert.equal(write(m, a, view, save(rows, 'room')).ok, true);
  const projected = new Map(m.order.map(ps => {
    const { wave } = read(m, ps);
    for (const [i, s] of wave.rows.entries()) {
      assert.deepEqual(s, { ...rows[i], routeIndex: s.routeIndex });
      assert.ok(wave.routes.some(r => r.routeIndex === s.routeIndex && r.fly === (i === 1)));
    }
    assert.equal(wave.rows.length, rows.length);
    return [ps.playerId, wave.rows];
  }));
  m.startRound(14);
  h.toPrep(14);
  m.startFinalAssault(false);
  assert.equal(m.fields.length, 2);
  for (const [i, group] of m.bossPairs.entries()) {
    const escorts = m.fields[i].spec.spawns.filter(s => !s.tag).map(shape);
    for (const id of group) assert.deepEqual(escorts, projected.get(id));
  }
});

for (const hidden of [false, true]) {
  test(`both partners share the entire escort plan, preserving other fields, leaders and parts (hidden=${hidden})`, t => {
    const opts = { humans: 4, round: hidden ? 14 : 13 };
    const { m, h } = fixture(t, opts);
    const control = fixture(t, opts);
    const round = hidden ? m.gd.hiddenRound : m.gd.bossRound;
    control.m.startRound(round);
    control.h.toPrep(round);
    const [[id, partnerId], [otherId]] = control.m.bossPairs;
    const a = m.players.get(id);
    const partner = m.players.get(partnerId);
    const other = m.players.get(otherId);
    const view = read(m, a);
    assert.equal(view.wave.round, round);
    assert.equal(view.wave.boss, true);
    assert.ok(validHostMessage({ type: 'reply', matchId: 'one', id: 1, result: view }));
    const spawn = row(view);
    assert.equal(write(m, a, view, save([spawn], 'player', scale)).ok, true);
    assert.deepEqual(read(m, partner).wave.rows, [spawn]);
    assert.equal(read(m, other).wave.edited, false);
    m.startRound(round);
    h.toPrep(round);
    assert.deepEqual(m.bossPairs, control.m.bossPairs);
    assert.deepEqual(m.nextEnemiesFor(a), m.nextEnemiesFor(partner));
    assert.deepEqual(m.nextEnemiesFor(a).filter(s => !s.boss && !s.tag).map(s => [s.enemyKey, s.count]), [[spawn.enemyKey, spawn.count]]);
    for (const room of [h, control.h]) {
      if (hidden) room.m._openTeamLp();
      room.m.startFinalAssault(hidden);
    }
    const field = m.fields[0].spec;
    const baseline = control.m.fields[0].spec;
    assert.equal(m.bossPool.maxHp, control.m.bossPool.maxHp);
    const fixed = s => s.tag === 'boss' || s.tag === 'part';
    assert.ok(field.spawns.some(s => s.tag === 'boss'));
    assert.deepEqual(field.spawns.filter(fixed), baseline.spawns.filter(fixed));
    assert.deepEqual(m.fields[1].spec.spawns, control.m.fields[1].spec.spawns);
    const own = field.spawns.filter(s => !s.tag);
    assert.deepEqual(own.map(shape), [spawn]);
    assert.equal(own[0].mods.defMul, scale.defMul);
    if (hidden) assert.equal(read(m, a).wave, null);
  });
}

const bossHp = hp => ({ kind: 'wave', scope: 'room', action: 'bossHp', hp });

test('shared boss health requires an eligible next round, a current revision and an exact room-only payload', t => {
  const normal = fixture(t).m;
  const [p] = normal.order;
  const ordinary = read(normal, p);
  assert.equal(ordinary.wave.bossHealth, undefined);
  for (const value of [1, null]) assert.equal(write(normal, p, ordinary, bossHp(value)).error, 'WRONG_PHASE');
  const { m, audit } = fixture(t, { round: 13 });
  const [a, b] = m.order;
  const view = read(m, a);
  const { name, hp, defaultHp, maxHp } = view.wave.bossHealth;
  assert.equal(name, m.gd.boss(m.bossId).name);
  assert.equal(defaultHp, bossPoolHp(m.gd, m.bossId, 2));
  assert.equal(hp, null);
  for (const op of [
    ...[0, -1, 1.25, maxHp + 1, Infinity, NaN, '500', undefined, true].map(bossHp),
    { ...bossHp(1), scope: 'player' }, { ...bossHp(1), rows: [] }, { ...save([], 'room'), hp: 12 },
  ]) assert.equal(write(m, a, view, op).error, 'INVALID_EDIT');
  assert.equal(read(m, a).revision, view.revision);
  const saved = write(m, a, view, bossHp(maxHp));
  assert.equal(saved.wave.bossHealth.hp, maxHp);
  assert.equal(read(m, b).wave.bossHealth.hp, maxHp);
  assert.equal(write(m, b, view, bossHp(null)).error, 'STALE_PIECE');
  assert.equal(write(m, b, saved, bossHp(1)).wave.bossHealth.hp, 1);
  assert.ok(audit.some(line => line.includes('bossHp') && line.includes(String(maxHp))));
  m.startRound(14);
  assert.equal(write(m, a, saved, bossHp(49)).error, 'STALE_MATCH');
});

test('boss and escort plans save and reset separately, including different player groups and other matches', t => {
  const { m, h } = fixture(t, { round: 13, humans: 4 });
  const [a] = m.order;
  const initial = read(m, a);
  const state = m.rngWaves.state();
  const saved = write(m, a, initial, save([row(initial)], 'player', scale));
  const other = m.order.find(p => !read(m, p).wave.edited);
  const changed = write(m, other, saved, bossHp(123456));
  assert.equal(changed.wave.bossHealth.hp, 123456);
  assert.deepEqual(read(m, a).wave.rows, saved.wave.rows);
  assert.deepEqual(read(m, a).wave.scale, scale);
  assert.deepEqual(changed.wave.rows, initial.wave.rows);
  const resetHp = write(m, a, changed, bossHp(null));
  assert.equal(resetHp.wave.bossHealth.hp, null);
  assert.deepEqual(resetHp.wave.rows, saved.wave.rows);
  const again = write(m, a, resetHp, bossHp(345678));
  const savedAll = write(m, a, again, save([], 'room'));
  assert.equal(savedAll.wave.bossHealth.hp, 345678);
  const resetAll = write(m, other, savedAll, reset('room'));
  assert.equal(resetAll.wave.bossHealth.hp, 345678);
  assert.deepEqual(read(m, a).wave.rows, initial.wave.rows);
  assert.equal(m.rngWaves.state(), state);
  const separate = fixture(t, { round: 13 }).m;
  assert.equal(read(separate, separate.order[0]).wave.bossHealth.hp, null);
  assert.equal(aiDigest(m, a, 'prep', m.publicView(), a.privateView()).fa.pool, 345678);
  m.onLeave(other.playerId);
  assert.equal(read(m, a).wave.bossHealth.defaultHp, bossPoolHp(m.gd, m.bossId, 3));
  m.startRound(14);
  h.toPrep(14);
  m.startFinalAssault(false);
  assert.equal(m.bossPool.maxHp, 345678);
  assert.equal(m.fields.length, 2);
  for (const f of m.fields) assert.deepEqual(f.spec.boss, { poolHp: 345678, poolMax: 345678 });
});

for (const clientCombat of [true, false]) {
  test(`a boss replay keeps its pool while the hidden boss has a separate target (client=${clientCombat})`, t => {
    const { m, h } = fixture(t, { round: 13, humans: 3, clientCombat });
    const [a] = m.order;
    const set = hp => write(m, a, read(m, a), bossHp(hp));
    assert.equal(set(8765432).ok, true);
    m.startRound(14);
    h.toPrep(14);
    assert.equal(read(m, a).wave.bossHealth.hp, null);
    m.startFinalAssault(false);
    assert.deepEqual(m.publicView().bossHp, { hp: 8765432, max: 8765432 });
    m.bossPool.damage(a.playerId, 32);
    const before = m.fields;
    assert.equal(set(67891).ok, true);
    assert.equal(m.fields, before);
    assert.equal(m.bossPool.hp, 8765400);
    restartCombat(m, a);
    assert.deepEqual(m.publicView().bossHp, { hp: 8765432, max: 8765432 });
    assert.equal(read(m, a).wave.bossHealth.hp, 67891);
    m.runner?.stop();
    m._stopClientCombat();
    m.startRound(15);
    h.toPrep(15);
    m.startFinalAssault(true);
    assert.equal(read(m, a).wave, null);
    assert.deepEqual(m.publicView().bossHp, { hp: 67891, max: 67891 });
    for (const f of m.fields) {
      if (clientCombat) assert.equal(createBattleFromSpec(f.spec, m.ds).sharedBoss.maxHp, 67891);
      else assert.equal(f.battle.sharedBoss, m.bossPool);
    }
    assert.equal(set(2).error, 'WRONG_PHASE');
  });
}

test('reset returns to the opening player count, and a skipped boss never modifies the hidden round', t => {
  for (const skip of [true, false]) {
    const { m, h } = fixture(t, { round: 13, humans: 3 });
    const [a, b] = m.order;
    const result = write(m, a, read(m, a), bossHp(777));
    assert.equal(result.ok, true);
    if (!skip) assert.equal(write(m, a, result, bossHp(null)).ok, true);
    m.onLeave(b.playerId);
    const r = skip ? 15 : 14;
    m.startRound(r);
    h.toPrep(r);
    if (skip) m._openTeamLp();
    m.startFinalAssault(skip);
    assert.equal(m.bossPool.maxHp, bossPoolHp(m.gd, skip ? m.hiddenBossId : m.bossId, 2));
  }
});

test('the solo training boss uses its configured round and one final HP total', t => {
  const { m, h } = fixture(t, { round: 3, modeId: 'mode_training_2', mode: 'solo', difficulty: 'TRAINING', humans: 1 });
  const [a] = m.order;
  assert.equal(write(m, a, read(m, a), bossHp(12345)).ok, true);
  m.startRound(4);
  h.toPrep(4);
  m.startFinalAssault(false);
  assert.equal(m.bossPool.hp, 12345);
});

for (const version of versions) {
  test(version + ' accepts all five handbook themes, scoping extra records to the edited wave and its leaks', t => {
    const { h, m } = fixture(t, { version });
    const [a, b] = m.order;
    const before = m.nextEnemiesFor(a);
    const view = read(m, a);
    const themed = view.wave.enemies.filter(e => e.themes?.length);
    assert.equal(themed.length, 925);
    assert.equal(new Set(themed.map(e => e.name.trim())).size, 925);
    assert.equal(new Set(themed.map(e => e.enemyKey)).size, 925);
    assert.ok(!themed.some(e => e.name.startsWith('空植体')));
    assert.ok(themed.some(e => e.name === '空值体（鸭）' && e.sourceKey === 'enemy_2133_shdopl_3'));
    assert.equal(themed.filter(e => e.leader).length, 113);
    assert.deepEqual(['1', '3', '4', '5', '6'].map(id => themed.filter(e => e.themes.includes(id)).length),
      [175, 245, 309, 400, 378]);
    assert.ok(themed.every(e => m.gd.enemy(e.enemyKey) && view.wave.routes.some(l => !l.onlyEnemy && e.fly === l.fly)));
    assert.ok(!themed.some(e => e.name === '淤困之茧'));
    const boss = themed.find(e => e.name === '卡德霍，黑流之源');
    const { enemyKey } = boss;
    assert.deepEqual(boss.themes, ['6']);
    assert.equal(boss.sourceKey, 'enemy_2145_cadejo');
    const extra = m.gd.enemy(enemyKey);
    assert.equal(extra.stats.atk, 900);
    assert.equal(m.gd.raw.enemies[enemyKey], undefined);
    assert.equal(m.ds.getEnemy(enemyKey), null);
    const flyer = themed.find(e => e.fly && e.imported && !e.leader);
    const spawn = { ...row(view), enemyKey, count: 1 };
    const rows = [spawn, { ...spawn, time: 2 }, { ...row(view, true), enemyKey: flyer.enemyKey, count: 1, time: 0 }];
    assert.equal(write(m, a, view, save([{ ...spawn, rogueRecord: extra }])).error, 'INVALID_EDIT');
    assert.equal(write(m, a, view, save(rows)).ok, true);
    assert.deepEqual(m.nextEnemiesFor(a), before);
    m.startRound(2);
    h.toPrep(2);
    const preview = m.nextEnemiesFor(a);
    assert.deepEqual(m.prepFieldMeta(a).nextEnemies, preview);
    assert.equal(preview.filter(s => s.rogueRecord).length, 2);
    assert.equal(preview[0].rogueRecord.name, boss.name);
    assert.ok(!m.nextEnemiesFor(b).some(s => s.rogueRecord));
    assert.equal(m._sanitizeSpawns([{ ...spawn, rogueRecord: { stats: { atk: 1 } } }])[0].rogueRecord.stats.atk, 900);
    const local = m._normalBattle(a);
    m.startCombat();
    const spec = JSON.parse(JSON.stringify(m.fields[0].spec));
    assert.equal(spec.spawns.filter(s => s.rogueRecord).length, 2);
    assert.ok(spec.spawns[0].mods.independentLeader);
    assert.ok(!m.fields[1].spec.spawns.some(s => s.rogueRecord));
    const replay = createBattleFromSpec(spec, m.ds);
    for (const battle of [local, replay]) {
      battle.step();
      const unit = battle.enemies.find(e => e.defId === enemyKey);
      assert.equal(unit.base.atk, extra.stats.atk * m.gd.enemyScale(2).atkMul);
      assert.ok(battle.enemies.some(e => e.defId === flyer.enemyKey && e.isFlying));
      assert.equal(battle.data.getEnemy(enemyKey).name, boss.name);
      assert.deepEqual(battle.fieldMeta().nextEnemies, preview);
      assert.deepEqual(battle.errors, []);
    }
    const leaked = [{ enemyKey, sourcePlayerId: a.playerId, mods: spec.spawns[0].mods }];
    const wave = buildUniteWave(m.gd, leaked, 1, 60);
    const uniteSpawns = m._sanitizeSpawns(wave.spawns);
    assert.equal(uniteSpawns[0].rogueRecord.stats.atk, 900);
    const unite = createBattleFromSpec({ ...spec, kind: 'unite', spawns: uniteSpawns, routes: wave.routes }, m.ds);
    assert.equal(unite.data.getEnemy(enemyKey).atk, 900);
    assert.equal(m.ds.getEnemy(enemyKey), null);
    assert.deepEqual(unite.errors, []);
  });
}

for (const version of versions) {
  test(version + ' crisis R13 moderator edits follow a different R14 leader and survive a solo regroup', t => {
    const h = makeMatch({ data: getVersionData(version), difficulty: 'ABYSS', humans: 4, seed: 137,
      instant: false, crisis: { playerId: 'attack', name: 'Attack' } }).start().toPrep(1);
    const { m } = h;
    t.after(() => {
      m.dispose();
      h.sched.dispose();
      assert.deepEqual(h.logs.error, []);
    });
    const [a] = m.order;
    for (const p of m.order) { p.lp = 20; p.belloneHunted = true; }
    const send = op => m.handle('attack', { t: 'g.crisis', op: { matchId: m.crisis.id, ...op } });
    m.startRound(13);
    h.toPrep(13);
    const rng = m.rngWaves.state();
    const view = read(m, a);
    const [first, chosen] = m.crisis.bosses;
    assert.equal(view.wave.difficulty, 'CRISIS');
    assert.equal(view.wave.bossHealth.provisional, true);
    assert.equal(view.wave.bossHealth.name, m.gd.boss(first).name);
    const rows = [false, true].map(fly => {
      const route = view.wave.routes.find(r => r.fly === fly && !r.onlyEnemy && r.side === 'R');
      const enemy = view.wave.enemies.find(e => e.fly === fly && e.imported && e.leader);
      return { enemyKey: enemy.enemyKey, count: 1, time: 0, interval: 1, routeIndex: route.routeIndex };
    });
    const draft = write(m, a, view, save(rows, 'room'));
    assert.deepEqual(draft.wave.rows, rows);
    assert.equal(write(m, a, draft, bossHp(987654)).ok, true);
    assert.equal(m.rngWaves.state(), rng);
    assert.equal(m.bossId, null);
    m.order.at(-1).lp = 0;
    m.eliminateBroken();
    m.startRound(14);
    assert.equal(m.crisis.step, 'leader');
    assert.ok(!read(m, a).wave);
    assert.ok(send({ action: 'leader', bossId: m.crisis.bans.bosses[0] }).error);
    assert.ok(send({ action: 'leader', bossId: chosen }).ok);
    h.toPrep(14);
    assert.equal(m.bossId, chosen);
    assert.ok(send({ action: 'adjust', round: 14, stat: 'hp', delta: 1 }).ok);
    assert.ok(send({ action: 'ready', round: 14, ready: true }).ok);
    assert.deepEqual(m.bossWaves.map(g => g.players.length).sort(), [1, 2]);
    for (const g of m.bossWaves) {
      const preview = m.nextEnemiesFor(m.players.get(g.players[0]));
      assert.equal(preview.find(s => s.boss).enemyKey, m.gd.boss(chosen).enemyKey);
      assert.deepEqual(preview.filter(s => s.rogueRecord).map(s => s.enemyKey), rows.map(s => s.enemyKey));
    }
    m.startFinalAssault(false);
    assert.equal(m.bossPool.maxHp, 987654);
    for (const { battle } of m.fields) {
      const { spawns, routes } = battle.opts;
      const fixed = spawns.filter(s => s.tag === 'boss' || s.tag === 'part');
      const escorts = spawns.filter(s => s.rogueRecord);
      assert.equal(fixed.find(s => s.tag === 'boss').enemyKey, m.gd.boss(chosen).enemyKey);
      assert.equal(escorts.length, rows.length);
      for (const [i, s] of escorts.entries()) {
        assert.deepEqual(shape(s), { ...rows[i], routeIndex: s.routeIndex });
        assert.equal(routes[s.routeIndex].motion, i ? 'FLY' : 'WALK');
        assert.ok(s.mods.independentLeader);
        assert.ok(!fixed.some(f => f.routeIndex === s.routeIndex));
      }
    }
  });
}
