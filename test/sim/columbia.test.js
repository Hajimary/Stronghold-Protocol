import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { isolateUnited } from '../../server/sim/content/bands/unitedSolo.js';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';
import { APHRIS, MAGALLAN, attackRoundPercent, columbiaAmmo, columbiaHitTiles } from '../../shared/columbiaAmmo.js';
import { columbiaGun, columbiaSnapshot, createColumbiaGun, fireColumbia } from '../../server/sim/columbia.js';
import { buildBattleSpec, createBattleFromSpec } from '../../server/sim/spec.js';
import { LAST_KNIGHT, KNIGHT_BOND } from '../../shared/lastKnight.js';
import { UNITED } from '../../shared/united.js';
import { deployUnited, recallUnited, resetKnightCooldowns, unitedSnapshot } from '../../server/sim/unitedDeploy.js';

const SILENCE = 'char_1031_slent2';
const PASSENGER = 'char_472_pasngr';
const SARIA = 'char_202_demkni';
const ROSMONTIS = 'char_391_rosmon';
const MUELSYSE = 'char_249_mlyss';
const DOROTHY = 'char_4048_doroth';
const IFRIT = 'char_134_ifrit';
const op = (charId, isGolden = false) => ({ charId, isGolden });
const pick = (uid, row, col) => ({ uid, row, col, chessId: 'guard' });
const profileOf = (layers, ...ids) => columbiaAmmo(layers, ids.map(id => op(id, true)));
const shot = (kind, row = 10, col = 5) => ({ kind, row, col });
const approx = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);
function seat(profile, units = [], engineering = null) {
  return { playerId: 'a', units, columbia: { engineering, profile },
    bonds: { columbiaShip: { active: true, tier: 2, layers: profile?.layers || 0 } } };
}
function field(player, options = {}) {
  return makeBattle({
    players: [player], content: 'none', autoFinish: false, ...options,
    defs: { chess: { guard: chessRec({ id: 'guard', stats: { cost: 0 } }) },
      enemies: { dummy: enemyRec({ key: 'dummy', hp: 300000, speed: 1, def: 900, res: 80 }) } },
  });
}

