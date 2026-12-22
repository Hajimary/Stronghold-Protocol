// SP_E2E=1 CHROME_PATH=... node --test test/ui/admin-wave-search.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);

async function openEditor(t, bossHealth = null) {
  const { startServer } = await import('../../server/index.js');
  const { default: puppeteer } = await import('puppeteer-core');
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, clientBuild: false,
    userFile: ':memory:', announcementsFile: null, assetIndex: false });
  t.after(() => srv.close());
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const origin = 'http://127.0.0.1:' + srv.port;
  const shell = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
  const round = bossHealth ? 14 : 2;
  const wave = { round, boss: !!bossHealth, bossHealth, difficulty: bossHealth?.provisional ? 'CRISIS' : 'test', rows: [], maxRows: 50, maxTotal: 500, timeLimit: 100,
    routes: [{ fly: false, routeIndex: 0 }], curve: [{ round, hpMul: 1 }],
    scale: { scaleRound: round, hpMul: 1, atkMul: 1, defMul: 1, resMul: 1, speedMul: 1, aspdAdd: 0 },
    enemies: [{ name: '假想敌：铳', enemyKey: 'enemy_gun', leader: true, fly: false },
      { name: '源石虫', enemyKey: 'enemy_slug', themes: ['1', '3'], fly: false },
      { name: '空值体（鸭）', enemyKey: 'enemy_is_duck', sourceKey: 'enemy_2133_shdopl_3', themes: ['6'], imported: true, fly: false },
      { name: '扎罗，“狼之主” ', enemyKey: 'enemy_is_wolf', sourceKey: 'enemy_wolf', themes: ['3'], imported: true, leader: true, fly: false }] };
  const edits = [];
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (!req.url().startsWith(origin + '/')) return req.abort();
    if (req.isNavigationRequest()) return req.respond({ contentType: 'text/html', body: shell });
    if (req.url() === origin + '/api/account/admin/match') {
      const body = JSON.parse(req.postData());
      if (body.op) {
        edits.push(body);
        if (body.op.action === 'bossHp') wave.bossHealth.hp = body.op.hp;
        if (body.op.action === 'save') Object.assign(wave, { rows: body.op.rows, scale: body.op.scale });
      }
      const reply = { ok: true, phase: 'PREP', revision: 1 + edits.length, round: round - 1, wave };
      return req.respond({ contentType: 'application/json', body: JSON.stringify(reply) });
    }
    return req.continue();
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async round => {
    document.body.replaceChildren();
    const { h, render } = await import('/vendor/preact.module.js');
    const { AdminWave } = await import('/js/ui/adminWave.js');
    const { DialogHost } = await import('/js/ui/components.js');
    const room = { code: 'TEST', roomId: 'unique', matchNo: 2 };
    const player = { name: 'Test', playerId: 'p1' };
    render([h(AdminWave, { room, player, round }), h(DialogHost)], document.body);
  }, round - 1);
  await page.waitForSelector('.aw-tools .btn', { timeout: 5000 });
  await page.evaluate(() => Promise.all(document.querySelector('.modal__box').getAnimations({ subtree: false }).map(a => a.finished)));
  return { page, edits };
}

test('admin next wave: one focus frame, name and ID filtering, rank and selection', { skip: !enabled }, async t => {
  const { page } = await openEditor(t);
  assert.equal(await page.$('.aw-boss'), null);
  const input = '.aw-picker .field__input';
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
  assert.deepEqual(await query('空植体（鸭）'), ['空值体（鸭）']);
  assert.deepEqual(await query('空值体'), ['空值体（鸭）']);
  assert.deepEqual(await query('  ENEMY_SLUG '), ['源石虫']);
  const themes = '.aw-picker select[aria-label="敌人分类"]';
  assert.equal((await page.$$eval(themes + ' option', list => list.map(o => o.value))).length, 7);
  await page.select(themes, '3');
  assert.deepEqual(await query(''), ['源石虫', '扎罗，“狼之主”']);
  assert.deepEqual(await query('enemy_wolf'), ['扎罗，“狼之主”']);
  await page.select(themes, 'season');
  assert.ok(await page.$('.aw-candidates [role=status]'));
  await page.select(themes, '');
  await query('enemy_slug');
  await page.select('.aw-picker select', 'leader');
  assert.ok(await page.$('.aw-candidates [role=status]'));
  assert.equal((await query('')).length, 2);
  await page.click('.aw-candidates .am-option');
  await page.click('.aw-spawn input[type=checkbox]');
  assert.equal(await page.$eval('.aw-spawn[data-selected=true] .aw-enemy b', b => b.textContent), '假想敌：铳');
});

