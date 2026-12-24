import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { editInventory } from '../../server/match/adminInventory.js';
import { planUnite } from '../../server/match/unite.js';
import { restartCombat } from '../../server/match/adminRestart.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { validateC2S } from '../../shared/protocol.js';
import { ERR, PHASE } from '../../shared/constants.js';
import { give, legalTileFor, makeMatch } from './harness.js';

const bond = 'columbiaShip';
const slot = 'chess_char_5_diy1_a';
const engineer = (playerId, project, delta = 1) => ({ t: 'g.columbiaEngineer', playerId, project, delta });
const fire = (battleId, type = 4, row = 9, col = 4) => ({ t: 'g.columbiaFire', battleId, type, row, col });

function setup(t, version = 'act3autochess@V3_1_1', count = 2, charId = 'char_4212_nasti') {
  const data = getVersionData(version);
  setGameData(data);
  const seats = Array.from({ length: count }, (_, seat) => ({
    playerId: 'p_' + seat, seat, name: 'P' + seat, isBot: false, connected: true,
    diy: { [slot]: { charId, skillIndex: 0, uniEquipId: null } },
  }));
  const h = makeMatch({ data, seats, modeId: 'mode_multi_normal', seed: 11, instant: false, clientCombat: true,
    clients: false, spectators: ['viewer'], checkFrames: true }).start();
  t.after(() => {
    h.m.dispose();
    setGameData(null);
    assert.deepEqual(h.badFrames, []);
    assert.deepEqual(h.m.errors, []);
  });
  h.setStage('act3autochess_m12').toPrep();
  return h;
}

function put(ps, name, col) {
  const id = ps.gd.visibleChess.find(k => ps.gd.chess(k).name === name);
  return give(ps.m, ps, id, col == null ? 'hand' : 'board', col == null ? null : [9, col]);
}

function light(ps, n) {
  for (const [i, name] of ['杰克', '淬羽赫默', '星源', '黑', '星极', '山', '青枳'].slice(0, n).entries()) put(ps, name, i + 3);
}

