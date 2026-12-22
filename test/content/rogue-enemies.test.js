// Exercise public field records, including JSON transport and first-level summon links.
import assert from 'node:assert/strict';
import test from 'node:test';
import { getVersionData } from '../../server/data.js';
import { rogueBattleEnemies, rogueEnemy } from '../../server/rogue/battle.js';
import { rogueEffects } from '../../server/sim/content/enemies/rogue.js';
import { toDataSource, withWaveEnemies } from '../../server/sim/simdata.js';
import { unitInfo } from '../../server/sim/snapshot.js';
import { MAX_ALIVE_ENEMIES } from '../../server/sim/constants.js';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

const gd = { raw: getVersionData('act3autochess@V3_1') };
const records = new Map();
for (const row of rogueBattleEnemies(gd)) {
  const rec = rogueEnemy(gd, row.enemyKey);
  if (rec?.rogueTraits) records.set(row.name, rec);
}

const wall = (id, def) => chessRec({ id, stats: { maxHp: 1000000, atk: 0, blockCnt: 4, def }, skill: null });
const source = toDataSource({ ...gd.raw, chess: { ...gd.raw.chess, weak: wall('weak', 0), strong: wall('strong', 100) } });
function field(list, defenders = true) {
  const rows = list.map(rogueRecord => ({ enemyKey: rogueRecord.key, rogueRecord }));
  const data = withWaveEnemies(source, JSON.parse(JSON.stringify(rows)));
  const units = defenders ? [{ chessId: 'weak', row: 10, col: 7 }, { chessId: 'strong', row: 10, col: 8 }] : [];
  const h = makeBattle({ data, units, timeLimit: 135, autoFinish: false });
  h.step();
  return h;
}

function spawn(h, rec, pos = [10, 7]) {
  return h.spawn(rec.key, { pos, route: { motion: 'WALK', start: pos, end: [10, 2], steps: [{ t: 'wait', s: 200 }] } });
}

function check(h) {
  assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors.slice(0, 2)));
  h.invariants();
}

test('IS: dodge respects silence, expiry and opt-in, without affecting a historical field', () => {
  const rec = records.get('酒类爱好者');
  const h = field([rec], false);
  const e = spawn(h, rec);
  const hit = () => h.b.dealDamage({ source: null, target: e, type: 'phys', amount: 500, canDodge: true, isAttack: true });
  assert.equal(hit(), 0);
  assert.ok(h.b.applyStatus(e, 'silence', { duration: 1 }));
  assert.ok(hit() > 0);
  h.run(2);
  assert.equal(hit(), 0);
  h.run(18.1);
  assert.ok(hit() > 0);
  const old = { ...rec };
  delete old.rogueTraits;
  const legacy = field([old], false);
  assert.deepEqual(rogueEffects(old), []);
  assert.ok(!spawn(legacy, old).mem.ab);
  check(h);
});

test('IS: ice caster targets two allies and chills on the third attack. Icebreaker uses the selected 250% multiplier', () => {
  const mage = records.get('冰原术师'), crusher = records.get('雪怪小队凿冰人');
  const h = field([mage, crusher]);
  const e = spawn(h, mage);
  assert.equal(e.profile.maxTargets, 2);
  assert.ok(h.runUntil(() => e.stats.attacks === 2, 10));
  assert.ok(h.allies().every(o => !o.s.flags.cold));
  assert.ok(h.runUntil(() => e.stats.attacks === 3, 10));
  assert.ok(h.allies().every(o => o.s.flags.cold));
  const u = h.unit('weak');
  h.b.applyStatus(u, 'cold', { duration: 3 });
  assert.ok(u.s.flags.freeze);
  const c = spawn(h, crusher);
  assert.equal(h.b.dealDamage({ source: c, target: u, type: 'phys', amount: c.s.atk, isAttack: true }), 2.5 * c.s.atk);
  check(h);
});

test('IS: own target order prefers lower DEF, attack splash uses just the four neighbours', () => {
  const hunter = records.get('冰原猎人队长'), mage = records.get('高阶术师');
  const h = field([hunter]);
  const e = spawn(h, hunter, [10, 9]);
  assert.ok(h.runUntil(() => e.stats.attacks > 0, 5));
  h.run(0.6);
  assert.ok(h.unit('weak').hpRatio < 1);
  assert.equal(h.unit('strong').hpRatio, 1);
  check(h);
  const other = field([mage]);
  const x = spawn(other, mage);
  assert.ok(other.runUntil(() => x.stats.attacks > 0, 5));
  other.run(0.5);
  assert.ok(other.allies().every(o => o.hpRatio < 1));
  check(other);
});

