// 团结一心: the prep hand and board are only inputs. The battle owns the temporary roster.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { deployUnited, recallUnited, unitedSnapshot } from '../../server/sim/unitedDeploy.js';
import { UNITED } from '../../shared/united.js';
import { chessRec, flatStage, makeBattle } from '../helpers/battleHarness.js';

const chess = {
  guard: chessRec({ id: 'guard', stats: { respawnTime: 45 } }),
  sniper: chessRec({ id: 'sniper', profession: 'SNIPER' }),
};
const piece = (uid, row, col) => ({ uid, chessId: 'guard', row, col });
const hand = (uid, chessId = 'guard') => ({ uid, chessId, kind: 'chess' });
const entry = (b, uid) => unitedSnapshot(b, 'p1').roster.find(u => u.uid === uid);
const deploy = (b, uid, row, col, dir = 'RIGHT') => deployUnited(b, 'p1', { uid, row, col, dir });

function fixture(player = {}, options = {}) {
  const h = makeBattle({
    content: 'none', defs: { chess }, timeLimit: 180, flags: { dpInit: 0, dpPerSec: 0 },
    players: [{ playerId: 'p1', bandId: UNITED, units: [], ...player }], ...options,
  });
  h.step();
  return h;
}

for (const speed of [1, 2]) test(`manual recall and death return to the bench for the regular cooldown at ${speed}x`, () => {
  const prep = { units: [piece(11, 10, 4)], bench: [hand(22, 'sniper')] };
  const original = structuredClone(prep);
  const h = fixture(prep, { combatSpeed: speed });
  const b = h.b;
  const u = h.unit(11);
  assert.equal(u.alive, true);
  assert.equal(b.fieldMeta().units.some(x => x.defId === 'sniper'), false);
  assert.equal(b.allyUnits.some(x => x.uid === 22), false);
  assert.equal(recallUnited(b, 'p1', { uid: 11 }), true);
  assert.equal(recallUnited(b, 'p1', { uid: 11 }), false);
  assert.equal(h.result().perPlayer.p1.deaths, 0);
  assert.equal(b.isReservedTile(10, 4), false);
  assert.equal(entry(b, 11).cooldown, Math.ceil(45 / speed));
  assert.equal(entry(b, 11).unitId, null);
  assert.equal(deploy(b, 22, 10, 4), true);
  assert.equal(deploy(b, 22, 10, 5), false);
  h.run(44);
  assert.equal(deploy(b, 11, 10, 5), false);
  h.run(2);
  assert.equal(u.alive, false);
  assert.equal(entry(b, 11).cooldown, 0);
  assert.equal(deploy(b, 11, 10, 4), false);
  assert.equal(deploy(b, 11, 10, 5, 'LEFT'), true);
  assert.equal(entry(b, 11).unitId, u.id);
  assert.deepEqual(h.eventsOf('spawn').filter(e => e[1].id === u.id).map(e => e[1].dir), ['RIGHT', 'LEFT']);
  assert.equal(b.unitAt(10, 5), u);
  b.kill(u);
  assert.equal(h.result().perPlayer.p1.deaths, 1);
  assert.equal(b.isReservedTile(10, 5), false);
  assert.equal(b.isDown(u), false);
  assert.equal(entry(b, 11).cooldown, Math.ceil(45 / speed));
  assert.equal(deploy(b, 11, 10, 5), false);
  b.getPlayer('p1').dp = 50;
  h.run(46);
  assert.equal(u.alive, false, 'enough DP never auto-deploys an operator');
  b.getPlayer('p1').dp = 0;
  assert.equal(deploy(b, 11, 11, 6), true);
  assert.equal(b.getPlayer('p1').dp, 0);
  assert.deepEqual(prep, original);
  h.invariants();
});

