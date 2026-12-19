// Real 哈洛德 records facing a teammate's 500 ATK operator. Only 哈洛德's owner has active bonds.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSIONS } from '../../shared/versions.js';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { lendItemEffects } from '../../server/sim/content/items/battle.js';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';

const raw = (id) => getVersionData(id, { log: { warn() {}, error() {}, info() {} } });
const current = raw('act3autochess@V3_1_1');
const hammer = 'chess_item_1_01_e_a';
const bond = (layers = 150, active = true) => ({ layers, active, tier: active ? 1 : 0, count: active ? 3 : 0 });
const piece = (uid, chessId, col, items = []) => ({ uid, kind: 'chess', chessId, row: 10, col, items });
const near = (a, b, msg = '') => assert.ok(Math.abs(a - b) < 1e-6, `${msg} ${a} ≠ ${b}`);
after(() => setGameData(null));

function fight({ d = current, forms = [false], k = bond(), v = bond(), items = [hammer], member = true, own = [] } = {}) {
  setGameData(d);
  const sources = forms.map((elite, i) => {
    const c = Object.values(d.chess).find((x) => x.charId === 'char_4114_harold' && x.isGolden === elite);
    return piece(i + 1, c.chessId, 4 + i, own);
  });
  const probe = chessRec({ id: 'probe', bonds: member ? ['kjeragShip'] : [], stats: { spRecovery: 0 }, skill: { spCost: 60 } });
  const data = new DataSource({ ...d, chess: { ...d.chess, probe },
    enemies: { dummy: enemyRec({ key: 'dummy', hp: 1e6, atk: 0, speed: 0 }) } });
  const h = makeBattle({ data, autoFinish: false, players: [
    { playerId: 'p1', units: sources, bonds: { kjeragShip: k, victoriaShip: v } },
    { playerId: 'p2', units: [piece(3, 'probe', 6, items)] },
  ] });
  h.step();
  assert.equal(h.b.errorCount, 0);
  return h;
}

// A single attack action, three hits on each of two enemies.
function check(h, atk, sp) {
  const u = h.unit(3), before = u.skill.sp;
  near(u.s.atk, atk);
  u.profile.hits = 3;
  const targets = [9, 10].map((c) => h.spawn('dummy', { pos: [9, c] }));
  assert.ok(h.b.forceAttack(u, targets));
  for (const target of targets) near(1e6 - target.hp, 3 * atk);
  near(u.skill.sp - before, sp);
  assert.equal(h.b.errorCount, 0);
}

for (const { id, family } of VERSIONS) {
  test(`${id}: 哈洛德's two new traits are exclusive to 第三期`, () => {
    const d = raw(id);
    if (family === 'covenant') {
      const normal = fight({ d, k: bond(149), v: bond(149) }).unit(3).s.atk;
      check(fight({ d, forms: [true] }), normal, 0);
      return;
    }
    check(fight({ d }), 625, 1);
    check(fight({ d, forms: [true] }), 675, 2);
    const hammers = Object.values(d.items).filter((item) => item.name.endsWith('维式重锤'));
    assert.equal(hammers.length, 13);
    for (const item of hammers) {
      const h = fight({ d, items: [item.id], member: false, v: bond(149) });
      const start = h.unit(3).s.atk;
      h.b.addTempLayers('p1', 'victoriaShip', 1);
      h.step();
      near(h.unit(3).s.atk - start, 50, item.name + item.id);
      assert.equal(h.b.errorCount, 0);
    }
  });
}

test('哈洛德: each bond needs activation and 150 live layers independently', () => {
  check(fight({ k: bond(150, false), v: bond(150, false) }), 575, 0);
  check(fight({ member: false }), 625, 0);
  const h = fight({ k: bond(149), v: bond(149) });
  check(h, 575, 0);
  h.b.addTempLayers('p1', 'kjeragShip', 1);
  check(h.step(), 575, 1);
  h.b.removeTempLayers('p1', 'kjeragShip', 1);
  h.b.addTempLayers('p1', 'victoriaShip', 2);
  check(h.step(), 625, 0);
  h.b.removeTempLayers('p1', 'victoriaShip', 2);
  check(h.step(), 575, 0);
});

test('哈洛德: equal sources do not stack and both effects follow the live attack range', () => {
  const h = fight({ forms: [true, true] });
  check(h, 675, 2);
  assert.ok(h.b.relocate(h.unit(3), 10, 2));
  check(h.step(), 575, 0);
  assert.ok(h.b.relocate(h.unit(3), 10, 7));
  check(h.step(), 675, 2);
});

test('哈洛德: strongest in range wins, duplicate hammers stack, withdrawal and redeploy update both effects', () => {
  const h = fight({ forms: [false, true], items: [hammer, hammer] });
  check(h, 850, 2);
  h.b.retreat(h.unit(2));
  check(h.step(), 750, 1);
  h.b.retreat(h.unit(1));
  check(h.step(), 650, 0);
  assert.ok(h.b.redeploy(h.unit(2), { free: true }));
  check(h.step(), 850, 2);
});

test('哈洛德: mixed hammers count individually, other equipment and borrowed item effects do not', () => {
  check(fight({ items: [hammer, 'chess_item_3_09_e_b'] }), 900, 1);
  const h = fight({ items: ['chess_item_1_02_e_a'], own: [hammer] });
  check(h, 500, 1);
  assert.equal(lendItemEffects(h.b, h.unit(1), h.unit(3)), 1);
  check(h.step(), 575, 1);
});

test('哈洛德: own healing attacks qualify, SP recovery blocks and running skills still apply', () => {
  const h = fight({ forms: [true] });
  const medic = h.unit(1), u = h.unit(3), sp = medic.skill.sp;
  h.b.dealHPLose({ source: null, target: u, amount: 100 });
  assert.ok(h.b.forceAttack(medic, [u]));
  near(u.hp, u.s.maxHp);
  near(medic.skill.sp - sp, 2);
  const lock = h.b.addBuff(u, { key: 'test:noSp', flags: { noSp: true } });
  check(h, 675, 0);
  h.b.removeBuff(u, lock);
  assert.ok(u.skill.activate('test', { free: true }));
  assert.ok(u.skill.active && u.skill.isTimed);
  check(h, 675, 0);
});
