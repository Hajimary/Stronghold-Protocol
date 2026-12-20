import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNITED, UNITED_CAP } from '../../shared/united.js';
import { BELLONE, YOUNG } from '../../shared/bellone.js';
import { ERR, GEO, PHASE } from '../../shared/constants.js';
import { validateC2S } from '../../shared/protocol.js';
import { getData, getVersionData, setData } from '../../server/data.js';
import { Match } from '../../server/match/Match.js';
import { VirtualScheduler } from '../../server/match/scheduler.js';
import { replayTestMatch } from '../../server/match/testReplay.js';
import { restartCombat } from '../../server/match/adminRestart.js';
import { planUnite } from '../../server/match/unite.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { give, makeMatch } from './harness.js';

const deploy = (battleId, uid, [row, col], dir = 'UP') => ({ t: 'g.unitedDeploy', battleId, uid, row, col, dir });
const recall = (battleId, uid) => ({ t: 'g.unitedRecall', battleId, uid });

test('live deployment validates the field id, prep uid, integral board coordinates and required facing', () => {
  const good = deploy('abcd.1.2', 9, [9, 5]);
  for (const dir of ['UP', 'RIGHT', 'DOWN', 'LEFT']) assert.equal(validateC2S({ ...good, dir }), null);
  assert.equal(validateC2S(recall(good.battleId, 9)), null);
  for (const bad of [{ battleId: '' }, { uid: 0 }, { uid: '9' }, { row: -1 }, { col: 3.5 },
    { row: GEO.ROWS }, { col: GEO.COLS }, { dir: undefined }, { dir: 'down' }]) {
    assert.ok(validateC2S({ ...good, ...bad }));
  }
  assert.ok(validateC2S(recall(null, 9)));
  assert.ok(validateC2S(recall(good.battleId, 3.5)));
});

function setup(t, solo, peerBand = null) {
  const data = getVersionData(solo ? 'act3autochess@V3_1' : 'act3autochess@V3_1_1');
  setGameData(data);
  const h = makeMatch({ data, humans: solo ? 1 : 2, mode: solo ? 'solo' : 'coop',
    modeId: solo ? 'mode_single_12' : 'mode_multi_normal', seed: 11, instant: false,
    clientCombat: true, clients: false, spectators: ['viewer'], checkFrames: true }).start();
  const m = h.m;
  t.after(() => { m.dispose(); setGameData(null); });
  h.setStage('act3autochess_m12');
  assert.ok(h.drive(() => m.phase === PHASE.BAND_DRAFT));
  const owner = m.draftTurn();
  assert.ok(m.handle(owner, { t: 'g.band', bandId: UNITED }).ok);
  const peer = solo ? null : m.draftTurn();
  if (peer) assert.ok(m.handle(peer, { t: 'g.band', bandId: peerBand ?? m.defaultBand(peer) }).ok);
  h.toPrep();
  assert.equal(m.publicView().combatMode, 'server');
  const ps = h.ps(owner);
  const hand = give(m, ps, 'chess_char_1_02_a');
  const ally = peer ? give(m, h.ps(peer), 'chess_char_1_02_a') : null;
  if (peerBand === BELLONE) {
    const { uid } = h.ps(peer).allChess().find(p => p.id === YOUNG);
    assert.ok(m.handle(peer, { t: 'g.move', uid, to: { area: 'board', row: 9, col: 3 } }).ok);
  }
  assert.equal(m.handle(owner, recall('not-yet', hand.uid)).error, ERR.WRONG_PHASE);
  for (const id of m.players.keys()) assert.ok(m.handle(id, { t: 'g.ready', ready: true }).ok);
  h.runToPhase(PHASE.COMBAT);
  h.sched.advance(150);
  const { battleId, fieldId } = h.lastTo(owner, 'm.field');
  const snap = () => h.lastTo(owner, 'b.snap').united;
  const entry = () => snap().roster.find(p => p.uid === hand.uid);
  assert.ok(battleId);
  assert.equal(snap().battleId, battleId);
  assert.equal(snap().cap, UNITED_CAP);
  assert.equal(entry().id, hand.id);
  assert.equal(entry().cooldown, 0);
  assert.ok(entry().tiles.length);
  return { h, m, ps, owner, peer, ally, hand, battleId, fieldId, snap, entry };
}

