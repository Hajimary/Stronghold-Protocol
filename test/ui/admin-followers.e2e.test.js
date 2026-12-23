// SP_E2E=1 CHROME_PATH=... node --test test/ui/admin-followers.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const chrome = process.env.CHROME_PATH;
const enabled = process.env.SP_E2E === '1' && chrome && existsSync(chrome);

test('admin Followers editor searches descriptions and delivers the saved slots to a real match', { skip: !enabled }, async t => {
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
  const { makeMatch } = await import('../match/harness.js');
  const { getVersionData } = await import('../../server/data.js');
  const { setGameData } = await import('../../server/sim/content/support/index.js');
  const data = getVersionData('act3autochess@V3_1_1');
  setGameData(data);
  const game = makeMatch({ data, seed: 137, difficulty: 'ABYSS', fake: true }).start().toPrep(1, { band: 'band_random' });
  t.after(() => { game.m.dispose(); game.sched.dispose(); setGameData(null); });
  const pid = 'p_0';
  const original = game.ps(pid).privateView().commandDraft;
  const edits = [], errors = [];
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (!req.url().startsWith(origin + '/')) return req.abort();
    if (req.isNavigationRequest()) return req.respond({ contentType: 'text/html', body: shell });
    if (req.url() !== origin + '/api/account/admin/match') return req.continue();
    const { playerId, code, roomId, matchNo, ...command } = JSON.parse(req.postData());
    if (command.op) edits.push({ playerId, code, roomId, matchNo, ...command });
    const view = game.m.adminMatch(playerId, { actor: 'Admin', ...command });
    return req.respond({ status: view.error ? 409 : 200, contentType: 'application/json', body: JSON.stringify(view) });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    document.body.replaceChildren();
    const { h, render } = await import('/vendor/preact.module.js');
    const { AdminMatch } = await import('/js/ui/adminMatch.js');
    const { DialogHost } = await import('/js/ui/components.js');
    const room = { code: 'TEST', roomId: 'unique', matchNo: 2, players: [{ playerId: 'p_0', name: 'P1' }] };
    render([h(AdminMatch, { room, playerId: 'p_0' }), h(DialogHost)], document.body);
  });
  const slot = n => '.af-slots button:nth-child(' + n + ')';
  const card = id => '.af-options [data-id="' + id + '"]';
  const submit = async () => {
    await page.click('.af-save');
    const confirm = '.modal__actions .btn--primary';
    await page.waitForSelector(confirm);
    await page.click(confirm);
    await page.waitForFunction(() => document.querySelector('.af-foot [role=status]')?.textContent === '操作成功');
  };
  await page.waitForSelector('.admin-match .tabs');
  await page.evaluate(() => [...document.querySelectorAll('.admin-match button')].find(b => b.textContent.includes('追随者们')).click());
  await page.waitForSelector(card('band_amedic'));
  await page.evaluate(() => Promise.all(document.querySelector('.admin-followers').getAnimations().map(a => a.finished)));
  assert.match(await page.$eval('.admin-followers', e => e.textContent), /第 2 回合/);
  assert.doesNotMatch(await page.$eval('.af-options', e => e.textContent), /\{@|<@/);
  assert.match(await page.$eval(card('band_amedic'), e => e.textContent), /被动.*外勤医疗/s);
  await page.type('.af-search input', '恐惧');
  await page.waitForSelector(card('band_amedic'), { hidden: true });
  await page.click(card('band_dance'));
  await page.waitForSelector(slot(2) + '[aria-pressed=true]');
  assert.match(await page.$eval(slot(1), e => e.textContent), /主动.*溃心领域/s);
  assert.equal(await page.$eval(card('band_dance'), b => b.disabled), true);
  await page.click(card('band_amedic'));
  for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
    await page.setViewport({ width, height });
    assert.ok(await page.$eval('.admin-followers .modal__body', e => e.scrollWidth <= e.clientWidth
      && ['.af-save', '.af-search input', '.af-slots', '.af-options'].every(selector => {
        const r = e.querySelector(selector).getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0;
      })), 'layout at ' + width + ' × ' + height);
  }
  await submit();
  assert.equal(edits[0].playerId, pid);
  assert.equal(edits[0].section, 'followers');
  assert.deepEqual(edits[0].op, { kind: 'followers', round: 2, slots: ['band_dance', 'band_amedic'] });
  await page.click(slot(1));
  await page.click('.af-random');
  await page.click(slot(2));
  await page.click('.af-random');
  await submit();
  assert.deepEqual(edits[1].op.slots, [null, null]);
  await page.click(slot(2));
  await page.click(card('band_amedic'));
  await submit();
  assert.deepEqual(edits[2].op.slots, [null, 'band_amedic']);
  assert.deepEqual(game.ps(pid).privateView().commandDraft, original);
  assert.ok(game.m.handle(pid, { t: 'g.commandChoice', choiceId: original.id, idx: 0 }).ok);
  game.toPrep(2);
  const pair = game.ps(pid).privateView().commandDraft.cards;
  assert.equal(pair.length, 2);
  assert.notEqual(pair[0].effectId, pair[1].effectId);
  assert.ok(game.m.gd.band('band_amedic').skills.some(s => s.effectId === pair[1].effectId));
  assert.deepEqual(errors, []);
});
