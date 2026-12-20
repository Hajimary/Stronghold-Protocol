// Exercise the actual strategy cards and the period-specific 叙拉古 implementations in the shared sim.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { BELLONE, YOUNG, YOUNG_ELITE, ADVISOR, ADVISOR_ELITE } from '../../shared/bellone.js';
import { cultivationOf } from '../../shared/potential.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const FIRST = 'act3autochess@V3_1';
const SECOND = 'act3autochess@V3_1_1';
const six = { siracusaShip: { active: true, count: 6, tier: 2, layers: 10 } };
const coord = u => [u.tileR, u.tileC];
const dummy = (key, motion) => enemyRec({ key, motion, hp: 1e9, atk: 0, speed: 0, mass: 0 });

function field(t, { version = SECOND, elite = false, ...opts } = {}) {
  const source = getVersionData(version);
  setGameData(source);
  t.after(() => setGameData(null));
  const data = new DataSource({
    ...source, enemies: { ...source.enemies, ground: dummy('ground', 'WALK'), air: dummy('air', 'FLY') },
  });
  const h = makeBattle({
    data, bandId: BELLONE, autoFinish: false, timeLimit: 120,
    units: [
      { chessId: elite ? YOUNG_ELITE : YOUNG, row: 10, col: 8 },
      { chessId: elite ? ADVISOR_ELITE : ADVISOR, row: 10, col: 3 },
    ],
    ...opts,
  });
  h.step();
  t.after(() => { h.invariants(); assert.deepEqual(h.b.errors, []); });
  return { h, young: h.unit(1), advisor: h.unit(2) };
}

function defeat(h, killer) {
  // Let the operator's own attack land. The wolf pack cannot target air.
  const enemy = h.spawn('air', { pos: [10, 9] });
  enemy.hp = 1;
  assert.ok(h.runUntil(() => !enemy.alive, 5));
  assert.equal(h.hooksOf('kill').at(-1)?.killer?.id, killer.id);
}

