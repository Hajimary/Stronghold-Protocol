// SP_E2E=1 CHROME_PATH=... node --test test/ui/bounty-pick.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);

test('an edited public bounty needs two fresh taps and sends the new card ID', { skip: !enabled }, async t => {
  const { startServer } = await import('../../server/index.js');
  const { default: puppeteer } = await import('puppeteer-core');
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, clientBuild: false,
    userFile: ':memory:', announcementsFile: null, assetIndex: false });
  t.after(() => srv.close());
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const origin = 'http://127.0.0.1:' + srv.port;
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (!req.url().startsWith(origin + '/')) return req.abort();
    if (req.isNavigationRequest()) return req.respond({ contentType: 'text/html', body: '<!doctype html><body></body>' });
    return req.continue();
  });
  await page.goto(origin);
  const state = await page.evaluateHandle(async () => {
    const { h, render } = await import('/vendor/preact.module.js');
    const { ChoiceOverlay } = await import('/js/ui/choiceOverlay.js');
    const { normalizeSp } = await import('/js/ui/gameLogic/draft.js');
    const { actions } = await import('/js/ui/gameActions.js');
    const { net } = await import('/js/net.js');
    const requests = [];
    net.request = async (type, payload) => { requests.push([type, payload]); };
    const show = id => {
      const sp = normalizeSp({ family: 'bounty', turn: 'p1', untimed: true,
        cards: [{ kind: 'bounty', id, name: id, enemyKey: 'enemy_' + id, coin: 2 }] });
      render(h(ChoiceOverlay, { pub: { round: 3 }, sp, myId: 'p1', solo: false,
        onPick: idx => actions.choice(idx, undefined, sp.cards[idx].id) }), document.body);
    };
    show('original');
    return { requests, show, actions };
  });
  const pending = () => page.$eval('.spcard', el => [el.getAttribute('aria-pressed'), !!document.querySelector('.spov__confirm')]);
  await page.click('.spcard');
  assert.deepEqual(await pending(), ['true', true]);
  await page.evaluate(s => s.show('replacement'), state);
  assert.equal(await page.$eval('.spcard__name', el => el.textContent), 'replacement');
  assert.deepEqual(await pending(), ['false', false]);
  await page.click('.spcard');
  assert.deepEqual(await pending(), ['true', true]);
  assert.deepEqual(await page.evaluate(s => s.requests, state), []);
  await page.click('.spcard');
  await page.evaluate(s => s.actions.choice(1, 'personal'), state);
  assert.deepEqual(await page.evaluate(s => s.requests, state), [
    ['g.choice', { idx: 0, cardId: 'replacement' }],
    ['g.choice', { idx: 1, choiceId: 'personal' }],
  ]);
});