test('server checks every order against terrain, obstacles, ownership and live occupancy', () => {
  const { b } = fixture({ units: [piece(11, 10, 4)], bench: [hand(22), hand(33, 'sniper')] },
    { stage: flatStage({ crates: [[10, 5]] }) });
  assert.equal(unitedSnapshot(b, 'other'), null);
  assert.equal(recallUnited(b, 'other', { uid: 11 }), false);
  assert.equal(deployUnited(b, 'other', { uid: 22, row: 10, col: 6, dir: 'LEFT' }), false);
  assert.equal(deploy(b, '22', 10, 6), false);
  assert.equal(deploy(b, 22, 10.1, 6), false);
  assert.equal(deploy(b, 22, 10, 6, 'SIDEWAYS'), false);
  for (const col of [2, 4, 5, 10]) assert.equal(deploy(b, 22, 10, col), false);
  assert.equal(deploy(b, 33, 10, 2), true);
  assert.equal(deploy(b, 22, 10, 6), true);
  assert.equal(b.errors.length, 0);
});

for (const [kind, offset, row, col] of [['unite', 8, 10, 12], ['boss', 0, 3, 16], ['hidden', 0, 3, 16]]) {
  test(`${kind} maps prep tiles to the correct half and preserves the player's chosen absolute facing`, () => {
    const { b } = fixture({ side: 'R', colOffset: offset, bench: [hand(22)], unitedTiles: [[10, 4, 'melee']] }, { kind });
    assert.deepEqual(entry(b, 22).tiles, [[row, col]]);
    assert.equal(deploy(b, 22, row, 4), false);
    assert.equal(deploy(b, 22, row, col + 1), false);
    assert.equal(deploy(b, 22, row, col, 'RIGHT'), true);
    assert.equal(b.unitAt(row, col).dir, 'RIGHT');
  });
}

test('only ten real operators occupy slots, even when a summon shares the board', () => {
  const units = Array.from({ length: 10 }, (_, i) => piece(i + 1, 10 + Math.floor(i / 7), 3 + i % 7));
  units.push({ kind: 'token', tokenId: 'pet', uid: 80, row: 12, col: 8, def: { name: 'pet', stats: chess.guard.stats } });
  const { b } = fixture({ units, bench: [hand(22), hand(22), hand(2)] });
  const snap = unitedSnapshot(b, 'p1');
  assert.equal(b.unitAt(12, 8)?.kind, 'token');
  assert.equal(snap.roster.length, 11);
  assert.equal(snap.count, 10);
  assert.equal(snap.cap, 10);
  assert.equal(recallUnited(b, 'p1', { uid: 80 }), false);
  assert.equal(deploy(b, 22, 11, 6), false);
  assert.equal(b.spawnOperator('p1', 'guard', 11, 6), null);
  assert.equal(recallUnited(b, 'p1', { uid: 1 }), true);
  assert.equal(deploy(b, 22, 11, 6), true);
  assert.equal(unitedSnapshot(b, 'p1').count, 10);
  assert.equal(b.errors.length, 0);
});

test('a late entrant gets equipped items and the existing Ursus bonus once in both third-season halves', t => {
  t.after(() => setGameData(null));
  for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
    const source = getVersionData(version);
    setGameData(source);
    const h = fixture({
      bonds: { ursusShip: { active: true, count: 3, tier: 1, layers: 5 } },
      bench: [{ ...hand(22, 'chess_char_1_01_a'), items: ['chess_item_1_02_e_a'] }],
    }, { content: 'full', data: new DataSource(source) });
    const b = h.b;
    assert.equal(deploy(b, 22, 10, 4), true);
    const u = h.unit(22);
    assert.ok(u.skill);
    assert.ok(u.s.maxHp > u.base.maxHp);
    assert.equal(u.s.def, u.base.def * 1.2);
    const stats = [u.s.maxHp, u.s.def, u.s.atk];
    assert.equal(recallUnited(b, 'p1', { uid: 22 }), true);
    h.run(u.base.respawnTime + 1);
    assert.equal(deploy(b, 22, 10, 5), true);
    assert.equal(h.unit(22), u);
    assert.deepEqual([u.s.maxHp, u.s.def, u.s.atk], stats);
    assert.equal(b.getPlayer('p1').bonds.ursusShip.count, 3);
    assert.equal(b.errors.length, 0);
    h.invariants();
  }
});

