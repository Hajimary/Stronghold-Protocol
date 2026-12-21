// SP_E2E=1 CHROME_PATH=... node --test test/ui/training-enemies.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { buildNormalWave, previewOf, setupMatchWaves } from '../../server/match/waves.js';
import { createRng, deriveSeed } from '../../server/sim/rng.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);

test('enemy intel and detail follow the current training wave, including a scouted teammate', { skip: !enabled }, async t => {
  const { startServer } = await import('../../server/index.js');
  const { default: puppeteer } = await import('puppeteer-core');
  // This actual draw contains the same enemy in consecutive waves from two different training pools.
  const version = 'act3autochess@V3_1_1';
  const records = getVersionData(version);
  const { enemies, factions, config, stages } = records;
  const gd = new GameData(records, 'mode_multi_normal');
  const setup = setupMatchWaves(gd, createRng(deriveSeed(772, 'setup')));
  const rng = createRng(deriveSeed(772, 'waves'));
  const preview = round => previewOf(buildNormalWave(gd, rng, setup.factions, round).spawns);
  const first = preview(1), second = preview(2);
  const key = 'enemy_1433_dsbasi';
  assert.deepEqual(enemies[key].acTypes, ['DOT', 'REBORN']);
  // Add a bounty of the very same species to check that a tag never leaks between rows.
  second.push({ ...second[0], enemyKey: key, source: 'bounty', tag: 'bounty', count: 1, faction: null });

  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, assetIndex: false });
  t.after(() => srv.close());
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.setViewport({ width: 1600, height: 900 });
  const origin = 'http://127.0.0.1:' + srv.port;
  await page.setRequestInterception(true);
  page.on('request', req => req.url().startsWith(origin + '/') ? req.continue() : req.abort());
  await page.goto(origin + '/dev/game-mock.html?shot=1&phase=PREP&version=regulation&render=fallback', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.gtop__iconbtn');
  await page.evaluate(async (id, values) => {
    const { data } = await import('/js/data.js');
    data.setContent({ id, values });
  }, version, { config, stages, enemies, factions });
  const showRound = (round, next) => page.evaluate((round, next, types) => {
    globalThis.__MOCK__.mutate(({ pub, priv }) => {
      Object.assign(pub, { round, factions: types });
      priv.nextEnemies = next;
    });
  }, round, next, setup.factions);
  const open = async () => {
    await page.click('.gtop__iconbtn');
    const tab = '.edrawer .tabs__tab:nth-child(2)';
    await page.waitForSelector(tab, { visible: true });
    await page.click(tab);
    await page.waitForSelector('.edrawer .erow');
  };
  const texts = sel => page.$$eval(sel, els => els.map(el => el.textContent.trim()));
  const detail = async (row, expected) => {
    await page.click(row);
    await page.waitForSelector('.dhead--enemy');
    assert.deepEqual(await texts('.dhead--enemy .dhead__name'), ['单核掠食者']);
    assert.deepEqual(await texts('.dhead--enemy .dfaction'), expected);
    await page.click('.dpanel__close');
    await page.waitForSelector('.dhead--enemy', { hidden: true });
  };

  await showRound(1, first);
  await page.click('.enemybtn');
  const figure = `.ff-pen__enemy[data-enemy="${key}"]`;
  await page.waitForSelector(figure, { visible: true });
  await detail(figure, ['特训敌人·持续']);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.gm[data-camera="prep"]');
  await open();
  assert.deepEqual(await texts('.edrawer .fchip'), ['特训敌人·持续']);
  assert.deepEqual(await texts('.erow .etag--faction'), ['持续']);
  await detail('.erow:has(.etag--faction)', ['特训敌人·持续']);

  await showRound(2, second);
  await page.waitForSelector('.erow--bounty');
  assert.deepEqual(await texts('.edrawer .fchip'), ['特训敌人·复苏']);
  assert.deepEqual(await texts('.erow .etag--faction'), ['复苏']);
  assert.deepEqual(await texts('.erow--bounty .etag--faction'), []);
  await detail('.erow:not(.erow--bounty)', ['特训敌人·复苏']);
  await detail('.erow--bounty', []);
  await page.click('.edrawer__close');

  // The mock teammate has one extra enemy per action (2 + 1 twice) and none of our bounties.
  await page.click('.team__row:not(.is-self) .team__btn');
  if (await page.$('.team__ob')) await page.click('.team__ob');
  await page.waitForSelector('.gm__watching');
  await open();
  assert.deepEqual(await texts('.erow__count'), ['×6']);
  assert.deepEqual(await texts('.erow .etag--faction'), ['复苏']);
  assert.deepEqual(errors, []);
});
