import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakePixi, fakeViewCtx } from './fakepixi.js';
import { presetCamera } from '../../public/js/render/projection.js';
import { UF } from '../../shared/constants.js';

const model = JSON.parse(readFileSync(new URL('../../data/assets.json', import.meta.url))).chars.char_496_wildmn.spine;
const cam = presetCamera('normal', { width: 1280, height: 720 });
const seconds = 0.65;
let fake, UnitView, FxSystem;
before(async () => {
  fake = installFakePixi();
  ({ UnitView } = await import('../../public/js/render/units.js'));
  ({ FxSystem } = await import('../../public/js/render/fx/system.js'));
});
after(() => fake.restore());

function rig({ dir = 'RIGHT', skillIndex = 1, rate = 2 } = {}) {
  let load;
  const wait = new Promise(resolve => { load = resolve; });
  const assets = {
    spineEntry: (_, o) => o?.back ? model.back : model.front, hasBack: () => true,
    spine: {
      async acquire(entry) { await wait; return { animations: Object.keys(entry.animations).map(name => ({ name })) }; },
      release() {},
    },
  };
  const ctx = fakeViewCtx(fake.P, { assets, cam: () => cam, animRate: () => rate });
  const v = new UnitView(ctx, { id: 5, side: 'ally', kind: 'op', defId: 'chess_char_1_04_a', spine: 'char_496_wildmn',
    x: 5, y: 10, maxHp: 1000, dir, skillIndex });
  let time = 0;
  return {
    v, ctx,
    charge: (elapsed = 0) => v.onKnightCharge({ knightCharge: true, simulated: true, t: seconds * rate, seconds }, elapsed),
    tick: dt => { time += dt; v.update(dt, cam, time); },
    ready: async () => { load(); await new Promise(resolve => setImmediate(resolve)); },
  };
}

test('野鬃 uses her charge clip for the full movement at either speed, without activating a skill or sliding twice', async () => {
  for (const rate of [1, 2]) {
    const { v, tick, charge, ready } = rig({ rate });
    await ready();
    v.onDeploy();
    charge();
    assert.equal(v.actor.current, 'Skill_2');
    const track = v.actor.spine.state.tracks[0];
    assert.ok(Math.abs(track.timeScale * rate * seconds - model.front.animations.Skill_2) < 1e-6);
    assert.equal(v.actor.skillOn, false);
    assert.equal(v.statuses.has('skill'), false);
    assert.equal(v.windUp(0.1, 'none'), false);
    for (let i = 1; i <= 12; i++) {
      const x = 5 + 3 * i / 13;
      v.followSample({ x, y: 10 }, i * 0.05 * rate);
      tick(0.05);
      assert.equal(v.x, x);
      assert.equal(v.slide, null);
      assert.equal(v.actor.current, 'Skill_2');
    }
    tick(0.06);
    assert.equal(v.actor.current, 'Idle');
    v.die();
    v.respawn({ ...v.info, dir: 'LEFT' });
    charge(); // on redeployment the arrival hook can precede the deploy tuple
    v.onDeploy();
    assert.equal(v.visFacing, -1);
    assert.equal(v.actor.current, 'Skill_2');
    v.die();
    assert.equal(v.actor.current, 'Die');
    v.onDeploy();
    assert.equal(v.actor.current, 'Start');
    v.destroy();
  }
});

test('an upward charge keeps the real S1 passive active and resumes its idle', async () => {
  const { v, tick, charge, ready } = rig({ dir: 'UP', skillIndex: 0 });
  await ready();
  charge();
  v.onDeploy();
  v.flags |= UF.SKILL;
  v.setSkill(true);
  assert.equal(v.actor.entry, model.back);
  assert.equal(v.actor.current, 'Skill_2');
  assert.equal(v.actor.skillIndex, 0);
  tick(seconds + 0.01);
  assert.equal(v.actor.skillOn, true);
  assert.equal(v.actor.current, 'Skill_1_Idle');
  v.destroy();
});

test('before the model loads a charge can flash without a persistent aura, then resume or expire', async () => {
  for (const elapsed of [0.2, seconds + 0.1]) {
    const { v, ctx, tick, charge, ready } = rig();
    charge();
    v.onDeploy();
    assert.equal(v.actor, null);
    const fx = new FxSystem(ctx);
    fx.skill(v, true, { burstOnly: true });
    assert.ok(fx.rings.length > 0);
    assert.equal(fx.auras.size, 0);
    tick(elapsed);
    await ready();
    if (elapsed < seconds) {
      assert.equal(v.actor.current, 'Skill_2');
      assert.ok(Math.abs(v.actor.spine.state.tracks[0].trackTime - model.front.animations.Skill_2 * elapsed / seconds) < 1e-6);
      tick(seconds - elapsed + 0.01);
    }
    assert.equal(v.actor.current, 'Idle');
    fx.destroy();
    v.destroy();
  }
});

test('an event received late continues the in-flight pose without restarting it on deploy', async () => {
  const { v, charge, ready, tick } = rig({ rate: 2 });
  await ready();
  charge(seconds); // halfway through at 2x
  v.onDeploy();
  assert.equal(v.actor.current, 'Skill_2');
  assert.ok(Math.abs(v.actor.spine.state.tracks[0].trackTime - model.front.animations.Skill_2 / 2) < 1e-6);
  tick(seconds / 2 + 0.01);
  assert.equal(v.actor.current, 'Idle');
  v.destroy();
});

test('a genuine first strike can take over immediately if a newly blocked tile stops the charge', async () => {
  const { v, charge, ready, tick } = rig();
  await ready();
  v.onDeploy();
  charge();
  tick(0.1);
  assert.equal(v.windUp(0.1, 'none'), false);
  v.onAttack(null, 0.2, 'none');
  assert.equal(v.actor.current, 'Attack');
  assert.equal(v._knightCharge, null);
  v.destroy();
});
