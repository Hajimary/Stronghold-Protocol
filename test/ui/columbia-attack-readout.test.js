import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { columbiaAmmo } from '../../shared/columbiaAmmo.js';
import { createColumbiaGun, fireColumbia } from '../../server/sim/columbia.js';
import { snapFrame } from '../../server/match/fields.js';
import { selectedColumbiaAttack, liveStat } from '../../public/js/ui/detailPanel.js';
import { normalizeSnapshot } from '../../public/js/render/interp.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import { png } from '../helpers/pluginFixtures.js';

test('a helped player sees actual ATK, strongest active shot, fallback and expiry without the shooter’s magazine', () => {
  const field = { fieldId: 'u', battleId: 'unite1' };
  const h = makeBattle({ kind: 'unite', content: 'none', autoFinish: false,
    players: [{ playerId: 'recipient', units: [
      { uid: 1, chessId: 'guard', row: 10, col: 5 },
      { uid: 2, chessId: 'guard', row: 10, col: 8 },
    ], columbia: { engineering: { atk: 1 } } }],
    defs: { chess: { guard: chessRec({ id: 'guard', stats: { cost: 0, atk: 500 } }) } } });
  h.b.start();
  const u = h.unit(1), other = h.unit(2);
  const frame = () => JSON.parse(JSON.stringify(snapFrame(field.fieldId, h.b.snapshot())));
  const get = () => selectedColumbiaAttack(frame(), field, u.id);
  const timer = () => normalizeSnapshot(frame()).powerSeconds?.get(u.id) ?? 0;
  assert.equal(frame().columbiaAttack, undefined);
  const shoot = (owner, layers) => {
    const gun = createColumbiaGun(owner, columbiaAmmo(layers));
    assert.ok(fireColumbia(h.b, owner, { kind: 5, row: 10, col: 5 }, gun));
  };
  shoot('strong', 250);
  const first = frame();
  assert.deepEqual(first.columbiaAttack, [[u.id, 3800, 500, 655, 10]]);
  assert.equal(timer(), 10);
  assert.equal(first.columbia, undefined);
  assert.equal(selectedColumbiaAttack(first, field, other.id), null);
  assert.equal(selectedColumbiaAttack(first, { fieldId: 'other' }, u.id), null);
  assert.equal(selectedColumbiaAttack({ ...first, battleId: 'old' }, field, u.id), null);
  assert.equal(selectedColumbiaAttack({ ...first, units: [[u.id, 0, 0, 0]] }, field, u.id), null);
  assert.equal(liveStat(get(), 'atk', 500).tone, 'up');
  h.run(4);
  shoot('weaker', 100);
  assert.deepEqual(get().columbiaAttack, { percent: 655, seconds: 6 });
  assert.equal(timer(), 6);
  h.run(6);
  assert.equal(get().atk, 1925);
  assert.deepEqual(get().columbiaAttack, { percent: 280, seconds: 4 });
  assert.equal(timer(), 4);
  h.run(4);
  assert.equal(get().columbiaAttack, null);
  assert.equal(timer(), 0);
  assert.equal(get().atk, 525, 'the engineering bonus still applies');
  shoot('again', 250);
  u.hidden = true;
  assert.equal(frame().columbiaAttack, undefined);
  u.hidden = false;
  h.b.retreat(u);
  assert.equal(frame().columbiaAttack, undefined);
  assert.deepEqual(h.b.errors, []);
});

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('the operator card and both battle views track 力量弹 even without optional bond timers',
  { skip: process.env.SP_E2E !== '1' || !existsSync(chrome), timeout: 180000 }, async t => {
    const { startServer } = await import('../../server/index.js');
    const server = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    t.after(() => server.close());
    const puppeteer = (await import('puppeteer-core')).default;
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true,
      args: ['--no-sandbox', '--mute-audio', '--enable-unsafe-swiftshader'] });
    t.after(() => browser.close());
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let gt = 100;
    const inject = values => page.evaluate(async (row, time) => {
      const mock = globalThis.__MOCK__, field = mock.store.get().match.field;
      clearInterval(mock.S().battle?.timer);
      const unit = field.units.find(u => u.side === 'ally' && u.kind === 'op');
      const { net } = await import('/js/net.js');
      net._emit('b.snap', { t: 'b.snap', gt: time, fieldId: field.fieldId, dp: 10, killed: 0, total: 10,
        units: field.units.map(u => [u.id, u.x, u.y, u.maxHp, u.maxHp, 0, 0, 0, 0]),
        columbiaAttack: [[unit.id, ...row]] });
      return unit.id;
    }, values, gt++);
    for (const [width, height] of [[1280, 720], [844, 390]]) {
      await page.setViewport({ width, height });
      await page.goto(`http://127.0.0.1:${server.port}/dev/game-mock.html?phase=COMBAT&render=fallback&shot=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.ff-unit.is-ally');
      await page.click('.ff-unit.is-ally');
      await page.waitForSelector('.dpanel--chess');
      await inject([3800, 500, 655, 10]);
      await page.waitForSelector('.dcolumbia-attack');
      await page.waitForSelector('.ff-unit__power');
      const timer = () => page.$eval('.ff-unit__power', el => [
        el.textContent, el.style.getPropertyValue('--remaining'), getComputedStyle(el).backgroundImage.startsWith('conic-gradient'),
      ]);
      assert.deepEqual(await timer(), ['', '1turn', true]);
      const attack = () => page.$eval('.dpanel .dstat.is-up .dstat__v', el => el.textContent.replace(/\D/g, ''));
      assert.equal(await attack(), '3800');
      assert.match(await page.$eval('.dcolumbia-attack', el => el.textContent), /力量弹 \+655%（受层数影响）.*10\.0/);
      await inject([26325, 1000, 2527.5, 7.5]);
      await page.waitForFunction(() => document.querySelector('.dcolumbia-attack')?.textContent.includes('2527.5%'));
      const clipped = await page.$$eval('.dcolumbia-attack, .dpanel .dstat.is-up .dstat__row',
        rows => rows.filter(row => row.scrollWidth > row.clientWidth + 1).map(row => row.textContent));
      assert.deepEqual(clipped, [], 'the buff and five-digit attack fit the detail panel');
      await inject([1925, 500, 280, 4]);
      await page.waitForFunction(() => document.querySelector('.dcolumbia-attack')?.textContent.includes('4.0'));
      assert.equal(await attack(), '1925');
      await inject([1925, 500, 280, 2.5]);
      await page.waitForFunction(() => document.querySelector('.ff-unit__power')?.style.getPropertyValue('--remaining') === '0.25turn');
      assert.deepEqual(await timer(), ['', '0.25turn', true]);
      await inject([525, 500]);
      await page.waitForFunction(() => !document.querySelector('.dcolumbia-attack, .ff-unit__power'));
      assert.equal(await attack(), '525');
      await inject([3800, 500, 655, 10]);
      await page.waitForSelector('.ff-unit__power');
      await page.evaluate(() => globalThis.__SP_VIEW__.raw.finishBattle());
      await page.waitForSelector('.ff-unit__power', { hidden: true });
    }
    // The source-only checkout may lack the optional shadow used by the engine.
    if (!existsSync(new URL('../../public/assets/ui/battle/sprite_shadow.png', import.meta.url))) {
      await page.setRequestInterception(true);
      page.on('request', req => {
        if (new URL(req.url()).pathname.endsWith('/ui/battle/sprite_shadow.png')) {
          void req.respond({ status: 200, contentType: 'image/png', body: png(4, 4, [0, 0, 0, 0]) }).catch(() => {});
        } else void req.continue().catch(() => {});
      });
    }
    await page.goto(`http://127.0.0.1:${server.port}/dev/game-mock.html?phase=COMBAT&render=engine&shot=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!globalThis.__SP_VIEW__?.raw.debug?.views && !!globalThis.__MOCK__?.store.get().match.field);
    // Each assertion holds a single frame, so there is no following snapshot to interpolate towards.
    await page.evaluate(() => { globalThis.__SP_VIEW__.raw.debug.interp.delay = 0; });
    const id = await inject([3800, 500, 655, 10]);
    const expectBadge = async fraction => {
      await page.waitForFunction(async (id, fraction) => {
        const { ringArc } = await import('/js/render/textures.js');
        const v = globalThis.__SP_VIEW__.raw.debug.views.get(id);
        const badge = v?.powerBadge;
        if (fraction == null) return badge && !badge.root.visible;
        return badge?.root.worldVisible && badge.arc.texture === ringArc(fraction) && badge.arrow.tint === 0x6eccff
          && !badge.root.children.some(child => child.text != null);
      }, {}, id, fraction);
    };
    await expectBadge(1);
    await inject([3800, 500, 655, 2.5]);
    await expectBadge(0.25);
    await inject([525, 500]);
    await expectBadge(null);
    await inject([1925, 500, 280, 4]);
    await expectBadge(0.4);
    await page.evaluate(() => globalThis.__SP_VIEW__.raw.finishBattle());
    await expectBadge(null);
    assert.deepEqual(errors, []);
  });
