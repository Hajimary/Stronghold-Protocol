import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KNIGHT_BOND, LAST_KNIGHT } from '../../shared/lastKnight.js';
import { PHASE } from '../../shared/constants.js';
import { getVersionData } from '../../server/data.js';
import { uniteBattleOpts } from '../../server/match/unite.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { deployUnited, recallUnited, resetKnightCooldowns, unitedSnapshot } from '../../server/sim/unitedDeploy.js';
import { give, makeMatch, legalTileFor } from './harness.js';

const gravel = 'chess_char_2_06_a';
function setup(t, version) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11, instant: false,
    clientCombat: true, clients: false, spectators: ['viewer'], checkFrames: true }).start();
  t.after(() => { h.m.dispose(); setGameData(null); });
  h.setStage('act3autochess_m12');
  h.toPrep(1, { band: LAST_KNIGHT, maxSteps: 500 });
  assert.equal(h.m.order[0].bandId, LAST_KNIGHT);
  assert.equal(h.m.clientCombat, false);
  return h;
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' three benched knights activate Kazimierz before deployment and keep it through recall', t => {
    const h = setup(t, version);
    const { m } = h;
    const ps = m.order[0];
    const p = give(m, ps, gravel);
    give(m, ps, 'chess_char_1_04_a');
    assert.equal(ps.bonds[KNIGHT_BOND].active, false);
    give(m, ps, 'chess_char_4_12_a');
    const check = ({ count, active, tier }) => assert.deepEqual([count, active, tier], [3, true, 1]);
    check(ps.bonds[KNIGHT_BOND]);
    assert.equal(ps.deployCount, 0);
    check(ps.battleInput().bonds[KNIGHT_BOND]);
    check(ps.privateView().bonds.find(b => b.bondId === KNIGHT_BOND));
    check(m.publicView().players.find(player => player.playerId === ps.playerId).bonds.find(b => b.bondId === KNIGHT_BOND));
    assert.ok(h.drive(() => m.phase === PHASE.COMBAT));
    h.sched.advance(150);
    const { battleId } = h.lastTo(ps.playerId, 'm.field');
    const { battle } = m.fields[0];
    const live = () => battle.getPlayer(ps.playerId).bonds[KNIGHT_BOND];
    check(live());
    const roster = h.lastTo(ps.playerId, 'b.snap').united.roster;
    const [row, col] = roster.find(card => card.uid === p.uid).tiles[0];
    assert.ok(m.handle(ps.playerId, { t: 'g.unitedDeploy', battleId, uid: p.uid, row, col, dir: 'LEFT' }).ok);
    check(live());
    assert.ok(battle.allyUnits.find(u => u.uid === p.uid).findBuff('bond:kazimierz'));
    assert.ok(m.handle(ps.playerId, { t: 'g.unitedRecall', battleId, uid: p.uid }).ok);
    check(live());
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });

  test(version + ' a Kazimierz item pairing gives its owner a private full HP return after defeat', t => {
    const h = setup(t, version);
    const { m } = h;
    const ps = m.order[0];
    const owner = ps.playerId;
    const guest = give(m, ps, 'chess_char_1_02_a');
    for (const id of ['chess_item_4_04_e_a', 'chess_item_6_03_e_a']) {
      assert.ok(ps.equip(ps.acquireItem(id, { silent: true }).uid, guest.uid).ok);
    }
    const [row, col] = legalTileFor(m, ps, guest.id);
    assert.ok(ps.move(guest.uid, { area: 'board', row, col }).ok);
    assert.ok(h.drive(() => m.phase === PHASE.COMBAT));
    h.sched.advance(150);
    const { battleId } = h.lastTo(owner, 'm.field');
    const { battle } = m.fields[0];
    const u = battle.allyUnits.find(x => x.uid === guest.uid);
    assert.equal(u.knightStars, undefined);
    const recall = { t: 'g.unitedRecall', battleId, uid: guest.uid };
    assert.ok(m.handle(owner, recall).error);
    battle.kill(u);
    h.sched.advance(150);
    const card = h.lastTo(owner, 'b.snap').united.roster.find(e => e.uid === guest.uid);
    assert.equal(card.hpPct, 1);
    assert.equal(card.hp, undefined);
    assert.ok(card.cooldown > 0);
    assert.equal(h.lastTo('viewer', 'b.snap').united, undefined);
    assert.equal(battle.isReservedTile(row, col), false);
    const order = { t: 'g.unitedDeploy', battleId, uid: guest.uid, row, col, dir: 'RIGHT' };
    assert.ok(m.handle(owner, order).error);
    resetKnightCooldowns(battle, owner);
    assert.ok(m.handle(owner, order).ok);
    assert.equal(u.hp, u.s.maxHp);
    assert.equal(u.items.length, 2);
    assert.ok(m.handle(owner, recall).error);
    assert.ok(!unitedSnapshot(battle, owner)?.roster.some(x => x.uid === guest.uid));
    assert.equal(u.knightStars, undefined);
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });

  test(version + ' 联防 inherits the fallen guest’s full HP and remaining timer without granting recall', t => {
    const { m } = setup(t, version);
    const ps = m.order[0];
    const owner = ps.playerId;
    const guest = give(m, ps, 'chess_char_1_02_a');
    const { uid } = guest;
    for (const id of ['chess_item_4_04_e_a', 'chess_item_6_03_e_a']) {
      assert.ok(ps.equip(ps.acquireItem(id, { silent: true }).uid, uid).ok);
    }
    const [row, col] = legalTileFor(m, ps, guest.id);
    assert.ok(ps.move(uid, { area: 'board', row, col }).ok);
    const home = m._normalBattle(ps);
    home.start();
    home.kill(home.allyUnits.find(u => u.uid === uid));
    home.step();
    const own = home.result().perPlayer[owner];
    m.lastResults = new Map([[owner, own]]);
    const helper = m.newBattle(m._uniteOpts({ helpers: [ps], leaked: [] }, 90));
    helper.start();
    const card = unitedSnapshot(helper, owner).roster.find(e => e.uid === uid);
    assert.equal(card.hpPct, 1);
    assert.ok(card.cooldown > 0);
    assert.equal(card.cooldown, unitedSnapshot(home, owner).roster.find(e => e.uid === uid).cooldown);
    assert.ok(!helper.unitAt(row, col));
    const order = { uid, row, col, dir: 'LEFT' };
    assert.equal(deployUnited(helper, owner, order), false);
    resetKnightCooldowns(helper, owner);
    assert.ok(deployUnited(helper, owner, order));
    const u = helper.unitAt(row, col);
    assert.equal(u.hp, u.s.maxHp);
    assert.equal(recallUnited(helper, owner, { uid }), false);
    assert.deepEqual(helper.errors, []);
  });

  test(version + ' a defeated knight ends the round at full HP even without a redeployment', t => {
    const h = setup(t, version);
    const { m } = h;
    const ps = m.order[0];
    const p = give(m, ps, gravel);
    p.knightHpPct = 0.2;
    assert.ok(h.drive(() => m.phase === PHASE.COMBAT));
    h.sched.advance(150);
    const { battleId } = h.lastTo(ps.playerId, 'm.field');
    const { battle } = m.fields[0];
    const [row, col] = unitedSnapshot(battle, ps.playerId).roster.find(c => c.uid === p.uid).tiles[0];
    assert.ok(m.handle(ps.playerId, { t: 'g.unitedDeploy', battleId, uid: p.uid, row, col, dir: 'LEFT' }).ok);
    battle.kill(battle.allyUnits.find(u => u.uid === p.uid));
    assert.equal(p.knightHpPct, 0.2, 'inventory is committed only on settlement');
    h.toPrep(2);
    assert.equal(p.knightHpPct, 1);
    assert.equal(ps.battleInput().bench.find(c => c.uid === p.uid).carryState.hpPct, 1);
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });

  test(version + ' standing knights retain wounds until manual recall, which carries full HP into the next round', t => {
    const h = setup(t, version);
    const { m } = h;
    const ps = m.order[0];
    const owner = ps.playerId;
    const p = give(m, ps, gravel);
    p.knightHpPct = 0.375;
    const guest = give(m, ps, 'chess_char_1_02_a');
    assert.ok(h.drive(() => m.phase === PHASE.COMBAT));
    h.sched.advance(150);
    const { battleId } = h.lastTo(owner, 'm.field');
    const snap = () => h.lastTo(owner, 'b.snap').united;
    const entry = () => snap().roster.find(e => e.uid === p.uid);
    assert.equal(h.lastTo('viewer', 'b.snap').united, undefined);
    assert.equal(snap().cap, ps.deployCap);
    assert.equal(entry().hpPct, 0.375);
    const [row, col] = entry().tiles[0];
    const order = { t: 'g.unitedDeploy', battleId, uid: p.uid, row, col, dir: 'LEFT' };
    assert.ok(m.handle(owner, { ...order, uid: guest.uid }).error);
    assert.ok(m.handle(owner, order).ok);
    const battle = m.fields[0].battle;
    const u = battle.allyUnits.find(x => x.uid === p.uid);
    assert.equal(u.hpRatio, 0.375);
    u.hp = u.s.maxHp * 0.125;
    assert.equal(battle.result().perPlayer[owner].unitsEnd.find(x => x.uid === p.uid).knightHpPct, 0.125);
    assert.ok(m.handle(owner, { t: 'g.unitedRecall', battleId, uid: p.uid }).ok);
    assert.equal(p.knightHpPct, 0.375);
    h.sched.advance(150);
    assert.equal(entry().hpPct, 1);
    h.toPrep(2);
    assert.equal(p.knightHpPct, 1);
    assert.equal(ps.battleInput().bench.find(c => c.uid === p.uid).carryState.hpPct, 1);
    assert.equal(guest.knightHpPct, undefined);
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });
}

