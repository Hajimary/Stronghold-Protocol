// Cross-phase behavior at the Match boundary, using the official data of both halves.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateC2S } from '../../shared/protocol.js';
import { PHASE } from '../../shared/constants.js';
import { getVersionData } from '../../server/data.js';
import { makeMatch } from './harness.js';

const enemy = 'p_4';
const versions = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const start = (version, options = {}) => makeMatch({
  data: getVersionData(version), difficulty: 'ABYSS', humans: 4, matchNo: 3,
  crisis: { playerId: enemy, name: 'Enemy' }, clientCombat: true, fake: true,
  checkFrames: true, ...options,
}).start();
const message = (m, op) => ({ t: 'g.crisis', op: { matchId: m.crisis.id, ...op } });
function send(m, id, op) {
  const msg = message(m, op);
  assert.equal(validateC2S(msg), null);
  return m.handle(id, msg);
}
const ban = (turn, kind, id) => ({ action: 'ban', turn, kind, id });

for (const version of versions) {
  test(version + ' twenty alternating bans preserve core-first and every-addon exclusion', () => {
    const h = start(version);
    const { m } = h;
    const { options } = m.crisis;
    assert.equal(m.players.size, 4);
    assert.equal(m.clientCombat, false);
    assert.equal(m.publicView().difficulty, 'CRISIS');
    assert.equal(m.deadline - h.sched.now(), 20000);
    const first = m.publicView().crisis;
    assert.equal(first.voters.length, 4);
    assert.equal(first.turn, 1);
    assert.equal(first.side, 'defense');
    assert.equal(options.bosses.length, 10);
    assert.equal(options.types.length, 9);
    assert.equal(options.core.filter(id => id === 'columbiaShip').length, 1);
    assert.ok(!options.addon.includes('columbiaShip'));
    assert.ok(m.handle('p_0', { t: 'g.infoReady' }).error);
    const core = ['ursusShip', ...options.core.filter(id => id !== 'ursusShip').slice(0, 4)];
    const addon = ['raidShip', ...options.addon.filter(id => !['raidShip', 'arcaneShip'].includes(id)).slice(0, 4)];
    const bosses = options.bosses.slice(0, 5);
    const types = options.types.slice(0, 5);
    const wrong = ban(1, 'core', core[0]);
    for (const invalid of [
      { action: 'ban', core, addon }, { ...wrong, types }, { ...wrong, turn: 1.5 }, { ...wrong, turn: 21 },
      { ...wrong, turn: 0 }, { ...wrong, kind: 'unknown' }, { ...wrong, id: [] },
    ]) assert.ok(validateC2S(message(m, invalid)));
    assert.ok(send(m, enemy, wrong).error);
    assert.ok(send(m, 'p_1', wrong).error);
    assert.ok(send(m, 'p_1', ban(1, 'types', 'fake')).error);
    for (let i = 0; i < 10; i++) {
      const turn = 2 * i + 1;
      const defend = i < 5 ? ban(turn, 'bosses', bosses[i]) : ban(turn, 'types', types[i - 5]);
      const attack = i < 5 ? ban(turn + 1, 'addon', addon[i]) : ban(turn + 1, 'core', core[i - 5]);
      assert.equal(m.publicView().crisis.turn, turn);
      assert.equal(m.publicView().crisis.side, 'defense');
      assert.ok(send(m, enemy, attack).error); // out of order
      if (i) assert.ok(send(m, 'p_1', ban(turn, 'bosses', bosses[0])).error); // already banned
      if (i >= 5) assert.ok(send(m, 'p_1', ban(turn, 'bosses', options.bosses[5])).error); // quota
      assert.ok(send(m, 'p_0', ban(turn, 'types', options.types.at(-1))).ok);
      assert.ok(send(m, 'p_0', defend).error);
      const waiting = m.publicView().crisis;
      assert.deepEqual(waiting.submitted, ['p_0']);
      assert.ok(!Object.hasOwn(waiting, 'votes'));
      assert.equal(waiting.history.length, turn - 1);
      for (const id of ['p_1', 'p_2', 'p_3']) assert.ok(send(m, id, defend).ok);
      const next = m.publicView().crisis;
      assert.equal(next.turn, turn + 1);
      assert.equal(next.side, 'attack');
      assert.deepEqual(next.voters, [enemy]);
      assert.deepEqual(next.submitted, []);
      assert.deepEqual(next.history.at(-1), { kind: defend.kind, id: defend.id });
      assert.ok(send(m, 'p_0', defend).error);
      assert.ok(send(m, enemy, ban(turn + 1, 'types', options.types.at(-1))).error);
      if (i) assert.ok(send(m, enemy, { ...attack, turn: turn - 1 }).error); // delayed duplicate
      if (i >= 5) assert.ok(send(m, enemy, ban(turn + 1, 'addon', 'arcaneShip')).error);
      assert.ok(send(m, enemy, attack).ok);
      assert.ok(send(m, enemy, attack).error);
      assert.equal(next.history.length, turn);
      assert.equal(next.bans[attack.kind].length, i % 5);
      assert.equal(m.publicView().crisis.history.length, turn + 1);
    }
    assert.deepEqual(first.history, []);
    assert.deepEqual(first.bans, { core: [], addon: [], bosses: [], types: [] });
    assert.equal(m.crisis.step, 'play');
    assert.equal(m.phase, PHASE.INFO_CHECK);
    assert.equal(m.bossId, null);
    assert.ok(send(m, enemy, { action: 'leader', bossId: m.crisis.bosses[0] }).error);
    assert.ok(m.requestSetupReroll('p_0', m.setupRevision).error);
    assert.deepEqual(m.crisis.bans, { core, addon, bosses, types });
    assert.deepEqual(new Set(m.factions), new Set(options.types.slice(5)));
    const off = new Set(core.concat(addon));
    const allowed = options.core.find(id => !off.has(id));
    assert.deepEqual(new Set(m.disabledBonds), off);
    const excluded = (...bonds) => m.chessExcluded({ bonds });
    assert.equal(excluded('ursusShip', 'arcaneShip'), true);
    assert.equal(excluded('raidShip'), true);
    assert.equal(excluded('arcaneShip', 'raidShip'), false);
    assert.equal(excluded(addon[1], 'raidShip'), true);
    assert.equal(excluded(allowed, 'raidShip'), false);
    const expected = m.gd.visibleChess.filter(id => m.gd.bondsExclude(m.gd.chess(id), off));
    assert.ok(expected.length > 0);
    assert.deepEqual(m.publicView().bannedChess, expected);
    assert.ok(expected.every(id => !m.pool.entries.has(id)));
    assert.deepEqual(h.logs.error, []);
    m.dispose();
  });
}

