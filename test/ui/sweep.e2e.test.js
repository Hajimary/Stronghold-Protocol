// S.W.E.E.P. with cold data, delayed version responses, tab/reopen loops and a different-version room.
// SP_E2E=1 node --test test/ui/sweep.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client, hasChrome, startRealServer, problemsOf, sleep } from '../e2e/client.mjs';
import { getVersionData } from '../../server/data.js';
import { VERSIONS, versionSlug } from '../../shared/versions.js';

const enabled = process.env.SP_E2E === '1' && hasChrome();
const shots = process.env.SP_FIX53_SHOTS;
const req = (c, type, body = {}) => c.page.evaluate((type, body) =>
  globalThis.__SP__.net.request(type, body).then(() => null), type, body);
const expected = (version) => {
  // Include the verified third-period overlays in the server's expected counts.
  const read = name => getVersionData(version.id)[name];
  return { bonds: Object.values(read('bonds')).filter((b) => b.bondId).length,
    bands: Object.values(read('bands')).filter((b) => b.bandId).length,
    enemies: Object.values(read('bosses')).filter((b) => b.bossId && !b.hidden).length
      + Object.values(read('factions').types).filter((f) => f.type).length };
};
const shot = async (c, name) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await c.page.screenshot({ path: path.join(shots, `${name}.png`) });
};
async function close(c) {
  await c.page.keyboard.press('Escape');
  await c.page.waitForSelector('.sw-tabs', { hidden: true });
}
async function report(c, version, capture = false) {
  const counts = expected(version);
  for (const [tab, label] of [['bands', '策略'], ['enemies', '敌方'], ['bonds', '盟约']]) {
    await c.click('.sw-tab', label);
    await c.page.waitForFunction((tab, count) => document.querySelector('.sw-body')?.dataset.tab === tab
      && document.querySelectorAll('.sw-tile').length === count && document.querySelector('.sw-left .sw-hero__name'),
    { timeout: 30000 }, tab, counts[tab]);
    const rows = await c.page.$$eval('.sw-sec', (els) => els.map((e) => ({
      expected: Number(e.querySelector('.sw-sec__name small').textContent), actual: e.querySelectorAll('.sw-tile').length,
    })));
    assert.ok(rows.every((r) => r.expected === r.actual && r.actual > 0), JSON.stringify(rows));
    // Check the last tile too: a total alone can miss a collapsed/clipped grid or a missing second section.
    const tiles = await c.page.$$('.sw-tile');
    for (const tile of [tiles[0], tiles.at(-1)]) {
      await tile.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await tile.click();
      const visible = await tile.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 16 && r.height > 16 && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      assert.ok(visible, `${version.id} ${tab}: tile is visible and hit-testable`);
      assert.ok(await c.page.$eval('.sw-hero__name', (e) => e.textContent.trim()), `${version.id} ${tab}: detail`);
    }
    if (capture) {
      await c.page.$eval('.sw-right', (e) => { e.scrollTop = 0; });
      await shot(c, `sweep-${versionSlug(version)}-${tab}`);
    }
  }
}