test('engineering and artillery reject malformed commands, including forged project keys', () => {
  for (const msg of [engineer('p_0', 'sp'), engineer('p_1', 'hp', -1), fire('b.1.1'), fire('b.1.1', 5)]) assert.equal(validateC2S(msg), null);
  for (const msg of [engineer('p_1', 'constructor'), engineer('p_0', 'sp', 2), engineer('', 'atk'),
    fire(''), fire('abc', 6), fire('abc', 4.5), fire('abc', 1, -1), fire('abc', 3, 4, 5.5)]) assert.ok(validateC2S(msg));
});

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' six Columbia members get one opening shot at zero layers, even after repeated redeployment', t => {
    const h = setup(t, version);
    const { m } = h;
    const [ps, peer] = m.order;
    light(ps, 5);
    light(peer, 5);
    const sixth = put(ps, '山');
    const [row, col] = legalTileFor(m, ps, sixth.id);
    const move = to => assert.deepEqual(m.handle(ps.playerId, { t: 'g.move', uid: sixth.uid, to }), { ok: true });
    for (let i = 0; i < 3; i++) {
      assert.equal(ps.battleInput().columbia?.profile, undefined);
      move({ area: 'board', row, col });
      const { layers, capacity, free } = ps.battleInput().columbia.profile;
      assert.deepEqual([layers, capacity, free], [0, 1, 0]);
      if (i < 2) move({ area: 'hand', idx: ps.hand.indexOf(null) });
    }
    for (const seat of m.order) assert.ok(m.handle(seat.playerId, { t: 'g.ready', ready: true }).ok);
    h.runToPhase(PHASE.COMBAT);
    h.sched.advance(150);
    assert.equal(m.clientCombat, false);
    assert.equal(h.lastTo(peer.playerId, 'm.field').columbia, undefined);
    const { battleId, columbia } = h.lastTo(ps.playerId, 'm.field');
    assert.equal(columbia.ammo, 1);
    assert.ok(m.handle(ps.playerId, fire(battleId, 5)).ok);
    assert.equal(m.handle(ps.playerId, fire(battleId)).error, ERR.BAD_TARGET);
  });

  test(version + ' removed operators cannot unlock Columbia tiers or improve redeployment and gravity', t => {
    const h = setup(t, version, 2, 'char_1028_texas2');
    const [ps, peer] = h.m.order;
    light(peer, 2);
    for (const [i, name] of ['霜叶', '云迹', '涤火杰西卡', '霍尔海雅', '蛇屠箱', '锡人'].entries()) put(peer, name, i + 5);
    peer.addLayers(bond, 100);
    assert.equal(peer.bonds[bond].count, 2);
    assert.ok(h.m.handle(peer.playerId, engineer(peer.playerId, 'hp')).error);

    light(ps, 5);
    const texas = give(h.m, ps, slot, 'board', [9, 8]);
    assert.equal(ps.gd.chess(texas.id).charId, 'char_1028_texas2');
    const passenger = put(ps, '异客', 9);
    ps.addLayers(bond, 100);
    assert.equal(ps.bonds[bond].count, 5);
    assert.equal(ps.battleInput().columbia, undefined);
    put(ps, '山', 10);
    assert.ok(h.m.handle(ps.playerId, engineer(peer.playerId, 'redeploy')).ok);
    for (const elite of [false, true]) {
      if (elite) { ps.promote(texas); ps.promote(passenger); }
      assert.equal(ps.gd.chess(texas.id).isGolden, elite);
      assert.equal(ps.gd.chess(passenger.id).isGolden, elite);
      assert.equal(ps.bonds[bond].count, 6);
      assert.equal(peer.battleInput().columbia.engineering.redeploy, 1);
      const { slow, slowDuration, bind } = ps.battleInput().columbia.profile;
      assert.deepEqual([slow, slowDuration, bind], [0.5, 5, 0]);
    }
  });

  test(version + ' Nasti counts earlier layers on the bench while Mechanist counts only new gains', t => {
    const h = setup(t, version);
    const [ps, peer] = h.m.order;
    const view = () => ps.privateView().columbia;
    ps.addLayers(bond, 170);
    const cmd = (k, target = peer) => h.m.handle(ps.playerId, engineer(target.playerId, k));
    assert.ok(cmd('hp').error);
    light(ps, 3);
    const a = put(ps, '机械师');
    const n = ps.acquireChess(slot);
    assert.ok(n);
    assert.deepEqual(view().bonus, { mechanist: 0, nasti: 1 });
    ps.addLayers(bond, 29);
    assert.equal(view().bonus.nasti, 1);
    ps.addLayers(bond, 1);
    assert.equal(view().bonus.nasti, 2);
    ps.addLayers(bond, 69);
    const b = put(ps, '机械师');
    ps.addLayers(bond, 1);
    assert.deepEqual(view().bonus, { mechanist: 0, nasti: 2 });
    ps.addLayers(bond, 50);
    assert.deepEqual(view().bonus, { mechanist: 1, nasti: 3 });
    assert.equal(view().points, 10);
    assert.ok(ps.sell(a.uid).ok);
    assert.equal(view().points, 10);
    for (let i = 0; i < 6; i++) assert.ok(cmd('atk').ok);
    assert.ok(cmd('sp', ps).ok);
    for (let i = 0; i < 3; i++) assert.ok(cmd('hp').ok);
    assert.ok(cmd('hp').error);
    assert.equal(peer.battleInput().columbia.engineering.hp, 3);
    assert.ok(ps.sell(n.uid).ok);
    assert.equal(view().points, 7);
    assert.equal(view().spent, 7);
    assert.deepEqual(peer.battleInput().columbia.engineering, { atk: 6 });
    assert.ok(ps.sell(b.uid).ok);
    assert.equal(view().spent, 6);
    assert.equal(ps.battleInput().columbia, undefined);
    assert.ok(ps.acquireChess(slot));
    assert.equal(view().bonus.nasti, 3);
    ps.addLayers(bond, 100);
    assert.equal(view().bonus.nasti, 4);
    assert.equal(view().spent, 6);
  });

  test(version + ' Nasti uses permanent layers once across copies, promotions, admin edits and reacquisition', t => {
    const h = setup(t, version);
    const [ps] = h.m.order;
    const view = () => ps.privateView().columbia;
    const setLayers = layers => assert.ok(editInventory(ps, { kind: 'bond', id: bond, layers }, true).ok);
    light(ps, 3);
    setLayers(99);
    ps.tempLayers = { [bond]: 201 };
    ps.pendingLayerGains = { [bond]: 200 };
    const first = ps.acquireChess(slot);
    assert.equal(view().bonus.nasti, 0);
    setLayers(100);
    assert.equal(view().bonus.nasti, 1);
    setLayers(399);
    const second = ps.acquireChess(slot);
    assert.equal(view().bonus.nasti, 3);
    assert.ok(ps.sell(first.uid).ok);
    assert.equal(view().bonus.nasti, 3);
    ps.promote(second);
    assert.ok(ps.gd.chess(second.id).isGolden);
    ps.recompute();
    h.m.onDisconnect(ps.playerId);
    h.m.onReconnect(ps.playerId);
    assert.equal(view().bonus.nasti, 3);
    setLayers(999);
    assert.equal(view().bonus.nasti, 9);
    assert.equal(view().points, 28);
    setLayers(199);
    assert.equal(view().bonus.nasti, 1);
    assert.ok(ps.sell(second.uid).ok);
    assert.equal(view().bonus.nasti, 0);
    setLayers(300);
    assert.ok(ps.acquireChess(slot));
    assert.equal(view().bonus.nasti, 3);
  });

  test(version + ' selling Nasti sends the restored engineering levels to a teammate immediately', t => {
    const h = setup(t, version);
    const [ps, peer] = h.m.order;
    const invest = () => assert.ok(h.m.handle(ps.playerId, engineer(peer.playerId, 'atk')).ok);
    const received = () => {
      h.m.flush(true);
      return h.lastTo(peer.playerId, 'm.private').columbia.effective[peer.playerId].atk;
    };
    light(ps, 3);
    ps.addLayers(bond, 300);
    for (let i = 0; i < 6; i++) invest();
    const nasti = ps.acquireChess(slot);
    for (let i = 0; i < 3; i++) invest();
    assert.equal(received(), 9);
    assert.ok(ps.sell(nasti.uid).ok);
    assert.equal(received(), 6);
    assert.equal(peer.battleInput().columbia.engineering.atk, 6);
    assert.ok(ps.acquireChess(slot));
    assert.equal(ps.privateView().columbia.spent, 6);
    assert.equal(received(), 6);
  });
}