test('IS: death blast causes arts and neural damage, is cancellable by silence', () => {
  const rec = records.get('“小惊喜”');
  for (const mute of [false, true]) {
    const h = field([rec]);
    const e = spawn(h, rec);
    const u = h.unit('weak');
    if (mute) assert.ok(h.b.applyStatus(e, 'silence', { duration: 5 }));
    h.b.kill(e);
    assert.equal(u.s.maxHp - u.hp, mute ? 0 : 400);
    assert.equal(u.elem.neural, mute ? 0 : 400);
    check(h);
  }
});

test('IS: linked redmark image releases blocking, then restores it on death, without a second purchase or a second image', () => {
  const rec = records.get('“红标”渗透者');
  const h = field([rec]);
  const e = spawn(h, rec);
  h.step();
  assert.ok(e.blockedBy);
  const hit = () => h.b.dealDamage({ source: h.unit('weak'), target: e, amount: 10, type: 'true' });
  hit();
  const ghost = h.enemies().find(o => o !== e);
  assert.equal(ghost.def.raw.sourceKey, 'enemy_1139_hologc');
  assert.ok(ghost.s.flags.noMove);
  assert.equal(e.blockedBy, null);
  assert.ok(e.s.flags.unblockable);
  assert.equal(e.s.taunt, -1);
  h.b.kill(ghost);
  assert.ok(!e.s.flags.unblockable);
  h.step();
  assert.ok(e.blockedBy);
  hit();
  assert.equal(h.enemies().length, 1);
  assert.equal(source.rawEnemy(ghost.defId), null);
  check(h);
});

test('IS: the three midpoint forms keep separate first waves at 82/56/38 seconds with 2/3/4 children', () => {
  for (const [suffix, start, count] of [['A', 82, 2], ['B', 56, 3], ['C', 38, 4]]) {
    const rec = records.get('“中点”' + suffix);
    const h = field([rec], false);
    const parent = spawn(h, rec);
    h.run(start - 0.1);
    assert.equal(h.enemies().length, 1);
    h.run(0.2);
    const group = h.enemies().filter(o => o !== parent);
    assert.equal(group.length, count);
    assert.ok(group.every(o => o.def.raw.sourceKey === 'enemy_2134_shrshep'));
    assert.ok(group.every(o => o.ownerId === parent.ownerId));
    check(h);
  }
});

test('IS: original numbers for strength aura, first-hit activation, low HP, blocked HP loss and death split', () => {
  const names = ['游击队传令兵', '游击队战士', '萨卡兹积怨者', '萨卡兹哨兵', '黯锋助祭', '畸变体傀儡'];
  const list = names.map(n => records.get(n));
  const h = field(list);
  const [herald, fighter, sleeper, scout] = list.slice(0, 4).map(rec => spawn(h, rec, [10, 9]));
  const jaguar = spawn(h, list[4]);
  const puppet = spawn(h, list[5], [10, 9]);
  h.run(1.1);
  assert.equal(fighter.s.def, fighter.base.def + 100);
  assert.equal(fighter.s.moveSpeed, fighter.base.moveSpeed * 1.3);
  assert.equal(jaguar.hpRatio, 0.95);
  assert.ok(sleeper.profile.noAttack);
  h.b.dealDamage({ source: h.unit('weak'), target: scout, type: 'true', amount: 100 });
  assert.equal(sleeper.profile.noAttack, false);
  assert.ok(herald.s.atk > herald.base.atk);
  h.b.kill(puppet);
  h.run(0.3);
  assert.equal(h.enemies().filter(o => o.def.raw.sourceKey === 'enemy_1137_plasm').length, 2);
  check(h);
});