for (const version of [FIRST, SECOND]) {
  for (const elite of [false, true]) {
    test(`${version} ${elite ? 'elite' : 'normal'}: 少主 gains for eight kills per round, Vigil still stops at four`, t => {
      const step = elite ? 4 : 2;
      for (const [chessId, limit, bandId] of [
        [elite ? YOUNG_ELITE : YOUNG, 8, BELLONE],
        [elite ? 'chess_char_3_14_b' : 'chess_char_3_14_a', 4, null],
      ]) {
        const { h, young: u } = field(t, {
          version, bandId, units: [{ chessId, row: 10, col: 8 }],
          bonds: { ...six, preciShip: { active: true, count: 3, tier: 2, layers: 7 } },
        });
        for (let i = 1; i <= 10; i++) {
          defeat(h, u);
          const gained = Math.min(i, limit) * step;
          assert.equal(h.b.effectiveBondLayers('p1', 'siracusaShip'), 10 + gained);
          assert.equal(h.b.effectiveBondLayers('p1', 'preciShip'), 7 + gained);
          if (i === 3 || i === limit) {
            h.b.kill(u);
            assert.ok(h.b.redeploy(u));
          }
        }
      }
    });

    test(`${version} 少主 ${elite ? 'elite' : 'normal'}: 精准Ⅱ grants only ATK, including after layer changes and redeployment`, t => {
      const { h, young } = field(t, {
        version,
        bonds: { preciShip: { active: true, count: 3, tier: 2, layers: 10 } },
        units: [
          { chessId: elite ? YOUNG_ELITE : YOUNG, row: 10, col: 8 },
          { chessId: elite ? 'chess_char_3_14_b' : 'chess_char_3_14_a', row: 10, col: 3 },
        ],
      });
      const original = h.unit(2);
      const penetration = u => [u.s.defIgnorePct, u.s.resIgnorePct];
      const check = layers => {
        const atk = 652 * (1 + (elite ? 1.2 : 0) + 0.1 + 0.012 * layers);
        assert.ok(Math.abs(young.s.atk - atk) < 1e-6, `${young.s.atk} vs ${atk}`);
        assert.deepEqual([young.s.def, young.s.res], [270, 5]);
        assert.deepEqual(penetration(original), [0.3, 0.3]);
      };
      check(10);
      assert.deepEqual(penetration(young), [0, 0]);
      h.b.addBuff(young, { key: 'test:otherPen', mods: { defIgnorePct: 0.08, resIgnorePct: 0.11 } });
      h.b.addLayers(young.ownerId, 'preciShip', 5);
      h.step();
      check(15);
      assert.deepEqual(penetration(young), [0.08, 0.11]);
      h.b.kill(young);
      assert.ok(h.b.redeploy(young));
      check(15);
      assert.deepEqual(penetration(young), [0, 0]);
    });

    test(`${version} 少主 ${elite ? 'elite' : 'normal'}: default cultivation stacks once with hunt bonuses`, t => {
      const chessId = elite ? YOUNG_ELITE : YOUNG;
      const cv = cultivationOf(getVersionData(version).chess[chessId], null);
      const { young } = field(t, { version, units: [{ chessId, row: 10, col: 8, ...cv }] });
      const { maxHp, atk, def, res } = young.s;
      assert.deepEqual([maxHp, atk, def, res].map(Math.round), elite ? [8630, 1578, 297, 5] : [3452, 717, 297, 5]);
    });

    test(`${version} Bellone ${elite ? 'elite' : 'normal'}: S3s, wolf pack, stats, diamond and timed bond`, t => {
      const { h, young, advisor } = field(t, { version, elite, bonds: six });
      assert.deepEqual([young.skill.id, advisor.skill.id], ['skchr_vigil_3', 'skchr_demetr_3']);
      assert.deepEqual([young.def.tier, advisor.def.tier], [6, 6]);
      assert.deepEqual([young.base.maxHp, young.base.atk, young.base.def, young.base.res], [3138, 652, 270, 5]);
      assert.deepEqual([young.s.def, young.s.res], [270, 5]);
      assert.equal(young.s.moveSpeed, 2);
      assert.equal(young.liveRangeGrid.length, 13);
      assert.ok(young.liveRangeGrid.every(([r, c]) => Math.abs(r) + Math.abs(c) <= 2));
      const wolves = h.allies().filter(u => u.defId === 'token_10028_vigil_wolf' && u.ownerUnit === young);
      assert.equal(wolves.length, 1);
      const original = elite ? 'chess_char_3_14_b' : 'chess_char_3_14_a';
      assert.equal(wolves[0].base.atk, h.b.data.getToken(wolves[0].defId, original).stats.atk);
      assert.equal(young.s.maxHp, young.base.maxHp * (elite ? 2.5 : 1));
      assert.equal(young.s.atk, young.base.atk * (elite ? 2.2 : 1));
      assert.equal(advisor.s.maxHp, advisor.base.maxHp * (elite ? 3 : 1));
      assert.equal(advisor.s.spRecovery, advisor.base.spRecovery * (elite ? 2 : 1));
      const duration = advisor.findBuff('bond:siracusa').duration;
      assert.ok(Number.isFinite(duration));
      assert.equal(young.findBuff('bond:siracusa').duration, elite ? Infinity : duration);
      if (version === SECOND) assert.equal(young.findBuff('bond:siracusa:stealth').duration, duration);
      h.run(duration + 0.1);
      assert.equal(!!young.findBuff('bond:siracusa'), elite);
      assert.ok(!young.s.flags.stealth && !advisor.findBuff('bond:siracusa'));
      h.b.kill(young);
      assert.ok(h.b.redeploy(young));
      assert.equal(young.findBuff('bond:siracusa').duration, elite ? Infinity : duration);
      assert.equal(young.hp, young.base.maxHp * (elite ? 2.5 : 1));
    });
  }
}

test('少主 only gains active bonds and gains neither in 联防', t => {
  for (const kind of ['normal', 'unite']) {
    const active = kind === 'unite';
    const { h, young } = field(t, { kind, elite: true, bonds: {
      ...six, preciShip: { active, count: active ? 3 : 1, tier: active ? 2 : 0, layers: 7 },
    } });
    defeat(h, young);
    assert.equal(h.b.effectiveBondLayers('p1', 'siracusaShip'), kind === 'normal' ? 14 : 10);
    assert.equal(h.b.effectiveBondLayers('p1', 'preciShip'), 7);
  }
});