test('engineering transfers to every operator on the recipient board, caps contributions and refunds on elimination', t => {
  const h = setup(t);
  const [a, b] = h.m.order;
  for (const p of [a, b]) { light(p, 3); p.addLayers(bond, 500); }
  const project = (p, k, delta) => h.m.handle(p.playerId, engineer(b.playerId, k, delta));
  assert.ok(h.m.handle(a.playerId, engineer('viewer', 'sp')).error);
  assert.ok(h.m.handle('viewer', engineer(a.playerId, 'sp')).error);
  for (let i = 0; i < 5; i++) assert.ok(project(a, 'sp').ok);
  assert.ok(project(b, 'sp', -1).error);
  assert.equal(project(b, 'sp').error, ERR.MAX_LEVEL);
  assert.ok(project(a, 'sp', -1).ok);
  assert.ok(project(b, 'sp').ok);
  const mountain = put(a, '山', 6);
  assert.ok(project(a, 'hp').ok);
  assert.ok(project(b, 'hp').ok);
  assert.deepEqual(b.battleInput().columbia.engineering, { sp: 5, hp: 2.25 });
  a.promote(mountain);
  assert.equal(b.privateView().columbia.effective[b.playerId].hp, 2.5);
  assert.equal(b.privateView().columbia.levels[b.playerId].hp, 2);
  a.ready = true;
  assert.equal(project(a, 'atk').error, ERR.WRONG_PHASE);
  b.eliminate(1);
  assert.equal(a.privateView().columbia.spent, 0);
});