test('Columbia starts with one shell, adds one per full hundred and applies each upgrade once', () => {
  for (const [layers, base] of [[0, 1], [99, 1], [100, 2], [199, 2], [200, 3], [999, 10]]) {
    for (const [operators, free] of [[[], 0], [[op(MUELSYSE)], 1], [[op(MUELSYSE), op(MUELSYSE, true)], 2]]) {
      const p = columbiaAmmo(layers, operators);
      assert.deepEqual([p.capacity, p.free], [base + free, free], `${layers} layers, ${free} free`);
    }
  }
  assert.deepEqual(columbiaAmmo(199), {
    layers: 199, capacity: 2, free: 0, heal: 0.05, slow: 0.5, slowDuration: 5,
    bind: 0, weaken: 0.3, weakenDuration: 5, rosmontis: 0, damage: 141300, magallan: 0, aphris: 0,
  });
  const normal = [SILENCE, PASSENGER, SARIA, ROSMONTIS, MUELSYSE, APHRIS, MAGALLAN].map(id => op(id));
  assert.deepEqual(columbiaAmmo(250, normal), {
    layers: 250, capacity: 4, free: 1, heal: 0.07, slow: 0.5, slowDuration: 5,
    bind: 0, weaken: 0.4, weakenDuration: 5, rosmontis: 1, damage: 185850, magallan: 2, aphris: 1,
  });
  const upgrades = [...normal.map(x => op(x.charId, true)), ...normal, op(IFRIT), op(IFRIT), op(DOROTHY)];
  assert.deepEqual(columbiaAmmo(400, upgrades), {
    layers: 400, capacity: 7, free: 2, heal: 0.1, slow: 0.5, slowDuration: 5,
    bind: 1, weaken: 0.5, weakenDuration: 9, rosmontis: 2, damage: 310200, magallan: 4, aphris: 2,
  });
});

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  const data = getVersionData(version);
  const guard = chessRec({ id: 'guard', skill: null, stats: { maxHp: 1500, atk: 0 } });
  const ds = new DataSource({ ...data, chess: { ...data.chess, guard } });
  const saria = (uid, skill, col = 4, elite = true) => ({
    uid, row: 10, col, chessId: elite ? 'chess_char_5_17_b' : 'chess_char_5_17_a', skillIndex: skill - 1,
  });
  function fight(t, units, options = {}) {
    setGameData(data);
    const h = makeBattle({ data: ds, autoFinish: false, units, ...options });
    t.after(() => { setGameData(null); assert.deepEqual(h.b.errors, []); });
    h.step();
    return h;
  }

  test(version + ' elite Saria S1 grants ten seconds on the actual heal, never on a withdrawn charge', t => {
    const h = fight(t, [saria(1, 1), pick(2, 10, 5)]);
    const u = h.unit(1), ally = h.unit(2);
    assert.equal(u.skill.id, 'skchr_demkni_1');
    assert.ok(u.skill.activate('test', { free: true }));
    assert.equal(u.skill.pending, true);
    assert.equal(ally.s.aspd, 100);
    h.step();
    assert.equal(u.skill.pending, false);
    assert.equal(ally.s.aspd, 100);
    ally.hp = 750;
    assert.ok(h.runUntil(() => ally.hp > 750, 3));
    assert.equal(u.s.aspd, 120);
    h.run(10 - h.b.dt);
    assert.equal(ally.s.aspd, 120);
    h.step();
    assert.equal(ally.s.aspd, 100);
  });

  test(version + ' Saria S2 is elite-only, refreshes and includes adjacent reinforcing operators, no tokens', t => {
    const h = fight(t, [], { kind: 'unite', players: [
      { playerId: 'a', units: [saria(1, 2), saria(2, 2, 5, false)] },
      { playerId: 'b', units: [pick(3, 9, 3), pick(4, 10, 6),
        { uid: 5, row: 11, col: 4, kind: 'token', tokenId: 'token', def: { stats: { maxHp: 1000 } } }] },
    ] });
    const speeds = () => [1, 2, 3, 4, 5].map(id => h.unit(id).s.aspd);
    const base = [100, 100, 100, 100, 100], buffed = [120, 120, 120, 100, 100];
    assert.ok(h.unit(2).skill.activate('test', { free: true }));
    assert.deepEqual(speeds(), base);
    const u = h.unit(1);
    assert.equal(u.skill.id, 'skchr_demkni_2');
    assert.ok(u.skill.activate('test', { free: true }));
    assert.deepEqual(speeds(), buffed);
    h.run(5);
    assert.ok(u.skill.activate('test', { free: true }));
    h.run(10 - h.b.dt);
    assert.deepEqual(speeds(), buffed);
    h.step();
    assert.deepEqual(speeds(), base);
  });

  test(version + ' Saria S3 follows the actual skill and overlapping casts keep a single +20 until the last ends', t => {
    const h = fight(t, [saria(1, 3), pick(2, 10, 5), saria(3, 3, 6), { ...saria(4, 2, 5), row: 11 }]);
    const u = h.unit(1), ally = h.unit(2), other = h.unit(3);
    assert.equal(u.skill.id, 'skchr_demkni_3');
    assert.ok(u.skill.activate('test', { free: true }));
    assert.ok(other.skill.activate('test', { free: true }));
    assert.equal(ally.s.aspd, 120);
    h.b.retreat(other);
    h.run(u.skill.duration - h.b.dt);
    assert.equal(ally.s.aspd, 120);
    h.step();
    assert.equal(ally.s.aspd, 100);
    assert.ok(h.unit(4).skill.activate('test', { free: true }));
    assert.ok(u.skill.activate('test', { free: true }));
    assert.equal(ally.s.aspd, 120);
    h.b.kill(u);
    assert.equal(ally.s.aspd, 120);
    h.run(10);
    assert.equal(ally.s.aspd, 100);
  });

  test(version + ' withdrawing Saria or isolating another team removes her S3 immediately', t => {
    const h = fight(t, [], { kind: 'boss', players: [
      { playerId: 'a', units: [saria(1, 3), saria(2, 3, 6)] },
      { playerId: 'b', bandId: UNITED, units: [pick(3, 10, 5)] },
    ] });
    const ally = h.unit(3), base = ally.s.aspd;
    assert.ok(h.unit(1).skill.activate('test', { free: true }));
    assert.equal(ally.s.aspd, base + 20);
    h.b.retreat(h.unit(1));
    assert.equal(ally.s.aspd, base);
    assert.ok(h.unit(2).skill.activate('test', { free: true }));
    assert.equal(ally.s.aspd, base + 20);
    assert.ok(isolateUnited(h.b, 'b'));
    assert.equal(ally.s.aspd, base);
  });
}

