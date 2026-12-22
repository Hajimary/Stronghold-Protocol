// SP_E2E=1 CHROME_PATH=... node --test test/ui/admin-crisis.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedReleaseRead } from '../helpers/releaseNotes.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);

test('home admin crisis editor: filtered drafts, global save, revision conflict and reset', { skip: !enabled }, async t => {
  const { createAccounts } = await import('../../server/accounts.js');
  const { startServer } = await import('../../server/index.js');
  const { default: puppeteer } = await import('puppeteer-core');
  const dir = mkdtempSync(join(tmpdir(), 'sp-crisis-editor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'users.json');
  const password = 'example-password';
  const owner = await createAccounts({ file }).register({ name: 'Owner', email: 'owner@example.org', password });
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0,
    assetIndex: false, accounts: { file, adminIds: [owner.id] }, versions: { enabled: 'all' } });
  t.after(() => srv.close());
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const session = await page.createCDPSession();
  await session.send('Network.enable');
  await session.send('Network.setBlockedURLs', { urls: ['https://*'] });
  await page.setViewport({ width: 1280, height: 720 });
  await seedReleaseRead(page);
  await page.goto('http://127.0.0.1:' + srv.port, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.title-auth input[name=identifier]');
  await page.type('.title-auth input[name=identifier]', owner.name);
  await page.type('.title-auth input[name=password]', password);
  await page.keyboard.press('Enter');
  const click = async selector => {
    await page.waitForSelector(selector, { visible: true });
    await page.click(selector);
  };
  const set = async (selector, text) => {
    await page.$eval(selector, el => el.select());
    if (text === '') await page.keyboard.press('Backspace');
    else await page.keyboard.sendCharacter(text);
  };
  const accept = async () => {
    const selector = '.modal__actions .btn[data-autofocus]';
    await click(selector);
    await page.waitForSelector(selector, { hidden: true });
  };
  const config = () => page.evaluate(() => fetch('/api/account/admin/crisis').then(r => r.json()));
  const fit = async () => {
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
      await page.setViewport({ width, height });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await page.$eval('.admin-crisis', box => [...box.querySelectorAll('.modal__body, .acx-scroll, .modal__actions')]
        .every(e => e.clientWidth && e.scrollWidth <= e.clientWidth + 1)), width + 'px');
    }
    await page.setViewport({ width: 844, height: 390 });
  };
  await click('.hub-admin');
  await click('.admin-crisis-open');
  const budget = '.acx-rounds [data-round="1"] input';
  await page.waitForSelector(budget, { visible: true });
  await fit();
  const initial = await config();
  await set(budget, '48');
  await set('.acx-rates input[name=lossRate]', '0');
  await set('.acx-rates input[name=bountyRate]', '1.001');
  assert.ok(await page.$eval('.acx-save', el => el.disabled));
  await set('.acx-rates input[name=bountyRate]', '1.25');
  await click('.admin-crisis [role=tab]:last-child');
  await page.waitForSelector('.acx-filter');
  await fit();
  // Server defaults remain visible beside a manual override. Clearing one setting
  // restores only that field; the saved rule must not pin any other defaults.
  const capped = initial.enemies.find(e => e.name !== '空值体（鸭）' && !e.defaultVariants && [1, 2].includes(e.defaultLimit));
  assert.ok(capped);
  const search = '.acx-filter .field__input';
  const find = async e => {
    await set(search, e.name);
    const selector = '.acx-line[data-name=' + JSON.stringify(e.name) + ']';
    await page.waitForSelector(selector);
    return selector;
  };
  const cappedRow = await find(capped);
  const cap = cappedRow + ' [name=limit]';
  const price = cappedRow + ' [name=price]';
  assert.equal(await page.$eval(price, el => el.placeholder), String(capped.defaultPrice));
  assert.equal(await page.$eval(cap, el => el.placeholder), String(capped.defaultLimit));
  await set(price, '17');
  await set(cap, '60');
  assert.deepEqual(await page.$eval(cappedRow + ' .acx-defaults [data-capped=true]',
    el => el.textContent.match(/\d+/g).map(Number)), [capped.defaultPrice, capped.defaultLimit]);
  await set(price, '');
  assert.equal(await page.$eval(price, el => el.value), '');
  assert.equal(await page.$eval(cap, el => el.value), '60');

  const variant = initial.enemies.find(e => e.defaultVariants?.length > 1);
  assert.ok(variant);
  const variants = await find(variant);
  assert.deepEqual(await page.$$eval(variants + ' .acx-defaults span', els =>
    els.map(el => el.textContent.match(/[\d∞]+/g))), variant.defaultVariants.map(v => [String(v.price), String(v.limit ?? '∞')]));
  await fit();
  // The original misspelling still finds the exact form. Preserve overrides even
  // after another search or tab change, including a deliberately disabled enemy.
  await set(search, '空植体（鸭）');
  const row = '.acx-line[data-name="空值体（鸭）"]';
  await page.waitForSelector(row);
  assert.equal(await page.$$eval('.acx-line[data-name]', es => es.length), 1);
  await set(row + ' [name=price]', '13');
  await set(row + ' [name=unlock]', '9');
  await set(row + ' [name=limit]', '61');
  await set(search, 'abcde');
  assert.ok(await page.$eval('.acx-save', el => el.disabled));
  await set(search, '空值体(鸭)');
  await set(row + ' [name=limit]', '0');
  await click('.admin-crisis [role=tab]:first-child');
  assert.equal(await page.$eval(budget, el => el.value), '48');
  await click('.acx-save:enabled');
  await accept();
  await page.waitForSelector('.acx-save:disabled:not([aria-busy])');
  const saved = await config();
  assert.ok(saved.revision > initial.revision);
  assert.deepEqual(saved.config, { budgets: { 1: 48 }, lossRate: 0, bountyRate: 1.25,
    enemies: { [capped.name]: { limit: 60 }, '空值体（鸭）': { price: 13, unlock: 9, limit: 0 } } });
  assert.equal(saved.enemies.find(e => e.name === capped.name).defaultLimit, capped.defaultLimit);

  // Another admin tab changed the settings between the read and submit.
  await set(budget, '42');
  const concurrent = await page.evaluate(({ revision, config }) => fetch('/api/account/admin/crisis/save', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision, config: { ...config, budgets: { 1: 31 } } }),
  }).then(r => r.ok), saved);
  assert.ok(concurrent);
  await click('.acx-save:enabled');
  await accept();
  await page.waitForSelector('.acx-status[role=alert]');
  assert.equal(await page.$eval(budget, el => el.value), '42');
  assert.equal((await config()).config.budgets[1], 31);
  await click('.acx-refresh');
  await accept();
  await page.waitForFunction(s => document.querySelector(s)?.value === '31', {}, budget);
  await click('.acx-reset');
  await accept();
  assert.equal(await page.$eval(budget, el => el.value), '');
  assert.equal((await config()).config.budgets[1], 31);
  await click('.acx-save:enabled');
  await accept();
  await page.waitForSelector('.acx-save:disabled:not([aria-busy])');
  assert.deepEqual((await config()).config, initial.config);
  assert.deepEqual(errors, []);
});
