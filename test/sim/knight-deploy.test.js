import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAST_KNIGHT, KNIGHT_BOND } from '../../shared/lastKnight.js';
import { deployUnited, recallUnited, resetKnightCooldowns, unitedSnapshot } from '../../server/sim/unitedDeploy.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

const chess = {
  gravel: chessRec({ id: 'gravel', charId: 'char_237_gravel', bonds: [KNIGHT_BOND], stats: { respawnTime: 45 } }),
  guest: chessRec({ id: 'guest', bonds: ['sargonShip'] }),
};
const knight = { uid: 1, chessId: 'gravel', row: 10, col: 4 };
const guest = { uid: 2, chessId: 'guest', row: 10, col: 6 };
const entry = b => unitedSnapshot(b, 'p1')?.roster.find(u => u.uid === 1);
const deploy = (b, col) => deployUnited(b, 'p1', { uid: 1, row: 10, col, dir: 'LEFT' });

function fixture(player = {}, options = {}) {
  const h = makeBattle({
    content: 'none', defs: { chess }, timeLimit: 180, flags: { dpInit: 0, dpPerSec: 0 },
    players: [{ playerId: 'p1', bandId: LAST_KNIGHT, units: [knight, guest], ...player }], ...options,
  });
  h.step();
  return h;
}

for (const speed of [1, 2]) test(`manual recall heals knights and preserves cooldown and facing at ${speed}x`, () => {
  const h = fixture({}, { combatSpeed: speed });
  const { b } = h;
  const u = h.unit(1);
  assert.equal(u.knightStars, 0);
  assert.equal(b.deploymentCost(u), 0);
  assert.equal(b.deploymentCost(h.unit(2)), 10);
  assert.equal(unitedSnapshot(b, 'p1').roster.length, 1);
  assert.equal(recallUnited(b, 'p1', { uid: 2 }), false);
  assert.equal(recallUnited(b, 'p2', { uid: 1 }), false);
  u.hp = u.s.maxHp / 4;
  assert.equal(recallUnited(b, 'p1', { uid: 1 }), true);
  assert.equal(b.isReservedTile(10, 4), false);
  assert.equal(entry(b).hpPct, 1);
  assert.equal(entry(b).cooldown, Math.ceil(45 / speed));
  assert.equal(h.result().perPlayer.p1.unitsEnd[0].knightHpPct, 1);
  assert.equal(h.result().perPlayer.p1.deaths, 0);
  b.getPlayer('p1').dp = 20;
  h.run(44);
  assert.equal(deploy(b, 5), false);
  h.run(2);
  assert.equal(u.alive, false);
  assert.equal(deploy(b, 6), false);
  assert.equal(deploy(b, 5), true);
  assert.equal(b.getPlayer('p1').dp, 20);
  assert.equal(u.hpRatio, 1);
  assert.equal(b.unitAt(10, 5), u);
  assert.deepEqual(h.eventsOf('spawn').filter(e => e[1].id === u.id).map(e => e[1].dir), ['RIGHT', 'LEFT']);
  h.invariants();
});

test('Nearl resets only the owner’s recalled knights, never a guest', () => {
  const h = fixture();
  const { b } = h;
  b.kill(h.unit(2));
  assert.equal(recallUnited(b, 'p1', { uid: 1 }), true);
  resetKnightCooldowns(b, 'other');
  assert.equal(deploy(b, 5), false);
  resetKnightCooldowns(b, 'p1');
  assert.equal(entry(b).cooldown, 0);
  assert.equal(deploy(b, 5), true);
  assert.ok(h.unit(2).respawnAt > b.time);
  h.invariants();
});

test('a hand-switch and a manual deployment share the same wounded knight and inventory uid', () => {
  const h = fixture({ units: [guest], bench: [{ ...knight, kind: 'chess', carryState: { hpPct: 0.3 } }], knightCap: 2 });
  const { b } = h;
  assert.ok(entry(b).tiles.length > 0);
  const u = b.spawnOperator('p1', 'gravel', 10, 5, { uid: 1 });
  assert.equal(u.hpRatio, 0.3);
  assert.equal(deploy(b, 4), false);
  assert.equal(b.spawnOperator('p1', 'gravel', 10, 4, { uid: 1 }), null);
  assert.equal(recallUnited(b, 'p1', { uid: 1 }), true);
  resetKnightCooldowns(b, 'p1');
  assert.equal(deploy(b, 4), true);
  assert.equal(b.unitAt(10, 4), u);
  assert.equal(u.hpRatio, 1);
  h.invariants();
});

test('the prep hand can deploy native knights within the original cap, never outside operators', () => {
  const h = fixture({ units: [guest], bench: [{ ...knight, kind: 'chess' }, { ...guest, uid: 3, kind: 'chess' }], knightCap: 1 });
  const { b } = h;
  assert.equal(unitedSnapshot(b, 'p1').roster.length, 1);
  assert.equal(entry(b).tiles.length, 0);
  assert.equal(deploy(b, 5), false);
  b.kill(h.unit(2));
  assert.equal(b.isDown(h.unit(2)), true);
  assert.equal(deploy(b, 6), false);
  assert.equal(deploy(b, 4), true);
  b.getPlayer('p1').dp = 15;
  h.run(22);
  assert.equal(h.unit(2).alive, false);
  assert.equal(b.getPlayer('p1').dp, 15);
  assert.equal(recallUnited(b, 'p1', { uid: 1 }), true);
  h.step();
  assert.equal(h.unit(2).alive, true);
  assert.equal(b.getPlayer('p1').dp, 5);
  h.invariants();
});

