import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { GEO } from '../../shared/constants.js';
import { PROJECT_CAPS } from '../../shared/columbiaProjects.js';
import { columbiaAmmo, columbiaHitTiles } from '../../shared/columbiaAmmo.js';
import { aimTile, ammoHotkey, magazine } from '../../public/js/screens/game/columbia.js';
import { png } from '../helpers/pluginFixtures.js';

const initial = columbiaAmmo(351, [{ charId: 'char_249_mlyss' }]);
const magazineView = { ...initial, ammo: initial.capacity };
const field = { fieldId: 'u', battleId: 'shared.11.3', kind: 'unite', rect: GEO.UNITE_RECT,
  live: true, columbia: magazineView, units: [] };
const snap = { t: 'b.snap', battleId: field.battleId, fieldId: 'u', gt: 0, units: [], columbia: magazineView };

test('Columbia ignores non-live and stale magazines, moves a shot to the stage tile under the pointer', () => {
  assert.equal(magazine(field, snap), magazineView);
  const opening = columbiaAmmo(0);
  const zero = magazine(field, { ...snap, columbia: { ...opening, ammo: opening.capacity } });
  assert.deepEqual([zero.ammo, zero.capacity, zero.free], [1, 1, 0]);
  assert.equal(magazine(field, { ...snap, columbia: null }), null);
  for (const diff of [{ fieldId: 'n:p1' }, { battleId: 'old' }, { prep: true }, { local: true }, { live: false }]) {
    assert.equal(magazine({ ...field, ...diff }, snap), null);
  }
  const view = { tileScreen: (r, c) => ({ poly: [[c, r], [c + 1, r], [c + 1, r + 1], [c, r + 1]] }) };
  assert.equal(aimTile(GEO.NORMAL_RECT, view, 14.2, 11.2), null);
  assert.deepEqual(aimTile(field.rect, view, 14.2, 11.2), [11, 14]);
  assert.deepEqual(columbiaHitTiles(field.rect, 9, 20), [[9, 19], [9, 20], [10, 19], [10, 20]]);
});

test('Columbia numbers are keyboard shortcuts only outside text, modifiers and repeats', () => {
  assert.equal(ammoHotkey({ key: '2' }), 2);
  assert.equal(ammoHotkey({ code: 'Numpad3' }), 3);
  assert.equal(ammoHotkey({ key: '5' }), 5);
  assert.equal(ammoHotkey({ code: 'Digit5' }), 5);
  assert.equal(ammoHotkey({ code: 'Numpad5' }), 5);
  for (const diff of [{ target: { tagName: 'input' } }, { target: { isContentEditable: true } },
    { repeat: true }, { defaultPrevented: true }, { ctrlKey: true }, { isComposing: true }, { key: '6' }]) {
    assert.equal(ammoHotkey({ key: '5', ...diff }), 0);
  }
});