test('crisis still requires a guard and rejects duplicate or out-of-range guard seats', () => {
  assert.throws(() => start(versions[0], { seats: [] }), /seats required/);
  for (const indices of [[0, 0], [-1], [4], [0, 1, 2, 3, 4]]) {
    const seats = indices.map((seat, i) => ({ seat, playerId: 'guard_' + i, name: 'Guard', isBot: false, connected: true }));
    assert.throws(() => start(versions[0], { seats }), /Invalid crisis room/);
  }
});

test('one human guard and a commander resolve 20 ballots, ready and settle one real field without bots', t => {
  const guard = 'p_3';
  const seats = [{ seat: 3, playerId: guard, name: 'Guard', isBot: false, connected: true }];
  const h = start(versions[0], { seats, fake: false, captureFrames: false });
  const { m, sched } = h;
  t.after(() => m.dispose());
  assert.deepEqual(m.publicView().players.map(p => [p.playerId, p.seat, p.isBot]), [[guard, 3, false]]);
  const { bosses, types, core, addon } = m.crisis.options;
  const opened = sched.now();
  for (let i = 0; i < 10; i++) {
    const turn = 2 * i + 1;
    assert.deepEqual(m.publicView().crisis.voters, [guard]);
    assert.ok(send(m, guard, i < 5 ? ban(turn, 'bosses', bosses[i]) : ban(turn, 'types', types[i - 5])).ok);
    assert.deepEqual(m.publicView().crisis.voters, [enemy]);
    assert.ok(send(m, enemy, i < 5 ? ban(turn + 1, 'core', core[i]) : ban(turn + 1, 'addon', addon[i - 5])).ok);
  }
  assert.equal(sched.now(), opened);
  assert.equal(m.crisis.history.length, 20);
  assert.equal(m.crisis.step, 'play');

  h.toPrep(1);
  const deadline = m.deadline;
  const lp = h.ps(guard).lp;
  assert.equal(deadline - sched.now(), 80000);
  assert.ok(m.handle(guard, { t: 'g.ready', ready: true }).ok);
  sched.advance(1);
  assert.equal(m.phase, PHASE.PREP);
  assert.ok(send(m, enemy, { action: 'ready', round: 1, ready: true }).ok);
  h.runToPhase(PHASE.COMBAT, 1);
  assert.ok(sched.now() < deadline);
  assert.deepEqual(m.fields.map(f => f.players), [[guard]]);
  h.runToPhase(PHASE.SETTLE, 1);
  const loss = lp - h.ps(guard).lp;
  assert.ok(loss > 0); // Empty board, no second defender to rescue the leaks.
  assert.equal(m.uniteResultView, null);
  h.toPrep(2);
  assert.equal(h.lastTo(enemy, 'm.crisis').lossBonus, loss);
  assert.deepEqual(h.logs.error, []);
  assert.deepEqual(h.badFrames, []);
});