test('联防 carries instantaneous ranks and wounds by uid without changing the prep hand or double counting on replay', t => {
  const { m } = setup(t, 'act3autochess@V3_1_1');
  const ps = m.order[0];
  const p = give(m, ps, gravel);
  Object.assign(p, { knightHpPct: 0.6, knightKills: 4, knightStars: 1 });
  const guest = give(m, ps, 'chess_char_1_02_a');
  const own = { knightKills: [{ uid: p.uid }, { uid: guest.uid }, { uid: null }],
    unitsEnd: [{ uid: p.uid, alive: false, knightHpPct: 0.3, knightCooldown: 7 }] };
  m.lastResults = new Map([[ps.playerId, own]]);
  const plan = { helpers: [ps], leaked: [] };
  for (const preview of [true, false]) {
    const input = uniteBattleOpts(m, plan, 90, { preview }).players[0];
    const card = input.bench.find(c => c.uid === p.uid);
    assert.deepEqual(card.carryState, { hpPct: 0.3, withdrawn: true, cooldown: 7 });
    assert.deepEqual([card.chessId, card.knightStars, card.knightKills], [ps.gd.goldenIdOf(gravel), 2, 5]);
    assert.equal(input.bench.find(c => c.uid === guest.uid).knightStars, undefined);
    assert.deepEqual([p.id, p.knightStars, p.knightKills, p.knightHpPct], [gravel, 1, 4, 0.6]);
  }
  const fallen = { ...own.unitsEnd[0], knightHpPct: 1 };
  m.lastResults.set(ps.playerId, { unitsEnd: [fallen] });
  const input = uniteBattleOpts(m, plan, 90).players[0];
  assert.deepEqual(input.bench.find(c => c.uid === p.uid).carryState, { hpPct: 1, withdrawn: true, cooldown: 7 });
  ps.commitKnightHp(own);
  assert.equal(p.knightHpPct, 0.3);
  ps.commitKnightHp({ unitsEnd: [{ uid: p.uid, knightHpPct: 1 }, { uid: guest.uid, knightHpPct: 1 }] });
  assert.equal(p.knightHpPct, 1);
  assert.equal(guest.knightHpPct, undefined);
});
