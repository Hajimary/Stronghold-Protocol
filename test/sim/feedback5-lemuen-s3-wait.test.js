// 蕾缪安 S3 still waits for targets rather than discarding unused ammo (community report 0.2.0).
// Every spent round now lands 1.5 battle seconds after its own lock, including while S3 waits.
//
// Flat stage: 蕾缪安 on (10,3) faces right — her 3-9 range covers cols 3–7 on her row, 3–6 one row off, 3–5 two rows off.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';

const LEM = 'chess_char_6_01_a';
const dummy = (key) => enemyRec({ key, hp: 1e7, speed: 0 });
const DEFS = {
  enemies: {
    enemy_dummy: dummy('enemy_dummy'), enemy_far: dummy('enemy_far'), enemy_late: dummy('enemy_late'),
    enemy_walker: enemyRec({ key: 'enemy_walker', hp: 1e7, speed: 1.5 }),
  },
};

/** 蕾缪安 with a full S3 at once (the harness has no battle-start operation cooldown); h.dmg / h.locks / h.shells logs. */
function lemuen(enemies, opts = {}) {
  const dmg = [], ends = [];
  const h = makeBattle({
    defs: DEFS, seed: 7, timeLimit: 200, units: [{ chessId: LEM, row: 10, col: 3, carryState: { sp: 99 } }], enemies,
    hooks: ['skillStart', 'skillEnd', 'ammoUsed'], ...opts,
    setup(b) {
      b.on('damaged', (c) => dmg.push({ src: c.source?.id ?? null, tgt: c.target.id, tags: c.dmg?.tags ?? [], t: b.time }), { priority: -999 });
      b.on('skillEnd', ({ unit, reason }) => { if (unit.defId === LEM) ends.push({ reason, t: b.time }); });
    },
  });
  const u = h.unit(LEM);
  const fxOf = (kind) => h.eventsOf('fx').filter((e) => e[1] === kind).map((e) => ({ x: e[2], y: e[3], t: e[4]?.t, ...e[4] }));
  return { h, u, dmg, ends, locks: () => fxOf('lock'), shells: () => fxOf('bombardShell'), impacts: () => fxOf('bombard'), bombs: () => dmg.filter((d) => d.src === u.id && d.tags.includes('bombard')) };
}
const inRange = (h, u) => h.b.enemiesInKeys(u.rangeKeys, u, u.profile);

test('the locked enemy dies: committed shells land at its last position while S3 waits with its other bullets', () => {
  const { h, u, ends, locks, shells, impacts, bombs } = lemuen([{ key: 'enemy_dummy', pos: [10, 5] }, { key: 'enemy_far', pos: [10, 9] }]);
  assert.ok(h.runUntil(() => u.skill.active, 5), 'S3 cast');
  const full = u.skill.ammoMax;
  assert.ok(h.runUntil(() => u.skill.ammoLeft === full - 2, 5), 'two locks');
  h.b.kill(h.enemy('enemy_dummy'));
  assert.equal(inRange(h, u).length, 0, 'nothing left in her range (enemy_far on (10,9) is out of it)');
  h.run(0.9);
  assert.equal(impacts().length, 0, 'losing the target does not detonate early');
  h.run(10);
  assert.equal(u.skill.active, true, 'the skill waits (the report: it ended by itself)');
  assert.deepEqual(ends, [], 'no skill end');
  assert.equal(u.skill.ammoLeft, full - 2, 'the bullets left are kept');
  assert.equal(locks().length, 2, 'no new lock without a target');
  assert.equal(shells().length, 2, 'the two spent bullets are launched during the wait');
  assert.equal(impacts().length, 2);
  impacts().forEach(({ x, y }, i) => {
    const { targetId, ox, oy } = shells()[i];
    assert.equal(targetId, null);
    assert.ok(Math.abs(x - 5 - ox) <= 0.01 && Math.abs(y - 10 - oy) <= 0.01);
  });
  assert.equal(bombs().length, 0, 'nothing in the blast area');
  assert.equal(u.skill.sp, 0, 'no SP while the ammo skill runs');
  assert.ok(locks().every((l) => l.hold === 1), 'fx lock `hold`: the reticle lasts until impact');
  checkInvariants(h.b);
});