test('one AI guard auto-bans and fights the last leader alone', t => {
  const h = start(versions[1], { humans: 0, bots: 1, script: () => ({ bossDps: 1e9 }) });
  const { m } = h;
  t.after(() => m.dispose());
  assert.equal(m.crisis.turn, 2);
  assert.deepEqual(m.publicView().crisis.voters, [enemy]);
  h.runToPhase(PHASE.PREP, 14);
  assert.equal(m.crisis.history.length, 20);
  assert.deepEqual(m.publicView().bossPairs, [['ai_0']]);
  const result = h.runToEnd();
  assert.deepEqual(result.players.map(p => p.playerId), ['ai_0']);
  assert.equal(h.lastTo(enemy, 'm.result').crisis.defenderVictory, true);
  assert.deepEqual(h.logs.error, []);
  assert.deepEqual(h.badFrames, []);
});

test('ties and timeout picks use only a per-turn stream and preserve the remaining category quotas', t => {
  const runs = [];
  for (const order of [[0, 1, 2, 3], [3, 2, 1, 0]]) {
    const h = start(versions[1], { seed: 810 });
    const { m, sched } = h;
    t.after(() => m.dispose());
    const { options } = m.crisis;
    const state = () => [m.rngDraft.state(), m.rngWaves.state()];
    const before = state();
    const a = ban(1, 'types', options.types[0]);
    const b = ban(1, 'bosses', options.bosses[0]);
    sched.advance(19800);
    for (const i of order) assert.ok(send(m, 'p_' + i, i % 2 ? a : b).ok);
    assert.ok([a.id, b.id].includes(m.crisis.history[0].id));
    assert.equal(m.deadline, sched.now() + 20000);
    sched.advance(19999);
    assert.equal(m.crisis.turn, 2); // first timer was cancelled
    sched.advance(1);
    assert.equal(m.crisis.turn, 3);
    const lone = options.bosses.at(-1);
    assert.ok(send(m, 'p_2', ban(3, 'bosses', lone)).ok);
    sched.advance(20000);
    assert.equal(m.crisis.history[2].id, lone);
    sched.advance(17 * 20000);
    assert.equal(m.crisis.step, 'play');
    assert.deepEqual(state(), before);
    assert.equal(m.crisis.history.length, 20);
    for (const [kind, ids] of Object.entries(m.crisis.bans)) {
      assert.equal(new Set(ids).size, 5);
      assert.ok(ids.every(id => options[kind].includes(id)));
    }
    runs.push(m.crisis.history);
    assert.deepEqual(h.logs.error, []);
  }
  assert.deepEqual(runs[0], runs[1]);
});