test('IS: each doppelganger shows the linked form and reveals its own identity on hit without replacing the unit', () => {
  const masks = [...records.values()].filter(r => /^enemy_\d+_shdopl1?(?:_|$)/.test(r.sourceKey));
  assert.equal(masks.length, 19);
  const h = field(masks);
  for (const rec of masks) {
    const e = spawn(h, rec);
    const before = unitInfo(e), original = e.def;
    assert.notEqual(before.spine, original.spine);
    assert.equal(before.defId, rec.key);
    h.b.dealHPLose({ source: null, target: e, amount: 1 });
    assert.equal(unitInfo(e).spine, before.spine);
    h.b.dealDamage({ source: h.unit('weak'), target: e, type: 'true', amount: 1, isAttack: true });
    const after = unitInfo(e);
    assert.equal(after.id, before.id);
    assert.equal(after.spine, original.spine);
    assert.equal(after.avatar, original.avatar);
    assert.equal(e.hp, e.s.maxHp - 2);
    const switches = h.eventsOf('fx').filter(v => v[1] === 'rogueAppearance' && v[4].id === e.id);
    assert.deepEqual(switches.map(v => v[4].spine), [before.spine, after.spine]);
    assert.ok(switches.every(v => v[4].form === null));
  }
  check(h);
});

test('IS: summons stop at the existing live enemy cap', () => {
  const rec = records.get('“红标”渗透者');
  const h = field([rec], false);
  let e;
  for (let i = 0; i < MAX_ALIVE_ENEMIES; i++) e = spawn(h, rec);
  h.b.dealDamage({ source: null, target: e, amount: 1, type: 'true' });
  assert.equal(h.enemies().length, MAX_ALIVE_ENEMIES);
  assert.ok(!e.s.flags.unblockable);
  check(h);
});

test('IS: overlapping reveal does not remove the defender source, and each aura expires independently', () => {
  const scout = records.get('技术侦察兵'), car = records.get('沼泽探照车');
  const h = field([scout, car]);
  const u = h.unit('weak');
  h.b.addBuff(u, { key: 'test:hide', flags: { stealth: true, camou: true } });
  const e = spawn(h, scout);
  h.run(0.4);
  assert.ok(!u.s.flags.stealth && u.s.flags.camou);
  const v = spawn(h, car);
  h.run(0.4);
  assert.ok(!u.s.flags.stealth && !u.s.flags.camou);
  h.b.kill(v);
  h.run(0.4);
  assert.ok(!u.s.flags.stealth && u.s.flags.camou);
  h.b.kill(e);
  h.run(0.4);
  assert.ok(u.s.flags.stealth && u.s.flags.camou);
  check(h);
});

test('IS: champion duel requires a live blocker, releases its debuff and never rejects HP loss', () => {
  const rec = records.get('提亚卡乌冠军');
  const h = field([rec]);
  const e = spawn(h, rec, [10, 8]);
  const hit = source => h.b.dealDamage({ source, target: e, type: 'true', amount: 100 });
  assert.equal(hit(h.unit('weak')), 100);
  h.run(0.2);
  const blocker = h.unit('strong');
  assert.equal(e.blockedBy, blocker);
  assert.equal(Math.round(blocker.s.def), 30);
  assert.equal(Math.round(e.s.def), 330);
  assert.equal(hit(h.unit('weak')), 0);
  assert.equal(hit(blocker), 100);
  const hp = e.hp;
  h.b.dealHPLose({ source: null, target: e, amount: 10 });
  assert.equal(e.hp, hp - 10);
  h.b.kill(e);
  assert.equal(blocker.s.def, 100);
  check(h);
});

test('IS: attack countdown, first-shot splash, one-use attackers and burn all settle once', () => {
  const rec = records.get('反装甲步兵');
  const h = field([rec]);
  const e = spawn(h, rec);
  assert.ok(h.runUntil(() => e.stats.attacks > 0, 6));
  assert.equal(e.profile.melee, true);
  h.run(0.5); // first grenade must arrive before we count its damage
  assert.equal(e.s.moveSpeed, 2 * e.base.moveSpeed);
  assert.equal(h.unit('weak').s.maxHp - h.unit('weak').hp, 1000);
  assert.equal(h.unit('strong').s.maxHp - h.unit('strong').hp, 900);
  assert.ok(h.runUntil(() => e.stats.attacks > 1, 8));
  assert.equal(h.unit('weak').s.maxHp - h.unit('weak').hp, 1500);
  assert.equal(h.unit('strong').s.maxHp - h.unit('strong').hp, 900);
  check(h);
  for (const name of ['愠怒', '敛傲']) {
    const form = records.get(name);
    const other = field([form]);
    const unit = spawn(other, form);
    assert.ok(other.runUntil(() => !unit.alive, 5));
    const victim = other.allies().find(u => u.hpRatio < 1);
    assert.equal(victim.s.maxHp - victim.hp, name === '愠怒' ? 1800 : 1800 - victim.s.def);
    assert.equal(victim.elem.burn, name === '愠怒' ? 450 : 0);
    check(other);
  }
});