test('a walker leaves her range: shells still hit on schedule, a newcomer is locked immediately', () => {
  // from 6: it leaves before the first shell — her range takes it until its 0.1 collider is past col 6 (x > 6.6)
  const { h, u, ends, locks, shells, bombs, dmg } = lemuen([{ key: 'enemy_walker', route: { motion: 'WALK', start: [9, 6], end: [9, 10], checkpoints: [] } }]);
  assert.ok(h.runUntil(() => u.skill.active, 5), 'S3 cast');
  const walker = h.enemy('enemy_walker');
  const full = u.skill.ammoMax;
  assert.ok(h.runUntil(() => inRange(h, u).length === 0, 10), 'the walker walks out of her range');
  const left = u.skill.ammoLeft;
  assert.ok(left > 0 && left < full, `locked it ${full - left} times, ${left} bullet(s) left`);
  h.run(3);
  assert.equal(u.skill.active, true, 'S3 waits with nothing in range');
  assert.equal(u.skill.ammoLeft, left, 'bullets kept');
  assert.ok(walker.alive && inRange(h, u).length === 0, 'the walker is still out of her range');
  const walkerLocks = full - left;
  assert.equal(bombs().length, walkerLocks, 'the walker is hit before another enemy enters range');
  // The next enemy is locked immediately, every 0.5 s after that.
  const late = h.spawn('enemy_late', { pos: [10, 6] });
  const t0 = h.b.time;
  h.step();
  const first = locks().find((l) => l.id === late.id);
  assert.ok(first, 'the newcomer is locked on the next tick');
  assert.ok(h.runUntil(() => !u.skill.active, 10), 'the skill ends once the bullets are spent');
  assert.deepEqual(ends.map((e) => e.reason), ['ammo']);
  const ammo = h.hooksOf('ammoUsed').filter((c) => c.unit === u);
  assert.equal(ammo.length, full, 'every bullet spent on a lock');
  assert.ok(h.b.time - t0 <= (left - 1) * u.def.skill.bb['attack@aim_interval'] + 0.1, 'the newcomer took the bullets left, 0.5 s apart');
  h.run(2);
  assert.equal(bombs().length, full);
  bombs().forEach((d, i) => assert.ok(Math.abs(d.t - ammo[i].t - 1.5) < 1e-9, 'waiting does not defer an earlier hit'));
  const s = shells();
  assert.equal(s.length, full, 'one shell per lock');
  const spread = u.def.skill.bb['attack@emit_offset'] + 0.01;
  for (let i = 0; i < walkerLocks; i++) assert.ok(s[i].x > 6.5, `shell ${i} falls on the walker out of her range (x ${s[i].x.toFixed(2)})`);
  for (let i = walkerLocks; i < full; i++) assert.ok(Math.abs(s[i].x - 6) <= spread && Math.abs(s[i].y - 10) <= spread, `shell ${i} on the newcomer`);
  assert.equal(bombs().filter((d) => d.tgt === walker.id).length, walkerLocks, 'the walker is hit by its own shells only');
  assert.equal(bombs().filter((d) => d.tgt === late.id).length, left, 'the newcomer by its own');
  assert.equal(dmg.filter((d) => d.src === u.id && !d.tags.includes('bombard') && d.t < ends[0].t).length, 0, 'no normal attack during S3');
  checkInvariants(h.b);
});

test('a refill beyond 33 rounds and an immediate recast keep one distinct deadline per lock', () => {
  const { h, u, locks, impacts, bombs } = lemuen([{ key: 'enemy_dummy', pos: [10, 5] }]);
  assert.ok(h.runUntil(() => u.skill.active, 5));
  u.skill.addAmmo(30); // The former post-cast barrage stopped at 33 shells.
  assert.ok(h.runUntil(() => !u.skill.active, 20));
  assert.equal(locks().length, 35);
  assert.ok(u.skill.activate('test', { free: true }));
  h.run(5);
  const ammo = h.hooksOf('ammoUsed');
  assert.equal(ammo.length, 40);
  const ids = ammo.map((_, i) => i);
  assert.deepEqual(locks().map((l) => l.i), ids);
  assert.deepEqual(impacts().map((b) => b.i), ids);
  assert.equal(bombs().length, ammo.length);
  bombs().forEach((b, i) => assert.ok(Math.abs(b.t - ammo[i].t - 1.5) < 1e-9));
  checkInvariants(h.b);
});

test('the last enemy dies while she waits: the battle ends cleared, nothing more to bomb, no error', () => {
  const { h, u, locks, shells } = lemuen([{ key: 'enemy_dummy', pos: [10, 5] }]);
  assert.ok(h.runUntil(() => u.skill.active && locks().length === 2, 5), 'two locks');
  h.b.kill(h.enemy('enemy_dummy'));
  assert.ok(h.runUntil(() => h.b.finished, 5), 'the battle ends');
  assert.equal(h.result().reason, 'cleared');
  assert.equal(shells().length, 0, 'no shell after the battle');
  assert.deepEqual(h.b.contentErrors ?? [], []);
  checkInvariants(h.b);
});
