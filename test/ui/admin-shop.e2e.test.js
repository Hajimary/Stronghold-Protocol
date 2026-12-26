// SP_E2E=1 CHROME_PATH=... node --test test/ui/admin-shop.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const chrome = process.env.CHROME_PATH;
const enabled = process.env.SP_E2E === '1' && chrome && existsSync(chrome);

test('admin shop editor saves independent fixed slots and refresh ranges for the selected seat and rejects stale edits', { skip: !enabled }, async t => {
  const { startServer } = await import('../../server/index.js');
  const { createAccounts } = await import('../../server/accounts.js');
  const { getVersionData } = await import('../../server/data.js');
  const { setGameData } = await import('../../server/sim/content/support/index.js');
  const { makeMatch } = await import('../match/harness.js');
  const { default: puppeteer } = await import('puppeteer-core');
  const dir = mkdtempSync(join(tmpdir(), 'sp-admin-shop-'));
  const file = join(dir, 'users.json');
  const password = 'example-password';
  const owner = await createAccounts({ file }).register({ name: 'Owner', email: 'owner@example.org', password });
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, studio: false, assetIndex: false,
    accounts: { file, adminIds: [owner.id] }, versions: { enabled: 'all' } });
  t.after(async () => { await srv.close(); rmSync(dir, { recursive: true, force: true }); });

  // Hold the two human seats in PREP on the virtual clock. Use the real authenticated HTTP route for every edit.
  const version = 'act3autochess@V3_1_1';
  const [host, guest] = ['Host', 'Guest'].map(name => Object.assign(srv.registry.create(name), { connected: true }));
  assert.ok(srv.lobby.create(host, { mode: 'coop', version }).ok);
  assert.ok(srv.lobby.join(guest, { code: host.roomCode }).ok);
  const room = srv.lobby.rooms.get(host.roomCode);
  const data = getVersionData(version);
  setGameData(data);
  const game = makeMatch({ data, seed: 137, seats: room.activeHumans(), fake: true }).start().toPrep(1);
  room.match = game.m;
  room.matchCount = 1;
  t.after(() => { game.sched.dispose(); setGameData(null); });
  const target = game.ps(guest.playerId);
  const before = structuredClone(target.shop);
  const untouched = structuredClone(game.ps(host.playerId).shop);

  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const origin = 'http://127.0.0.1:' + srv.port;
  const shell = readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
  const edits = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (!req.url().startsWith(origin + '/')) return req.abort();
    if (req.isNavigationRequest()) return req.respond({ contentType: 'text/html', body: shell });
    if (req.url() === origin + '/api/account/admin/match') {
      const body = JSON.parse(req.postData());
      if (body.op) edits.push(body);
    }
    return req.continue();
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async credentials => {
    document.body.replaceChildren();
    const { h, render } = await import('/vendor/preact.module.js');
    const { accountRequest } = await import('/js/account.js');
    const { AdminMatch } = await import('/js/ui/adminMatch.js');
    const { DialogHost } = await import('/js/ui/components.js');
    await accountRequest('login', credentials);
    const [room] = (await accountRequest('admin/rooms')).rooms;
    render([h(AdminMatch, { room, playerId: room.players[0].playerId }), h(DialogHost)], document.body);
  }, { identifier: owner.name, password });

  const slot = i => '.as-slots button[data-slot="' + i + '"]';
  const card = id => '.as-options button[data-id="' + id + '"]';
  const click = async selector => {
    await page.waitForSelector(selector, { visible: true });
    await page.click(selector);
  };
  const save = async (stale = false) => {
    await click('.as-save:enabled');
    await click('.modal__actions .btn--primary');
    if (stale) await page.waitForSelector('.admin-shop [role=alert]');
    else await page.waitForFunction(() => document.querySelector('.as-foot [role=status]')?.textContent === '操作成功');
  };
  await page.waitForSelector('.admin-match .tabs');
  await page.select('.admin-match select', guest.playerId);
  await click('.am-shop:enabled');
  await page.waitForSelector(slot(1));
  await page.evaluate(() => Promise.all(document.querySelector('.admin-shop').getAnimations().map(a => a.finished)));
  assert.match(await page.$eval('.admin-shop', e => e.textContent), /Guest/);
  const operator = 'chess_char_1_13_a', item = 'chess_item_1_02_e_a';
  await click(slot(1));
  await page.type('.as-search input', '霜叶');
  assert.equal(await page.$$eval('.as-options button[data-id]', rows => rows.length), 1);
  assert.match(await page.$eval(card(operator), e => e.textContent), /霜叶.*2 资金/s);
  await click(card(operator));
  assert.match(await page.$eval(slot(1), e => e.textContent), /霜叶/);
  await click(slot(3));
  assert.equal(await page.$(card(operator)), null);
  await page.type('.as-search input', item.toUpperCase());
  assert.match(await page.$eval(card(item), e => e.textContent), /坚守盾牌.*1 资金/s);
  await click(card(item));
  assert.match(await page.$eval(slot(3), e => e.textContent), /坚守盾牌/);
  async function checkLayout() {
    for (const [width, height] of [[1280, 720], [320, 680], [390, 844], [844, 390]]) {
      await page.setViewport({ width, height });
      assert.ok(await page.$eval('.admin-shop .modal__body', el => el.scrollWidth <= el.clientWidth + 1
        && [...el.querySelectorAll('.as-options button')].every(b => b.scrollHeight <= b.clientHeight + 1)
        && ['.as-range', '.as-save', '.as-search input', '.as-slots', '.as-options'].every(selector => {
          const r = el.querySelector(selector).getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0;
        })), 'layout at ' + width + ' × ' + height);
    }
  }
  await checkLayout();
  await save();
  const fixed = [null, operator, null, item];
  assert.equal(edits[0].playerId, guest.playerId);
  assert.equal(edits[0].section, 'shop');
  const taken = game.m.pool.take(operator, game.m.pool.left(operator));
  await click('.as-reload');
  await page.waitForFunction(() => document.querySelector('.as-foot [role=status]')?.textContent.includes('暂不可选'));
  assert.match(await page.$eval(slot(1), e => e.textContent), /霜叶（暂不可选）/);
  assert.equal(await page.$(card(operator)), null);
  assert.equal(game.m.pool.give(operator, taken), taken);
  assert.deepEqual(edits[0].op, { kind: 'shop', level: before.level, refreshSeq: before.refreshSeq, slots: fixed });
  await click(slot(1));
  await click('.as-random');
  assert.match(await page.$eval(slot(1), e => e.textContent), /随机抽取/);
  await save();
  assert.deepEqual(edits[1].op.slots, [null, null, null, item]);
  await click('.as-clear');
  await click('.as-reset');
  assert.match(await page.$eval(slot(3), e => e.textContent), /坚守盾牌/);
  assert.ok(await page.$eval('.as-save', b => b.disabled));
  await click('.as-clear');
  await save();
  assert.deepEqual(edits[2].op.slots, Array(4).fill(null));
  await click(slot(1));
  await click(card(operator));
  await click(slot(3));
  await click(card(item));
  await save();
  assert.deepEqual(edits[3].op.slots, fixed);
  assert.deepEqual(target.shop, before);

  // The editor stays open while the player rerolls. A stale save must not overwrite the following roll.
  await click('.as-clear');
  assert.ok(game.m.handle(guest.playerId, { t: 'g.refresh' }).ok);
  assert.deepEqual(target.shop.slots.map(s => s?.kind), ['chess', 'chess', 'chess', 'item']);
  assert.equal(target.shop.slots[1].id, operator);
  assert.equal(target.shop.slots[3].id, item);
  assert.deepEqual(game.ps(host.playerId).shop, untouched);
  await save(true);
  assert.ok(await page.$eval('.as-save', b => b.disabled));
  assert.match(await page.$eval('.admin-shop [role=alert]', e => e.textContent), /商店已变化/);
  await click('.as-reload');
  await click('.modal__actions .btn--primary');
  await page.waitForSelector(slot(0) + ':enabled');
  assert.ok(await page.$$eval('.as-slots button b', rows => rows.length === 4 && rows.every(row => row.textContent === '随机抽取')));
  assert.ok(await page.$eval('.as-save', b => b.disabled));
  assert.ok(game.m.handle(guest.playerId, { t: 'g.buy', slot: 1 }).ok);
  assert.ok(game.m.handle(guest.playerId, { t: 'g.buy', slot: 3 }).ok);

  // An administrator can plan later tiers, remove filtered-out picks and edit both categories independently.
  const present = structuredClone(target.shop);
  const pick = id => '.as-picked button[data-id="' + id + '"]';
  await click('.as-range');
  await page.waitForSelector('.as-groups');
  await page.select('.as-search select', '3');
  assert.equal(await page.$(card(operator)), null);
  const higher = await page.$eval('.as-options button', b => b.dataset.id);
  assert.match(higher, /^chess_char_3_/);
  await click(card(higher));
  await page.select('.as-search select', '');
  await page.type('.as-search input', '霜叶');
  await click(card(operator));
  assert.equal(await page.$(card(higher)), null);
  assert.equal((await page.$$('.as-picked button')).length, 2);
  await click(pick(higher));
  await click('.as-groups [role=tab]:last-child');
  assert.equal(await page.$eval('.as-search input', e => e.value), '');
  await click(card(item));
  await checkLayout();
  await save();
  assert.deepEqual(edits.at(-1).op, { kind: 'shop', level: present.level, refreshSeq: present.refreshSeq,
    range: { chess: [operator], items: [item] } });
  assert.deepEqual(target.shop, present);
  await click('.as-range');
  assert.match(await page.$eval('.as-foot [role=status]', e => e.textContent), /单次指定可超出刷新范围/);
  const outside = await page.$eval('.as-options button:not([data-id="' + operator + '"])', b => b.dataset.id);
  await click(card(outside));
  await click(slot(3));
  assert.ok((await page.$$('.as-options button')).length > 1);
  await save();
  assert.deepEqual(edits.at(-1).op.slots, [outside, null, null, null]);
  target.funds = 50;
  for (let i = 0; i < 2; i++) {
    assert.ok(game.m.handle(guest.playerId, { t: 'g.refresh' }).ok);
    assert.deepEqual(target.shop.slots.map(s => s?.id), [i === 0 ? outside : operator, operator, operator, item]);
  }
  assert.deepEqual(game.ps(host.playerId).shop, untouched);
  await click('.as-reload');
  await page.waitForSelector('.as-range:enabled');
  await click('.as-range');
  await click(pick(operator));
  await click('.as-reset');
  await page.waitForSelector(pick(operator));
  await click('.as-clear');
  await save();
  assert.deepEqual(edits.at(-1).op.range, { chess: [], items: [] });
  await click('.as-range');
  assert.equal(await page.$eval('.as-range', b => b.textContent.trim()), '指定刷新范围');
  game.invariants();
  assert.deepEqual(errors, []);
});