test('联防 carries a withdrawn reserve’s full timer and a surviving reserve’s HP/SP once', () => {
  const h = fixture({
    bench: [
      { ...hand(11), carryState: { down: true } },
      { ...hand(22), carryState: { hpPct: 0.25, sp: 3 } },
    ],
  }, { kind: 'unite', content: 'generic' });
  const b = h.b;
  assert.equal(entry(b, 11).cooldown, 45);
  assert.equal(deploy(b, 11, 10, 4), false);
  assert.equal(b.spawnOperator('p1', 'guard', 10, 4, { uid: 11 }), null);
  assert.equal(deploy(b, 22, 10, 4), true);
  const survivor = h.unit(22);
  assert.equal(survivor.hp, survivor.s.maxHp * 0.25);
  assert.equal(survivor.skill.spTotal, 3);
  assert.equal(recallUnited(b, 'p1', { uid: 22 }), true);
  h.run(46);
  assert.equal(deploy(b, 11, 10, 4), true);
  assert.equal(deploy(b, 22, 10, 5), true);
  assert.equal(survivor.hp, survivor.s.maxHp);
  assert.equal(survivor.skill.spTotal, 0);
  b.kill(h.unit(11));
  assert.deepEqual(h.result().perPlayer.p1.unitsEnd.map(u => [u.uid, u.alive]), [[22, true], [11, false]]);
  assert.equal(b.errors.length, 0);
});

test('hand switches leave only one copy of the summoned card and let the fallen operator cool down', () => {
  const h = fixture({ units: [piece(11, 10, 4)], bench: [hand(22)] });
  const b = h.b;
  b.on('death', ({ unit }) => {
    if (unit.uid !== 11) return;
    unit.removed = true;
    b.spawnOperator('p1', 'guard', unit.tileR, unit.tileC, { uid: 22 });
  });
  b.kill(h.unit(11));
  assert.equal(entry(b, 11).cooldown, 45);
  assert.equal(entry(b, 22).unitId, h.unit(22).id);
  assert.equal(b.spawnOperator('p1', 'guard', 10, 5, { uid: 22 }), null);
  assert.equal(deploy(b, 22, 10, 5), false);
  h.run(46);
  assert.equal(deploy(b, 11, 10, 5), true);
  assert.equal(unitedSnapshot(b, 'p1').count, 2);
  assert.equal(b.errors.length, 0);
});

test('support devices and seaborn use stock and timers but do not spend DP', () => {
  const seaborn = 'token_10017_skadi2_dedant';
  const h = makeBattle({ bandId: UNITED, flags: { dpInit: 0, dpPerSec: 0 }, timeLimit: 180, units: [
    { uid: 1, chessId: 'chess_char_6_04_a', skillIndex: 1, row: 10, col: 3 },
    { uid: 2, kind: 'token', tokenId: seaborn, ownerUid: 1, row: 10, col: 5 },
    { uid: 3, diy: { slot: 5, charId: 'char_4072_ironmn', skillIndex: 0 }, row: 11, col: 3 },
    { uid: 4, kind: 'token', tokenId: 'token_10027_ironmn_pile1', ownerUid: 3, row: 11, col: 4 },
  ] });
  h.step();
  const device = h.unit(4);
  h.b.retreat(device);
  const stock = h.unit(3).mem.craftsman.stock;
  assert.equal(device.alive, false);
  h.run(60);
  assert.equal(device.alive, true);
  assert.equal(h.unit(3).mem.craftsman.stock, stock - 1);
  assert.equal(h.eventsOf('spawn').filter(e => e[1].defId === seaborn).length, 2);
  assert.equal(h.b.getPlayer('p1').dp, 0);
  assert.equal(h.b.errors.length, 0);
});