test('IS: energy supply, theft, decay and overload observe amount, radius and original duration', () => {
  const list = ['匪帮射手', '匪帮混混', '匪帮轰击者头目', '辐能源石虫', '匪帮斧手'].map(name => records.get(name));
  const h = field(list, false);
  const [gun, fighter, launcher] = list.slice(0, 3).map(rec => spawn(h, rec));
  const remote = spawn(h, list[1], [10, 3]);
  const energy = u => u.mem.rogueEnergy.value;
  assert.equal(energy(launcher), 25);
  h.run(6.5);
  assert.ok(gun.s.flags.noMove);
  assert.equal(energy(launcher), 25);
  assert.equal(energy(fighter), 1);
  assert.equal(energy(remote), 0);
  h.run(4.5);
  assert.equal(energy(launcher), 28);
  assert.equal(energy(fighter), 5);
  for (let i = 0; i < 5; i++) h.b.kill(spawn(h, list[3]));
  assert.equal(energy(remote), 5);
  assert.equal(energy(fighter), 0);
  assert.equal(fighter.s.aspd, 220);
  assert.equal(fighter.s.def, 300);
  assert.equal(fighter.s.res, fighter.base.res + 30);
  const thief = spawn(h, list[4], [10, 3]);
  h.run(2.1);
  assert.equal(energy(remote), 4);
  assert.equal(energy(thief), 1);
  h.run(8.1);
  assert.equal(fighter.s.aspd, 100);
  assert.equal(launcher.s.aspd, 220);
  check(h);
});

test('IS: growth follows the active attack grid, stops at 30 seconds and never mutates the source', () => {
  const rec = records.get('“巢穴”');
  const h = field([rec]);
  const covered = spawn(h, rec, [10, 8]);
  const outside = spawn(h, rec, [10, 2]);
  h.run(15);
  assert.ok(Math.abs(outside.s.maxHp - 3 * outside.base.maxHp) < 0.01);
  h.run(20);
  assert.equal(covered.s.atk, rec.stats.atk);
  assert.equal(outside.s.maxHp, 5 * outside.base.maxHp);
  assert.equal(outside.s.atk, 1.8 * outside.base.atk);
  check(h);
});

test('IS: a swallowed operator returns on carrier removal, with no replacement or protection left behind', () => {
  for (const name of ['萨卡兹枯朽吞噬者', '萨卡兹枯朽吸纳者', '似兽']) {
    const rec = records.get(name);
    const h = field([rec]);
    const e = spawn(h, rec);
    const u = h.unit('weak');
    h.run(0.25);
    assert.ok(u.s.flags.exile && u.s.flags.noBlock);
    assert.equal(e.blockedBy, null);
    assert.ok(!e.s.flags.invulnerable);
    if (name === '似兽') assert.ok(e.isFlying && !e.s.def);
    else assert.equal(e.s.def, e.base.def + rec.talents.bb['Stronger.def']);
    h.b.kill(e);
    assert.equal(h.unit('weak'), u);
    assert.ok(!u.s.flags.exile && !u.s.flags.invulnerable && !u.s.flags.noBlock);
    check(h);
  }
});

test('IS: single shot requires stationary reload, six-shot magazine switches back to melee', () => {
  const sniper = records.get('圣堂射手'), burst = records.get('堕天使福尔图娜');
  const h = field([sniper, burst]);
  const e = spawn(h, sniper), f = spawn(h, burst);
  assert.equal(f.s.aspd, 400);
  h.run(4);
  assert.equal(e.stats.attacks, 0);
  h.run(8);
  assert.equal(e.stats.attacks, 1);
  assert.ok(e.s.flags.noMove);
  assert.ok(f.profile.melee);
  assert.equal(f.s.aspd, 100);
  h.run(10);
  assert.equal(e.stats.attacks, 2);
  h.run(20);
  assert.equal(f.s.aspd, 400);
  check(h);
});
