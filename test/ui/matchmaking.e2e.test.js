// SP_E2E=1 CHROME_PATH=… node --test test/ui/matchmaking.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { seedReleaseRead } from '../helpers/releaseNotes.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const skip = process.env.SP_E2E !== '1' || !existsSync(chrome);
const toggle = '[data-testid="room-matchmaking"]';

async function click(page, selector) {
  await page.bringToFront();
  await page.locator(selector).click();
}

// Each player enters a separate room through the guest-enabled local server.
async function queue(browser, url, index, errors) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport(index ? { width: 844, height: 390, isMobile: true, hasTouch: true } : { width: 1440, height: 810 });
  await seedReleaseRead(page);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.locator('.title-login input').fill('Player' + index);
  await page.keyboard.press('Enter');
  await click(page, '.mode-card[data-mode="coop"]');
  await click(page, '[data-testid="alliance-create"]');
  await click(page, toggle + ':enabled');
  if (index < 3) await page.waitForSelector(toggle + ':checked');
  return page;
}

for (const count of [2, 4]) {
  const name = count === 2 ? 'non-host proposes, host declines then agrees' : 'four players start automatically';
  test('matchmaking: ' + name, { skip }, async (t) => {
    const { startServer } = await import('../../server/index.js');
    const { default: puppeteer } = await import('puppeteer-core');
    const server = await startServer({ host: '127.0.0.1', port: 0, quiet: true, studio: false });
    const url = `http://127.0.0.1:${server.port}`;
    t.after(() => server.close());
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const pages = [], errors = [];
    for (let i = 0; i < count; i++) pages.push(await queue(browser, url, i, errors));

    if (count === 2) {
      const [host, guest] = pages;
      await guest.waitForSelector(toggle + ':disabled:checked');
      await click(host, '.room-loadout');
      await host.waitForSelector('.lo[role="dialog"]');
      await click(guest, '.rs-go:enabled');
      await click(host, '[data-testid="match-decline"]');
      await guest.waitForFunction(() => {
        const search = window.__SP__.store.get().room?.matchmaking;
        return search && !search.vote;
      });
      await click(guest, '.rs-go:enabled');
      await click(host, '[data-testid="match-agree"]');
    }

    await Promise.all(pages.map((page) => page.waitForFunction(() => {
      const { room, match } = window.__SP__.store.get();
      return room?.inMatch && !room.matchmaking && !!match?.public?.phase;
    }, { polling: 100 })));
    const { rooms, humans, matches, bots } = await (await fetch(url + '/healthz')).json();
    assert.deepEqual([rooms, humans, matches, bots], [1, count, 1, 0]);
    assert.deepEqual(errors, []);
  });
}
