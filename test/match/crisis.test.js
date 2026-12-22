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

for (const version of versions) {
  test(version + ' secret votes, core-first exclusion and every-addon exclusion use normal regulation rules', () => {
    const h = start(version);
    const { m } = h;
    const { options } = m.crisis;
    assert.equal(m.players.size, 4);
    assert.equal(m.clientCombat, false);
    assert.equal(m.publicView().difficulty, 'CRISIS');
    assert.equal(m.deadline - h.sched.now(), 60000);
    assert.equal(m.publicView().crisis.voters.length, 4);
    assert.equal(options.bosses.length, 10);
    assert.equal(options.types.length, 9);
    assert.ok(m.handle('p_0', { t: 'g.infoReady' }).error);
    const core = ['ursusShip', ...options.core.filter(id => id !== 'ursusShip').slice(0, 4)];
    const addon = ['raidShip', ...options.addon.filter(id => !['raidShip', 'arcaneShip'].includes(id)).slice(0, 4)];
    const attack = { action: 'ban', core, addon };
    const defense = { action: 'ban', bosses: options.bosses.slice(0, 5), types: options.types.slice(0, 5) };
    assert.ok(validateC2S(message(m, { ...attack, core: core.slice(1) })));
    assert.ok(validateC2S(message(m, { ...attack, addon: Array(5).fill('raidShip') })));
    assert.ok(send(m, enemy, defense).error);
    assert.ok(send(m, 'p_1', attack).error);
    assert.ok(send(m, enemy, { ...attack, core: [...core.slice(1), 'fake'] }).error);
    assert.ok(send(m, enemy, attack).ok);
    assert.ok(send(m, enemy, attack).error);
    assert.ok(send(m, 'p_0', { action: 'ban', bosses: options.bosses.slice(-5), types: options.types.slice(-5) }).ok);
    assert.equal(m.publicView().crisis.bans, null);
    assert.deepEqual(m.publicView().crisis.submitted, [enemy, 'p_0']);
    assert.ok(!Object.hasOwn(m.publicView().crisis, 'votes'));
    for (const id of ['p_1', 'p_2', 'p_3']) assert.ok(send(m, id, defense).ok);
    assert.equal(m.crisis.step, 'play');
    assert.equal(m.phase, PHASE.INFO_CHECK);
    assert.equal(m.bossId, null);
    assert.ok(send(m, enemy, { action: 'leader', bossId: m.crisis.bosses[0] }).error);
    assert.ok(m.requestSetupReroll('p_0', m.setupRevision).error);
    assert.deepEqual(new Set(m.crisis.bans.bosses), new Set(defense.bosses));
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
