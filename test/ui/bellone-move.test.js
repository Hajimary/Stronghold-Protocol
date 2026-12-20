import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { belloneTiles, moveTarget } from '../../public/js/screens/game/belloneMove.js';
import { GEO } from '../../shared/constants.js';
import { png } from '../helpers/pluginFixtures.js';

const field = { fieldId: 'u', battleId: 'shared.10.2', kind: 'unite', rect: GEO.UNITE_RECT,
  live: true, belloneMover: 9, units: [{ id: 9, kind: 'op', side: 'ally', ownerId: 'p1', defId: 'chess_char_1_01_a', x: 5, y: 10, maxHp: 900, facing: 1 }] };
const snap = { t: 'b.snap', fieldId: 'u', gt: 0, units: [[9, 5, 10, 900, 900, 0, 10, 0, 0]], belloneTiles: [[11, 5], [11, 7]] };

test('Bellone movement uses only live server destinations for the displayed battle', () => {
  assert.deepEqual(belloneTiles(field, snap), [[11, 5], [11, 7]]);
  for (const diff of [{ belloneMover: null }, { live: false }, { local: true }, { prep: true }, { battleId: null }]) {
    assert.deepEqual(belloneTiles({ ...field, ...diff }, snap), []);
  }
  for (const diff of [{ units: [[9, 5, 10, 0]] }, { units: [] }, { belloneTiles: null }, { fieldId: 'b1' }]) {
    assert.deepEqual(belloneTiles(field, { ...snap, ...diff }), []);
  }
});

test('A passing enemy does not intercept a valid tap on the ground', () => {
  const view = { tileScreen: (r, c) => ({ poly: [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]] }) };
  assert.deepEqual(moveTarget(snap.belloneTiles, { row: 11, col: 5 }, view), [11, 5]);
  assert.deepEqual(moveTarget(snap.belloneTiles, { unitId: 44, clientX: 7.5, clientY: 11.25 }, view), [11, 7]);
  assert.equal(moveTarget(snap.belloneTiles, { row: 11, col: 6 }, view), undefined);
});

const chrome = process.env.CHROME_PATH;
const enabled = process.env.SP_E2E === '1' && chrome && existsSync(chrome);
test('Bellone controls on the shared battlefield select, highlight, cancel and send the battle id',
  { skip: !enabled && 'Set SP_E2E=1 and CHROME_PATH', timeout: 120000 }, async t => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    const server = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, clientBuild: false,
      userFile: ':memory:', announcementsFile: null, assetIndex: false });
    t.after(() => server.close());
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true,
      args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    t.after(() => browser.close());
    for (const kind of ['fallback', 'engine']) {
      const page = await browser.newPage();
      // Pixi requests this even in a checkout without the optional art pack.
      if (kind === 'engine' && !existsSync(new URL('../../public/assets/ui/battle/sprite_shadow.png', import.meta.url))) {
        await page.setRequestInterception(true);
        page.on('request', req => {
          const reply = req.url().endsWith('/ui/battle/sprite_shadow.png')
            ? req.respond({ contentType: 'image/png', body: png(4, 4, [0, 0, 0, 0]) }) : req.continue();
          void reply.catch(() => {});
        });
      }
      const touch = kind === 'fallback';
      await page.setViewport(touch ? { width: 844, height: 390, hasTouch: true } : { width: 1440, height: 810 });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${server.port}/dev/game-mock.html?shot=1&phase=PREP&render=${kind}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(k => globalThis.__SP_VIEW__?.kind === k, {}, kind);
      await page.evaluate(async ({ field, snap }) => {
        const { net } = await import('/js/net.js');
        const { store } = globalThis.__MOCK__;
        const pub = store.get().match.public;
        const fields = [{ fieldId: field.fieldId, kind: 'unite', players: ['p1', 'ai_2'], live: true }];
        store.patch('match', { public: { ...pub, phase: 'UNITE', fields }, field });
        net._emit('b.snap', snap);
      }, { field, snap });
      await page.waitForSelector('.chud__move button', { timeout: 10000 });
      const tap = async (row, col) => {
        const { x, y } = await page.evaluate(([r, c]) => globalThis.__SP_VIEW__.tileScreen(r, c), [row, col]);
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
      };
      const requests = () => page.evaluate(() => globalThis.__MOCK__.S().requests.filter(([k]) => k === 'g.belloneMove'));
      const aiming = '.chud__move [role="status"]';
      await page.click('.chud__move button');
      await page.waitForSelector(aiming);
      if (touch) {
        await page.waitForFunction(() => document.querySelectorAll('.ff-tile.is-range').length === 2);
        await page.tap('.chud__move button');
      } else await page.keyboard.press('Escape');
      await page.waitForSelector(aiming, { hidden: true });
      assert.deepEqual(await requests(), []);
      await tap(10, 5);
      await page.waitForSelector(aiming, { timeout: 5000 });
      await tap(11, 5);
      await page.waitForSelector(aiming, { hidden: true, timeout: 5000 });
      await page.waitForFunction(() => globalThis.__MOCK__.S().requests.some(([k]) => k === 'g.belloneMove'), { timeout: 5000 });
      assert.deepEqual(await requests(), [['g.belloneMove', { battleId: field.battleId, row: 11, col: 5 }]]);
      await page.evaluate(async snap => {
        const { net } = await import('/js/net.js');
        net._emit('b.snap', { ...snap, gt: 0.2, bellonePath: [[11, 5]] });
      }, snap);
      await page.waitForFunction(() => document.querySelector('.chud__move button')?.textContent.includes('更改目的地'), { timeout: 5000 });
      await page.evaluate(async snap => {
        const { net } = await import('/js/net.js');
        net._emit('b.snap', { ...snap, gt: 1, units: [], belloneTiles: [] });
      }, snap);
      await page.waitForSelector('.chud__move', { hidden: true });
      assert.deepEqual(errors, []);
      await page.close();
    }
  });
