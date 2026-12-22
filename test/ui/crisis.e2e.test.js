// SP_E2E=1 CHROME_PATH=… node --test test/ui/crisis.e2e.test.js
// The host takes the commander slot, four AI defenders use the real version worker. Only browser actions play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { seedReleaseRead } from '../helpers/releaseNotes.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);
const out = fileURLToPath(new URL('../e2e/out/', import.meta.url));

test('危机降临: difficulty, commander seat, bans, purchases, route, stats, ready and combat viewer', {
  skip: !enabled, timeout: 240_000,
}, async () => {
  const { startServer } = await import('../../server/index.js');
  const puppeteer = (await import('puppeteer-core')).default;
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, seedFn: () => 12345,
    versions: { default: 'act3autochess@V3_1_1' }, matchHost: { matchOptions: { botRehearsal: 0 } } });
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 810, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', err => { errors.push(err.message); });
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('sp.name', '指挥官');
      sessionStorage.setItem('sp.entered', '1');
    });
    await seedReleaseRead(page);
    // Use the shipped DOM field on CI too, so combat selection is independent of GPU and local art packs.
    await page.goto(`${srv.url}/?render=fallback`, { waitUntil: 'domcontentloaded' });
    mkdirSync(out, { recursive: true });
    const shot = async name => {
      await page.waitForFunction(() => !document.getAnimations().some(a => a.playState === 'running'
        && Number.isFinite(a.effect?.getTiming?.().iterations) && a.effect?.getTiming?.().duration <= 850), { timeout: 3000 }).catch(() => {});
      await page.screenshot({ path: out + 'crisis-' + name + '.png' });
    };
    const click = async selector => {
      const el = await page.waitForSelector(selector, { visible: true, timeout: 20000 });
      await el.click();
    };
    try {
      await page.waitForFunction(() => globalThis.__SP__?.store.get().connection.status === 'online');
      await click('.reg-slab[data-slab="ally"]');
      await click('[data-testid="alliance-create"]:enabled');
      await click('.rs-pill__diff:enabled');
      await click('.rp-row[data-mode="CRISIS"]');
      await page.waitForSelector('.rp[data-difficulty="CRISIS"]');
      await shot('difficulty');
      await click('.rp-start:enabled');
      await page.waitForSelector('.rseat.is-enemy.is-me');
      assert.equal(await page.$('.rs-go:enabled'), null);
      for (let i = 1; i <= 4; i++) {
        await click('.rseat__add:enabled');
        await page.waitForFunction(n => document.querySelectorAll('.rseat.is-bot').length === n, {}, i);
      }
      await page.waitForSelector('.rs-go:enabled');
      await shot('room');
      await click('.rs-go:enabled');
      await page.waitForSelector('.cr-columns .cr-pick:enabled');
      assert.equal(await page.$('.cr-intro .cr-go:enabled'), null);
      assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().match.public.players.length), 4);
      for (let column = 1; column <= 2; column++) {
        for (let i = 1; i <= 5; i++) await click(`.cr-columns .cr-card:nth-child(${column}) .cr-pick:nth-child(${i})`);
      }
      await page.waitForSelector('.cr-intro .cr-go:enabled');
      await shot('bans');
      await click('.cr-intro .cr-go:enabled');
      await page.waitForFunction(() => !!globalThis.__SP__.store.get().match.public.crisis.bans);
      const bans = await page.evaluate(() => globalThis.__SP__.store.get().match.public.crisis.bans);
      assert.deepEqual(Object.values(bans).map(ids => ids.length), [5, 5, 5, 5]);
      assert.equal(await page.$('.cr-leaders'), null);
      await page.waitForSelector('.cr-roster .cr-buy:enabled', { timeout: 60000 });
      await page.select('.cr-filters select:last-child', '1');
      const buyGround = async () => {
        const choices = await page.$$('.cr-roster .cr-buy:enabled');
        const idx = await page.$$eval('.cr-roster .cr-buy:enabled', els => els.findIndex(x => !x.textContent.includes('空中')));
        await choices[Math.max(idx, 0)].click();
      };
      await buyGround();
      await page.waitForSelector('.cr-group .cr-map');
      const route = await page.$eval('.cr-group select', el => el.options[el.options.length - 1].value);
      await page.select('.cr-group select', route);
      await page.waitForFunction(id => globalThis.__SP__.store.get().match.crisis.rows[0].routeIndex === Number(id), {}, route);
      await click('.cr-stat button:last-child:enabled');
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.crisis.points === 0);
      await click('.cr-stat button:first-of-type:enabled');
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.crisis.points === 1);
      await page.select('.cr-filters select:last-child', '3');
      await buyGround();
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.crisis.spent === 4);
      const delay = '.cr-group:last-child label:nth-child(2) input';
      await page.click(delay, { clickCount: 3 });
      await page.keyboard.type('38');
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.crisis.rows[1].time === 38);
      await page.select('.cr-filters select:last-child', '0');
      await shot('shop');
      await click('.cr-intro .cr-go:enabled');
      await page.waitForSelector('.chud .vswitch__arrow:enabled', { timeout: 30000 });
      assert.equal(await page.$('.cr-screen'), null);
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.field?.fieldId
        && document.querySelector('.chud') && !document.querySelector('.gm__loading'));
      const field = await page.evaluate(() => globalThis.__SP__.store.get().match.field.fieldId);
      await click('.vswitch__arrow:last-child');
      await page.waitForFunction(f => {
        const match = globalThis.__SP__.store.get().match;
        return match.field?.fieldId && match.field.fieldId !== f && match.public.phase === 'COMBAT'
          && !match.private && document.querySelector('.chud') && !document.querySelector('.gm__loading');
      }, {}, field);
      await shot('combat');
      assert.deepEqual(errors, []);
    } catch (error) {
      await page.screenshot({ path: out + 'crisis-error.png' }).catch(() => {});
      const state = await page.evaluate(() => document.body.innerText.slice(0, 500));
      throw new Error(`${error.message}\n${state}\n${errors.join('\n')}`, { cause: error });
    }
  } finally {
    await browser?.close();
    await srv.close();
  }
});