const chrome = process.env.CHROME_PATH;
const enabled = process.env.SP_E2E === '1' && chrome && existsSync(chrome);
test('Columbia teammate upgrades, cancellation, 3×3 preview and confirmed impact for all five rounds on touch and desktop',
  { skip: !enabled && 'Set SP_E2E=1 and CHROME_PATH', timeout: 240000 }, async t => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    const server = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, clientBuild: false,
      userFile: ':memory:', announcementsFile: null, assetIndex: false });
    t.after(() => server.close());
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true,
      args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
    t.after(() => browser.close());
    for (const kind of ['fallback', 'engine']) {
      const page = await browser.newPage();
      const errors = [];
      page.setDefaultTimeout(20000);
      page.on('pageerror', e => errors.push(e.message));
      if (kind === 'engine' && !existsSync(new URL('../../public/assets/ui/battle/sprite_shadow.png', import.meta.url))) {
        await page.setRequestInterception(true);
        page.on('request', req => {
          const reply = req.url().endsWith('/ui/battle/sprite_shadow.png')
            ? req.respond({ contentType: 'image/png', body: png(4, 4, [0, 0, 0, 0]) }) : req.continue();
          void reply.catch(() => {});
        });
      }
      const touch = kind === 'fallback';
      await page.setViewport(touch ? { width: 844, height: 390, hasTouch: true } : { width: 1440, height: 810 });
      await page.goto(`http://127.0.0.1:${server.port}/dev/game-mock.html?shot=1&phase=PREP&render=${kind}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(k => globalThis.__SP_VIEW__?.kind === k, {}, kind);
      await page.evaluate(caps => globalThis.__MOCK__.mutate(s => {
        s.priv.columbia = { active: true, layers: 200, points: 6, spent: 1, bonus: { nasti: 2 },
          allocations: { ai_2: { atk: 1 } }, levels: { ai_2: { atk: 1, hp: 10 } }, effective: { ai_2: { atk: 1.2, hp: 10 } }, caps };
      }), PROJECT_CAPS);
      const requests = () => page.evaluate(() => globalThis.__MOCK__.S().requests.filter(([k]) => k.startsWith('g.columbia')));
      await page.click('.co-open');
      await page.waitForSelector('.co-panel');
      await page.evaluate(() => Promise.all(document.querySelector('.co-panel').getAnimations().map(a => a.finished)));
      assert.equal(await page.$eval('.co-status .num', el => el.textContent), '5');
      assert.match(await page.$eval('.co-bonus', el => el.textContent), /娜斯提 \+2/);
      await page.click('.co-players button:nth-child(2)');
      const add = id => '.co-project[data-project="' + id + '"] button:last-child';
      assert.equal(await page.$eval(add('hp'), el => el.disabled), true);
      assert.match(await page.$eval('.co-project[data-project=atk]', el => el.textContent), /\+6%/);
      assert.ok(await page.$eval('.co-panel .modal__body', el => el.scrollWidth <= el.clientWidth));
      await page.click(add('atk'));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => globalThis.__MOCK__.S().requests.some(([k]) => k === 'g.columbiaEngineer'));
      assert.deepEqual(await requests(), [['g.columbiaEngineer', { playerId: 'ai_2', project: 'atk', delta: 1 }]]);
      await page.evaluate(() => globalThis.__MOCK__.mutate(s => {
        Object.assign(s.priv.columbia, { active: false, spent: 0, allocations: {}, levels: { p1: { hp: 1 } }, effective: { p1: { hp: 1 } } });
      }));
      await page.click('.co-open');
      await page.waitForSelector('.co-panel');
      assert.equal(await page.$('.co-step'), null);
      assert.match(await page.$eval('.co-project[data-project=hp]', el => el.textContent), /\+10%/);
      await page.keyboard.press('Escape');
      if (touch) await page.setViewport({ width: 568, height: 320, hasTouch: true });
      await page.evaluate(async ({ field, snap }) => {
        const { net } = await import('/js/net.js');
        const { store } = globalThis.__MOCK__;
        const pub = store.get().match.public;
        const fields = [{ fieldId: field.fieldId, kind: 'unite', players: ['ai_2', 'p3'], live: true }];
        store.patch('match', { public: { ...pub, phase: 'UNITE', fields }, field });
        net._emit('b.snap', snap);
      }, { field, snap });
      await page.waitForSelector('.co-ammo');
      assert.equal(await page.$eval('.co-magazine .num', el => el.textContent), '5/5');
      assert.equal(await page.$eval('.co-magazine small', el => el.textContent), '含免费 1');
      const rounds = await page.$$eval('.co-ammo > button', buttons => buttons.map(button => {
        const { left, right, top, bottom } = button.getBoundingClientRect();
        return {
          name: button.querySelector('span').textContent, title: button.title,
          color: parseInt(button.style.getPropertyValue('--round').slice(1), 16),
          visible: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight && button.scrollWidth <= button.clientWidth,
        };
      }));
      assert.deepEqual(rounds.map(r => r.name), ['回血弹', '重力弹', '削弱弹', '支援弹', '力量弹']);
      assert.ok(rounds.every(r => r.visible));
      assert.equal(new Set(rounds.map(r => r.color)).size, 5);
      assert.match(rounds[3].title, /247700/);
      assert.equal(rounds[4].title, '攻击力 +907.5%（受层数影响） · 351 层 · 持续 10 秒');
      assert.deepEqual(await page.$$eval('.co-round small', els => els.map(e => e.textContent)), ['247700', '+907.5%']);
      await page.waitForSelector('.mpop', { hidden: true });
      await page.evaluate(() => {
        const v = globalThis.__SP_VIEW__;
        const highlight = v.highlightTiles.bind(v);
        globalThis.__COs = [];
        v.highlightTiles = (cells, style) => {
          if (style?.group?.startsWith('columbia')) globalThis.__COs.push([style.group, cells, style.color]);
          return highlight(cells, style);
        };
      });
      await page.keyboard.press('1');
      await page.waitForSelector('.co-aim');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.co-aim', { hidden: true });
      await page.waitForFunction(() => !!globalThis.__SP_VIEW__.tileScreen(11, 12));
      const flashes = () => page.evaluate(() => globalThis.__COs.filter(([group]) => group.startsWith('columbiaHit')).map(([, cells]) => cells));
      const tiles = columbiaHitTiles(field.rect, 11, 12);
      assert.equal(tiles.length, 9);
      assert.equal(tiles.filter(([r, c]) => r === 11 && c === 12).length, 1);
      for (const [index, round] of rounds.entries()) {
        const type = index + 1;
        await page.evaluate(() => { globalThis.__COs.length = 0; });
        if (touch) await page.tap(`.co-ammo > button[aria-keyshortcuts="${type}"]`);
        else await page.keyboard.press(String(type));
        await page.waitForSelector('.co-aim');
        assert.ok((await page.$eval('.co-aim-hint', el => el.textContent)).includes(round.title));
        assert.equal(await page.$eval('.co-aim-hint small', el => el.textContent), '影响瞄准地块及周围 8 格');
        const { x, y } = await page.evaluate(() => globalThis.__SP_VIEW__.tileScreen(11, 12));
        if (touch) {
          // A hold triggers the game's own synthetic contextmenu. It must leave a preview,
          // not fire, discard the selection, or swallow the next tap on the Fire button.
          await page.touchscreen.touchStart(x, y);
          await new Promise(resolve => setTimeout(resolve, 600));
          await page.touchscreen.touchEnd();
          await page.waitForSelector('.co-fire');
        } else await page.mouse.move(x, y);
        await page.waitForFunction(() => globalThis.__COs.some(([group, cells]) => group === 'columbiaAim' && cells.length === 9));
        assert.deepEqual(await page.evaluate(() => globalThis.__COs.filter(([, cells]) => cells.length).at(-1)),
          ['columbiaAim', tiles, round.color]);
        if (touch) await page.waitForFunction(() => document.querySelectorAll('.ff-tile.is-range').length === 9);
        assert.equal((await requests()).length, index + 1);
        if (touch) await page.tap('.co-fire');
        else await page.mouse.click(x, y);
        await page.waitForSelector('.co-aim', { hidden: true });
        await page.waitForFunction(n => globalThis.__MOCK__.S().requests.filter(([k]) => k === 'g.columbiaFire').length === n, {}, index + 1);
        assert.deepEqual((await requests()).at(-1), ['g.columbiaFire', { battleId: field.battleId, type, row: 11, col: 12 }]);
        assert.deepEqual(await flashes(), []);
        await page.evaluate(async ({ snap, type, remaining, gt }) => {
          const { net } = await import('/js/net.js');
          net._emit('b.snap', { ...snap, gt, columbia: remaining ? { ...snap.columbia, ammo: remaining, free: 0 } : null });
          net._emit('b.ev', { fieldId: 'u', ev: [['fx', 'columbia', 12, 11, { kind: type, playerId: 'ai_2' }]] });
        }, { snap, type, remaining: magazineView.ammo - index - 1, gt: index + 1 });
        await page.waitForFunction(() => globalThis.__COs.filter(([group]) => group.startsWith('columbiaHit')).length >= 4);
        assert.equal(await page.$('.co-magazine small'), null);
        assert.deepEqual(await flashes(), [tiles, [], tiles, []]);
        assert.equal(await page.evaluate(() => globalThis.__COs.find(([group]) => group.startsWith('columbiaHit'))[2]), round.color);
      }
      await page.waitForSelector('.co-ammo', { hidden: true });
      assert.deepEqual(errors, []);
      await page.close();
    }
  });