test('a zero-layer opening shell works immediately, crossing 100 during combat does not grant another', () => {
  const h = field(seat(profileOf(0), [pick(1, 10, 5)]));
  h.b.start();
  const base = h.unit(1).s.atk;
  assert.ok(fireColumbia(h.b, 'a', shot(5)));
  approx(h.unit(1).s.atk, base * 1.3);
  h.b.addLayers('a', 'columbiaShip', 100);
  const snap = columbiaSnapshot(h.b, 'a');
  assert.deepEqual([snap.layers, snap.ammo, snap.capacity, snap.free], [100, 0, 1, 0]);
  assert.equal(fireColumbia(h.b, 'a', shot(4)), false);
  const next = field(seat(profileOf(snap.layers)), { kind: 'unite' });
  next.b.start();
  assert.equal(columbiaSnapshot(next.b, 'a').ammo, 2);
});

test('engineering applies fractional totals once to recipient operators, including redeployments', () => {
  const engineering = { atk: 1.2, hp: 2.5, sp: 3, def: 1.5, aspd: 2.4, redeploy: 1.2 };
  const a = seat(null, [pick(1, 9, 3)], engineering);
  a.bonds = {}; // the recipient need not activate Columbia
  const b = { playerId: 'b', units: [pick(2, 9, 4)] };
  const h = field(a, { players: [a, b] });
  h.b.start();
  const u = h.unit(1), other = h.unit(2);
  const stats = () => [u.s.atk, u.s.maxHp, u.s.spRecovery, u.s.def, u.s.aspd, u.s.redeployMul];
  stats().forEach((v, i) => approx(v, [530, 2500, 1.3, 230, 112, 0.94][i]));
  assert.equal(other.s.maxHp, 2000);
  const before = stats();
  h.b.kill(u);
  approx(u.respawnAt - h.b.time, 18.8);
  assert.ok(h.b.redeploy(u));
  assert.deepEqual(stats(), before);
  assert.equal(u.hp, 2500);
  assert.equal(columbiaSnapshot(h.b, 'a'), null);
  assert.equal(fireColumbia(h.b, 'a', shot(1)), false);
  assert.deepEqual(h.b.errors, []);
});

test('engineering SP supplements attack, hurt and time skills, respects SP locks and excludes summons', () => {
  const types = ['INCREASE_WITH_TIME', 'INCREASE_WHEN_ATTACK', 'INCREASE_WHEN_TAKEN_DAMAGE'];
  const chess = {};
  const units = types.map((spType, i) => {
    const id = 'sp' + i;
    chess[id] = chessRec({ id, skill: { spType, spCost: 100, duration: 3 } });
    return { uid: i + 1, row: 9, col: 3 + i, chessId: id };
  });
  units.push({ uid: 4, kind: 'token', row: 11, col: 3, tokenId: 'token', def: { stats: { maxHp: 1000 } } });
  const a = seat(null, units, { sp: 3, hp: 2 });
  const h = makeBattle({ players: [a], defs: { chess } });
  h.run(2);
  assert.equal(h.unit(4).s.maxHp, 1000);
  const [time, attack, hurt] = [1, 2, 3].map(i => h.unit(i).skill);
  approx(time.sp, 2.6);
  approx(attack.sp, 0.6);
  approx(hurt.sp, 0.6);
  attack.onAttackPerformed([], false);
  hurt.onDamaged();
  approx(attack.sp, 1.6);
  approx(hurt.sp, 1.6);
  h.b.addBuff(h.unit(2), { key: 'lock', flags: { noSp: true }, duration: 3 });
  assert.ok(hurt.activate('test', { free: true }));
  h.run(1);
  approx(time.sp, 3.9);
  approx(attack.sp, 1.6);
  approx(hurt.sp, 1.6);
  assert.deepEqual(h.b.errors, []);
});