test('admin next boss: room HP and field escorts save independently without losing drafts', { skip: !enabled }, async t => {
  const { page, edits } = await openEditor(t, { name: '矩兽', defaultHp: 4000000, hp: null, maxHp: 1e12 });
  const hp = '.aw-boss input[type=number]';
  const save = '.aw-boss-save';
  const reset = '.aw-boss-reset';
  const scale = '.aw-attr input[aria-label="生命值"]';
  const waveSave = '.aw-foot .btn--primary';
  const set = async (selector, text) => {
    await page.$eval(selector, el => el.select());
    await page.keyboard.press('Backspace');
    if (text) await page.keyboard.sendCharacter(text);
  };
  const value = selector => page.$eval(selector, el => el.value);
  const submit = async selector => {
    await page.click(selector);
    const confirm = '.modal__actions [data-autofocus]';
    await page.waitForSelector(confirm);
    await page.click(confirm);
    await page.waitForFunction(sel => document.querySelector(sel)?.textContent === '操作成功', {},
      (selector === waveSave ? '.aw-foot' : '.aw-boss') + ' [role=status]');
  };

  assert.match(await page.$eval('.aw-boss', e => e.textContent), /矩兽.*全房共享/s);
  assert.equal(await value(hp), '4000000');
  assert.ok(await page.$(reset + ':disabled'));
  for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
    await page.setViewport({ width, height });
    assert.ok(await page.$eval('.aw-boss', el => {
      const rect = el.getBoundingClientRect();
      return el.scrollWidth <= el.clientWidth && [...el.querySelectorAll('button, input')].every(child => {
        const r = child.getBoundingClientRect();
        return r.width > 45 && r.height > 20 && r.left >= rect.left && r.right <= rect.right;
      });
    }), width + 'px');
  }
  await page.setViewport({ width: 1280, height: 720 });
  for (const invalid of ['0', '1.5', '1000000000001', '']) {
    await set(hp, invalid);
    assert.ok(await page.$(save + ':disabled'), invalid);
  }

  await page.click('.aw-tools .btn');
  await page.waitForSelector('.aw-candidates .am-option');
  await page.click('.aw-candidates .am-option:nth-child(2)');
  await set(scale, '2');
  await set(hp, '1234567');
  await submit(save);
  const bossOp = { kind: 'wave', scope: 'room', action: 'bossHp', hp: 1234567 };
  assert.deepEqual(edits[0], { code: 'TEST', roomId: 'unique', matchNo: 2, playerId: 'p1', phase: 'PREP',
    revision: 1, round: 13, section: 'wave', op: bossOp });
  assert.ok(await page.$(reset + ':enabled'));
  assert.equal(await value(hp), '1234567');
  assert.equal(await value(scale), '2');
  await set(hp, '7654321');
  await submit(waveSave);
  assert.equal(edits[1].revision, 2);
  assert.equal(edits[1].op.scope, 'player');
  assert.equal(edits[1].op.rows[0].enemyKey, 'enemy_slug');
  assert.equal(edits[1].op.scale.hpMul, 2);
  assert.ok(!Object.hasOwn(edits[1].op, 'hp'));
  assert.equal(await value(hp), '7654321');
  await submit(reset);
  assert.equal(edits[2].revision, 3);
  assert.deepEqual(edits[2].op, { ...bossOp, hp: null });
  assert.ok(await page.$(reset + ':disabled'));
  assert.equal(await value(hp), '4000000');
  assert.equal(await value(scale), '2');
  assert.ok(await page.$(waveSave + ':disabled'));
});

test('admin crisis R13 identifies the example template before the commander chooses', { skip: !enabled }, async t => {
  const { page } = await openEditor(t, { name: '矩兽', provisional: true, defaultHp: 1234, hp: null, maxHp: 1e12 });
  assert.match(await page.$eval('.admin-wave', el => el.textContent), /危机降临/);
  assert.match(await page.$eval('.aw-boss', el => el.textContent), /第 14 回合由敌方选择.*预览.*矩兽/s);
});
