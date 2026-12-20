// The version host uses the same Match request and response as the main process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { validHostMessage } from '../server/match/host/ipc.js';
import { createBattleFromSpec } from '../server/sim/spec.js';
import { BELLONE } from '../shared/bellone.js';
import { WOLF_LORD, isHuntTarget } from '../shared/belloneHunt.js';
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
  const enemyKey = fly ? 'enemy_1005_yokai' : 'enemy_1009_lurker';
  assert.ok(view.wave.enemies.some(e => e.enemyKey === enemyKey && e.fly === fly));
  return { enemyKey, time: fly ? 5 : 0, count: fly ? 2 : 3, interval: 1.5, routeIndex: route.routeIndex };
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
    { enemyKey: 'unknown' }, { enemyKey: WOLF_LORD }, { count: 0 }, { count: 1.5 }, { count: 51 },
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
  const spawn = row(view);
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
  assert.equal(spawns.filter(s => s.enemyKey === spawn.enemyKey).reduce((n, s) => n + s.count, 0), spawn.count);
  assert.equal(m.nextEnemiesFor(a).filter(isHuntTarget).length, 1);
  assert.equal(m.nextEnemiesFor(b).some(isHuntTarget), false);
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