test('manual reserves, recalls, defeat and forced unite exits retain one engineering bonus, including knights', () => {
  const chess = { knight: chessRec({ id: 'knight', charId: 'char_237_gravel', bonds: [KNIGHT_BOND] }) };
  for (const bandId of [UNITED, LAST_KNIGHT]) {
    const unit = { uid: 1, kind: 'chess', chessId: 'knight', row: 10, col: 4 };
    const a = { ...seat(null, [], { redeploy: 6, hp: 1 }), bandId, bench: [unit] };
    const h = makeBattle({ players: [a], defs: { chess }, content: 'none' });
    h.step();
    const deploy = () => deployUnited(h.b, 'a', { uid: 1, row: 10, col: 4, dir: 'RIGHT' });
    assert.ok(deploy());
    const u = h.unit(1);
    assert.equal(u.hp, 2200);
    assert.ok(recallUnited(h.b, 'a', { uid: 1 }));
    assert.equal(unitedSnapshot(h.b, 'a').roster[0].cooldown, 14);
    if (bandId === LAST_KNIGHT) resetKnightCooldowns(h.b, 'a');
    else h.run(14);
    assert.ok(deploy());
    h.b.kill(u);
    approx(u.respawnAt - h.b.time, 14);
    h.run(14);
    assert.ok(deploy());
    assert.equal(u.hp, 2200);
    const down = { ...unit, carryState: { down: true } };
    const next = makeBattle({ kind: 'unite', content: 'none', defs: { chess }, players: [{ ...a, units: [down], bench: [] }] });
    next.b.start();
    approx(next.unit(1).respawnAt, 14);
    assert.deepEqual(h.b.errors, []);
    assert.deepEqual(next.b.errors, []);
  }
});

test('instant revivals never duplicate engineering or consume the normal deployment timer', () => {
  const a = seat(null, [pick(1, 10, 4)], { hp: 1, atk: 1.2, redeploy: 5 });
  const h = field({ ...a, bandId: 'band_ermengard' }, { content: 'full' });
  h.step();
  const u = h.unit(1);
  for (let i = 0; i < 3; i++) {
    h.b.kill(u);
    assert.deepEqual([u.alive, u.hp, u.s.maxHp, u.s.atk], [true, 2200, 2200, 530]);
  }
  h.b.kill(u);
  assert.equal(u.alive, false);
  approx(u.respawnAt - h.b.time, 15);
  assert.deepEqual(h.b.errors, []);
});

test('player-bound magazine is immutable in the spec and rejects out-of-field, stale and over-budget shots', () => {
  const input = seat(profileOf(100, MUELSYSE));
  const untouched = structuredClone(input);
  const h = field(input);
  assert.equal(fireColumbia(h.b, 'a', shot(1)), false);
  h.b.start();
  assert.equal(fireColumbia(h.b, 'b', shot(1), columbiaGun(h.b, 'a')), false);
  assert.equal(fireColumbia(h.b, 'a', shot(1), createColumbiaGun('a', input.columbia.profile)), false);
  for (const bad of [shot(6), shot(4.5), shot(0), shot('2'), shot(1, 7), shot(1, 10, 1.5), shot(1, 10, 11)]) {
    assert.equal(fireColumbia(h.b, 'a', bad), false);
  }
  h.b.addLayers('a', 'columbiaShip', 100);
  h.b.addTempLayers('a', 'columbiaShip', 200);
  for (const [ammo, free] of [[4, 2], [3, 1], [2, 0], [1, 0]]) {
    const snap = columbiaSnapshot(h.b, 'a');
    assert.deepEqual([snap.ammo, snap.free, snap.capacity, snap.damage], [ammo, free, 4, 142000]);
    snap.ammo = 99;
    assert.ok(fireColumbia(h.b, 'a', shot(1)));
  }
  assert.equal(fireColumbia(h.b, 'a', shot(2)), false);
  assert.equal(columbiaSnapshot(h.b, 'a').ammo, 0);
  assert.equal(h.eventsOf('fx').filter(e => e[1] === 'columbia').length, 4);
  h.b.forceEnd();
  assert.equal(columbiaSnapshot(h.b, 'a'), null);
  assert.deepEqual(input, untouched);
  const next = field(input);
  next.b.start();
  assert.equal(columbiaSnapshot(next.b, 'a').ammo, 4);
});

