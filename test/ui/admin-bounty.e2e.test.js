// SP_E2E=1 CHROME_PATH=... node --test test/ui/admin-bounty.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const chrome = process.env.CHROME_PATH;
const enabled = process.env.SP_E2E === '1' && chrome && existsSync(chrome);

test('admin public bounties protect picks, filter replacements and save one round at a time', { skip: !enabled }, async t => {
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
  const card = (id, enemyName, coin, rounds = 2) => ({
    id, enemyKey: 'enemy_' + id, enemyName, name: '悬赏·飞行I', count: 1, tier: 1, coin, rounds,
  });
  const current = { round: 3, pool: 'initial', live: true, slots: ['a', 'b', 'c'], taken: ['P2', null, null],
    candidates: [card('a', '妖怪', 1), card('b', '射手', 1), card('c', '巨像', 3), card('d', '临时收音师', 1)] };
  const future = { round: 9, pool: 'boss', live: false, slots: Array(6).fill(null), taken: Array(6).fill(null),
    candidates: [card('boss', '碎骨', 1, 1), card('king', '“鼠王”', 3, 1)] };
  const reply = { ok: true, phase: 'SP_DRAFT', round: 3, revision: 1, bounties: [current, future] };
  const edits = [], errors = [];
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (!req.url().startsWith(origin + '/')) return req.abort();
    if (req.isNavigationRequest()) return req.respond({ contentType: 'text/html', body: shell });
    if (req.url() !== origin + '/api/account/admin/match') return req.continue();
    const body = JSON.parse(req.postData());
    if (body.op) {
      edits.push(body);
      if (edits.length === 3) return req.respond({ status: 409, contentType: 'application/json', body: '{"error":"STALE_PIECE"}' });
      reply.bounties.find(d => d.round === body.op.round).slots = body.op.slots;
      reply.revision++;
    }
    const view = body.section === 'bounty' ? reply : { mode: 'read', phase: reply.phase, round: reply.round, bonds: [] };
    return req.respond({ contentType: 'application/json', body: JSON.stringify(view) });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    document.body.replaceChildren();
    const { h, render } = await import('/vendor/preact.module.js');
    const { AdminMatch } = await import('/js/ui/adminMatch.js');
    const { DialogHost } = await import('/js/ui/components.js');
    const room = { code: 'TEST', roomId: 'unique', matchNo: 2, players: [{ playerId: 'p1', name: 'P1' }] };
    render([h(AdminMatch, { room, playerId: 'p1' }), h(DialogHost)], document.body);
  });
  const dialog = '.admin-bounty';
  const rounds = dialog + ' select[aria-label="指定回合"]';
  const save = dialog + ' .btn--primary';
  const confirm = '.modal__actions .btn--primary';
  const submit = async () => {
    await page.click(save);
    await page.waitForSelector(confirm);
    await page.click(confirm);
  };
  const saved = () => page.waitForFunction(() => document.querySelector('.admin-bounty [role=status]')?.textContent === '操作成功');
  await page.waitForSelector('.admin-match .tabs');
  await page.evaluate(() => [...document.querySelectorAll('.admin-match button')].find(b => b.textContent.includes('编辑悬赏')).click());
  await page.waitForSelector('.ab-slots .am-option');
  await page.evaluate(() => Promise.all(document.querySelector('.admin-bounty').getAnimations().map(a => a.finished)));
  assert.match(await page.$eval('.ab-slots button:disabled', b => b.textContent), /P2 已选择/);
  await page.click('.ab-slots button:nth-child(2)');
  const input = '.ab-search input';
  await page.waitForSelector(input + ':focus');
  for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
    await page.setViewport({ width, height });
    assert.ok(await page.$eval('.ab-search', e => e.scrollWidth <= e.clientWidth
      && e.querySelector('input').getBoundingClientRect().width > 80), width + 'px');
  }
  await page.setViewport({ width: 844, height: 390 });
  assert.equal((await page.$$('.ab-options button:disabled')).length, 3);
  await page.select('.ab-search select', '1');
  assert.equal((await page.$$('.ab-options button')).length, 3);
  await page.focus(input);
  await page.keyboard.sendCharacter('收音');
  await page.click('.ab-options button:enabled');
  assert.match(await page.$eval('.ab-slots [data-changed=true]', el => el.textContent), /临时收音师.*1 资金 · 2 场作战/s);
  await submit();
  await saved();
  assert.deepEqual(edits[0], { code: 'TEST', roomId: 'unique', matchNo: 2, playerId: 'p1', phase: 'SP_DRAFT',
    revision: 1, round: 3, section: 'bounty', op: { kind: 'bounty', round: 3, slots: ['a', 'd', 'c'] } });
  await page.select(rounds, '9');
  await page.waitForFunction(() => document.querySelectorAll('.ab-slots button').length === 6);
  await page.click('.ab-slots button');
  await page.waitForSelector(input + ':focus');
  await page.keyboard.sendCharacter('ENEMY_KING');
  assert.equal((await page.$$('.ab-options button')).length, 1);
  await page.click('.ab-options button');
  await page.click(dialog + ' .admin-controls .btn--secondary');
  assert.equal((await page.$$('.ab-slots [data-changed=true]')).length, 0);
  await page.click('.ab-slots button');
  await page.click('.ab-options button');
  await submit();
  await saved();
  assert.deepEqual(edits[1].op, { kind: 'bounty', round: 9, slots: ['boss', null, null, null, null, null] });
  assert.equal(edits[1].revision, 2);
  await page.click('.ab-slots button');
  await page.click('.admin-bounty .admin-row:nth-child(2) .btn');
  await submit();
  await page.waitForSelector(dialog + ' [role=alert]');
  assert.deepEqual(edits[2].op.slots, Array(6).fill(null));
  assert.match(await page.$eval(dialog + ' [role=alert]', e => e.textContent), /悬赏已变化/);
  assert.equal(await page.$eval(save, b => b.disabled), true);
  assert.deepEqual(errors, []);
});