test('军师 can start 清算 far from home and returns after assisting; inactive 叙拉古 gives no speed', t => {
  const { h, advisor, young } = field(t, { elite: true });
  assert.ok(!young.findBuff('bond:siracusa'));
  advisor.skill.gainSp(999);
  h.spawn('air', { pos: [11, 7] });
  h.spawn('ground', { pos: coord(young) }); // occupied
  h.spawn('ground', { pos: [10, 10] }); // non-buildable floor
  h.run(0.3);
  assert.ok(!advisor.skill.active);
  const e = h.spawn('ground', { pos: [11, 7] });
  assert.ok(h.runUntil(() => advisor.skill.active, 1));
  assert.deepEqual(coord(advisor), [11, 7]);
  const seq = advisor.deploySeq;
  h.run(0.8);
  assert.equal(advisor.deploySeq, seq);
  assert.ok(e.hp < e.s.maxHp);
  advisor.skill.end('manual');
  assert.deepEqual(coord(advisor), [10, 3]);
});

test('军师 falls back to the original S3 and reacts when 少主 moves during it', t => {
  const { h, advisor, young } = field(t);
  advisor.skill.gainSp(999);
  h.spawn('ground', { pos: [10, 4] });
  h.spawn('ground', { pos: [12, 6] }); // outside the original diamond
  assert.ok(h.runUntil(() => advisor.skill.active, 1));
  assert.deepEqual(coord(advisor), [10, 4]);
  assert.ok(h.b.relocate(young, 12, 8));
  h.step();
  assert.deepEqual(coord(advisor), [12, 6]);
  assert.ok(advisor.skill.active);
  advisor.skill.end('manual');
  assert.deepEqual(coord(advisor), [10, 3]);
});

test('军师 ignores a different player’s 少主 in 联防', t => {
  const { h, advisor } = field(t, {
    kind: 'unite', players: [
      { playerId: 'p1', seat: 0, side: 'L', colOffset: 0, bonds: {}, units: [{ uid: 2, chessId: ADVISOR, row: 10, col: 3 }] },
      { playerId: 'p2', seat: 1, side: 'R', colOffset: 8, bonds: {}, units: [{ uid: 1, chessId: YOUNG, row: 10, col: 8 }] },
    ],
  });
  assert.deepEqual(coord(h.unit(1)), [10, 16]);
  advisor.skill.gainSp(999);
  h.spawn('ground', { pos: [11, 15] });
  h.run(0.3);
  assert.ok(!advisor.skill.active);
  h.spawn('ground', { pos: [11, 4] });
  assert.ok(h.runUntil(() => advisor.skill.active, 1));
  assert.deepEqual(coord(advisor), [11, 4]);
});

test('a lost 牵绊 or occupied home never displaces another operator on return', t => {
  for (const occupied of [false, true]) {
    const { h, advisor, young } = field(t);
    advisor.skill.gainSp(999);
    h.spawn('ground', { pos: [11, 7] });
    assert.ok(h.runUntil(() => advisor.skill.active, 1));
    const bond = h.b.unitAt(10, 3);
    assert.equal(bond?.defId, 'token_10065_demetr_dmtpos');
    assert.equal(bond.ownerUnit, advisor);
    assert.equal(h.b.relocate(young, 10, 3), false);
    h.b.retreat(bond, { permanent: true });
    if (occupied) assert.ok(h.b.relocate(young, 10, 3));
    advisor.skill.end('manual');
    assert.ok(!advisor.alive && advisor.removeReason === 'retreat');
    if (occupied) assert.equal(h.b.unitAt(10, 3), young);
  }
});

test('elite 军师 rolls 15% only on attacks and multiplies the independent 清算 roll', t => {
  const { h, advisor } = field(t, { elite: true });
  const target = h.spawn('ground', { pos: [11, 7] });
  const rolls = [];
  h.b.rng.chance = p => { rolls.push(p); return true; };
  let raw;
  h.b.on('hit', c => { if (c.source === advisor) raw = c.dmg.amount; }, { priority: -999 });
  const hit = isAttack => {
    rolls.length = 0;
    h.b.dealDamage({ source: advisor, target, type: 'phys', amount: 100, isAttack });
    return [raw, rolls];
  };
  assert.deepEqual(hit(false), [100, []]);
  assert.deepEqual(hit(true), [180, [0.15]]);
  advisor.skill.gainSp(999);
  assert.ok(advisor.skill.activate('test'));
  assert.deepEqual(hit(true), [270, [0.15, 0.4]]);
  assert.deepEqual(hit(false), [150, [0.4]]);
});