test('all Columbia rounds cover the centre and its eight neighbours, clipped to the active field', () => {
  const rect = { r0: 8, r1: 12, c0: 3, c1: 7 };
  assert.deepEqual(columbiaHitTiles(rect, 10, 5), [
    [9, 4], [9, 5], [9, 6], [10, 4], [10, 5], [10, 6], [11, 4], [11, 5], [11, 6],
  ]);
  assert.deepEqual(columbiaHitTiles(rect, 8, 3), [[8, 3], [8, 4], [9, 3], [9, 4]]);
  assert.deepEqual(columbiaHitTiles(rect, 12, 7), [[11, 6], [11, 7], [12, 6], [12, 7]]);
  assert.deepEqual(columbiaHitTiles(rect, 10, 7), [[9, 6], [9, 7], [10, 6], [10, 7], [11, 6], [11, 7]]);
});

test('healing rounds tick five times on allied operators including the centre, never tokens or late arrivals', () => {
  const a = seat(profileOf(200, SILENCE), [pick(1, 9, 4), pick(2, 10, 5), pick(3, 9, 3),
    { uid: 4, kind: 'token', row: 11, col: 5, tokenId: 'token', def: { stats: { maxHp: 1000 } } }]);
  const h = field(a, { players: [a, { playerId: 'b', units: [pick(5, 11, 6)] }] });
  h.b.start();
  for (const i of [1, 2, 3, 4, 5]) h.unit(i).hp = 100;
  h.b.addBuff(h.unit(5), { key: 'noHeals', flags: { noHeal: true, healFree: true }, mods: { healingTakenMul: 2 } });
  assert.ok(fireColumbia(h.b, 'a', shot(1)));
  h.run(0.9);
  assert.equal(h.unit(1).hp, 100);
  assert.ok(h.b.relocate(h.unit(3), 10, 6));
  h.run(0.1);
  assert.equal(h.unit(1).hp, 300);
  h.run(5);
  assert.deepEqual([1, 2, 3, 4, 5].map(i => h.unit(i).hp), [1100, 1100, 100, 100, 1100]);
  assert.equal(h.eventsOf('heal').length, 15);
  assert.deepEqual(h.b.errors, []);
});

test('a second player can extend the healing window without replacing a stronger heal or delaying a tick', () => {
  const a = seat(profileOf(100, SILENCE), [pick(1, 9, 4)]);
  const b = { ...seat(profileOf(100)), playerId: 'b' };
  const h = field(a, { players: [a, b] });
  h.b.start();
  h.unit(1).hp = 100;
  assert.ok(fireColumbia(h.b, 'a', shot(1)));
  h.run(2.5);
  assert.ok(fireColumbia(h.b, 'b', shot(1)));
  h.run(0.5);
  assert.equal(h.unit(1).hp, 700);
  h.run(5);
  assert.equal(h.unit(1).hp, 1300);
  assert.deepEqual(h.eventsOf('heal').map(event => event[2]), [200, 200, 200, 200, 200, 100, 100]);
  assert.deepEqual(h.b.errors, []);
});

test('gravity and weakening apply Dorothy, Saria and Ifrit upgrades at the centre and corners, excluding Passenger', () => {
  const h = field(seat(profileOf(400, PASSENGER, SARIA, IFRIT, DOROTHY)));
  h.b.start();
  const e = h.spawn('dummy', { pos: [9, 6] });
  const centre = h.spawn('dummy', { pos: [10, 5] });
  const outside = h.spawn('dummy', { pos: [10, 7] });
  assert.ok(fireColumbia(h.b, 'a', shot(2)));
  assert.ok(fireColumbia(h.b, 'a', shot(3)));
  assert.ok(fireColumbia(h.b, 'a', shot(3)));
  for (const enemy of [e, centre]) {
    assert.deepEqual([enemy.s.def, enemy.s.res, enemy.s.moveSpeed, enemy.s.flags.bind], [450, 40, 0, true]);
  }
  assert.deepEqual([outside.s.def, outside.s.res, outside.s.moveSpeed], [900, 80, 1]);
  e.base.moveSpeed = 0.1;
  e.markDirty();
  h.run(1);
  approx(e.s.moveSpeed, 0.05);
  h.run(3.9);
  approx(e.s.moveSpeed, 0.05);
  h.run(0.1);
  approx(e.s.moveSpeed, 0.1);
  assert.deepEqual([e.s.def, e.s.res], [450, 40]);
  h.run(4);
  assert.deepEqual([e.s.def, e.s.res], [900, 80]);
  assert.deepEqual(h.b.errors, []);
});

