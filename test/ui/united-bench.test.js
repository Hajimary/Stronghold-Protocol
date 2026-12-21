import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { unitedState, unitedTiles } from '../../public/js/screens/game/unitedBench.js';
import { mergeHint, mergeTarget, shopBlockReason, canPlace, placementContext } from '../../public/js/ui/gameLogic.js';
import { shopCardFlags } from '../../public/js/ui/shop/ShopCanvas.js';
import { liveLp, pendingTip } from '../../public/js/ui/hud.js';
import { UNITED } from '../../shared/united.js';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { GEO } from '../../shared/constants.js';
import { png } from '../helpers/pluginFixtures.js';

const id = 'chess_char_1_01_a';
const foe = { id: 20, kind: 'enemy', side: 'enemy', defId: 'enemy_1000_gopro_2', x: 5, y: 10, maxHp: 1000 };
const field = { fieldId: 'u', battleId: 'united.10.1', kind: 'unite', rect: GEO.UNITE_RECT, live: true,
  units: [{ id: 9, uid: 100, kind: 'op', side: 'ally', ownerId: 'p1', defId: id, x: 5, y: 10, maxHp: 900, facing: 1 },
    foe, { ...foe, id: 21, x: 7 }] };
const roster = [
  { uid: 100, id, unitId: 9, row: 10, col: 5, cooldown: 0, tiles: [] },
  { uid: 101, id, unitId: null, cooldown: 0, tiles: [[11, 5], [11, 7]] },
  { uid: 102, id, unitId: null, cooldown: 23, tiles: [] },
];
const snap = { t: 'b.snap', fieldId: 'u', gt: 1, dp: 17,
  units: field.units.map(u => [u.id, u.x, u.y, u.maxHp, u.maxHp, 0, u.side === 'ally' ? 10 : 0, 0, 0]),
  united: { battleId: field.battleId, count: 1, cap: 10, roster } };

test('联防漏怪标签保留原数，实际扣血预览遵循服务端的一次保命和帮防分摊', () => {
  const info = { phase: 'UNITE', round: 3, lp: 2, uniteLeft: 6, charge: 1 };
  const live = liveLp(null, info);
  assert.deepEqual([live.left, live.pending, live.shown], [6, 1, 1]);
  assert.equal(liveLp(null, { ...info, lp: 1, charge: 0 }).pending, 0);
  assert.equal(liveLp(null, { ...info, uniteLeft: null }).pending, 1);
  assert.doesNotMatch(pendingTip(2, 1, { united: true, unite: true }), /你漏过/);
});

test('战斗整备只接受同一战场同一次战斗的私有状态，满员、冷却、场上干员不能部署', () => {
  const state = unitedState(UNITED, field, snap);
  assert.equal(unitedState(LAST_KNIGHT, field, snap), state);
  assert.deepEqual(unitedTiles(state, 101), [[11, 5], [11, 7]]);
  for (const uid of [100, 102, 900]) assert.deepEqual(unitedTiles(state, uid), []);
  assert.deepEqual(unitedTiles({ ...state, count: 10 }, 101), []);
  for (const diff of [{ battleId: 'restarted' }, { live: false }, { prep: true }, { local: true }, { fieldId: 'other' }]) {
    assert.equal(unitedState(UNITED, { ...field, ...diff }, snap), null);
    assert.equal(unitedState(LAST_KNIGHT, { ...field, ...diff }, snap), null);
  }
  assert.equal(unitedState('band_bellone', field, snap), null);
  assert.equal(unitedState(UNITED, field, { ...snap, united: null }), null);
});

test('团结一心商店不显示合成和落位预览，整备区拒绝精锐道具', () => {
  const piece = { uid: 1, id, row: 10, col: 7, kind: 'chess' };
  const priv = { bandId: UNITED, board: [piece], hand: [{ ...piece, uid: 2 }, { uid: 3, id: 'upgrade', kind: 'item' }],
    shop: { level: 3, maxLevel: 3, slots: [{ kind: 'chess', id }] } };
  const getChess = () => ({ chessId: id, upgradeNum: 3 });
  assert.equal(mergeHint(priv, id, getChess), null);
  assert.equal(mergeTarget(priv, id, getChess), null);
  assert.equal(shopCardFlags(priv, getChess)[0].canComb, false);
  assert.ok(shopBlockReason('levelUp', { editable: true, priv }));
  const normal = { ...priv, bandId: null };
  assert.ok(mergeHint(normal, id, getChess));
  assert.ok(mergeTarget(normal, id, getChess));
  for (const key of ['use_equip_upgrade_char', 'equip_round_start_upgrade_char']) {
    const getItem = () => ({ itemType: 'EQUIP', buffs: [{ key }] });
    const can = p => canPlace(placementContext({ priv: p, getChess, getItem, editable: true }), 3, { area: 'hand', idx: 0 });
    assert.equal(can(priv).ok, false);
    assert.equal(can(normal).ok, true);
  }
});

