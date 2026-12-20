import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHASE } from '../../shared/constants.js';
import { UNITED, UNITED_STAND_SECONDS } from '../../shared/united.js';
import { getVersionData } from '../../server/data.js';
import { TICK } from '../../server/sim/constants.js';
import { canRestart, restartCombat } from '../../server/match/adminRestart.js';
import { makeMatch } from './harness.js';

function assault(t, { solo = false, hidden = false, saved = false, speed = 2, instant = false, version = 'act3autochess@V3_1_1' } = {}) {
  const humans = solo ? 1 : 4;
  const h = makeMatch({
    data: getVersionData(version), humans, modeId: solo ? 'mode_single_1' : 'mode_multi_normal',
    spectators: ['spectator'], clientCombat: true, clients: false, combatSpeed: speed, instant, seed: 6,
  }).start();
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.drive(() => m.phase === PHASE.BAND_DRAFT);
  const ps = h.ps(m.draftTurn());
  assert.ok(m.handle(ps.playerId, { t: 'g.band', bandId: UNITED }).ok);
  for (let i = 1; i < humans; i++) {
    const pid = m.draftTurn();
    assert.ok(m.handle(pid, { t: 'g.band', bandId: m.defaultBand(pid) }).ok);
  }
  h.toPrep(1);
  assert.equal(m.clientCombat, false);
  m.setDeadline(0);
  m.round = hidden ? m.gd.hiddenRound : m.gd.bossRound;
  ps.unitedSaved = saved;
  const others = m.order.filter(p => p !== ps).map(p => p.playerId);
  if (!solo) m.bossPairs = [[others[0], others[1]], [others[2], ps.playerId]];
  if (hidden) { m.hiddenReached = true; m._openTeamLp(); }
  m.startFinalAssault(hidden);
  const field = m.fields.find(f => f.players.includes(ps.playerId));
  const pulses = [];
  for (const f of m.fields) f.battle.on('unitedStand', e => pulses.push({ field: f.fieldId, ...e }));
  const lethal = () => {
    m.fields[0].battle.emit('lpLoss', { amount: m.teamLp + 9 });
    m.runner._tick();
  };
  return { h, m, ps, others, field, pulses, lethal };
}

test('shared LP depletion keeps just the United right half, preserving damage and switching everyone once', t => {
  const { h, m, ps, field, others, pulses, lethal } = assault(t);
  const { playerId } = ps;
  const closed = m.fields[0];
  assert.equal(field.players[1], playerId);
  m.addSpectator('admin');
  assert.equal(m.publicView().unitedStand, undefined);
  const pool = m.bossPool;
  pool.damage(others[0], 50);
  pool.damage(others[2], 30);
  const before = pool.hp;
  lethal();
  assert.equal(field.live, true);
  assert.equal(closed.live, false);
  assert.equal(closed.battle.finished, true);
  assert.equal(m.teamLp, 1);
  assert.equal(ps.lp, 1);
  assert.equal(ps.unitedSaved, true);
  assert.equal(m.bossPool, pool);
  assert.equal(pool.hp, before);
  assert.deepEqual(pulses, [{ field: field.fieldId, playerId, elapsed: 0 }]);
  assert.deepEqual(m.publicView().unitedStand, { playerId, duration: 234 });
  assert.equal(m.publicView().overtimeAt, undefined);
  assert.equal(m.deadline, h.sched.now() + 234000);
  for (const pid of others) {
    assert.equal(h.ps(pid).lp, 0);
    assert.equal(m.statusOf(h.ps(pid)), 'done');
    assert.equal(pool.damage(pid, 200), 0);
    assert.equal(m.handle(pid, { t: 'g.unitedDeploy', battleId: field.battleId, uid: 1, row: 3, col: 5 }).error, 'BAD_TARGET');
  }
  assert.equal(pool.hp, before);
  assert.equal(pool.damage(playerId, 100), 100);
  assert.equal(h.ps(others[0]).stats.bossDamage, 50);
  assert.equal(h.ps(others[2]).stats.bossDamage, 30);
  m.addSpectator('late');
  for (const pid of [playerId, ...others, 'spectator', 'admin', 'late']) {
    assert.equal(m.watchers.get(pid), field.fieldId);
    assert.equal(h.lastTo(pid, 'm.field').focusPlayerId, playerId);
    assert.deepEqual(h.lastTo(pid, 'm.field').players, field.players);
    assert.deepEqual(h.lastTo(pid, 'm.field').sides, { [others[2]]: 'L', [playerId]: 'R' });
    assert.equal(h.lastTo(pid, 'b.snap').fieldId, field.fieldId);
  }
  assert.ok(m.handle('spectator', { t: 'g.watch', fieldId: closed.fieldId }).ok);
  assert.ok(m.handle('admin', { t: 'g.watch', fieldId: field.fieldId, playerId: others[2] }).ok);
  const deadline = m.deadline;
  m._bossLeak({ lpr: 100 });
  m._applyOvertime(2000);
  h.sched.t += 30000;
  m.runner._tick();
  assert.equal(m.teamLp, 1);
  assert.equal(m.deadline, deadline);
  assert.equal(pulses.at(-1).elapsed, 30);
  assert.equal(pulses.length, 2);
  assert.equal(m.watchers.get('spectator'), closed.fieldId);
  assert.equal(h.lastTo('admin', 'm.field').focusPlayerId, undefined);
  assert.equal(h.lastTo('admin', 'm.field').sides[playerId], 'R');
  m.addSpectator('admin');
  assert.equal(h.lastTo('admin', 'm.field').focusPlayerId, undefined);
  assert.equal(h.allTo(playerId, 'm.field').filter(f => f.focusPlayerId).length, 1);
  pool.damage(playerId, pool.hp);
  const end = h.runToEnd();
  assert.equal(end.victory, true);
  assert.equal(m.teamLp, 1);
  assert.equal(ps.lp, 1);
  assert.equal(m.publicView().unitedStand, undefined);
  assert.equal(m.deadline, 0);
  assert.equal(pulses.length, 2);
});