test('support shot hits a multi-tile body only once, respects immunity and credits the shooter without operator kills', () => {
  const h = field(seat(profileOf(200, ROSMONTIS), [pick(1, 9, 2)]));
  h.b.start();
  const big = h.spawn('dummy', { pos: [10, 5] });
  big.hitArea = { w: 3, h: 3, dx: 0, dy: 0 };
  const invuln = h.spawn('dummy', { pos: [11, 4] });
  h.b.addBuff(invuln, { key: 'immune', flags: { invulnerable: true } });
  const centre = h.spawn('dummy', { pos: [10, 5] });
  const outside = h.spawn('dummy', { pos: [10, 7] });
  const hidden = h.spawn('dummy', { pos: [10, 6] });
  hidden.hidden = true;
  assert.ok(fireColumbia(h.b, 'a', shot(4)));
  assert.deepEqual([big.hp, invuln.hp, centre.hp, hidden.hp, outside.hp], [143800, 300000, 143800, 300000, 300000]);
  assert.ok(fireColumbia(h.b, 'a', shot(4)));
  assert.deepEqual([big.alive, centre.alive], [false, false]);
  const pp = h.result().perPlayer.a;
  assert.deepEqual([pp.damageDealt, pp.creditedKills, h.unit(1).stats.kills], [600000, 2, 0]);
  assert.deepEqual(h.b.errors, []);
});

test('permanent layer gains power subsequent shots without refilling or altering an existing effect', () => {
  const a = seat(profileOf(250, MUELSYSE, ROSMONTIS), [pick(1, 10, 4)]);
  const h = field(a);
  h.b.start();
  const u = h.unit(1);
  const atk = u.s.atk;
  assert.equal(columbiaAmmo(250).damage, 177000);
  assert.equal(columbiaSnapshot(h.b, 'a').damage, 194700);
  assert.ok(fireColumbia(h.b, 'a', shot(5)));
  approx(u.s.atk, atk * 7.55);
  h.b.addLayers('a', 'columbiaShip', 51);
  h.b.addTempLayers('a', 'columbiaShip', 99);
  const s = columbiaSnapshot(h.b, 'a');
  assert.deepEqual([s.ammo, s.capacity, s.layers, s.damage], [4, 5, 301, 233970]);
  approx(u.s.atk, atk * 7.55);
  assert.ok(fireColumbia(h.b, 'a', shot(5)));
  approx(u.s.atk, atk * 8.825);
  const target = h.spawn('dummy', { pos: [10, 5] });
  assert.ok(fireColumbia(h.b, 'a', shot(4)));
  assert.equal(target.hp, 300000 - s.damage);
  assert.deepEqual(h.b.errors, []);
});

test('attack rounds grant +30% plus 2.5 percentage points per permanent layer for ten seconds in the 3×3 area', () => {
  assert.deepEqual([0, 1, 100, 199, 250, 999].map(attackRoundPercent), [30, 32.5, 280, 527.5, 655, 2527.5]);
  const a = seat(profileOf(250), [pick(1, 9, 4), pick(2, 10, 5), pick(3, 9, 3),
    { uid: 4, kind: 'token', row: 11, col: 5, tokenId: 'token', def: { stats: { maxHp: 1000, atk: 100 } } }], { atk: 1 });
  const h = field(a, { players: [a, { playerId: 'b', units: [pick(5, 11, 6)] }] });
  h.b.start();
  const before = [1, 2, 3, 4, 5].map(i => h.unit(i).s.atk);
  h.b.addTempLayers('a', 'columbiaShip', 200);
  const enemy = h.spawn('dummy', { pos: [10, 4] });
  const enemyAtk = enemy.s.atk;
  assert.ok(fireColumbia(h.b, 'a', shot(5)));
  assert.equal(columbiaSnapshot(h.b, 'a').ammo, 2);
  assert.equal(enemy.s.atk, enemyAtk);
  assert.deepEqual(h.eventsOf('fx').find(e => e[1] === 'columbia').slice(2), [5, 10, { kind: 5, playerId: 'a' }]);
  const boosted = 500 * 6.55;
  for (const i of [1, 2, 5]) approx(h.unit(i).s.atk, before[i - 1] + boosted);
  for (const i of [3, 4]) assert.equal(h.unit(i).s.atk, before[i - 1]);
  assert.ok(h.b.relocate(h.unit(3), 10, 6));
  h.run(9.9);
  approx(h.unit(1).s.atk, before[0] + boosted);
  assert.equal(h.unit(3).s.atk, before[2]);
  h.run(0.1);
  assert.deepEqual([1, 2, 3, 4, 5].map(i => h.unit(i).s.atk), before);
  assert.deepEqual(h.b.errors, []);
});