test('a server-run battle keeps the bench private, restores it on reconnect and rejects stale orders after a restart', t => {
  const { h, m, ps, owner, hand, battleId, snap, entry } = setup(t, true);
  const tile = entry().tiles[0];
  const place = deploy(battleId, hand.uid, tile);
  const back = recall(battleId, hand.uid);
  const before = snap().count;
  assert.equal(h.lastTo('viewer', 'b.snap').united, undefined);
  assert.equal(m.handle('viewer', place).error, ERR.SPECTATOR);
  assert.ok(m.handle(owner, { t: 'g.pause', on: true }).ok);
  assert.equal(m.handle(owner, place).error, ERR.WRONG_PHASE);
  assert.ok(m.handle(owner, { t: 'g.pause', on: false }).ok);
  assert.equal(m.handle(owner, deploy(battleId, hand.uid, [0, 0])).error, ERR.BAD_TILE);
  assert.ok(m.handle(owner, place).ok);
  assert.ok(m.handle(owner, place).error);
  h.sched.advance(150);
  assert.equal(snap().count, before + 1);
  assert.deepEqual([entry().row, entry().col], tile);
  const unitId = entry().unitId;
  assert.ok(h.lastTo('viewer', 'b.snap').units.some(row => row[0] === unitId));
  assert.equal(h.lastTo('viewer', 'b.snap').united, undefined);
  m.onDisconnect(owner);
  assert.equal(m.handle(owner, back).error, ERR.BAD_TARGET);
  m.onReconnect(owner);
  assert.equal(h.lastTo(owner, 'm.field').battleId, battleId);
  assert.equal(entry().unitId, unitId);
  assert.ok(m.handle(owner, back).ok);
  assert.equal(m.handle(owner, back).error, ERR.BAD_TARGET);
  h.sched.advance(150);
  assert.equal(snap().count, before);
  assert.equal(entry().unitId, null);
  assert.ok(ps.hand.includes(hand), 'the prep bench is unchanged');
  restartCombat(m, ps);
  h.sched.advance(150);
  assert.notEqual(snap().battleId, battleId);
  assert.equal(entry().cooldown, 0);
  assert.equal(m.handle(owner, place).error, ERR.BAD_TARGET);
  assert.ok(m.handle(owner, { ...place, battleId: snap().battleId }).ok);
  assert.deepEqual(h.logs.error, []);
  assert.deepEqual(h.badFrames, []);
});

test('watching a teammate never grants access to their battle controls or roster', t => {
  const { h, m, owner, peer, hand, ally, battleId, fieldId, entry } = setup(t, false);
  const place = deploy(battleId, hand.uid, entry().tiles[0]);
  assert.ok(m.handle(peer, { t: 'g.watch', fieldId }).ok);
  assert.equal(h.lastTo(peer, 'b.snap').united, undefined);
  assert.equal(m.handle(peer, { ...place, playerId: owner }).error, ERR.BAD_TARGET);
  assert.ok(m.handle(owner, { ...place, uid: ally.uid }).error);
  assert.ok(m.handle(owner, { t: 'g.watch', fieldId: 'n:' + peer }).ok);
  assert.equal(h.lastTo(owner, 'b.snap').united, undefined);
  assert.equal(m.handle(owner, place).error, ERR.BAD_TARGET);
  assert.ok(m.handle(owner, { t: 'g.watch', fieldId }).ok);
  assert.ok(m.handle(owner, place).ok);
  h.sched.advance(150);
  assert.ok(entry().unitId != null);
  assert.equal(h.lastTo(peer, 'b.snap').united, undefined);
  assert.deepEqual(h.logs.error, []);
  assert.deepEqual(h.badFrames, []);
});

