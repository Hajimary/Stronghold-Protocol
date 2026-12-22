// SP_E2E=1 CHROME_PATH=… node --test test/ui/crisis.e2e.test.js
// The host takes the commander slot, four AI defenders use the real version worker. Only browser actions play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crisisPath } from '../../shared/crisisRoutes.js';
import { seedReleaseRead } from '../helpers/releaseNotes.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);
const out = fileURLToPath(new URL('../e2e/out/', import.meta.url));

test('危机降临: alternating bans, elite lock, route drawing, batch editing, stats, ready and combat viewer', {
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
      assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().match.public.players.length), 4);
      // The four bots take each odd-numbered turn immediately. Ban one covenant per even turn.
      for (let turn = 2; turn <= 20; turn += 2) {
        await page.waitForSelector(`.cr-turn[data-side="attack"][data-turn="${turn}"]`);
        assert.equal(await page.$('.cr-turn .cr-go:enabled'), null);
        const history = await page.evaluate(() => globalThis.__SP__.store.get().match.public.crisis.history);
        assert.equal(history.length, turn - 1);
        assert.ok(['bosses', 'types'].includes(history.at(-1).kind));
        if (turn === 4) {
          const seconds = await page.$eval('.cr-screen [role="timer"]', el => Number(el.ariaLabel.match(/\d+/)[0]));
          assert.ok(seconds > 10 && seconds <= 20);
        }
        const column = turn <= 10 ? 1 : 2;
        await click(`.cr-columns .cr-card:nth-child(${column}) .cr-pick:enabled`);
        if (turn === 12) {
          assert.equal(await page.$('.cr-columns .cr-card:first-child .cr-pick:enabled'), null);
          await shot('bans');
        }
        await click('.cr-turn .cr-go:enabled');
      }
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.public.crisis.step === 'play');
      const bans = await page.evaluate(() => globalThis.__SP__.store.get().match.public.crisis.bans);
      assert.deepEqual(Object.values(bans).map(ids => new Set(ids).size), [5, 5, 5, 5]);
      assert.equal(await page.$('.cr-leaders'), null);
      await page.waitForSelector('.cr-roster .cr-buy:enabled', { timeout: 60000 });
      assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().match.crisis.eliteCount), 0);
      assert.ok(await page.$('.cr-lock'));
      assert.ok(await page.$('.cr-filters option[value="ELITE"]:disabled'));
      const wave = await page.evaluate(() => globalThis.__SP__.store.get().match.crisis);
      assert.ok(wave.enemies.some(e => e.price > 1));
      assert.deepEqual(await page.$$eval('.cr-roster .cr-buy', buttons => buttons.map(b =>
        [b.title, b.querySelector('b').textContent, b.querySelector('.cr-limit')?.textContent ?? null])),
      wave.enemies.map(e => [e.name, wave.routes.some(r => r.fly === e.fly) ? '◆ ' + e.price : '无路线',
        e.limit == null ? null : '每回合限购 0/' + e.limit]));
      assert.ok(await page.$$eval('.cr-roster .cr-buy', buttons => buttons.every(el => el.querySelector('.cr-portrait'))));
      await page.select('.cr-filters select:last-child', 'NORMAL');
      const buyGround = async cheapest => {
        await page.waitForSelector('.cr-roster .cr-buy:enabled');
        const available = await page.$$eval('.cr-roster .cr-buy:enabled', els => els.map(b => b.title));
        const choices = wave.enemies.filter(e => !e.fly && available.includes(e.name)).sort((a, b) => a.price - b.price);
        const chosen = cheapest ? choices[0] : choices.at(-1);
        assert.ok(chosen);
        await click('.cr-roster .cr-buy:enabled[title=' + JSON.stringify(chosen.name) + ']');
        return chosen.price;
      };
      const first = await buyGround(true);
      await page.waitForSelector('.cr-group select:enabled');
      assert.equal(await page.$eval('.cr-group b', el => el.textContent), '◆ ' + first);
      const route = await page.$eval('.cr-group select', el => el.options[el.options.length - 1].value);
      await page.select('.cr-group select', route);
      await page.waitForFunction(id => globalThis.__SP__.store.get().match.crisis.rows[0].routeIndex === Number(id), {}, route);
      await click('.cr-map-tools button[aria-expanded="false"]');
      await page.waitForSelector('.cr-map-panel.is-expanded .cr-cell[data-gate="start"][aria-disabled="false"]');
      // Pick a reachable red gate and a neighbouring tile, independent of the seeded battlefield's layout.
      const { map, routes } = await page.evaluate(() => globalThis.__SP__.store.get().match.crisis);
      const lane = routes.find(r => r.routeIndex === Number(route));
      const [gate, next] = map.starts.map(start => crisisPath(map, false, [start], lane.target))
        .find(path => path?.length > 2);
      const cell = pos => `.cr-map .cr-cell[data-pos="${pos.join()}"]`;
      const waitPath = expected => page.waitForFunction(path => {
        const row = globalThis.__SP__.store.get().match.crisis.rows[0];
        return JSON.stringify(row.path ?? null) === JSON.stringify(path) && !document.querySelector('.cr-group select').disabled;
      }, {}, expected);
      await click(cell(gate) + '[data-gate="start"]');
      await waitPath([gate]);
      await page.waitForSelector('.cr-map[data-custom="true"] .cr-auto');
      const center = pos => page.$eval(cell(pos), el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x + width / 2, y + height / 2];
      });
      const drag = async (cancel = false) => {
        await page.mouse.move(...await center(gate));
        await page.mouse.down();
        if (cancel) await page.$eval('.cr-map', el => {
          el.addEventListener('pointermove', e => { el.dataset.capture = e.pointerId; }, { once: true });
        });
        await page.mouse.move(...await center(next));
        await page.waitForSelector('.cr-trail circle');
        if (cancel) await page.$eval('.cr-map', el => el.releasePointerCapture(Number(el.dataset.capture)));
        await page.mouse.up();
      };
      await drag(true);
      await page.waitForSelector('.cr-trail circle', { hidden: true });
      await waitPath([gate]);
      await drag();
      await waitPath([gate, next]);
      await shot('map');
      await click('.cr-map-tools button:first-of-type:enabled');
      await waitPath([gate]);
      await click('.cr-map-tools button:nth-of-type(2):enabled');
      await waitPath(null);
      assert.equal(await page.$eval('.cr-group select', el => el.value), route);
      await drag();
      await waitPath([gate, next]);
      await click('.cr-map-tools button[aria-expanded="true"]');
      await click('.cr-stat button:last-child:enabled');
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.crisis.points === 0);
      await click('.cr-stat button:first-of-type:enabled');
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.crisis.points === 1);
      const second = await buyGround(false);
      await page.waitForFunction(total => globalThis.__SP__.store.get().match.crisis.spent === total, {}, first + second);
      await page.waitForSelector('.cr-orders button:nth-child(2)[aria-pressed="true"]');
      assert.equal(await page.$eval('.cr-group b', el => el.textContent), '◆ ' + second);
      const delay = '.cr-group label:nth-child(2) input';
      await page.waitForSelector(delay + ':enabled');
      assert.equal(await page.$eval(delay, el => el.valueAsNumber), 2);
      assert.equal(await page.$eval('.cr-group label:nth-child(3) input', el => el.min), '2');
      const setDelay = async value => {
        await page.focus(delay);
        await page.keyboard.down('Control');
        await page.keyboard.press('a');
        await page.keyboard.up('Control');
        await page.keyboard.type(value);
        await page.keyboard.press('Tab');
      };
      await setDelay('1');
      await page.waitForFunction(() => document.body.innerText.includes('出场时间冲突'));
      assert.equal(await page.$eval(delay, el => el.valueAsNumber), 2);
      assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().match.crisis.rows[1].time), 2);
      await setDelay('38');
      await page.waitForFunction(() => globalThis.__SP__.store.get().match.crisis.rows[1]?.time === 38);
      await click('.cr-orders button:first-child');
      await page.waitForSelector('.cr-map[data-custom="true"] .cr-trail circle');
      await waitPath([gate, next]);
      assert.equal(await page.$eval(delay, el => el.valueAsNumber), 0);
      await click('.cr-orders button:nth-child(2)');
      await page.waitForSelector('.cr-map:not([data-custom="true"])');
      assert.equal(await page.$eval(delay, el => el.valueAsNumber), 38);
      await page.select('.cr-filters select:last-child', '');
      await shot('shop');
      await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 1 });
      await shot('compact');
      await click('.cr-map-tools button[aria-expanded="false"]');
      await page.waitForSelector('.cr-map-panel.is-expanded [role="timer"]');
      await shot('compact-map');
      assert.ok(await page.$$eval('.cr-cell[data-gate]', gates => gates.length > 1 && gates.every(el => {
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
      })));
      await page.keyboard.press('Escape');
      await page.waitForSelector('.cr-map-tools button[aria-expanded="false"]');
      await page.setViewport({ width: 1440, height: 810, deviceScaleFactor: 1 });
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