test('an attack shell refreshes equal hits, falls back to the weaker remaining duration and clears on retreat', () => {
  const a = seat(profileOf(300), [pick(1, 9, 4)]);
  const b = { ...seat(profileOf(200)), playerId: 'b' };
  const h = field(a, { players: [a, b] });
  h.b.start();
  const u = h.unit(1);
  const full = u.s.atk;
  const expected = n => full * (1 + attackRoundPercent(n) / 100);
  assert.ok(fireColumbia(h.b, 'a', shot(5)));
  h.run(4);
  assert.ok(fireColumbia(h.b, 'a', shot(5)));
  approx(u.s.atk, expected(300));
  h.run(5);
  assert.ok(fireColumbia(h.b, 'b', shot(5)));
  h.run(4.9);
  approx(u.s.atk, expected(300));
  h.run(0.1);
  approx(u.s.atk, expected(200));
  h.run(4.9);
  approx(u.s.atk, expected(200));
  h.run(0.1);
  approx(u.s.atk, full);
  assert.ok(fireColumbia(h.b, 'b', shot(5)));
  approx(u.s.atk, expected(200));
  assert.ok(fireColumbia(h.b, 'a', shot(5)));
  approx(u.s.atk, expected(300));
  h.b.retreat(u);
  assert.ok(h.b.redeploy(u));
  approx(u.s.atk, full);
  assert.deepEqual(h.b.errors, []);
});

test('a remote attack shell uses the helper’s layers and shared remaining ammunition', () => {
  const h = field({ playerId: 'recipient', units: [pick(1, 9, 4)] }, { kind: 'unite' });
  h.b.start();
  const gun = createColumbiaGun('remote', profileOf(199));
  const atk = h.unit(1).s.atk;
  assert.ok(fireColumbia(h.b, 'remote', shot(5), gun));
  approx(h.unit(1).s.atk, atk * 6.275);
  assert.equal(gun.ammo, 1);
  assert.ok(fireColumbia(h.b, 'remote', shot(1), gun));
  assert.equal(fireColumbia(h.b, 'remote', shot(4), gun), false);
  assert.equal(gun.ammo, 0);
  assert.deepEqual(h.b.errors, []);
});

test('Magallan earns layers once per connecting gravity shot, capped independently of Aphris and disabled on unite', () => {
  for (const elite of [false, true]) {
    const a = seat(columbiaAmmo(800, [op(MAGALLAN, elite)]), [
      { uid: 1, chessId: 'chess_char_5_diy1_' + (elite ? 'b' : 'a'), row: 10, col: 3, diy: { charId: MAGALLAN, skillIndex: 0 } },
    ]);
    for (const kind of ['normal', 'unite']) {
      const h = field(a, { kind, content: 'full', flags: { layerGainsEnabled: true } });
      h.b.start();
      assert.equal(h.unit(1).def.charId, MAGALLAN);
      const gain = () => h.result().perPlayer.a.layerGains.columbiaShip || 0;
      assert.ok(fireColumbia(h.b, 'a', shot(2)));
      assert.equal(gain(), 0);
      h.spawn('dummy', { pos: [11, 4] });
      h.spawn('dummy', { pos: [11, 6] });
      for (let i = 1; i <= 7; i++) {
        assert.ok(fireColumbia(h.b, 'a', shot(2)));
        assert.equal(gain(), kind === 'unite' ? 0 : Math.min(5, i) * (elite ? 4 : 2));
      }
      assert.deepEqual(h.b.errors, []);
    }
  }
});