const chrome = process.env.CHROME_PATH;
const enabled = process.env.SP_E2E === '1' && chrome && existsSync(chrome);
for (const kind of ['fallback', 'engine']) {
  test(`${kind === 'fallback' ? '触屏' : '桌面'}战斗部署与拖回、冷却和撤销操作，最后的骑士点选穿透敌人`, {
    skip: !enabled && 'Set SP_E2E=1 and CHROME_PATH', timeout: kind === 'engine' ? 240000 : 120000,
  }, async t => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    const server = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, clientBuild: false,
      userFile: ':memory:', announcementsFile: null, assetIndex: false });
    t.after(() => server.close());
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    // In a source-only checkout the missing optional art must not flood the mock server.
    if (!existsSync(new URL('../../public/assets/ui/battle/sprite_shadow.png', import.meta.url))) {
      await page.setRequestInterception(true);
      page.on('request', req => {
        const reply = req.url().endsWith('/ui/battle/sprite_shadow.png')
          ? req.respond({ contentType: 'image/png', body: png(4, 4, [0, 0, 0, 0]) })
          : req.url().includes('/assets/') ? req.abort() : req.continue();
        void reply.catch(() => {});
      });
    }
    const touch = kind === 'fallback';
    // Keep the CSS layout and pointer coordinates independent of the software renderer's raster size.
    await page.setViewport(touch ? { width: 844, height: 390, hasTouch: true } : { width: 1440, height: 810, deviceScaleFactor: 0.5 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.port}/dev/game-mock.html?shot=1&phase=PREP&render=${kind}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(k => globalThis.__SP_VIEW__?.kind === k, { timeout: 65000 }, kind);
    await page.evaluate(async ({ field, snap, bandId }) => {
      const { net } = await import('/js/net.js');
      const { store } = globalThis.__MOCK__;
      const match = store.get().match;
      const fields = [{ fieldId: field.fieldId, kind: 'unite', players: ['p1', 'ai_2'], live: true }];
      store.patch('match', { private: { ...match.private, bandId }, public: { ...match.public, phase: 'UNITE', fields }, field });
      net._emit('b.snap', snap);
    }, { field, snap, bandId: UNITED });
    const reqs = () => page.evaluate(() => globalThis.__MOCK__.S().requests.filter(([k]) => k.startsWith('g.united')));
    const wait = n => page.waitForFunction(n => globalThis.__MOCK__.S().requests.filter(([k]) => k.startsWith('g.united')).length >= n, { timeout: 5000 }, n);
    const tile = (r, c) => page.evaluate(([r, c]) => globalThis.__SP_VIEW__.tileScreen(r, c), [r, c]);
    const center = selector => page.$eval(selector, el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const drag = async (a, b) => {
      if (touch) {
        await page.touchscreen.touchStart(a.x, a.y);
        await page.touchscreen.touchMove(b.x, b.y);
        await page.touchscreen.touchEnd();
      } else {
        await page.mouse.move(a.x, a.y);
        await page.mouse.down();
        await page.mouse.move(b.x, b.y, { steps: 2 });
        await page.mouse.up();
      }
    };
    const tap = async col => {
      const { x, y } = await tile(10, col);
      if (touch) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    };
    const ready = '.united-bench__op[data-uid="101"]';
    await page.waitForSelector(ready, { timeout: 8000 });
    assert.equal(await page.$('.dpbox'), null);
    assert.equal(await page.$eval('.united-bench__cd', n => n.textContent), '23');
    assert.equal(await page.$eval('.united-bench__op[data-uid="102"]', b => b.disabled), true);
    assert.equal(await page.$eval('.united-bench__count b', n => n.textContent), '1/10');
    if (touch) await page.tap(ready);
    else await page.click(ready);
    await page.waitForSelector('.united-bench__cancel', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.united-bench__cancel', { hidden: true });
    assert.deepEqual(await reqs(), []);
    await drag(await center(ready), await tile(11, 5));
    await page.waitForSelector('.fwheel__dia', { timeout: 5000 });
    const a = await tile(11, 5);
    await drag(a, { x: a.x + a.s, y: a.y });
    await wait(1);
    assert.deepEqual(await reqs(), [['g.unitedDeploy', { battleId: field.battleId, uid: 101, row: 11, col: 5, dir: 'RIGHT' }]]);
    await drag(await tile(10, 5), await center('.united-bench'));
    await wait(2);
    assert.deepEqual((await reqs())[1], ['g.unitedRecall', { battleId: field.battleId, uid: 100 }]);
    const update = united => page.evaluate(async s => (await import('/js/net.js')).net._emit('b.snap', s), { ...snap, united });
    const cards = Array.from({ length: 9 }, (_, i) => ({ ...roster[1], uid: i + 103 }));
    await update({ ...snap.united, count: 0, roster: [{ ...roster[2], uid: 100 }, ...cards] });
    await page.waitForSelector('.united-bench__page');
    assert.equal(await page.$eval('.united-bench__op[data-uid="100"]', b => b.disabled), true);
    await page.click('.united-bench__page:not([disabled])');
    await page.waitForSelector('.united-bench__op[data-uid="111"]');
    await update({ ...snap.united, count: 10 });
    await page.waitForSelector(ready + ':disabled');
    await update(null);
    await page.waitForSelector('.united-bench', { hidden: true, timeout: 5000 });
    await page.evaluate(bandId => {
      const { store } = globalThis.__MOCK__;
      store.patch('match', { private: { ...store.get().match.private, bandId } });
    }, LAST_KNIGHT);
    await update({ ...snap.united, cap: 8, roster: [roster[0], { ...roster[1], hpPct: 0.37 }] });
    await page.waitForSelector('.united-bench__hp', { timeout: 5000 });
    assert.equal(await page.$eval('.united-bench__hp', el => el.style.width), '37%');
    assert.match(await page.$eval(ready, el => el.title), /37%/);
    assert.equal(await page.$eval('.united-bench__count b', n => n.textContent), '1/8');
    assert.equal(await page.$eval('.dpbox b', el => el.textContent), '17');
    // On an empty tile the enemy cannot open a card. On the same tile as an
    // operator it must not block either inspection or a drag back to the bench.
    await tap(7);
    assert.equal(await page.$('.dpanel--enemy'), null);
    await tap(5);
    await page.waitForSelector('.dpanel--chess', { timeout: 5000 });
    await page.click('.dpanel__close');
    await drag(await tile(10, 5), await center('.united-bench'));
    await wait(3);
    assert.deepEqual((await reqs())[2], ['g.unitedRecall', { battleId: field.battleId, uid: 100 }]);
    // A knocked-out opening operator reappears in the same private roster. Its exact HP
    // takes precedence over the visible minimum of the bar, including during cooldown.
    const fallen = { ...roster[2], uid: 100, hp: 1, hpPct: 1 / 900 };
    const returned = '.united-bench__op[data-uid="100"]';
    await update({ ...snap.united, count: 0, cap: 8, roster: [fallen] });
    await page.waitForSelector(returned + ':disabled .united-bench__exact', { timeout: 5000 });
    const info = await page.$eval(returned, el => {
      const badge = el.querySelector('.united-bench__exact');
      const cd = el.querySelector('.united-bench__cd');
      return {
        title: el.title, label: el.getAttribute('aria-label'), badge: badge.textContent, cooldown: cd.textContent,
        above: badge.getBoundingClientRect().bottom <= el.getBoundingClientRect().top + .5,
        width: el.querySelector('.united-bench__hp').getBoundingClientRect().width,
      };
    });
    assert.equal(info.title, info.label);
    assert.match(info.title, /1 HP/);
    assert.doesNotMatch(info.title, /%/);
    assert.deepEqual([info.badge, info.cooldown, info.above], ['1 HP', '23', true]);
    assert.ok(info.width >= 1);
    await update({ ...snap.united, count: 0, cap: 8, roster: [{ ...fallen, cooldown: 0, tiles: roster[1].tiles }] });
    await page.waitForSelector(returned + ':enabled');
    await drag(await center(returned), await tile(11, 5));
    await page.waitForSelector('.fwheel__dia', { timeout: 5000 });
    await drag(a, { x: a.x + a.s, y: a.y });
    await wait(4);
    assert.deepEqual((await reqs())[3], ['g.unitedDeploy', { battleId: field.battleId, uid: 100, row: 11, col: 5, dir: 'RIGHT' }]);
    await page.evaluate(bandId => {
      const { store } = globalThis.__MOCK__;
      store.patch('match', { private: { ...store.get().match.private, bandId } });
    }, UNITED);
    await page.waitForSelector('.dpbox', { hidden: true });
    if (touch) await page.waitForFunction(() => getComputedStyle(document.querySelector('.ff-unit.is-enemy')).pointerEvents !== 'none');
    await tap(7);
    await page.waitForSelector('.dpanel--enemy', { timeout: 5000 });
    assert.deepEqual(errors, []);
    await page.close();
  });
}