test('only the owner can fire during a wave, and reconnect, pause or admin restart never duplicate ammunition', t => {
  const h = setup(t);
  const m = h.m;
  const [p, peer] = m.order;
  const id = p.playerId;
  light(p, 6);
  p.addLayers(bond, 210);
  assert.ok(m.clientCombat);
  for (const ps of m.order) assert.ok(m.handle(ps.playerId, { t: 'g.ready', ready: true }).ok);
  h.runToPhase(PHASE.COMBAT);
  h.sched.advance(150);
  assert.equal(m.clientCombat, false);
  const first = h.lastTo(id, 'm.field');
  assert.equal(first.columbia.ammo, 3);
  assert.equal(first.columbia.damage, 2000 + 700 * first.columbia.layers);
  assert.equal(h.lastTo('viewer', 'b.snap').columbia, undefined);
  assert.equal(m.handle('viewer', fire(first.battleId)).error, ERR.SPECTATOR);
  m.handle(peer.playerId, { t: 'g.watch', fieldId: first.fieldId });
  assert.ok(m.handle(peer.playerId, fire(first.battleId)).error);
  assert.ok(m.handle(id, fire(first.battleId, 2, 0, 0)).error);
  assert.ok(m.handle(id, fire(first.battleId)).ok);
  h.sched.advance(150);
  assert.equal(h.lastTo(id, 'b.snap').columbia.ammo, 2);
  for (const pid of [id, peer.playerId, 'viewer']) {
    const hits = h.allTo(pid, 'b.ev').flatMap(msg => msg.ev).filter(e => e[0] === 'fx' && e[1] === 'columbia');
    assert.equal(hits.length, 1, pid + ' sees the impact once');
    assert.deepEqual(hits[0].slice(2, 4), [4, 9]);
    assert.equal(hits[0][4].kind, 4);
  }
  assert.equal(h.lastTo(peer.playerId, 'b.snap').columbia, undefined);
  m.onDisconnect(id);
  m.onReconnect(id);
  assert.equal(h.lastTo(id, 'm.field').columbia.ammo, 2);
  assert.ok(m.handle(id, fire(first.battleId, 1)).ok);
  assert.ok(m.handle(id, fire(first.battleId, 2)).ok);
  assert.ok(m.handle(id, fire(first.battleId)).error);
  restartCombat(m, p);
  h.sched.advance(150);
  assert.notEqual(h.lastTo(id, 'm.field').battleId, first.battleId);
  assert.equal(h.lastTo(id, 'b.snap').columbia.ammo, 3);
  assert.ok(m.handle(id, fire(first.battleId)).error);
});

test('a perfect third defender can fire in 联防 without a board, leakers cannot, no private magazine leaks to watchers', t => {
  const h = setup(t, 'act3autochess@V3_1_1', 4);
  const m = h.m;
  for (const [i, p] of m.order.entries()) {
    light(p, i < 2 ? 7 : 6);
    p.addLayers(bond, 120);
    assert.ok(m.handle(p.playerId, { t: 'g.ready', ready: true }).ok);
  }
  h.runToPhase(PHASE.COMBAT);
  h.sched.advance(150);
  const remote = 'p_2';
  const old = h.lastTo(remote, 'm.field').battleId;
  assert.ok(m.handle(remote, fire(old, 3)).ok);
  assert.ok(m.handle(remote, fire(old, 1)).ok);
  assert.equal(m.handle(remote, fire(old)).error, ERR.BAD_TARGET);
  m.runner.stop();
  m.lastResults = new Map(m.order.map(p => [p.playerId, { perfect: true }]));
  m.lastResults.set('p_3', { perfect: false, leaked: [{ enemyKey: m.wave.spawns[0].enemyKey }] });
  const plan = planUnite(m, m.lastResults);
  assert.deepEqual(plan.helpers.map(p => p.playerId).sort(), ['p_0', 'p_1']);
  m.startUnite(plan);
  h.sched.advance(150);
  const { battleId, columbia } = h.lastTo(remote, 'm.field');
  assert.equal(columbia.ammo, 2, '联防 reloads both the opening shot and the hundred-layer shot');
  assert.equal(columbia.damage, 2000 + 700 * columbia.layers);
  assert.notEqual(battleId, old);
  assert.equal(h.lastTo('p_3', 'b.snap').columbia, undefined);
  assert.ok(m.handle(remote, fire(old)).error);
  assert.ok(m.handle('p_3', fire(battleId)).error);
  assert.ok(m.handle(remote, fire(battleId, 5)).ok);
  assert.ok(m.handle(remote, fire(battleId, 2)).ok);
  m.onDisconnect(remote);
  m.onReconnect(remote);
  assert.equal(h.lastTo(remote, 'b.snap').columbia.ammo, 0);
  assert.ok(m.handle(remote, fire(battleId)).error);
  assert.equal(h.lastTo('p_0', 'b.snap').columbia.ammo, 2);
  assert.ok(m.handle('p_0', fire(battleId, 1)).ok);
});