test('Aphris credits only final shell kills on her current relay path while present, up to ten kills', () => {
  for (const elite of [false, true]) {
    const a = seat(columbiaAmmo(700, [op(APHRIS, elite)]), [
      { uid: 1, chessId: 'chess_char_5_diy1_' + (elite ? 'b' : 'a'), row: 9, col: 2, diy: { charId: APHRIS, skillIndex: 1 } },
      { uid: 2, kind: 'token', tokenId: 'token_10070_aphris_pc', ownerUid: 1, row: 9, col: 4, dir: 'UP' },
    ]);
    const h = field(a, { content: 'full' });
    h.step();
    const gain = () => h.result().perPlayer.a.layerGains.columbiaShip || 0;
    const rate = elite ? 2 : 1;
    const saved = h.spawn('dummy', { pos: [11, 4] });
    h.b.on('kill', ({ victim }) => { if (victim === saved) victim.hp = 1; });
    h.spawn('dummy', { pos: [11, 4] });
    h.spawn('dummy', { pos: [11, 6] }); // outside the path
    h.spawn('dummy', { pos: [9, 6] }); // would have been on the straight line
    assert.ok(fireColumbia(h.b, 'a', shot(4)));
    assert.equal(gain(), rate);
    assert.equal(saved.hp, 1);
    h.b.retreat(h.unit(1));
    h.spawn('dummy', { pos: [9, 4] });
    assert.ok(fireColumbia(h.b, 'a', shot(4)));
    assert.equal(gain(), rate);
    assert.ok(h.b.redeploy(h.unit(1)));
    for (let i = 0; i < 12; ++i) h.spawn('dummy', { pos: [9, 4] });
    assert.ok(fireColumbia(h.b, 'a', shot(4)));
    assert.equal(gain(), 10 * rate);
    assert.deepEqual(h.b.errors, []);
  }
});

test('unite fields can share an external helper magazine without copying or refreshing it', () => {
  const fields = ['x', 'y'].map(playerId => {
    const h = field({ playerId, units: [] }, { kind: 'unite' });
    h.b.start();
    return h;
  });
  const gun = createColumbiaGun('remote', profileOf(100, MUELSYSE, APHRIS, MAGALLAN));
  for (const [i, h] of fields.entries()) {
    assert.equal(columbiaSnapshot(h.b, 'remote'), null);
    const snap = columbiaSnapshot(h.b, 'remote', gun);
    assert.deepEqual([snap.ammo, snap.free], [4 - i, 2 - i]);
    const e = h.spawn('dummy', { pos: [10, 15] });
    assert.ok(fireColumbia(h.b, 'remote', shot(4, 11, 14), gun));
    assert.equal(e.hp, 228000);
    assert.equal(fireColumbia(h.b, 'a', shot(1), gun), false);
    assert.deepEqual(h.b.errors, []);
  }
  assert.ok(fireColumbia(fields[0].b, 'remote', shot(2, 11, 14), gun));
  assert.ok(fireColumbia(fields[1].b, 'remote', shot(3, 11, 14), gun));
  assert.equal(fireColumbia(fields[1].b, 'remote', shot(4, 11, 14), gun), false);
});

test('the same JSON battle spec and timed actions reproduce exactly across independent runs', () => {
  const player = seat(profileOf(300, PASSENGER, SILENCE), [pick(1, 9, 3)], { hp: 1.5, atk: 1.2 });
  const base = field(player);
  const spec = buildBattleSpec({ players: [player], kind: 'normal', content: 'none', seed: 11,
    spawns: [{ time: 0, enemyKey: 'dummy', pos: [9, 6] }], routes: base.b.routes });
  function play() {
    const b = createBattleFromSpec(spec, base.b.data);
    b.step();
    assert.ok(fireColumbia(b, 'a', shot(5, 9, 4)));
    assert.ok(fireColumbia(b, 'a', shot(2)));
    b.step();
    assert.ok(fireColumbia(b, 'a', shot(4)));
    b.step();
    assert.deepEqual(b.errors, []);
    return [b.result(), b.snapshot(), b.drainEvents()];
  }
  assert.deepEqual(play(), play());
});
