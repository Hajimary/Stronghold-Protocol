import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BELLONE, YOUNG, YOUNG_ELITE } from '../../shared/bellone.js';
import { ERR, PHASE } from '../../shared/constants.js';
import { validateC2S } from '../../shared/protocol.js';
import { getVersionData } from '../../server/data.js';
import { restartCombat } from '../../server/match/adminRestart.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { belloneTargets, orderBelloneWalk } from '../../server/sim/belloneWalk.js';
import { give, makeMatch } from './harness.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const intent = (battleId, row, col) => ({ t: 'g.belloneMove', battleId, row, col });

test('Bellone movement protocol requires a battle id and integral stage coordinates', () => {
  assert.equal(validateC2S(intent('abc.1.2', 9, 4)), null);
  for (const msg of [intent(null, 9, 4), intent('', 9, 4), intent('x', 1.4, 4), intent('x', -1, 3), intent('x', 9, 21)]) {
    assert.ok(validateC2S(msg));
  }
});

test('server-run Bellone: a private movement UI, shared positions, pause, reconnect and stale battle rejection', t => {
  const data = getVersionData('act3autochess@V3_1');
  setGameData(data);
  t.after(() => setGameData(null));
  const id = 'p_0';
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11, instant: false,
    clientCombat: true, clients: false, spectators: ['viewer'], checkFrames: true }).start();
  const m = h.m;
  t.after(() => m.dispose());
  h.setStage('act3autochess_m12').toPrep(1, { band: BELLONE });
  assert.equal(m.publicView().combatMode, 'server');
  const ps = h.ps(id);
  const piece = ps.allChess().find(p => p.id === YOUNG);
  assert.equal(m.handle(id, intent('x', 9, 4)).error, ERR.WRONG_PHASE);
  assert.ok(m.handle(id, { t: 'g.move', uid: piece.uid, to: { area: 'board', row: 9, col: 3 } }).ok);
  const ally = give(m, ps, 'chess_char_1_02_a', 'board', [9, 4]);
  assert.ok(m.handle(id, { t: 'g.ready', ready: true }).ok);
  h.runToPhase(PHASE.COMBAT);
  const { battleId, belloneMover } = h.lastTo(id, 'm.field');
  const msg = intent(battleId, 9, 5);
  assert.equal(validateC2S(msg), null);
  assert.equal(h.lastTo('viewer', 'm.field').belloneMover, undefined);
  assert.equal(m.handle('viewer', msg).error, ERR.SPECTATOR);
  assert.equal(m.handle(id, msg).error, ERR.BAD_TARGET, 'no move before deployment');
  h.sched.advance(100);
  const snap = () => h.lastTo(id, 'b.snap');
  const pos = viewer => h.lastTo(viewer, 'b.snap').units.find(row => row[0] === belloneMover).slice(1, 3);
  assert.ok(snap().belloneTiles.some(([r, c]) => r === 9 && c === 5));
  assert.equal(m.fields[0].battle.unitAt(9, 4)?.uid, ally.uid);
  assert.ok(!snap().belloneTiles.some(([r, c]) => r === 9 && c === 4));
  assert.equal(m.handle(id, intent(battleId, 9, 4)).error, ERR.BAD_TILE);
  assert.equal(m.handle(id, intent(battleId, 9, 3)).error, ERR.BAD_TILE);
  assert.equal(m.handle(id, intent(battleId, 2, 3)).error, ERR.BAD_TILE);
  assert.ok(m.handle(id, msg).ok);
  h.sched.advance(200);
  assert.ok(pos(id)[0] > 3 && pos(id)[0] < 4);
  assert.deepEqual(pos(id), pos('viewer'));
  assert.deepEqual(snap().bellonePath, [[9, 4], [9, 5]]);
  assert.equal(h.lastTo('viewer', 'b.snap').belloneTiles, undefined);
  assert.equal(h.lastTo('viewer', 'b.snap').bellonePath, undefined);
  assert.ok(m.handle(id, { t: 'g.pause', on: true }).ok);
  assert.equal(m.handle(id, msg).error, ERR.WRONG_PHASE);
  assert.ok(m.handle(id, { t: 'g.pause', on: false }).ok);
  m.onDisconnect(id);
  h.sched.advance(100);
  m.onReconnect(id);
  assert.equal(h.lastTo(id, 'm.field').battleId, battleId);
  assert.deepEqual(snap().bellonePath.at(-1), [9, 5]);
  h.sched.advance(1000);
  assert.deepEqual(pos(id), [5, 9]);
  assert.equal(m.fields[0].battle.unitAt(9, 4)?.uid, ally.uid);
  assert.deepEqual(snap().bellonePath, []);
  assert.equal(ps.board.get('9,3'), piece, 'battle walking does not edit the prep board');
  restartCombat(m, ps);
  h.sched.advance(100);
  assert.notEqual(h.lastTo(id, 'm.field').battleId, battleId);
  assert.equal(m.handle(id, msg).error, ERR.BAD_TARGET);
  assert.deepEqual(pos(id), [3, 9]);
  assert.deepEqual(snap().bellonePath, []);
  assert.deepEqual(h.logs.error, []);
  assert.deepEqual(h.badFrames, []);
});

