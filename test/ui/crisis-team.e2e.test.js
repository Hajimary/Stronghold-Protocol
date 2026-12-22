// SP_E2E=1 CHROME_PATH=… node --test test/ui/crisis-team.e2e.test.js
// Exercise the real WebSocket and audio worklet with Chrome's synthetic microphone. No audio files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { seedReleaseRead } from '../helpers/releaseNotes.js';

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.SP_E2E === '1' && existsSync(chrome);
const version = 'act3autochess@V3_1_1';

test('危机降临 · team voice and submitted ballots reach guards only', { skip: !enabled, timeout: 360_000 }, async () => {
  const { startServer } = await import('../../server/index.js');
  const puppeteer = (await import('puppeteer-core')).default;
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, seedFn: () => 12345,
    versions: { default: version }, matchHost: { watchdogMs: 90_000, matchOptions: { botRehearsal: 0, timerScale: 4 } } });
  let browser;
  const errors = [];
  try {
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: [
      '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    ] });
    const join = async (name, width) => {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      page.setDefaultTimeout(85_000);
      page.on('pageerror', e => errors.push(e.message));
      await page.setViewport({ width, height: Math.floor(width * 9 / 16), hasTouch: name === 'GuardB' });
      await seedReleaseRead(page);
      await page.evaluateOnNewDocument(n => {
        localStorage.setItem('sp.name', n);
        sessionStorage.setItem('sp.entered', '1');
        if (n === 'GuardA') localStorage.setItem('sp.pref.settings', JSON.stringify({ keys: { pushToTalk: 'KeyT' } }));
        const media = navigator.mediaDevices;
        const get = media.getUserMedia.bind(media);
        const state = globalThis.checkVoice = { requests: 0, heard: 0, received: 0, worklets: 0 };
        media.getUserMedia = async opts => {
          state.requests++;
          const stream = await get(opts);
          state.track = stream.getAudioTracks()[0];
          return stream;
        };
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
          if (this.buffer?.sampleRate === 12000 && this.buffer.length === 600) state.heard++;
          return start.apply(this, args);
        };
        const add = AudioWorklet.prototype.addModule;
        AudioWorklet.prototype.addModule = async function (...args) {
          const result = await add.apply(this, args);
          if (String(args[0]).includes('voice/capture.js')) state.worklets++;
          return result;
        };
      }, name);
      await page.goto(srv.url + '/?render=fallback', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => globalThis.__SP__?.store.get().connection.status === 'online');
      await page.evaluate(() => globalThis.__SP__.net.on('voice.frame', () => { globalThis.checkVoice.received++; }));
      return page;
    };
    const req = (p, t, fields) => p.evaluate((t, fields) => globalThis.__SP__.net.request(t, fields), t, fields);
    const click = async (p, selector) => (await p.waitForSelector(selector, { visible: true, timeout: 12_000 })).click();
    const commander = await join('Commander', 1280);
    await req(commander, 'room.create', { mode: 'coop', version, difficulty: 'CRISIS' });
    await commander.waitForSelector('.rseat.is-enemy.is-me');
    const code = await commander.evaluate(() => globalThis.__SP__.store.get().room.code);
    const a = await join('GuardA', 1440);
    const b = await join('GuardB', 760);
    for (const p of [a, b]) await req(p, 'room.join', { code });
    for (const p of [a, b, commander]) await click(p, '.rs-go:enabled');
    for (const p of [a, b]) {
      await p.waitForSelector('.team-voice[data-active="true"]');
      await p.waitForSelector('.cr-ballots');
      assert.equal(await p.evaluate(() => globalThis.checkVoice.requests), 0);
    }
    assert.equal(await commander.$('.team-voice,.cr-ballots'), null);
    await a.bringToFront();
    await click(a, '.cr-card:first-child .cr-pick:enabled');
    assert.equal(await b.$('.cr-ballot[data-voted="true"]'), null);
    await click(a, '.cr-turn .cr-go:enabled');
    const pick = await b.waitForSelector('.cr-pick[data-votes="1"] .cr-vote-count');
    assert.ok(await pick.evaluate(el => !!el.textContent));
    const ballot = await b.$eval('.cr-ballot[data-voted="true"]', el => el.textContent);
    assert.match(ballot, /GuardA/);
    assert.equal(await commander.$('.cr-ballots,.cr-vote-count'), null);
    assert.equal(await commander.evaluate(() => globalThis.__SP__.store.get().match.private?.crisisBallot), undefined);
    await a.keyboard.press('v');
    assert.equal(await a.evaluate(() => globalThis.checkVoice.requests), 0);
    await a.keyboard.down('t');
    await a.waitForSelector('.team-voice[data-mic="on"]', { timeout: 12_000 });
    await b.waitForFunction(() => globalThis.checkVoice.heard >= 3, { timeout: 12_000 });
    await b.waitForSelector('.tv-speakers');
    assert.equal(await a.evaluate(() => globalThis.checkVoice.worklets), 1);
    assert.equal(await a.evaluate(() => globalThis.checkVoice.received), 0);
    await a.keyboard.up('t');
    await a.waitForFunction(() => globalThis.checkVoice.track.readyState === 'ended');
    await b.waitForSelector('.tv-speakers', { hidden: true, timeout: 6000 });
    await b.bringToFront();
    const button = await b.$('.tv-talk');
    const rect = await button.boundingBox();
    await b.touchscreen.touchStart(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await b.waitForSelector('.team-voice[data-mic="on"]', { timeout: 12_000 });
    await a.waitForFunction(() => globalThis.checkVoice.heard >= 2, { timeout: 12_000 });
    await b.touchscreen.touchMove(5, 5);
    await b.touchscreen.touchEnd();
    await b.waitForFunction(() => globalThis.checkVoice.track.readyState === 'ended', { timeout: 6000 });
    assert.equal(await commander.evaluate(() => globalThis.checkVoice.received), 0);
    await click(b, '.tv-menu');
    await click(b, '.tv-toggle');
    await b.waitForSelector('.team-voice[data-active="false"] .tv-talk:disabled');
    await click(b, '.tv-toggle');
    await b.waitForSelector('.team-voice[data-active="true"] .tv-talk:enabled');
    assert.equal(await b.evaluate(() => globalThis.checkVoice.requests), 1);
    await click(b, '.tv-menu');
    await click(b, '.cr-pick[data-votes="1"]');
    await click(b, '.cr-turn .cr-go:enabled');
    await a.waitForSelector('.cr-turn[data-turn="2"]');
    assert.equal(await a.$('.cr-ballots,.cr-vote-count'), null);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await srv.close();
  }
});