for (const kind of ['unite', 'boss', 'hidden']) {
  test(kind + ' uses the live board and a new battle id, with no cross-seat deployment or recall', t => {
    const { h, m, owner, peer, hand, ally, battleId: previous, entry } = setup(t, false, kind === 'hidden' ? BELLONE : null);
    m.runner.stop();
    if (kind === 'unite') {
      const enemyKey = m.wave.spawns[0].enemyKey;
      m.lastResults = new Map([[owner, { perfect: true }], [peer, { leaked: [{ enemyKey }] }]]);
      m.startUnite(planUnite(m, m.lastResults));
    } else {
      m.round = kind === 'hidden' ? m.gd.hiddenRound : m.gd.bossRound;
      m.bossPairs = [[peer, owner]];
      if (kind === 'hidden') m._openTeamLp();
      m.startFinalAssault(kind === 'hidden');
    }
    h.sched.advance(150);
    const { battleId } = h.lastTo(owner, 'm.field');
    assert.ok(battleId && battleId !== previous);
    assert.equal(h.lastTo(peer, 'b.snap').united, undefined);
    if (kind === 'hidden') {
      assert.equal(h.lastTo(peer, 'm.field').battleId, battleId);
      assert.equal(h.lastTo(owner, 'b.snap').belloneTiles, undefined);
      const [row, col] = h.lastTo(peer, 'b.snap').belloneTiles[0];
      const move = { t: 'g.belloneMove', battleId, row, col };
      assert.equal(m.handle(owner, move).error, ERR.BAD_TARGET);
      assert.ok(m.handle(peer, move).ok);
    }
    const tile = entry().tiles[0];
    assert.ok(tile);
    if (kind !== 'unite') {
      assert.ok(tile[0] < 7 && tile[1] >= 10, 'right-side boss coordinates');
      assert.ok(m.handle(owner, deploy(battleId, hand.uid, [tile[0], 3])).error);
    }
    const place = deploy(battleId, hand.uid, tile, 'LEFT');
    assert.ok(m.handle(owner, { ...place, battleId: previous }).error);
    assert.ok(m.handle(owner, { ...place, uid: ally.uid }).error);
    assert.equal(m.handle(peer, place).error, ERR.BAD_TARGET);
    assert.ok(m.handle(owner, place).ok);
    h.sched.advance(150);
    assert.equal(m.fields[0].battle.unitAt(...tile)?.dir, 'LEFT');
    assert.equal(m.handle(peer, recall(battleId, hand.uid)).error, ERR.BAD_TARGET);
    assert.ok(m.handle(owner, recall(battleId, hand.uid)).ok);
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });
}

test('a recorded test match reproduces manual placement, recall and the live cooldown on reconnect', t => {
  const version = 'act3autochess@V3_1_1';
  const original = getData(), data = getVersionData(version);
  setData(data);
  setGameData(data);
  t.after(() => { setData(original); setGameData(null); });
  const scheduler = new VirtualScheduler({ instantCombat: false });
  const journal = [];
  const prefix = '[test-input TEST] ';
  const log = { info(line) { if (line.startsWith(prefix)) journal.push(JSON.parse(line.slice(prefix.length))); } };
  const owner = 'p';
  const seen = [];
  const record = out => (pid, msg) => {
    if (pid === owner && msg.t === 'b.snap' && msg.united) out.push(msg.united);
  };
  const m = new Match({ roomCode: 'TEST', test: true, hostId: owner, version, data, log, scheduler,
    clientCombat: true, mode: 'solo', difficulty: 'NORMAL', modeId: 'mode_single_12', seed: 11,
    seats: [{ playerId: owner, seat: 0, name: 'P', connected: true }], send: record(seen),
    broadcast() {}, onEnd() {} });
  t.after(() => m.dispose());
  const act = msg => assert.deepEqual(m.handle(owner, msg), { ok: true });
  const until = phase => assert.ok(scheduler.runUntil(() => m.phase === phase));
  m.start();
  act({ t: 'g.infoReady' });
  until(PHASE.BAND_DRAFT);
  act({ t: 'g.band', bandId: UNITED });
  until(PHASE.CUSTOM_CHECK);
  act({ t: 'g.diyBring', slots: [] });
  until(PHASE.PREP);
  act({ t: 'g.buy', slot: 0 });
  act({ t: 'g.ready', ready: true });
  until(PHASE.COMBAT);
  scheduler.advance(200);
  const { battleId, roster } = seen.at(-1);
  const { uid, tiles } = roster.find(e => e.tiles.length);
  act(deploy(battleId, uid, tiles[0]));
  scheduler.advance(200);
  assert.ok(seen.at(-1).roster.find(e => e.uid === uid).unitId != null);
  act(recall(battleId, uid));
  scheduler.advance(200);
  m.onDisconnect(owner);
  m.onReconnect(owner);
  assert.ok(seen.at(-1).roster.find(e => e.uid === uid).cooldown > 0);
  const replayed = [];
  const copy = replayTestMatch(data, journal, { send: record(replayed) });
  t.after(() => copy.dispose());
  assert.deepEqual(replayed, seen);
  assert.equal(copy.errorCount, 0);
});