test('teammates can view the live field but cannot order its owner’s unit, including with a forged player id', t => {
  const data = getVersionData('act3autochess@V3_1_1');
  setGameData(data);
  t.after(() => setGameData(null));
  const h = makeMatch({ data, humans: 2, modeId: 'mode_multi_normal', seed: 11,
    instant: false, clientCombat: true, clients: false }).start();
  const m = h.m;
  t.after(() => m.dispose());
  h.setStage('act3autochess_m12');
  assert.ok(h.drive(() => m.phase === PHASE.BAND_DRAFT));
  const owner = m.draftTurn();
  assert.ok(m.handle(owner, { t: 'g.band', bandId: BELLONE }).ok);
  const peer = m.draftTurn();
  assert.ok(m.handle(peer, { t: 'g.band', bandId: m.defaultBand(peer) }).ok);
  h.toPrep(1);
  const piece = h.ps(owner).allChess().find(p => p.id === YOUNG);
  assert.ok(m.handle(owner, { t: 'g.move', uid: piece.uid, to: { area: 'board', row: 9, col: 3 } }).ok);
  for (const id of [owner, peer]) assert.ok(m.handle(id, { t: 'g.ready', ready: true }).ok);
  h.runToPhase(PHASE.COMBAT);
  h.sched.advance(100);
  const { battleId, fieldId } = h.lastTo(owner, 'm.field');
  const [row, col] = h.lastTo(owner, 'b.snap').belloneTiles[0];
  const msg = intent(battleId, row, col);
  assert.ok(m.handle(peer, { t: 'g.watch', fieldId }).ok);
  assert.equal(h.lastTo(peer, 'm.field').belloneMover, undefined);
  assert.equal(h.lastTo(peer, 'b.snap').belloneTiles, undefined);
  assert.equal(m.handle(peer, { ...msg, playerId: owner }).error, ERR.BAD_TARGET);
  assert.ok(m.handle(owner, { t: 'g.watch', fieldId: 'n:' + peer }).ok);
  assert.equal(m.handle(owner, msg).error, ERR.BAD_TARGET);
  assert.ok(m.handle(owner, { t: 'g.watch', fieldId }).ok);
  assert.ok(m.handle(owner, msg).ok);
});

function field(t, opts = {}) {
  const source = getVersionData('act3autochess@V3_1_1');
  setGameData(source);
  t.after(() => setGameData(null));
  const dummy = enemyRec({ key: 'dummy', hp: 1e9, atk: 0, speed: 0, mass: 0 });
  const data = new DataSource({ ...source, enemies: { ...source.enemies, dummy } });
  const h = makeBattle({ data, bandId: BELLONE, units: [{ chessId: YOUNG, row: 10, col: 4 }], ...opts });
  h.step();
  t.after(() => { h.invariants(); assert.deepEqual(h.b.errors, []); });
  return { h, b: h.b, u: h.unit(1) };
}

test('walk through the wolf pack without claiming its tile or changing its deployment', t => {
  const { h, b, u } = field(t);
  const wolf = b.unitAt(10, 5);
  assert.equal(wolf.defId, 'token_10028_vigil_wolf');
  const sequence = wolf.deploySeq;
  assert.equal(orderBelloneWalk(b, u, 10, 5), false);
  assert.ok(orderBelloneWalk(b, u, 10, 8));
  assert.deepEqual(u.mem.belloneWalk.path, [[10, 5], [10, 6], [10, 7], [10, 8]]);
  h.run(1);
  assert.deepEqual([u.y, u.x], [10, 5]);
  assert.equal(b.unitAt(10, 5), wolf);
  h.run(3);
  assert.equal(b.unitAt(10, 8), u);
  assert.equal(b.unitAt(10, 5), wolf);
  assert.equal(wolf.deploySeq, sequence);
});

