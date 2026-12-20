import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSIONS } from '../../shared/versions.js';
import { PHASE } from '../../shared/constants.js';
import { UNITED, MINER, minerCount } from '../../shared/united.js';
import { installUnitedFiles, localizeUnited } from '../../shared/unitedData.js';
import { getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { planUnite } from '../../server/match/unite.js';
import { give, makeMatch } from './harness.js';

const versions = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
test('only both regulation seasons offer United as One, with matching localized browser data', () => {
  for (const { id } of VERSIONS) {
    const raw = getVersionData(id);
    assert.equal(!!raw.bands[UNITED], versions.includes(id), id);
    if (!versions.includes(id)) continue;
    const input = new Map([['config', raw.config], ['bands', {}]]);
    installUnitedFiles(input);
    installUnitedFiles(input);
    assert.deepEqual(input.get('bands')[UNITED], raw.bands[UNITED]);
    assert.equal(localizeUnited('bands', raw.bands, x => 'x' + x)[UNITED].name, 'x团结一心');
    for (const mode of Object.values(raw.config.modes)) {
      const gd = new GameData(raw, mode.modeId);
      assert.equal(gd.bandAllowed(UNITED), mode.type !== 'LOCAL' && mode.modeId !== 'mode_training_2');
      assert.equal(gd.startLp(UNITED), 30);
    }
  }
});

function draft(t, version, humans = 2, seed = 6) {
  const h = makeMatch({ humans, seed, data: getVersionData(version), clientCombat: true, clients: false }).start();
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.drive(() => m.phase === PHASE.BAND_DRAFT);
  const ps = h.ps(m.draftTurn());
  assert.ok(m.handle(ps.playerId, { t: 'g.band', bandId: UNITED }).ok);
  assert.equal(m.handle(m.draftTurn(), { t: 'g.band', bandId: UNITED }).error, 'BAD_TARGET');
  for (let i = 1; i < humans; i++) {
    const pid = m.draftTurn();
    assert.ok(m.handle(pid, { t: 'g.band', bandId: m.defaultBand(pid) }).ok);
  }
  h.toPrep(1);
  return { m, ps, others: m.order.filter(p => p !== ps) };
}

for (const version of versions) {
  test(version + ' current personal LP sets the next wave; bench and field count duplicates, not high tiers', t => {
    const { m, ps, others } = draft(t, version);
    assert.equal(m.clientCombat, false);
    assert.equal(ps.lp, 30);
    assert.equal(ps.bonds.ursusShip.count, 1);
    assert.equal(others[0].battleInput().miners, undefined);
    assert.equal(minerCount(30), 5);
    assert.equal(minerCount(35), 5);
    assert.equal(minerCount(29), 7);
    assert.equal(minerCount(1), 63);
    const tier = n => m.gd.visibleChess.find(id => m.gd.chess(id).tier === n && m.pool.has(id));
    const [r, c] = ps.battleInput().unitedTiles.find(tile => tile[2] === 'melee');
    give(m, ps, tier(1), 'board', [r, c]);
    give(m, ps, tier(3));
    give(m, ps, tier(3));
    give(m, ps, tier(4));
    ps.lp = 20;
    const input = ps.battleInput();
    assert.deepEqual(input.miners, { count: 25, atkBonus: 0.18, hpBonus: 0.3 });
    assert.equal(input.bench.length, 3);
    assert.deepEqual(ps.bandProgressView(), { progressType: 'united', miners: 25, lowTier: 3, saved: false });
    const b = m.newBattle(m._normalOpts(ps));
    b.step();
    const first = b.allyUnits.filter(u => u.defId === MINER);
    assert.equal(first.length, 1);
    assert.equal(first[0].maxHp, 3900);
    assert.equal(first[0].atk, 590);
    for (let i = 0; i < 90 && !b.finished; i++) b.step();
    const miners = b.allyUnits.filter(u => u.defId === MINER);
    assert.equal(miners.length, 25);
    assert.ok(miners.every(u => u.maxHp === 3900 && u.atk === 590));
    assert.equal(b.errors.length, 0);
    ps.lp = 28;
    assert.equal(ps.battleInput().miners.count, 9);
    assert.equal(ps.bandProgressView().miners, 9);
  });
  test(version + ' a drawn-out Ursus does not prevent drafting or light the bond by itself', t => {
    const { m, ps } = draft(t, version, 2, 4);
    assert.ok(m.disabledBonds.includes('ursusShip'));
    assert.equal(ps.bonds.ursusShip.active, false);
    assert.equal(ps.battleInput().miners.count, 5);
  });
}

const result = (enemyKey, n) => ({ perfect: !n, leaked: Array.from({ length: n }, () => ({ enemyKey })) });

test('the lethal hit preview is read-only, exact and only rescues once even after healing', t => {
  const { m, ps } = draft(t, versions[0]);
  ps.lp = 3;
  m.phase = PHASE.COMBAT;
  m.lastResults.set(ps.playerId, result(m.wave.spawns[0].enemyKey, 6));
  for (let i = 0; i < 2; i++) assert.deepEqual(m._pendingLpView(ps), { pendingLp: 2 });
  assert.equal(ps.unitedSaved, false);
  m.settle();
  assert.equal(ps.lp, 1);
  assert.equal(ps.stats.lpLost, 2);
  assert.equal(ps.unitedSaved, true);
  assert.equal(ps.alive, true);
  assert.equal(ps.battleInput().miners.count, 63);
  ps.lp = 3;
  m.settle();
  assert.equal(ps.lp, 0);
  assert.equal(ps.alive, false);
});

test('as a helper, share chargeable leaks across sources once, cap them, preserve original charges', t => {
  const { m, ps, others: [a, b] } = draft(t, versions[1], 3);
  const key = m.wave.spawns[0].enemyKey;
  const cap = m.gd.lpCapPerRound;
  a.lp = b.lp = 30;
  const hand = give(m, ps, m.gd.visibleChess.find(id => m.gd.chess(id).tier === 1 && m.pool.has(id)));
  m.lastResults.set(ps.playerId, { ...result(key, 0), unitsEnd: [{ uid: hand.uid, alive: false }] });
  m.lastResults.set(a.playerId, result(key, cap));
  m.lastResults.set(b.playerId, result(key, 3));
  const plan = planUnite(m, m.lastResults);
  assert.deepEqual(plan.helpers.map(p => p.playerId), [ps.playerId]);
  const opts = m._uniteOpts(plan, 60);
  assert.deepEqual(opts.players[0].miners, { count: 5, atkBonus: 0.06, hpBonus: 0.1 });
  assert.deepEqual(opts.players[0].bench.find(u => u.uid === hand.uid).carryState, { down: true });
  assert.equal(opts.flags.layerGainsEnabled, false);
  const aid = a.playerId, bid = b.playerId;
  const perPlayer = { [ps.playerId]: { leaked: [
    ...Array.from({ length: cap }, () => ({ sourcePlayerId: aid })),
    { sourcePlayerId: bid, counted: false }, { sourcePlayerId: bid, uniteRuntime: true },
  ] } };
  const final = { perPlayer, unspawned: [{ sourcePlayerId: bid }] };
  m.phase = PHASE.UNITE;
  m.unitePlan = plan;
  m.fields = [{ kind: 'unite', battle: { finished: true, result: () => final }, players: [ps.playerId] }];
  assert.equal(m._pendingLpView(ps).pendingLp, cap);
  m.settle(plan, final);
  assert.equal(m.uniteResultView.through, cap + 1);
  assert.equal(m.uniteResultView.losses[ps.playerId], cap);
  assert.equal(ps.lp, 30 - cap);
  assert.equal(a.lp, 30 - cap);
  assert.equal(b.lp, 29);
  assert.equal(ps.stats.leaks, 0);
});

test('a successful defense and a missing field never consume protection; an actual leak at 1 LP does', t => {
  const { m, ps, others: [a] } = draft(t, versions[1]);
  ps.lp = 1;
  const key = m.wave.spawns[0].enemyKey;
  m.lastResults.set(ps.playerId, result(key, 0));
  m.lastResults.set(a.playerId, result(key, 1));
  const plan = planUnite(m, m.lastResults);
  assert.equal(m._uniteOpts(plan, 60).players[0].miners.count, 63);
  m.settle(plan, { perPlayer: {} });
  m.settle(plan, { synthetic: true });
  assert.equal(ps.unitedSaved, false);
  const missed = { perPlayer: { [ps.playerId]: { leaked: [{ sourcePlayerId: a.playerId }] } } };
  m.settle(plan, missed);
  assert.equal(ps.lp, 1);
  assert.equal(ps.unitedSaved, true);
  assert.equal(m.uniteResultView.losses[ps.playerId], 0);
  m.settle(plan, missed);
  assert.equal(ps.alive, false);
});
