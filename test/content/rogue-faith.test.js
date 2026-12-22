import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import * as enemies from '../../server/sim/content/enemies.js';
import { getVersionData } from '../../server/data.js';
import { rogueBattleEnemies, rogueEnemy } from '../../server/rogue/battle.js';

const gd = { raw: getVersionData('act3autochess@V3_1_1') };
const forms = rogueBattleEnemies(gd).filter(r => r.sourceKey.startsWith('enemy_2157_shadvr'));
function arena(name, positions = []) {
  const { enemyKey } = forms.find(row => row.name === name);
  const record = rogueEnemy(gd, enemyKey);
  const chess = {}, kits = {};
  const units = positions.map(([row, col], i) => {
    const id = 'dummy' + i;
    chess[id] = chessRec({ id, profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 },
      rangeGrid: [[0, 0]], skill: null });
    kits[id] = () => ({ trait: { noAttack: true } });
    return { chessId: id, row, col };
  });
  const h = makeBattle({ content: 'generic', captureNoisy: true, extraContent: [enemies], seed: 7, autoFinish: false, timeLimit: 600,
    defs: { chess, enemies: { [enemyKey]: record } }, kits, units });
  h.step();
  const e = h.spawn(enemyKey, { pos: [10, 7], routeIndex: 0 });
  h.b.addBuff(e, { key: 'pin', persist: true, flags: { noMove: true } });
  const hits = () => h.hooksOf('damaged').filter(c => c.source === e);
  return { h, e, hits };
}

test('沉沦之人: a tie favours eclipse, transition and meteor shower briefly protect the body', () => {
  const { h, e, hits } = arena('沉沦之人', [[9, 5], [9, 8], [9, 10]]);
  assert.ok(e.profile.noAttack);
  assert.ok(e.s.flags.unblockable);
  h.run(23.8);
  assert.equal(hits().length, 0);
  assert.ok(e.profile.noAttack);
  h.run(1);
  assert.equal(e.s.atk, 2300);
  assert.equal(e.s.def, 3000);
  assert.ok(e.s.flags.invulnerable);
  assert.equal(e.mem.rogueAppearance.spine, 'enemy_2157_shadvr_2');
  h.run(2);
  assert.ok(!e.s.flags.invulnerable);
  assert.equal(hits().length, 2);
  assert.deepEqual(hits().map(c => c.target.tileC).sort((a, z) => a - z), [8, 10]);
  assert.ok(hits().every(c => c.amount === 8050));
});

test('沉沦之人: incoming arts damage advances sun; matching overflow strengthens then expires', () => {
  const { h, e } = arena('沉沦之人', [[9, 5]]);
  const hit = () => h.b.dealDamage({ source: h.unit('dummy0'), target: e, type: 'arts', amount: 1000 });
  for (let i = 0; i < 60; i++) hit();
  h.run(3);
  assert.equal(e.mem.rogueAppearance?.spine, 'enemy_2157_shadvr_1');
  assert.equal(e.s.def, 1500);
  assert.equal(e.s.res, 70);
  assert.equal(e.profile.maxTargets, 2);
  const hp = e.hp;
  hit();
  assert.ok(Math.abs(hp - e.hp - 15) < 1);
  for (let i = 0; i < 120; i++) hit();
  h.run(3);
  assert.ok(e.s.flags.unblockable);
  assert.equal(e.base.rangeRadius, 99);
  h.run(41);
  assert.ok(e.profile.noAttack);
  assert.equal(e.mem.rogueAppearance, null);
  h.b.kill(e, null);
  h.run(11);
  assert.equal(e.mem.rogueAppearance?.spine, 'enemy_2157_shadvr_1');
  assert.equal(e.s.atk, 2800);
  assert.equal(e.base.rangeRadius, 99);
});

test('艾穆拉伊: dual-target arts attack and chain pulses', () => {
  const { h, hits } = arena('艾穆拉伊，祝日降临', [[9, 6], [9, 7], [9, 8]]);
  h.run(5);
  assert.equal(new Set(hits().filter(c => c.dmg.isAttack && c.dmg.type === 'arts').map(c => c.target.id)).size, 2);
  h.run(12);
  const pulses = hits().filter(c => !c.dmg.isAttack && c.dmg.type === 'arts');
  assert.equal(pulses.length, 15);
  assert.ok(pulses.every(c => c.amount === 630));
});

test('托斯卡特尔: three cuts, retreat heal, line strike and one ten-second rebirth', () => {
  const { h, e, hits } = arena('托斯卡特尔，末日敕令', [[10, 8], [10, 10]]);
  h.run(2);
  assert.equal(hits().filter(c => c.dmg.isAttack).length, 3);
  h.run(7);
  assert.equal(hits().filter(c => c.amount === 8050).length, 1);
  h.b.dealDamage({ source: h.unit('dummy0'), target: e, type: 'true', amount: 50000 });
  const hp = e.hp;
  h.b.kill(h.unit('dummy1'), e);
  assert.equal(e.hp - hp, e.s.maxHp * 0.03);
  h.b.kill(e, null);
  h.run(5);
  assert.ok(e.alive && e.s.flags.invulnerable && e.hp > 0 && e.hp < e.s.maxHp);
  h.run(6);
  assert.equal(e.hp, e.s.maxHp);
  assert.equal(e.s.atk, 3800);
  assert.equal(e.s.def, 4000);
  assert.equal(e.s.res, 50);
  assert.ok(e.s.flags.unblockable);
  h.b.kill(e, null);
  assert.ok(!e.alive);
});
