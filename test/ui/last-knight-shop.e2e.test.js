// SP_E2E=1 CHROME_PATH=... node --test test/ui/last-knight-shop.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);

test('knight shop: display toggle, order, hit targets, card prices and purchase slots', { skip: !enabled }, async t => {
  const { startServer } = await import('../../server/index.js');
  const { default: puppeteer } = await import('puppeteer-core');
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
  t.after(() => srv.close());
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  for (const viewport of [{ width: 1600, height: 900 }, { width: 844, height: 390, hasTouch: true, isMobile: true }]) {
    const page = await browser.newPage();
    await page.setViewport(viewport);
    await page.goto('http://127.0.0.1:' + srv.port + '/dev/game-mock.html?shot=1&phase=PREP&version=regulation&render=fallback', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.shopbar__cards .scard');
    assert.equal(await page.$('.funds__swap, [data-knight-shop]'), null);
    await page.evaluate(bandId => globalThis.__MOCK__.mutate(({ priv, requests, pool }) => {
      Object.assign(priv, { bandId, funds: 1, renown: 10 });
      const knight = pool.find(c => c.charId === 'char_4064_mlynar') || pool.find(c => c.bonds.includes('kazimierzShip'));
      Object.assign(priv.shop.slots[0], { id: knight.chessId, price: 10, currency: 'renown', sold: false });
      priv.shop.slots[1] = { ...priv.shop.slots.find(s => s?.kind === 'item'), price: 2, sold: false };
      requests.length = 0;
    }), LAST_KNIGHT);
    await page.waitForSelector('.shopbar--knight .funds__swap');
    await page.evaluate(() => Promise.all(document.querySelector('.shopbar').getAnimations().map(a => a.finished)));
    // The fallback mock uses a flat board. Also project the real engine's rightmost pads with the measured HUD.
    const clearance = await page.evaluate(async () => {
      const { hudBands } = await import('/js/ui/fieldHost.js');
      const { presetCamera, tileQuad } = await import('/js/render/projection.js');
      const { width, height } = document.querySelector('.gm__field').getBoundingClientRect();
      const toolsY = document.querySelector('.toolbtn--external').getBoundingClientRect().top;
      return ['prep', 'bossPrep'].map(kind => {
        const hud = hudBands(kind, { width, height });
        const cam = presetCamera(kind, { width, height }, { hud });
        const bench = tileQuad(cam, kind === 'prep' ? 7 : 0, 9, 0.16);
        return toolsY - Math.max(...bench.map(p => p.y));
      });
    });
    assert.ok(clearance.every(v => v >= -1), 'bench remains accessible above the controls: ' + clearance);
    const buttons = await page.evaluate(() => [...document.querySelectorAll('.shopbar__tools button, .funds__swap')].map(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      return [button.dataset.knightShop || button.className, button.contains(hit)];
    }));
    assert.deepEqual(buttons, [['renown', true], ['funds', true], ['external', true], ['toolbtn toolbtn--ice', true], ['toolbtn toolbtn--amber', true], ['funds__swap', true]]);
    assert.ok(await page.$('[data-shop-slot="0"] .scard__price--renown:not(.is-poor)'));
    assert.ok(await page.$('.shopbar__item [data-shop-slot="1"] .is-poor'));
    const tap = sel => viewport.hasTouch ? page.tap(sel) : page.click(sel);
    await tap('.funds__swap');
    await page.waitForSelector('.funds__hex--renown');
    assert.equal(await page.$eval('.funds__num', el => el.textContent), '10');
    assert.ok(await page.$('.shopbar__item [data-shop-slot="1"] .is-poor'));
    await tap('.funds__swap');
    assert.equal(await page.$eval('.funds__num', el => el.textContent), '1');
    for (const action of ['renown', 'funds', 'external']) {
      await tap('[data-knight-shop="' + action + '"]');
      await page.waitForFunction(a => globalThis.__MOCK__.S().requests.some(([, f]) => f.action === a), { timeout: 3000 }, action);
    }
    const requests = await page.evaluate(() => globalThis.__MOCK__.S().requests);
    assert.deepEqual(requests, [['g.knightShop', { action: 'renown' }], ['g.knightShop', { action: 'funds' }], ['g.knightShop', { action: 'external' }]]);
    await page.close();
  }
});