for (const lobbyVersion of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) test(lobbyVersion + ' Columbia report shows the current roster and both promotion levels', {
  skip: !enabled, timeout: 120000,
}, async t => {
  const { startServer } = await import('../../server/index.js');
  const srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, workers: 0, clientBuild: false,
    userFile: ':memory:', announcementsFile: null, assetIndex: false });
  t.after(() => srv.close());
  const P = (await import('puppeteer-core')).default;
  const c = new Client(P, 'http://127.0.0.1:' + srv.port, 'columbia-report', { lobbyVersion });
  t.after(() => c.close());
  await c.open();
  await c.enter('报告验收');
  await c.click('.lobby-sweep');
  await c.click('.sw-tile', '哥伦比亚');
  await c.page.waitForSelector('.sw-co-members details', { visible: true });
  assert.equal(await c.page.evaluate(() => globalThis.__SP_CONTENT__.state().version), lobbyVersion);
  const groups = await c.page.$$eval('.sw-co-members', sections =>
    sections.map(g => Array.from(g.querySelectorAll('summary'), e => e.textContent.trim())));
  assert.deepEqual(groups.map(g => g.length), [13, 5]);
  assert.ok(groups[0].some(label => label.includes('黑')));
  assert.ok(!groups[1].some(label => label.includes('黑')));
  for (const name of ['异客', '缄默德克萨斯', '涤火杰西卡', '霜叶', '云迹', '霍尔海雅', '蛇屠箱', '锡人']) {
    assert.ok(!groups.flat().some(label => label.includes(name)), name);
  }
  for (const [name, phrase] of [
    ['杰克', '普通攻击'], ['黑', '武器工程'], ['麦哲伦', '重力弹'], ['溯光星源', '每消耗3资金'], ['塞雷娅', '削弱弹'],
  ]) {
    const row = await c.page.evaluateHandle(name => {
      const entry = Array.from(document.querySelectorAll('.sw-co-members summary')).find(e => e.textContent.includes(name));
      entry.scrollIntoView({ block: 'center' });
      return entry;
    }, name);
    await row.click();
    assert.ok(await row.evaluate((e, text, count) => e.parentElement.open
      && [...e.parentElement.querySelectorAll('p')].filter(p => p.textContent.includes(text)).length === count, phrase, name === '黑' ? 1 : 2));
    if (name === '黑') assert.match(await row.evaluate(e => e.parentElement.textContent), /每满5层.*伤害\+2%/);
    if (name === '溯光星源' || name === '塞雷娅') {
      const [normal, elite] = await row.evaluate(e => [...e.parentElement.querySelectorAll('p')].map(p => p.textContent));
      if (name === '溯光星源') {
        assert.match(normal, /每消耗3资金，使已激活的【哥伦比亚】层数\+2（每回合至多叠加18层）/);
        assert.match(elite, /每消耗3资金，使已激活的【哥伦比亚】层数\+4（每回合至多叠加36层）/);
      } else {
        assert.doesNotMatch(normal, /触发两次|攻速\+20/);
        assert.match(elite, /触发两次.*共用.*上限/);
        assert.match(elite, /攻速\+20.*10秒.*三技能持续到技能结束/);
        assert.match(elite, /降低50%.*延长2秒/);
      }
    }
  }
  await c.click('.sw-tab', '装备报告');
  for (const name of ['简易通讯机', '寻呼模块', '人事部记录', '信标']) {
    const tile = await c.page.waitForSelector(`.sw-tile--item[aria-label="${name}"]`);
    await tile.click();
    await c.page.waitForFunction(label => document.querySelector('.sw-left .sw-hero__name')?.textContent.includes(label), {}, name);
    const text = await c.page.$eval('.sw-left .sw-text', el => el.textContent);
    if (name === '信标') assert.doesNotMatch(text, /哥伦比亚/);
    else assert.match(text, /哥伦比亚.*第一盟约.*同构转职/);
    if (name === '简易通讯机') assert.equal(text.match(/同构转职/g)?.length, 2);
  }
});

