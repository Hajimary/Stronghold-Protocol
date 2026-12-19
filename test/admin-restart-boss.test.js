import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../server/match/Match.js';
import { MetaRegistry } from '../server/match/effectsMeta.js';
import { VirtualScheduler } from '../server/match/scheduler.js';
import { canRestart, restartCombat } from '../server/match/adminRestart.js';
import { getData } from '../server/data.js';

function fixture(t) {
  const frames = [];
  const registry = new MetaRegistry().global('startGift', {
    onBattleStart(ctx, ev) {
      ctx.addFunds(1);
      ev.input.observedLayers = ctx.layers('team');
    },
  });
  const m = new Match({
    mode: 'coop', modeId: 'demo', clientCombat: true, registry,
    scheduler: new VirtualScheduler({ instantCombat: false }),
    data: { config: { modes: { demo: { bossRound: 14, hiddenRound: 15 } } }, bonds: { team: { name: 'Team' } } },
    seats: ['a', 'b', 'c'].map((playerId, seat) => ({ playerId, name: playerId, connected: true, seat })),
    spectators: ['viewer'],
    send: (id, frame) => frames.push({ ...frame, to: id }),
    broadcast: (frame) => frames.push(frame),
    onEnd() {},
  });
  t.after(() => m.dispose());
  for (const ps of m.order) ps.lp = 10;
  const edit = () => {
    frames.length = 0;
    const answer = m.adminMatch('a', {
      actor: 'Owner', phase: m.phase, round: m.round, revision: 0, op: { kind: 'bond', id: 'team', layers: 22 },
    });
    assert.equal(answer.ok, true, JSON.stringify([answer.error, m.errors]));
    assert.deepEqual(m.errors, []);
    assert.equal(m.dispatcher.errors, 0);
  };
  return { m, edit, frames };
}

for (const hidden of [false, true]) {
  test(`admin restart resets every shared boss field without paying twice (hidden=${hidden})`, t => {
    const { m, edit, frames } = fixture(t);
    m.round = hidden ? 15 : 14;
    m.bossPairs = [['a', 'b'], ['c']];
    m.bossWaves = m.bossPairs.map((players, i) => ({ players, wave: { spawns: [], routes: [], templateId: 'w' + i } }));
    const [a] = m.order;
    if (hidden) {
      m._openTeamLp();
      m.teamLp = 19;
      m._syncTeamLp();
      a.stats.bossDamage = 66;
    }
    m.startFinalAssault(hidden);
    const previous = m.fields;
    const before = m.order.map(p => p.lp);
    m.bossPool.damage('a', 42);
    m._teamLpLoss(5);
    m._syncTeamLp();
    m.overtimeApplied = 2;
    assert.equal(a.funds, 1);
    edit();
    assert.deepEqual(m.order.map(p => p.lp), before);
    assert.equal(m.teamLp, hidden ? 19 : 30);
    assert.equal(m.overtimeApplied, 0);
    assert.equal(m.bossPool.hp, m.bossPool.maxHp);
    assert.equal(a.stats.bossDamage, hidden ? 66 : 0);
    assert.deepEqual(m.order.map(p => p.funds), [1, 1, 1]);
    assert.equal(m.fields[0].spec.players[0].observedLayers, 22);
    assert.deepEqual(m.fields.map(f => f.spec.waveId), ['w0', 'w1']);
    for (const f of previous) assert.equal(m._fieldByBattle(f.battleId), null);
    const poolIndex = frames.findIndex(f => f.t === 'b.pool');
    assert.ok(poolIndex >= 0 && poolIndex < frames.findIndex(f => f.t === 'b.start'));
    assert.deepEqual(frames[poolIndex].acked, { b1: 0, b2: 0 });
    assert.ok(frames.some(f => f.to === 'viewer' && f.t === 'b.start' && f.watch));
    m._onProgress(a, { battleId: previous[0].battleId, leaks: 3 });
    m._onResult(a, { battleId: previous[0].battleId, result: {} });
    assert.equal(m.teamLp, hidden ? 19 : 30);
    assert.equal(m.verifyStats.rejected, 0);
    assert.equal(m.fields.every(f => f.live), true);
  });
}

test('admin restart in unite keeps the own-field results and pending gains and drops the old deadline', t => {
  const { m, edit, frames } = fixture(t);
  m.round = 2;
  const [a, b] = m.order;
  m.lastResults.set('a', { unitsEnd: [], tempLayerGains: { team: 5 } });
  a.pendingLayerGains = { team: 3 };
  const plan = { helpers: [a], leakers: [b], leaked: [], notReentered: new Map() };
  m.startUnite(plan);
  const [old] = m.fields;
  assert.ok(old.deadlineTimer);
  edit();
  assert.equal(old.deadlineTimer, null);
  assert.notEqual(m.fields[0].battleId, old.battleId);
  assert.equal(m.unitePlan, plan);
  assert.equal(a.funds, 1);
  assert.deepEqual(a.pendingLayerGains, { team: 3 });
  assert.deepEqual(m.fields[0].spec.players[0].tempLayers, { team: 5 });
  assert.equal(m.fields[0].spec.players[0].observedLayers, 22);
  assert.ok(frames.some(f => f.to === 'b' && f.t === 'b.start' && f.watch));
  assert.ok(!frames.some(f => f.t === 'm.ticker' && f.msgid?.includes('{names}')));
});

for (const clientCombat of [true, false]) {
  test(`unite, boss and hidden rebuild the live battle from official data (client=${clientCombat})`, t => {
    const data = getData();
    for (const round of [2, 14, 15]) {
      const frames = [];
      const m = new Match({
        mode: 'coop', modeId: 'mode_multi_normal', clientCombat, data,
        scheduler: new VirtualScheduler({ instantCombat: false }),
        seats: ['a', 'b', 'c'].map((playerId, seat) => ({ playerId, name: playerId, connected: true, seat })),
        spectators: ['viewer'],
        send: (id, frame) => frames.push({ ...frame, to: id }), broadcast: (frame) => frames.push(frame), onEnd() {},
      });
      t.after(() => m.dispose());
      const [a, b] = m.order;
      for (const ps of m.order) ps.lp = 10;
      m.round = round;
      if (round === 2) {
        const leaked = [{ enemyKey: Object.keys(data.enemies)[0], sourcePlayerId: 'b' }];
        m.startUnite({ helpers: [a], leakers: [b], leaked, notReentered: new Map() });
      } else {
        m._planBossWaves();
        if (round === 15) { m._openTeamLp(); m.teamLp = 17; m._syncTeamLp(); }
        m.startFinalAssault(round === 15);
      }
      const oldRunner = m.runner;
      assert.equal(canRestart(m, a), true);
      a.layers.yanShip = 30;
      a.recompute();
      frames.length = 0;
      restartCombat(m, a);
      m.sched.advance(80);
      assert.deepEqual(m.errors, []);
      const field = m.fields.find(f => f.players.includes('a'));
      const input = (clientCombat ? field.spec : field.battle.opts).players.find(p => p.playerId === 'a');
      assert.equal(input.bonds.yanShip.layers, 30);
      assert.ok(frames.some(f => f.to === 'viewer' && f.t === (clientCombat ? 'b.start' : 'm.field') && f.battleId));
      if (!clientCombat) {
        assert.equal(oldRunner.stopped, true);
        assert.ok(m.runner.ticks > 0);
        assert.equal(oldRunner.ticks, 0);
      }
    }
  });
}