test('only seated human guards see current confirmed votes, including on resync, and each new hand clears them', t => {
  const h = start(versions[1]);
  const { m, sched } = h;
  t.after(() => m.dispose());
  const { id, options: { bosses, types, core } } = m.crisis;
  const guards = m.publicView().crisis.voters;
  const ballot = pid => h.lastTo(pid, 'm.private').crisisBallot;
  for (const pid of guards) assert.deepEqual(ballot(pid), { id, turn: 1, votes: [] });
  const boss = ban(1, 'bosses', bosses[0]);
  const type = ban(1, 'types', types[0]);
  assert.ok(send(m, 'p_1', boss).ok);
  const first = ballot('p_3');
  assert.ok(send(m, 'p_0', boss).ok);
  assert.ok(send(m, 'p_2', type).ok);
  assert.ok(send(m, 'p_2', boss).error);
  const votes = [
    { playerId: 'p_1', kind: 'bosses', id: bosses[0] },
    { playerId: 'p_0', kind: 'bosses', id: bosses[0] },
    { playerId: 'p_2', kind: 'types', id: types[0] },
  ];
  for (const pid of guards) assert.deepEqual(ballot(pid), { id, turn: 1, votes });
  m.addSpectator('observer');
  m.onDisconnect(enemy);
  m.onReconnect(enemy);
  h.flushAll();
  for (const pid of [enemy, 'observer']) {
    assert.ok(send(m, pid, boss).error);
    assert.equal(h.lastTo(pid, 'm.private'), null);
    assert.equal(h.lastTo(pid, 'm.crisis'), null);
    assert.equal(h.lastTo(pid, 'm.public').crisis.turn, 1);
  }
  for (const msg of [...h.bc, ...h.sent.filter(([pid]) => !guards.includes(pid)).map(([, msg]) => msg)]) {
    assert.equal(msg.crisisBallot, undefined);
    assert.equal(msg.crisis?.votes, undefined);
    assert.equal(msg.crisis?.crisisBallot, undefined);
  }
  assert.ok(send(m, 'p_3', boss).ok);
  assert.deepEqual(m.crisis.history, [{ kind: 'bosses', id: bosses[0] }]);
  for (const pid of guards) assert.equal(ballot(pid), undefined);
  assert.ok(send(m, enemy, ban(2, 'core', core[0])).ok);
  for (const pid of guards) assert.deepEqual(ballot(pid), { id, turn: 3, votes: [] });
  assert.ok(send(m, 'p_0', ban(3, 'types', types[0])).ok);
  sched.advance(20000);
  for (const pid of guards) assert.equal(ballot(pid), undefined);
  assert.deepEqual(first, { id, turn: 1, votes: votes.slice(0, 1) }); // Do not mutate old delta bases.
  assert.deepEqual(h.logs.error, []);
  assert.deepEqual(h.badFrames, []);
});

