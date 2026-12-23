// Production third-period kits, including their preferred and alternate skills.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAST_KNIGHT, KNIGHT_BOND, KNIGHT_GOALS } from '../../shared/lastKnight.js';
import { UNITED } from '../../shared/united.js';
import { isolateUnited } from '../../server/sim/content/bands/unitedSolo.js';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { awardKnightStar } from '../../server/sim/content/bands/knightRank.js';
import { setGameData, unitBonds } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const target = enemyRec({ hp: 1e8, speed: 0 });
const op = (id, knightStars, row = 10, col = 3, skillIndex) => ({
  chessId: 'chess_char_' + id + (knightStars >= 2 ? '_b' : '_a'), row, col, knightStars, skillIndex,
});
const cast = u => assert.equal(u.skill.activate('test', { free: true }), true);
const hits = (h, u) => h.hooksOf('damaged').filter(c => c.source === u && c.dmg.isAttack);

const bond = (count, tier = 0) => ({ count, tier, active: tier > 0, layers: 0 });
function advance(h, u, rank) {
  const threshold = KNIGHT_GOALS[rank - 1];
  for (let i = u.knightKills || 0; i < threshold; i++) awardKnightStar(h.b, u);
  assert.equal(u.knightStars, rank);
}

function indexTargets(h) {
  for (const u of h.allies()) u.atkCd = 30;
  h.step();
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  function field(t, units, extra = {}) {
    const src = getVersionData(version);
    setGameData(src);
    t.after(() => setGameData(null));
    const h = makeBattle({
      data: new DataSource({ ...src, enemies: { ...src.enemies, [target.key]: target } }),
      units, bandId: LAST_KNIGHT, autoFinish: false, captureNoisy: true, ...extra,
    });
    h.step();
    t.after(() => { h.invariants(); assert.deepEqual(h.b.errors, []); });
    return h;
  }

  test(version + ' 远牙 borrows live allied ranges, including S2 against unblocked enemies', t => {
    for (const index of [0, 1, 2]) {
      const h = field(t, [op('4_12', 1, 10, 3, index), op('5_11', 0, 11, 8)]);
      const f = h.unit(1), ally = h.unit(2);
      const e = h.spawn(target.key, { pos: [11, 9] });
      indexTargets(h);
      assert.equal(h.b.forceAttack(f), false);
      cast(f);
      assert.equal(h.b.forceAttack(f), true);
      assert.equal(e.blockedBy, null);
      h.b.retreat(ally);
      h.step();
      assert.equal(h.b.forceAttack(f), false);
      assert.equal(h.runUntil(() => hits(h, f).length > 0, 3), true);
      f.skill.end('test');
      assert.equal(f.extraRangeKeys, null);
    }
  });

  test(version + ' 远牙 ★★★ fires three hits each at two distant targets only during skill', t => {
    const h = field(t, [op('4_12', 3)]);
    const f = h.unit(1);
    const enemies = [9, 11, 12].map(r => h.spawn(target.key, { pos: [r, 9] }));
    indexTargets(h);
    assert.equal(h.b.forceAttack(f), false);
    cast(f);
    f.atkCd = 30;
    assert.equal(h.b.forceAttack(f), true);
    h.run(2);
    const damage = hits(h, f);
    assert.deepEqual(enemies.map(e => damage.filter(c => c.target === e).length).sort(), [0, 3, 3]);
    f.skill.end('test');
    assert.equal(h.b.forceAttack(f), false);
  });

  test(version + ' 焰尾 gains 精准, per-round capped layers and 10% penetration at three stars', t => {
    for (const stars of [0, 1, 2, 3]) {
      const h = field(t, [op('5_24', stars)], {
        bonds: { [KNIGHT_BOND]: { layers: 0 }, preciShip: { layers: 0 } },
      });
      const u = h.unit(1), layers = id => h.b.effectiveBondLayers('p1', id);
      assert.equal(unitBonds(u).includes('preciShip'), stars > 0);
      for (let i = 1; i <= 6; i++) {
        cast(u);
        u.skill.end('test');
        assert.equal(layers(KNIGHT_BOND), stars === 3 ? Math.min(30, i * 10) : stars ? Math.min(20, i * 5) : 0);
        assert.equal(layers('preciShip'), stars === 3 ? Math.min(30, i * 10) : 0);
      }
      h.spawn(target.key, { pos: [10, 4] });
      indexTargets(h);
      assert.ok(h.b.forceAttack(u));
      const dmg = hits(h, u).at(-1).dmg;
      const expected = stars === 3 ? 0.1 : 0;
      assert.deepEqual([dmg.defIgnorePct, dmg.resIgnorePct], [expected, expected]);
    }
  });

  test(version + ' 薇薇安娜 grants 庇护 in range on a landed hit', t => {
    for (const stars of [1, 3]) {
      const h = field(t, [op('5_11', stars), op('5_24', 0, 10, 4), op('6_14', 0, 11, 5)]);
      const u = h.unit(1), ally = h.unit(2), other = h.unit(3);
      const enemy = h.spawn(target.key, { pos: [10, 4] });
      indexTargets(h);
      assert.ok(h.b.forceAttack(u));
      const buff = ally.findBuff('protect');
      assert.equal(buff?.data.value, stars === 3 ? 0.6 : 0.3);
      assert.equal(other.findBuff('protect'), null);
      h.b.kill(enemy, u);
      h.run(3.2);
      assert.equal(ally.findBuff('protect'), null);
    }
  });

  test(version + ' 锏 discounts knight SP by 5% or 10% on top of 瑕光 without extending skills', t => {
    for (const [stars, mul] of [[0, 1], [1, 0.95], [2, 0.95], [3, 0.9]]) {
      const h = field(t, [op('6_14', stars), op('3_12', 1, 10, 8), op('4_12', 0, 11, 6), op('1_01', 0, 11, 7)]);
      const u = h.unit(1), blem = h.unit(2).skill, far = h.unit(3).skill, outsider = h.unit(4).skill;
      assert.equal(u.skill.spCostMul, mul);
      assert.equal(outsider.spCostMul, 1);
      assert.equal(blem.spCost, Math.floor(blem.baseSpCost * 0.5 * mul));
      assert.equal(far.spCost, Math.floor(far.baseSpCost * mul));
      assert.equal(far.duration, 28);
      cast(u);
      assert.equal(u.skill.timeLeft, 3);
      h.run(2.8);
      assert.equal(u.mem.dgb.n, 10);
      assert.ok(u.s.flags.invulnerable);
      h.run(0.3);
      assert.equal(u.skill.active, false);
      assert.ok(!u.s.flags.invulnerable);
      h.b.retreat(u);
      assert.equal(blem.spCost, Math.floor(blem.baseSpCost * 0.5));
      assert.equal(far.spCost, far.baseSpCost);
      assert.equal(far.duration, 28);
    }
  });

  test(version + ' 耀骑士临光 resets only knight redeployment and doubles hits in native skill range', t => {
    for (const stars of [1, 2, 3]) {
      const h = field(t, [op('6_05', stars), op('5_24', 0, 10, 5), op('1_01', 0, 10, 6)]);
      const u = h.unit(1), ally = h.unit(2), outsider = h.unit(3);
      h.b.retreat(ally);
      h.b.retreat(outsider);
      assert.ok(ally.respawnAt > h.b.time);
      const t0 = outsider.respawnAt;
      cast(u);
      assert.equal(ally.respawnAt, h.b.time);
      assert.equal(outsider.respawnAt, t0);
      h.spawn(target.key, { pos: [11, 9] });
      indexTargets(h);
      assert.equal(h.b.forceAttack(u), false, 'even three stars cannot reach a distant enemy');
      h.spawn(target.key, { pos: [10, 4] });
      indexTargets(h);
      assert.ok(h.b.forceAttack(u));
      assert.equal(hits(h, u).length, stars === 3 ? 2 : 1);
      u.skill.end('test');
      const count = hits(h, u).length;
      assert.ok(h.b.forceAttack(u));
      assert.equal(hits(h, u).length, count + 1, 'ordinary attacks return to one hit');
    }
  });

  test(version + ' 耀骑士临光 gaining three stars mid-cast preserves S1/S2/S3 targeting and timers', t => {
    for (const index of [0, 1, 2]) {
      const h = field(t, [op('6_05', 2, 10, 3, index)]);
      const u = h.unit(1);
      if (!u.skill.active) cast(u);
      const keys = [...u.rangeKeys], time = u.skill.timeLeft;
      advance(h, u, 3);
      assert.deepEqual([...u.rangeKeys], keys);
      assert.equal(u.skill.timeLeft, time);
      assert.equal(u.skill.activations, 1);
      h.spawn(target.key, { pos: [10, 4] });
      indexTargets(h);
      assert.ok(h.b.forceAttack(u));
      assert.equal(hits(h, u).length, 2);
    }
  });

  test(version + ' 锏 still makes ten S3 slashes if another effect extends the skill', t => {
    for (const bandId of [LAST_KNIGHT, null]) {
      const h = field(t, [op('6_14', 3)], { bandId });
      const u = h.unit(1);
      assert.equal(u.skill.spCostMul, bandId ? 0.9 : 1);
      u.skill.duration += 2;
      cast(u);
      h.run(4);
      assert.equal(u.mem.dgb.n, 10);
    }
  });

  test(version + ' live promotion replaces the SP discount without extending or recasting active skills', t => {
    const h = field(t, [op('4_12', 0), op('6_14', 0, 11, 8)]);
    const f = h.unit(1), d = h.unit(2);
    cast(f);
    cast(d);
    advance(h, f, 1);
    assert.ok(f.rangeKeySet.has(11 * 21 + 9));
    const old = f.skill.timeLeft;
    advance(h, d, 1);
    assert.equal(f.skill.spCost, Math.floor(f.skill.baseSpCost * 0.95));
    advance(h, d, 2);
    assert.equal(f.skill.spCostMul, 0.95);
    advance(h, d, 3);
    assert.equal(f.skill.spCost, Math.floor(f.skill.baseSpCost * 0.9));
    assert.equal(f.skill.timeLeft, old);
    assert.equal(d.skill.timeLeft, 3);
    advance(h, f, 3);
    assert.ok(f.rangeKeySet.has(9 * 21 + 9));
    assert.equal(f.skill.activations, 1);
    h.run(4);
    assert.equal(d.skill.active, false);
    assert.ok(!d.s.flags.invulnerable);
    h.b.retreat(d);
    assert.equal(f.skill.spCostMul, 1);
    const remaining = f.skill.timeLeft;
    assert.ok(h.b.redeploy(d));
    assert.equal(f.skill.spCostMul, 0.9);
    assert.equal(f.skill.timeLeft, remaining);
  });

  test(version + ' ranking up 焰尾 recalculates 精准 members and retains the lower tier stack budget', t => {
    const h = field(t, [op('5_24', 0), op('4_12', 0, 11, 3)], {
      bonds: { preciShip: bond(1), [KNIGHT_BOND]: bond(2) },
    });
    const u = h.unit(1), far = h.unit(2);
    const bonds = u.player.bonds;
    advance(h, u, 1);
    assert.deepEqual(bonds.preciShip, bond(2, 1));
    assert.ok(u.findBuff('bond:preciShip') && far.findBuff('bond:preciShip'));
    cast(u);
    assert.equal(bonds[KNIGHT_BOND].layers, 5);
    advance(h, u, 3);
    assert.equal(bonds.preciShip.count, 2);
    for (let i = 0; i < 4; i++) {
      u.skill.end('test');
      cast(u);
    }
    assert.equal(bonds[KNIGHT_BOND].layers, 30);
    assert.equal(bonds.preciShip.layers, 30);
  });

  test(version + ' 薇薇安娜 unlocks additional core and equipment bond tiers during the battle', t => {
    const viv = op('5_11', 0);
    viv.items = ['chess_item_6_03_e_a', 'chess_item_1_02_e_a'];
    const h = field(t, [viv, op('6_14', 0, 11, 7)], { bonds: {
      kazimierzShip: bond(5, 1), lethaniaShip: bond(2), arcaneShip: bond(1), steadShip: bond(1),
    } });
    const u = h.unit(1), bonds = u.player.bonds;
    const initialLayers = bonds.kazimierzShip.layers;
    advance(h, u, 1);
    assert.deepEqual(bonds.kazimierzShip, { ...bond(6, 2), layers: initialLayers });
    assert.deepEqual(bonds.lethaniaShip, bond(3, 1));
    assert.deepEqual(bonds.arcaneShip, bond(2, 1));
    assert.deepEqual(bonds.steadShip, bond(2, 1));
    assert.ok(u.findBuff('bond:lethania') && u.findBuff('bond:steadShip'));
    const foe = h.spawn(target.key, { pos: [10, 4] });
    const attack = () => h.b.dealDamage({ source: u, target: foe, amount: 100, type: 'arts', isAttack: true });
    attack();
    assert.ok(h.hooksOf('damaged').some(c => c.dmg.tags.includes('bond:kazimierz')));
    assert.ok(h.hooksOf('damaged').some(c => c.dmg.tags.includes('bond:arcane')));
    assert.equal(foe.findBuff('bond:arcane:res'), null);
    advance(h, u, 3);
    assert.deepEqual(bonds.arcaneShip, bond(3, 2));
    assert.equal(bonds.kazimierzShip.count, 6);
    assert.equal(bonds.lethaniaShip.count, 3);
    attack();
    assert.ok(foe.findBuff('bond:arcane:res'));
  });

  test(version + ' 临光 S2 withdraws at its original duration in either deployment order with 锏', t => {
    for (const nearlFirst of [true, false]) {
      const units = [op('6_05', 3, 10, 4, 1), op('6_14', 3)];
      const h = field(t, nearlFirst ? units : units.reverse());
      const u = h.unit(nearlFirst ? 1 : 2);
      assert.equal(u.skill.id, 'skchr_nearl2_2');
      h.run(u.skill.def.duration - 0.5);
      assert.ok(u.alive && u.skill.active);
      h.run(1);
      assert.ok(!u.alive && u.respawnAt > h.b.time);
    }
  });

  test(version + ' joint field shares range and skill aura, never stars, and drops the aura on solo transition', t => {
    const h = field(t, [], { kind: 'boss', players: [
      { playerId: 'p1', bandId: LAST_KNIGHT, side: 'L', units: [
        { ...op('6_14', 3), uid: 1 }, { ...op('4_12', 1, 11, 4), uid: 2 },
      ] },
      { playerId: 'p2', bandId: UNITED, side: 'R', units: [{ ...op('5_24', 3, 10, 5), uid: 3 }] },
    ] });
    const f = h.unit(2), ally = h.unit(3);
    assert.equal(ally.knightStars, undefined);
    assert.equal(unitBonds(ally).includes('preciShip'), false);
    assert.equal(ally.skill.spCost, Math.floor(ally.skill.baseSpCost * 0.9));
    cast(f);
    assert.ok(ally.rangeKeys.every(k => f.rangeKeySet.has(k)));
    assert.ok(isolateUnited(h.b, 'p2'));
    assert.equal(ally.skill.spCost, ally.skill.baseSpCost);
  });

  test(version + ' 焰尾 does not double-count 精准 from equipment on promotion', t => {
    const op1 = op('5_24', 0);
    op1.items = ['chess_item_6_03_e_a', 'chess_item_3_02_e_a'];
    const h = field(t, [op1], { bonds: { preciShip: bond(1) } });
    const u = h.unit(1);
    assert.ok(unitBonds(u).includes('preciShip'));
    advance(h, u, 3);
    assert.equal(u.player.bonds.preciShip.count, 1);
  });

  test(version + ' other strategies ignore even stale stars on the same operator', t => {
    const h = field(t, [op('5_24', 3), op('4_12', 3, 11, 3)], { bandId: null });
    const f = h.unit(2);
    assert.equal(unitBonds(h.unit(1)).includes('preciShip'), false);
    cast(f);
    h.spawn(target.key, { pos: [11, 9] });
    indexTargets(h);
    assert.equal(h.b.forceAttack(f), false);
  });
}
