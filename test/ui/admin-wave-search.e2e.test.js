// SP_E2E=1 CHROME_PATH=... node --test test/ui/admin-wave-search.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);

test('admin next wave: one focus frame, name and ID filtering, rank and selection', { skip: !enabled }, async t => {
  const { startServer } = await import('../../server/index.js');
  const { default: puppeteer } = await import('puppeteer-core');
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, clientBuild: false,
    userFile: ':memory:', announcementsFile: null, assetIndex: false });
  t.after(() => srv.close());
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const origin = 'http://127.0.0.1:' + srv.port;
  const shell = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
  const wave = { round: 2, difficulty: 'test', rows: [], maxRows: 50, maxTotal: 500, timeLimit: 100,
    routes: [{ fly: false, routeIndex: 0 }], curve: [{ round: 2, hpMul: 1 }],
    scale: { scaleRound: 2, hpMul: 1, atkMul: 1, defMul: 1, resMul: 1, speedMul: 1, aspdAdd: 0 },
    enemies: [{ name: '假想敌：铳', enemyKey: 'enemy_gun', leader: true, fly: false },
      { name: '源石虫', enemyKey: 'enemy_slug', fly: false },
      { name: '扎罗，“狼之主” ', enemyKey: 'enemy_wolf', leader: true, fly: false }] };
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (!req.url().startsWith(origin + '/')) return req.abort();
    if (req.isNavigationRequest()) return req.respond({ contentType: 'text/html', body: shell });
    if (req.url() === origin + '/api/account/admin/match') {
      return req.respond({ contentType: 'application/json', body: JSON.stringify({ round: 1, wave }) });
    }
    return req.continue();
  });
  const input = '.aw-picker .field__input';
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    document.body.replaceChildren();
    const { h, render } = await import('/vendor/preact.module.js');
    const { AdminWave } = await import('/js/ui/adminWave.js');
    render(h(AdminWave, { room: { code: 'TEST' }, player: { name: 'Test' }, round: 1 }), document.body);
  });
  await page.waitForSelector('.aw-tools .btn', { timeout: 5000 });
  await page.evaluate(() => Promise.all(document.querySelector('.modal__box').getAnimations({ subtree: false }).map(a => a.finished)));
  await page.click('.aw-tools .btn');
  await page.waitForSelector(input + ':focus', { timeout: 3000 });
  for (const [width, height] of [[1920, 1080], [1024, 640], [844, 390], [390, 844]]) {
    await page.setViewport({ width, height });
    const layout = await page.$eval(input, el => {
      const box = el.closest('.field__box');
      const row = el.closest('.admin-row');
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      return { outline: getComputedStyle(el).outlineStyle, focused: box.matches(':focus-within'),
        fits: r.width > 110 && r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom,
        overflow: row.scrollWidth - row.clientWidth };
    });
    assert.deepEqual(layout, { outline: 'none', focused: true, fits: true, overflow: 0 }, String(width));
  }
  await page.setViewport({ width: 1280, height: 720 });
  const query = async text => {
    await page.focus(input);
    await page.$eval(input, el => el.select());
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.sendCharacter(text);
    return page.$$eval('.aw-candidates .am-option b', list => list.map(b => b.textContent.trim()));
  };
  assert.deepEqual(await query('假想敌:铳'), ['假想敌：铳']);
  assert.deepEqual(await query('扎罗 狼之主'), ['扎罗，“狼之主”']);
  assert.deepEqual(await query('  ENEMY_SLUG '), ['源石虫']);
  await page.select('.aw-picker select', 'leader');
  assert.ok(await page.$('.aw-candidates [role=status]'));
  assert.equal((await query('')).length, 2);
  await page.click('.aw-candidates .am-option');
  await page.click('.aw-spawn input[type=checkbox]');
  assert.equal(await page.$eval('.aw-spawn[data-selected=true] .aw-enemy b', b => b.textContent), '假想敌：铳');
});