test('a dropped voter keeps a cast ballot, a departed one abstains, and the last pending disconnect unlocks the next turn', t => {
  const h = start(versions[0], { humans: 3, bots: 1 });
  const { m, sched } = h;
  t.after(() => m.dispose());
  const { bosses, core, types } = m.crisis.options;
  const pick = ban(1, 'types', types[0]);
  const cast = [{ playerId: 'p_0', kind: 'types', id: types[0] }];
  assert.ok(send(m, 'ai_0', pick).error);
  assert.ok(send(m, 'p_0', pick).ok);
  assert.equal(m.players.get('ai_0').privateView().crisisBallot, undefined);
  m.onDisconnect('p_0');
  assert.deepEqual(m.publicView().crisis.voters, ['p_1', 'p_2']);
  assert.deepEqual(h.lastTo('p_2', 'm.private').crisisBallot.votes, cast);
  m.onReconnect('p_0');
  assert.deepEqual(h.lastTo('p_0', 'm.private').crisisBallot.votes, cast);
  const snapshot = h.lastTo('p_0', 'm.public').crisis;
  assert.deepEqual(snapshot.submitted, ['p_0']);
  assert.equal(snapshot.turn, 1);
  assert.ok(send(m, 'p_0', ban(1, 'bosses', bosses[1])).error);
  assert.ok(send(m, 'p_1', ban(1, 'bosses', bosses[0])).ok);
  assert.equal(h.lastTo('p_2', 'm.private').crisisBallot.votes.length, 2);
  m.onLeave('p_1');
  assert.deepEqual(m.publicView().crisis.submitted, ['p_0']);
  assert.deepEqual(h.lastTo('p_2', 'm.private').crisisBallot.votes, cast);
  m.onDisconnect('p_2');
  assert.equal(m.crisis.turn, 2);
  assert.deepEqual(m.crisis.bans.types, [types[0]]);
  m.onDisconnect(enemy);
  const attack = ban(2, 'core', core[0]);
  assert.ok(send(m, enemy, attack).error);
  sched.advance(1000);
  m.onReconnect(enemy);
  const resumed = h.lastTo(enemy, 'm.public');
  assert.equal(resumed.deadline, sched.now() + 19000);
  assert.equal(resumed.crisis.side, 'attack');
  assert.deepEqual(resumed.crisis.history, [{ kind: 'types', id: types[0] }]);
  assert.ok(send(m, enemy, attack).ok);
  m.onDisconnect('p_0');
  assert.equal(m.crisis.turn, 3); // reconnectable defenders still have time to vote
  sched.advance(5000);
  m.onReconnect('p_2');
  assert.ok(send(m, 'p_2', ban(3, 'bosses', bosses[0])).ok);
  assert.equal(m.crisis.turn, 4);
  assert.deepEqual(m.crisis.bans.bosses, [bosses[0]]);
  assert.deepEqual(h.logs.error, []);
});

test('AI guards act immediately without consuming any of the commander clock', t => {
  const h = start(versions[1], { humans: 0, bots: 4 });
  const { m, sched } = h;
  t.after(() => m.dispose());
  const { core, addon } = m.crisis.options;
  for (let i = 0; i < 10; i++) {
    const turn = 2 * i + 2;
    const c = m.publicView().crisis;
    assert.equal(c.turn, turn);
    assert.equal(c.side, 'attack');
    assert.equal(c.history.length, turn - 1);
    assert.equal(m.deadline - sched.now(), 20000);
    sched.advance(40);
    assert.ok(send(m, enemy, i < 5 ? ban(turn, 'core', core[i]) : ban(turn, 'addon', addon[i - 5])).ok);
  }
  assert.equal(m.crisis.step, 'play');
  assert.equal(m.crisis.bosses.length, 5);
  assert.equal(m.crisis.allowedTypes.length, 4);
  assert.deepEqual(h.logs.error, []);
});

