import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCodexModel } from '../../public/js/screens/codexModel.js';
import { CHROME, hasChrome, startRealServer } from '../e2e/client.mjs';

test('codex selects exact installed keys before a labelled numeric variant fallback', () => {
  const m = { enemies: {
    enemy_1_a: { spine: { skel: '/a.skel' } },
    enemy_2_b: { spine: { skel: '/b.skel' } },
    enemy_3_c: { spineAliasOf: 'enemy_2_b' },
    enemy_4_d: { icon: '/d.png' },
  } };
  const inspect = e => resolveCodexModel(m, e, null);
  assert.deepEqual(inspect({ prefabKey: 'enemy_1_a_2', key: 'enemy_2_b' }), { key: 'enemy_2_b', approximate: false });
  assert.deepEqual(inspect({ prefabKey: 'enemy_1_a_2' }), { key: 'enemy_1_a', approximate: true });
  assert.deepEqual(inspect({ spine: 'enemy_3_c' }), { key: 'enemy_3_c', approximate: true });
  assert.equal(inspect({ key: 'enemy_4_d', iconKey: 'enemy_1_a' }), null);
  assert.equal(inspect({ key: 'enemy_1_a_other' }), null);
  assert.equal(resolveCodexModel(null, null), null);
});

test('codex recognises a local model only when its entire texture set is installed', () => {
  const sl = { group: 'test', skel: 's', atlas: 'a', textures: ['t', 't2'] };
  const m = { enemies: { enemy_1_a: { spineLocal: sl } } };
  const local = { groups: { test: { s: { path: '/a.skel' }, a: { path: '/a.atlas' }, t: { path: '/a.png' } } } };
  const lookup = () => resolveCodexModel(m, { key: 'enemy_1_a' }, local);
  assert.equal(lookup(), null);
  local.groups.test.t2 = { path: '/a2.png' };
  assert.deepEqual(lookup(), { key: 'enemy_1_a', approximate: false });
});

// Real Preact and the production RefLru, with a small renderer stub and no art or GPU dependency.
test('codex preview keeps one canvas, releases stale loads and falls back on failure', {
  skip: process.env.SP_E2E !== '1' || !hasChrome(), timeout: 60000,
}, async t => {
  const srv = await startRealServer();
  t.after(() => srv.stop());
  const browser = await (await import('puppeteer-core')).default.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(srv.base + '/healthz');
  const actual = await page.evaluate(async () => {
    const { h, render } = await import('/vendor/preact.module.js');
    const { CodexModel } = await import('/js/screens/codexModel.js');
    const { assets } = await import('/js/assets.js');
    const host = document.body.appendChild(document.createElement('div'));
    const calls = [], clips = [], snapshots = [];
    let finishSlow, apps = 0, starts = 0, frames = 0, destroyed = 0, releasedActors = 0;
    globalThis.PIXI = {
      ShaderSystem: class {},
      Assets: { load: async (path) => {
        calls.push(path);
        if (path === '/slow.skel') await new Promise(resolve => { finishSlow = resolve; });
        if (path === '/bad.skel') throw new Error('unavailable');
        return { animations: [{ name: 'Default' }, { name: 'Idle_A' }] };
      } },
      Application: class {
        constructor() { apps++; }
        stage = { addChild() {} };
        render() { frames++; }
        start() { starts++; }
        stop() {}
        destroy() { destroyed++; }
      },
      spine: { Spine: class {
        state = { setAnimation: (_, clip) => clips.push(clip) };
        scale = { set() {} };
        position = { set() {} };
        getLocalBounds() { return { x: -10, y: -20, width: 30, height: 40 }; }
        update() {}
        destroy() { releasedActors++; }
      } },
    };
    const m = { enemies: {} };
    m.enemies.enemy_uninstalled = { spine: { skel: '/assets/absent/example.skel', atlas: '/assets/absent/example.atlas', anims: {} } };
    for (const id of ['skipped', 'slow', 'ok', 'bad']) {
      m.enemies['enemy_' + id] = { spine: { skel: '/' + id + '.skel', atlas: '/' + id + '.atlas', anims: { idle: 'Idle_A' } } };
    }
    let status;
    const onStatus = value => { status = value; };
    const select = id => render(h(CodexModel, { m, e: { key: 'enemy_' + id }, onStatus }, 'portrait'), host);
    const wait = async predicate => {
      for (let i = 0; !predicate(); i++) {
        if (i >= 400) throw new Error('preview timed out at ' + status);
        await new Promise(r => setTimeout(r, 10));
      }
    };
    const snapshot = () => snapshots.push([status, host.textContent, assets.spine.stats().refs]);
    select('missing'); snapshot();
    select('uninstalled'); await wait(() => status === 'missing'); snapshot();
    select('skipped'); select('slow');
    await wait(() => finishSlow); snapshot();
    select('ok'); await wait(() => status === 'ready'); snapshot();
    finishSlow(); await wait(() => assets.spine.stats().loading === 0); snapshot();
    select('bad'); await wait(() => status === 'failed'); snapshot();
    select('ok'); await wait(() => status === 'ready');
    render(null, host);
    return { snapshots, calls, clips, apps, starts, frames, destroyed, releasedActors, refs: assets.spine.stats().refs };
  });
  assert.deepEqual(actual, {
    snapshots: [['missing', 'portrait', 0], ['missing', 'portrait', 0], ['loading', 'portrait', 1], ['ready', '', 1], ['ready', '', 1], ['failed', 'portrait', 0]],
    calls: ['/slow.skel', '/ok.skel', '/bad.skel'], clips: ['Idle_A', 'Idle_A'],
    apps: 1, starts: 0, frames: 2, destroyed: 1, releasedActors: 2, refs: 0,
  });
});