test('walk around a device, reject walls and roads, change destination and refresh occupancy without redeploy', t => {
  const { h, b, u } = field(t);
  assert.ok(b.spawnDevice('test_device', 10, 6));
  assert.equal(orderBelloneWalk(b, u, 10, 6), false);
  const { deploySeq, dir, skill } = u;
  for (const [r, c] of [[10, 2], [10, 10], [10, 5], [10, 4], [10.5, 4]]) {
    assert.equal(orderBelloneWalk(b, u, r, c), false);
  }
  assert.ok(orderBelloneWalk(b, u, 10, 8));
  assert.deepEqual(u.mem.belloneWalk.path, [[11, 4], [11, 5], [11, 6], [11, 7], [11, 8], [10, 8]]);
  h.step(12);
  assert.equal(u.x, 4);
  assert.ok(Math.abs(u.y - 10.4) < 1e-6);
  assert.ok(orderBelloneWalk(b, u, 10, 3));
  h.step(12);
  assert.deepEqual([u.y, u.x], [10, 4], 'turns at the centre without cutting diagonally');
  h.step(18);
  assert.equal(b.unitAt(10, 3), u);
  assert.equal(b.unitAt(10, 4), null);
  h.step(12);
  assert.deepEqual([u.y, u.x, u.deploySeq, u.dir], [10, 3, deploySeq, dir]);
  assert.equal(u.skill, skill);
  assert.deepEqual(u.mem.belloneWalk.path, []);
});

test('block by the actual position mid-walk, respect capacity, attack and resume the new route on release', t => {
  const { h, b, u } = field(t);
  const e = h.spawn('dummy', { pos: [11, 4] });
  const extra = h.spawn('dummy', { pos: [11, 4] });
  assert.ok(orderBelloneWalk(b, u, 12, 4));
  h.step(20);
  assert.equal(e.blockedBy, u);
  assert.equal(extra.blockedBy, null);
  assert.equal(u.moving, false);
  assert.ok(u.y > 10 && u.y < 10.5, 'contact before crossing the tile boundary');
  const held = u.y;
  assert.ok(orderBelloneWalk(b, u, 11, 3));
  h.step(60);
  assert.equal(u.y, held);
  assert.ok(e.hp < e.s.maxHp);
  b.kill(e, u);
  h.step();
  assert.equal(extra.blockedBy, u);
  assert.equal(u.y, held);
  b.kill(extra, u);
  h.step(60);
  assert.deepEqual([u.y, u.x], [11, 3]);
});

test('a newly sealed route cannot move through a barrier or jump to an isolated tile', t => {
  const { h, b, u } = field(t);
  assert.ok(orderBelloneWalk(b, u, 12, 4));
  h.step(10);
  for (let c = 3; c <= 9; c++) b.setObstacle(11, c, true);
  assert.ok(!belloneTargets(b, u).some(([r]) => r === 12));
  assert.equal(orderBelloneWalk(b, u, 12, 4), false);
  h.step(30);
  assert.deepEqual([u.y, u.x], [10, 4]);
  assert.deepEqual(u.mem.belloneWalk.path, []);
});

for (const kind of ['unite', 'boss', 'hidden']) {
  test('elite walk stays on the right player’s valid deployment half in ' + kind, t => {
    const { b, u } = field(t, { kind, players: [{ playerId: 'p1', side: 'R', bandId: BELLONE,
      colOffset: kind === 'unite' ? 8 : 0, units: [{ uid: 1, chessId: YOUNG_ELITE, row: 10, col: 4 }] }] });
    const tiles = belloneTargets(b, u);
    assert.ok(tiles.length > 0);
    assert.ok(tiles.every(([r, c]) => c >= 10 && b.onOwnBoard(u.player, r, c) && b.grid.canStand(r, c)));
    assert.equal(orderBelloneWalk(b, u, kind === 'unite' ? 10 : 3, 4), false);
  });
}