test('all four ready still wait for the commander. Stale commands, cross-role edits and late purchases fail', () => {
  const h = start(versions[1]).runToPhase(PHASE.PREP, 1);
  const { m } = h;
  assert.equal(m.deadline - h.sched.now(), 80000);
  const view = h.lastTo(enemy, 'm.crisis');
  assert.equal(view.points, 1);
  assert.equal(view.timeLimit, 120);
  assert.equal(m.gd.combatTimeLimit(1), 240);
  assert.equal(h.lastTo(enemy, 'm.private'), null);
  assert.equal(h.lastTo('p_1', 'm.crisis'), null);
  assert.ok(m.handle(enemy, { t: 'g.buy', slot: 0 }).error);
  const lock = { action: 'ready', ready: true, round: 1 };
  assert.ok(send(m, 'p_1', lock).error);
  assert.ok(send(m, enemy, { ...lock, matchId: 'old' }).error);
  assert.ok(send(m, enemy, { ...lock, round: 2 }).error);
  for (const ps of m.order) ps.ready = true;
  m.maybeEndPrep();
  h.sched.advance(1);
  assert.equal(m.phase, PHASE.PREP);
  assert.ok(send(m, enemy, lock).ok);
  assert.equal(m.crisis.wave.spent, view.budget);
  assert.ok(send(m, enemy, { action: 'save', round: 1, rows: [] }).error);
  assert.ok(send(m, enemy, { ...lock, ready: false }).ok);
  assert.equal(m.crisis.wave.spent, 0);
  h.sched.advance(1);
  assert.equal(m.phase, PHASE.PREP);
  assert.ok(send(m, enemy, lock).ok);
  h.runToPhase(PHASE.COMBAT);
  assert.ok(send(m, enemy, { action: 'save', round: 1, rows: [] }).error);
  assert.deepEqual(h.logs.error, []);
  m.dispose();
});

test('only round 14 offers the remaining five leaders, free with the full escort budget and no hidden round', () => {
  const h = start(versions[0], { script: () => ({ bossDps: 1e9 }) });
  const { m } = h;
  h.runToPhase(PHASE.PREP, 13);
  assert.equal(m.bossId, null);
  assert.ok(h.run(() => m.crisis.step === 'leader'));
  assert.equal(m.publicView().round, 14);
  assert.equal(m.deadline - h.sched.now(), 25000);
  assert.equal(m.publicView().crisis.bosses.length, 5);
  const bossId = m.crisis.bosses[4];
  assert.ok(send(m, 'p_1', { action: 'leader', bossId }).error);
  assert.ok(send(m, enemy, { action: 'leader', bossId: m.crisis.bans.bosses[0] }).error);
  assert.ok(send(m, enemy, { action: 'leader', bossId }).ok);
  h.runToPhase(PHASE.PREP, 14);
  assert.equal(m.bossId, bossId);
  assert.equal(m.deadline - h.sched.now(), 80000);
  assert.ok(m.bossWaves.every(g => g.wave.spawns.some(s => s.tag === 'boss')));
  assert.equal(m.crisis.wave.spent, 0);
  const result = h.runToEnd();
  assert.equal(result.difficulty, 'CRISIS');
  assert.equal(result.victory, true);
  assert.equal(result.hiddenReached, false);
  assert.equal(m.round, 14);
  assert.equal(h.lastTo(enemy, 'm.result').crisis.defenderVictory, true);
  assert.deepEqual(h.logs.error, []);
  assert.deepEqual(h.badFrames, []);
});

test('timeout selects a legal leader. A surviving leader wins after 120 real seconds', () => {
  const h = start(versions[1]);
  const result = h.runToEnd();
  assert.equal(h.m.round, 14);
  assert.equal(h.m.bossId, h.m.crisis.bosses[0]);
  assert.equal(h.m.gd.bossLevelTime(14), 120);
  assert.equal(h.m.fields[0].battle.timeLimit, 240);
  assert.equal(h.m.fields[0].battle.time, 240);
  assert.equal(result.crisis.defenderVictory, false);
  assert.deepEqual(h.logs.error, []);
});

test('a dropped connection keeps the seat, but a commander who quits concedes', () => {
  const h = start(versions[1]);
  h.m.onDisconnect(enemy);
  assert.equal(h.ended, null);
  h.m.onReconnect(enemy);
  assert.equal(h.lastTo(enemy, 'm.public').crisis.connected, true);
  h.m.onLeave(enemy);
  assert.equal(h.ended.reason, 'commanderLeft');
  assert.equal(h.ended.victory, true);
  assert.equal(h.endedCount, 1);
  assert.deepEqual(h.logs.error, []);
});