for (const speed of [1, 2]) test(`a fallen knight waits off-board and redeploys at full HP repeatedly at ${speed}x`, () => {
  const h = fixture({}, { combatSpeed: speed });
  const { b } = h;
  const u = h.unit(1);
  b.kill(u);
  assert.equal(b.isDown(u), false);
  assert.equal(b.isReservedTile(10, 4), false);
  assert.equal(entry(b).hpPct, 1);
  assert.equal(entry(b).hp, undefined);
  assert.equal(entry(b).cooldown, Math.ceil(45 / speed));
  assert.deepEqual(entry(b).tiles, []);
  assert.equal(deploy(b, 4), false);
  assert.equal(h.result().perPlayer.p1.unitsEnd[0].knightHpPct, 1);
  b.getPlayer('p1').dp = 20;
  h.run(46);
  assert.equal(u.alive, false);
  assert.equal(deploy(b, 6), false);
  u.base.maxHp *= 2;
  u.markDirty();
  assert.equal(entry(b).hpPct, 1);
  assert.equal(deployUnited(b, 'p2', { uid: 1, row: 10, col: 5, dir: 'LEFT' }), false);
  assert.equal(deploy(b, 5), true);
  assert.equal(u.hp, u.s.maxHp);
  assert.equal(b.unitAt(10, 5), u);
  assert.equal(b.getPlayer('p1').dp, 20);
  assert.equal(deploy(b, 4), false);
  b.kill(u);
  assert.equal(entry(b).hpPct, 1);
  assert.equal(h.result().perPlayer.p1.deaths, 2);
  resetKnightCooldowns(b, 'p1');
  assert.equal(entry(b).cooldown, 0);
  assert.equal(deploy(b, 4), true);
  assert.equal(u.hp, u.s.maxHp);
  assert.equal(b.getPlayer('p1').units.filter(x => x.uid === 1).length, 1);
  u.hp = u.s.maxHp / 2;
  assert.equal(recallUnited(b, 'p1', { uid: 1 }), true);
  assert.equal(entry(b).hpPct, 1);
  assert.equal(entry(b).hp, undefined);
  h.invariants();
});

test('a fallen knight carries remaining cooldown to 联防 and starts the next wave at full HP', () => {
  const helper = fixture({ units: [{ ...knight, carryState: { withdrawn: true, hpPct: 1, cooldown: 8 } }] }, { kind: 'unite' });
  assert.equal(helper.unit(1).alive, false);
  assert.equal(helper.b.isReservedTile(10, 4), false);
  assert.equal(entry(helper.b).hpPct, 1);
  assert.equal(entry(helper.b).cooldown, 8);
  assert.equal(deploy(helper.b, 5), false);
  helper.run(9);
  assert.equal(deploy(helper.b, 5), true);
  assert.equal(helper.unit(1).hpRatio, 1);
  const next = fixture({ units: [{ ...knight, carryState: { hpPct: 1 } }] });
  assert.equal(next.unit(1).hpRatio, 1);
  assert.equal(recallUnited(next.b, 'p1', { uid: 1 }), true);
  resetKnightCooldowns(next.b, 'p1');
  assert.equal(deploy(next.b, 5), true);
  assert.equal(next.unit(1).hpRatio, 1);
  helper.invariants();
  next.invariants();
});

test('a recalled knight remains off-board in 联防 with their remaining timer and can be readied by Nearl', () => {
  const h = fixture({ units: [{ ...knight, carryState: { hpPct: 1, withdrawn: true, cooldown: 23 } }] }, { kind: 'unite' });
  assert.equal(h.unit(1).alive, false);
  assert.equal(h.b.isReservedTile(10, 4), false);
  assert.equal(entry(h.b).cooldown, 23);
  assert.equal(deploy(h.b, 5), false);
  resetKnightCooldowns(h.b, 'p1');
  assert.equal(deploy(h.b, 5), true);
  assert.equal(h.unit(1).hpRatio, 1);
  h.invariants();
});

test('forced withdrawals preserve wounds in 联防 while non-knights keep their normal rules', () => {
  const h = fixture({ units: [{ ...knight, carryState: { hpPct: 0.125, sp: 4 } }, guest] }, { kind: 'unite', content: 'generic' });
  const { b } = h;
  const u = h.unit(1);
  assert.equal(u.hpRatio, 0.125);
  assert.equal(u.skill.spTotal, 4 + b.dt);
  u.hp /= 2;
  b.retreat(u);
  assert.equal(entry(b).hpPct, 0.0625);
  resetKnightCooldowns(b, 'p1');
  assert.equal(deploy(b, 5), true);
  assert.equal(u.hpRatio, 0.0625);
  assert.equal(u.skill.spTotal, 0);
  assert.equal(h.result().perPlayer.p1.unitsEnd[0].knightHpPct, 0.0625);
  assert.equal(h.result().perPlayer.p1.unitsEnd[1].knightHpPct, undefined);
  h.invariants();
});