test('S.W.E.E.P.: pending version never presents the previous report; 64 opens with throttling and room round trips', {
  skip: !enabled, timeout: 6 * 60 * 1000,
}, async (t) => {
  const srv = await startRealServer({ env: { SP_VERSIONS: 'all' } });
  const P = (await import('puppeteer-core')).default;
  const c = new Client(P, srv.base, 'sweep');
  const host = new Client(P, srv.base, 'sweep-host');
  let held = null, holdVersion = null;
  const network = [];
  const warnings = [];
  try {
    await c.open();
    c.page.on('console', (m) => { if (m.type() === 'warn' || m.type() === 'warning') warnings.push(m.text()); });
    const cdp = await c.page.createCDPSession();
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 120, downloadThroughput: 1024 * 1024, uploadThroughput: 512 * 1024,
    });
    c.page.on('response', (r) => { if (/\/data\/|\/cs\//.test(r.url())) network.push({ url: r.url(), status: r.status() }); });
    await c.page.setRequestInterception(true);
    c.page.on('request', (r) => {
      // Hold one real response until the report opens: deterministic slow-link timing, with real server bytes.
      if (holdVersion && r.url().includes(`/data/${holdVersion.dir}bands.json`)) held = r;
      else void r.continue();
    });
    await c.enter('报告验收');
    await host.open(); await host.enter('同盟验收');
    for (const [index, version] of VERSIONS.entries()) {
      if (index) {
        holdVersion = version;
        await c.click('[data-testid="version-switch"]');
        await c.click(`.verpick__pick[data-version="${version.id}"]`);
      }
      await c.click('.lobby-sweep');
      if (index) {
        for (let n = 0; !held && n < 100; n++) await sleep(50);
        assert.ok(held, 'the version data request is still pending');
        await c.click('.sw-tab', '策略');
        await sleep(200);
        await shot(c, `pending-${versionSlug(version)}`);
        const pending = await c.page.evaluate(() => ({
          loading: !!document.querySelector('.sw-loading'), tiles: document.querySelectorAll('.sw-tile').length,
        }));
        assert.deepEqual(pending, { loading: true, tiles: 0 }, 'never show the previous version while this one is loading');
        holdVersion = null;
        if (index === VERSIONS.length - 1) {
          // A delivered but corrupt version file must expose retry, never a blank/previous report.
          await held.respond({ status: 200, contentType: 'application/json', body: '{}' }); held = null;
          await c.page.waitForSelector('.sw-loading[role="alert"]', { visible: true });
          assert.equal(await c.page.$$eval('.sw-tile', (els) => els.length), 0);
          await shot(c, 'sweep-version-failed');
          await c.click('.sw-loading button', '重试');
        } else { await held.continue(); held = null; }
      }
      await report(c, version, true); await close(c);
      // A room of a different version temporarily replaces this lobby's set, then restores it on leaving.
      const other = VERSIONS[(index + VERSIONS.length - 1) % VERSIONS.length];
      await req(host, 'room.create', { mode: 'coop', version: other.id });
      const code = (await host.st()).room.code;
      await req(c, 'room.join', { code });
      await c.page.waitForFunction((id) => {
        const s = globalThis.__SP_CONTENT__.state();
        return id === 'act2autochess' ? s.status === 'idle' : s.status === 'ready' && s.version === id;
      }, { timeout: 30000 }, other.id);
      await c.click('.rs-exit');
      await c.page.waitForSelector('.lobby-sweep', { visible: true });
      await req(host, 'room.leave');
      await host.page.evaluate(() => globalThis.__SP__.store.set({ room: null }));
      for (let i = 1; i < 16; i++) {
        await c.click('.lobby-sweep');
        await report(c, version); await close(c);
      }
      t.diagnostic(`${version.id}: 16 opens, 48 tab checks, cross-version room returned; no missing tiles`);
    }
    assert.deepEqual(problemsOf([c, host]), []);
  } catch (e) {
    await shot(c, 'sweep-failure').catch(() => {});
    throw e;
  } finally {
    holdVersion = null;
    if (held) await held.continue().catch(() => {});
    if (shots) writeFileSync(path.join(shots, 'sweep-network.json'), JSON.stringify({ network, warnings, problems: problemsOf([c, host]) }, null, 2) + '\n');
    await c.close(); await host.close(); await srv.stop();
  }
});

// DOM presence and hit testing alone accept opacity:0. Check the whole ancestor chain as well.
async function assertPainted(c, selector) {
  const bad = await c.page.$$eval(selector, (els) => {
    if (!els.length) return ['missing elements'];
    return els.flatMap((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return [`${el.className}: empty box`];
      for (let e = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (Number(s.opacity) < .99 || s.visibility !== 'visible' || s.display === 'none') {
          return [`${el.className}: ${e.className} opacity=${s.opacity} visibility=${s.visibility}`];
        }
      }
      return [];
    });
  });
  assert.deepEqual(bad, [], `${selector} stays painted without advancing the animation clock`);
}

test('S.W.E.E.P.: paused entry animations keep the report, selections and codex visible', {
  skip: !enabled, timeout: 120000,
}, async (t) => {
  const srv = await startRealServer();
  const P = (await import('puppeteer-core')).default;
  const c = new Client(P, srv.base, 'sweep-paused');
  try {
    await c.open(); await c.enter('暂停动画验收');
    // Finish the lobby's unrelated entry before freezing newly opened report/codex animations.
    await c.page.waitForFunction(() => !document.getAnimations().some((a) =>
      a.effect.getTiming().iterations !== Infinity && a.playState === 'running'));
    const cdp = await c.page.createCDPSession();
    await cdp.send('Animation.enable');
    for (const mode of ['cdp', 'web-animations', 'disabled', 'reduced-motion']) {
      await t.test(mode, async () => {
        let style;
        const freeze = async () => {
          if (mode !== 'web-animations') return;
          await c.page.evaluate(() => {
            for (const a of document.getAnimations()) {
              const modal = a.effect.target?.closest('.modal');
              if (modal?.querySelector('.sw, .sw-codex')) { a.pause(); a.currentTime = 0; }
            }
          });
        };
        try {
          if (mode === 'cdp') await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
          if (mode === 'disabled') style = await c.page.addStyleTag({ content: '* { animation: none !important; transition: none !important; }' });
          if (mode === 'reduced-motion') await c.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
          await c.click('.lobby-sweep');
          // rc8 (§37.395 / §37.413): the lobby under the full-screen report is not drawn (its GPU tiles), the report itself is
          const covered = await c.page.evaluate(() => {
            const hub = document.querySelector('.lobby-hub');
            const kids = [...hub.children].filter((el) => !el.classList.contains('modal'));
            return { marked: kids.every((el) => el.hasAttribute('data-covered')), hidden: kids.every((el) => getComputedStyle(el).visibility === 'hidden'),
              bg: getComputedStyle(document.querySelector('.app-bg')).visibility, report: getComputedStyle(document.querySelector('.sw')).visibility };
          });
          assert.deepEqual(covered, { marked: true, hidden: true, bg: 'hidden', report: 'visible' });
          for (const [tab, label] of [['bands', '策略'], ['bonds', '盟约'], ['enemies', '敌方']]) {
            await c.click('.sw-tab', label);
            await c.page.waitForFunction((tab) => document.querySelector('.sw-body')?.dataset.tab === tab
              && !!document.querySelector('.sw-detail'), {}, tab);
            await freeze();
            await shot(c, `animation-${mode}-${tab}`);
            await assertPainted(c, '.sw-top, .sw-hero__name, .sw-text, .sw-sec__head, .sw-tile');
            const tiles = await c.page.$$('.sw-tile');
            for (const tile of [tiles.at(-1), tiles[0]]) {
              const title = await tile.evaluate((el) => el.title);
              await tile.evaluate((el) => el.scrollIntoView({ block: 'center' }));
              await tile.click();
              await c.page.waitForFunction((title) => document.querySelector('.sw-hero__name')?.textContent === title, {}, title);
              await freeze();
              await assertPainted(c, '.sw-hero__name, .sw-text, .sw-tile.is-on');
              assert.ok(await tile.evaluate((el) => {
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
              }), 'selected tile remains hit-testable');
            }
            // Publish ready-data notifications while the entry clock is frozen. Use a locale with no
            // overlays (Chinese fallback), so this checks rerenders without introducing network timing.
            const retained = await c.page.evaluate(async () => {
              const box = document.querySelector('.sw'), detail = document.querySelector('.sw-detail');
              const animations = box.getAnimations({ subtree: true });
              const { data } = await import('/js/data.js');
              await data.setLocale(data.locale() === 'zh' ? 'en' : 'zh', []);
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              const now = box.getAnimations({ subtree: true });
              // (a transition that ran out meanwhile is not dropped: under reduced motion the tab's 1 ms colour fades
              // finish within the two frames; a remount cancels — playState 'idle' — and still fails)
              return box === document.querySelector('.sw') && detail === document.querySelector('.sw-detail')
                && animations.every((a) => now.includes(a) || a.playState === 'finished');
            });
            assert.ok(retained, 'data updates retain the report, detail and running animations');
            await freeze();
            await assertPainted(c, '.sw-hero__name, .sw-tile');
          }
          await c.page.$eval('.sw-allcodex', (el) => el.scrollIntoView({ block: 'center' }));
          await c.click('.sw-allcodex');
          await c.page.waitForSelector('.sw-cd__name');
          await freeze();
          await shot(c, `animation-${mode}-codex`);
          await assertPainted(c, '.sw-codex__title, .sw-cd__name, .sw-stat, .sw-codex__list .sw-eth');
          const enemies = await c.page.$$('.sw-codex__list .sw-eth');
          const lastEnemy = await enemies.at(-1).evaluate((el) => el.title);
          await enemies.at(-1).evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await enemies.at(-1).click();
          await c.page.waitForFunction((name) => document.querySelector('.sw-cd__name')?.textContent.includes(name), {}, lastEnemy);
          await freeze();
          await assertPainted(c, '.sw-cd__name, .sw-stat');
          // nothing in the report loops (rc8: the mist's endless drift kept large GPU layers alive); reduced motion and
          // disabled leave no animation at all
          assert.equal(await c.page.$eval('.sw', (el) => el.getAnimations({ subtree: true })
            .filter((a) => a.effect?.getTiming?.().iterations === Infinity).length), 0, 'no looping animation');
          if (mode === 'reduced-motion' || mode === 'disabled') {
            assert.equal(await c.page.$eval('.sw', (el) => el.getAnimations({ subtree: true }).length), 0);
          }
          await c.page.keyboard.press('Escape');
          await c.page.waitForSelector('.sw-codex', { hidden: true });
          await assertPainted(c, '.sw-hero__name, .sw-tile');
        } finally {
          await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
          await c.page.emulateMediaFeatures([]);
          if (style) await style.evaluate((el) => el.remove());
          if (await c.page.$('.sw-codex')) {
            await c.page.keyboard.press('Escape');
            await c.page.waitForSelector('.sw-codex', { hidden: true });
          }
          if (await c.page.$('.sw')) await close(c);
        }
      });
    }
    assert.deepEqual(problemsOf([c]), []);
  } finally {
    await c.close(); await srv.stop();
  }
});

test('S.W.E.E.P.: rogue codex filters and lowest-stat entries stay scoped to both third-season versions', {
  skip: !enabled, timeout: 4 * 60 * 1000,
}, async () => {
  const srv = await startRealServer({ fast: {}, env: { SP_VERSIONS: 'all' } });
  const P = (await import('puppeteer-core')).default;
  const c = new Client(P, srv.base, 'sweep-rogue');
  const third = VERSIONS.filter((v) => v.season === 'act3autochess').map((v) => v.id);
  const theme = 'select.sw-theme-filter';
  const labels = {
    1: '傀影与猩红孤钻', 3: '探索者的银凇止境', 4: '萨卡兹的无终奇语', 5: '岁的界园志异', 6: '沉沦者的黑流树海',
  };
  const cards = '.sw-codex__list .sw-eth';
  const search = (value) => c.page.$eval('.sw-search input', (el, text) => {
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  const rank = async (label) => {
    await c.click('.sw-ranks button', label);
    await c.page.waitForFunction((name) => document.querySelector('.sw-ranks [aria-selected="true"]')
      ?.textContent.includes(name), {}, label);
  };
  const responses = new Map();
  try {
    await c.open();
    c.page.on('response', (res) => {
      const url = new URL(res.url());
      if (url.pathname.startsWith('/api/rogue-codex/') && res.ok()) responses.set(decodeURIComponent(url.pathname), res);
    });
    await c.enter('图鉴验收');
    for (const id of [...third, 'act2autochess']) {
      await c.click('[data-testid="version-switch"]');
      const picker = `.verpick__pick[data-version="${id}"]`;
      await c.page.waitForSelector(picker, { visible: true });
      await c.page.$eval(picker, (el) => el.scrollIntoView({ block: 'center' }));
      await c.click(picker);
      await c.click('.lobby-sweep');
      await c.click('.sw-tab', '敌方');
      await c.page.waitForSelector('.sw-allcodex');
      if (third.includes(id)) {
        // The topic shortcuts load asynchronously after the enemy report.
        await c.page.waitForSelector('.sw-topics button', { visible: true });
        assert.equal(await c.page.$eval('.sw-topics h3', (el) => el.textContent.trim()), '集成战略', id);
        const rows = await responses.get(`/api/rogue-codex/${id}.json`).json();
        const counts = Object.fromEntries(Object.entries(labels).map(([k, label]) =>
          [label, rows.filter((e) => e.themes.includes(k)).length]));
        const buttons = await c.page.$$eval('.sw-topics button', (els) => els.map((el) => [
          el.firstChild.textContent.trim(), Number(el.querySelector('.num').textContent),
        ]));
        assert.equal(buttons.length, 5, id);
        assert.deepEqual(Object.fromEntries(buttons), counts, id);
        await c.page.$eval('.sw-topics', (el) => el.scrollIntoView({ block: 'center' }));
        await shot(c, `sweep-topics-${id}`);
        await c.click('.sw-topics button', labels[6]);
        await c.page.waitForSelector(theme, { visible: true });
        assert.equal(await c.page.$eval(theme, (el) => el.value), '6', id);
        assert.equal(await c.page.$$eval(cards, (els) => els.length), counts[labels[6]], id);
        await c.click('.sw-codex .sw-back');
        await c.page.waitForSelector('.sw-codex', { hidden: true });
      } else {
        assert.equal(await c.page.$('.sw-topics'), null, id);
      }
      await c.page.$eval('.sw-allcodex', (el) => el.scrollIntoView({ block: 'center' }));
      await c.click('.sw-allcodex');
      await c.page.waitForSelector('.sw-cd__name', { visible: true });

      if (third.includes(id)) {
        await c.page.waitForSelector(`${theme}:enabled option[value="6"]`);
        assert.equal(await c.page.$eval(theme, (el) => el.value), '', id);
        assert.deepEqual(await c.page.$$eval(`${theme} option`, (opts) => opts.map((o) => o.value).sort()),
          ['', '1', '3', '4', '5', '6', 'season'], id);
        await c.page.select(theme, 'season');
        assert.equal(await c.page.$$eval(cards, (els) => els.length), id.endsWith('_1_1') ? 314 : 315, id);
        await c.page.select(theme, '6');
        await rank('领袖');
        assert.ok(await c.page.$$eval(cards, (els) => els.length > 0 && els.every((e) => e.classList.contains('is-boss'))), id);
        await search('卡德霍');
        await c.page.waitForFunction(() => document.querySelector('.sw-cd__name')?.textContent.includes('卡德霍'));
        assert.equal(await c.page.$$eval(cards, (els) => els.length), 1, id);
        assert.equal(await c.page.$$eval('.sw-stat', (rows) => rows
          .find((row) => row.querySelector('.sw-stat__k').textContent.trim() === '攻击力')
          ?.querySelector('.sw-stat__v').textContent), '900', id);
        assert.equal(await c.page.$$eval('.sw-cd__model canvas', els => els.length), 1, 'only one live preview');
        assert.match(await c.page.$eval('.sw-cd__source', el => el.textContent), /永无安宁/);
        assert.equal(await c.page.$eval('.sw-cd__prts', el => decodeURIComponent(el.href)), 'https://prts.wiki/w/卡德霍，黑流之源');
        assert.match(await c.page.$eval('.sw-cd__facts', el => el.textContent), /攻击半径2 格/);
        assert.match(await c.page.$eval('.sw-cd__way', el => el.textContent), /远程.*物理/);
        await shot(c, `sweep-rogue-${id}`);

        await rank('全部');
        await search('空植体（鸭）');
        await c.page.waitForFunction(() => document.querySelector('.sw-cd__name')?.textContent.includes('空值体（鸭）'));
        assert.equal(await c.page.$$eval(cards, (els) => els.length), 1, id);
        assert.equal(await c.page.$eval('.sw-cd__prts', el => decodeURIComponent(el.href)), 'https://prts.wiki/w/空值体');
        await c.page.select(theme, '5');
        await search('浆果虫');
        await c.page.waitForFunction(() => document.querySelector('.sw-cd__name')?.textContent.includes('浆果虫'));
        assert.match(await c.page.$eval('.sw-cd__cat', el => el.textContent), /感染生物/);
        assert.match(await c.page.$eval('.sw-cd__source', el => el.textContent), /补零.*攻击力/);
        await c.page.waitForFunction(() => ['ready', 'missing'].includes(document.querySelector('.sw-cd__status')?.dataset.state));
        assert.match(await c.page.$eval('.sw-cd__source details', el => el.textContent), /使用默认值/);
        await c.page.select(theme, '');
        await search('转译基底·α');
        await c.page.waitForFunction(() => document.querySelector('.sw-cd__name')?.textContent.includes('转译基底·α'));
        const values = await c.page.$$eval('.sw-stat', els => Object.fromEntries(els.map(el => [
          el.querySelector('.sw-stat__k').textContent.trim(), el.querySelector('.sw-stat__v').textContent,
        ])));
        assert.equal(values['损伤抵抗'], '10');
        assert.equal(values['元素抗性'], '0');
        await shot(c, `sweep-rogue-stats-${id}`);
        await c.page.select(theme, '4');
        await search('卡德霍');
        await c.page.waitForSelector('.sw-codex__empty');
        await search('');
        await c.page.waitForSelector(cards);
        await search('年代印痕');
      } else {
        assert.equal(await c.page.$(theme), null, id);
        await search('卡德霍');
      }
      await c.page.waitForSelector('.sw-codex__empty');
      assert.equal(await c.page.$$eval(cards, (els) => els.length), 0, id);
      await c.click('.sw-codex .sw-back');
      await c.page.waitForSelector('.sw-codex', { hidden: true });
      await close(c);
    }
    assert.deepEqual(new Set(responses.keys()), new Set(third.map((id) => `/api/rogue-codex/${id}.json`)));
    // The source-only checkout has no optional art or web fonts.
    assert.deepEqual(problemsOf([c]).filter((p) => !/\/(assets|media|fonts)\/|\/\/fonts\.(googleapis|gstatic)\.com\//.test(p)), []);
  } finally {
    await c.close(); await srv.stop();
  }
});