for (const hidden of [false, true]) {
  test('timeout on ' + (hidden ? 'Hidden Core' : 'Final Assault') + ' spends the last LP and preserves normal settlement', t => {
    const { h, m, ps, lethal, pulses } = assault(t, { hidden, version: 'act3autochess@V3_1' });
    lethal();
    h.sched.t += 233999;
    m.runner._tick();
    assert.equal(m.teamLp, 1);
    assert.equal(pulses.at(-1).elapsed, 233.999);
    h.sched.t++;
    assert.equal(m.bossPool.damage(ps.playerId, m.bossPool.hp), 0);
    m.runner._tick();
    assert.equal(m.runner, null);
    assert.equal(m.publicView().unitedStand, undefined);
    assert.equal(ps.lp, 0);
    assert.equal(m.teamLp, 0);
    const end = h.runToEnd();
    assert.equal(end.victory, hidden);
    assert.equal(end.hiddenCleared, false);
  });
}

for (const speed of [1, 2]) {
  test('solo at ' + speed + 'x counts active wall time, including after pause and reconnect', t => {
    const { h, m, ps, pulses } = assault(t, { solo: true, speed });
    m._teamLpLoss(m.teamLp - 1);
    m._applyOvertime((m.bossOvertimeStartReal + 1) * m.gd.combatTimeScale);
    m.runner._tick();
    assert.equal(pulses.length, 1);
    assert.equal(m.isSolo, true);
    const deadline = m.deadline;
    h.sched.t += 12500;
    assert.ok(m.setPause(ps, true).ok);
    h.sched.t += 60000;
    m.runner._pump();
    assert.equal(pulses.length, 1);
    assert.ok(m.setPause(ps, false).ok);
    assert.equal(m.deadline, deadline + 60000);
    m.onDisconnect(ps.playerId);
    m.onReconnect(ps.playerId);
    assert.equal(h.lastTo(ps.playerId, 'm.public').deadline - h.sched.now(), 221500);
    assert.equal(h.lastTo(ps.playerId, 'm.field').focusPlayerId, ps.playerId);
    m.runner._tick();
    assert.equal(pulses.at(-1).elapsed, 12.5);
    assert.equal(m.teamLp, 1);
  });
}

test('an earlier personal rescue precludes a second one when the team runs out of LP', t => {
  const { h, m, pulses, lethal } = assault(t, { saved: true });
  lethal();
  assert.equal(m.teamLp, 0);
  assert.equal(pulses.length, 0);
  assert.equal(h.runToEnd().victory, false);
});

test('an instant run advances by the active field clock even when the scheduler never advances', t => {
  const { m, pulses, lethal } = assault(t, { solo: true, instant: true });
  lethal();
  const { runner } = m;
  // Skip the middle of a 2x battle without advancing the scheduler.
  runner.ticks += Math.round(m.gameSpeed * UNITED_STAND_SECONDS / TICK) - 2;
  runner._tick();
  assert.equal(m.teamLp, 1);
  assert.ok(pulses.at(-1).elapsed > 233.9);
  runner._tick();
  assert.equal(m.teamLp, 0);
  assert.equal(m.publicView().unitedStand, undefined);
});

test('leaving permanently ends a stand even with other human seats present', t => {
  const { h, m, ps, lethal } = assault(t);
  lethal();
  m.onLeave(ps.playerId);
  assert.equal(m.teamLp, 0);
  assert.equal(m.publicView().unitedStand, undefined);
  assert.equal(h.runToEnd().victory, false);
});

test('a full admin replay restores opening eligibility without stale clocks, damage or LP loss', t => {
  const { h, m, ps, field, lethal } = assault(t);
  const opening = m.teamLp;
  const first = m.runner;
  m.bossPool.damage(ps.playerId, 500);
  lethal();
  assert.equal(canRestart(m, ps), true);
  restartCombat(m, ps);
  assert.ok(first.stopped);
  assert.equal(m.publicView().unitedStand, undefined);
  assert.equal(ps.unitedSaved, false);
  assert.equal(ps.stats.bossDamage, 0);
  field.battle.emit('lpLoss', { amount: opening });
  assert.equal(m.teamLp, opening);
  h.sched.t += 15000;
  lethal();
  assert.equal(ps.unitedSaved, true);
  assert.equal(m.teamLp, 1);
  assert.equal(m.deadline - h.sched.now(), 1000 * UNITED_STAND_SECONDS);
});
