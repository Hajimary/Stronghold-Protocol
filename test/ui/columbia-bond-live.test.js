import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { give, makeMatch } from '../match/harness.js';

const BOND = 'columbiaShip';
const VERSIONS = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// Use the actual private and public entries emitted around a 谬因 kill. A watcher never receives the
// shooter's magazine. The live layer is still public and independent of the temporary balance.
function shotFrames(version) {
  const data = getVersionData(version);
  setGameData(data);
  const slot = 'chess_char_5_diy1_a';
  const seats = [0, 1].map(seat => ({ seat, name: 'P' + seat, playerId: 'p_' + seat, isBot: false, connected: true,
    diy: { [slot]: { charId: 'char_4229_aphris', skillIndex: 0, uniEquipId: null } } }));
  const h = makeMatch({ data, seats, modeId: 'mode_multi_normal', seed: 11, instant: false, clientCombat: true,
    clients: false, spectators: ['viewer'], checkFrames: true }).start();
  const { m } = h;
  try {
    h.setStage('act3autochess_m12').toPrep();
    const ps = m.order[0], pid = ps.playerId;
    ps.bondCountBonus[BOND] = 5;
    ps.layers[BOND] = 250;
    give(m, ps, slot, 'board', [9, 4]);
    m.startCombat();
    h.sched.advance(200);
    assert.equal(m.clientCombat, false);
    const battle = m.fields.find(f => f.players.includes(pid)).battle;
    const bond = view => view.bonds.find(b => b.bondId === BOND);
    const frames = layers => {
      const own = bond(h.lastTo(pid, 'm.private'));
      const watched = bond(h.lastBc('m.public').players.find(p => p.playerId === pid));
      const ammo = h.lastTo(pid, 'b.snap').columbia;
      assert.deepEqual([own.layers, watched.layers, ammo.layers], [layers, layers, layers]);
      assert.equal(h.lastTo('viewer', 'm.private'), null);
      assert.equal(h.lastTo('viewer', 'b.snap').columbia, undefined);
      return { own, watched };
    };
    const before = frames(250);
    battle.addTempLayers(pid, BOND, 50);
    const target = battle.spawnEnemy('enemy_1007_slime', { pos: [9, 5] });
    const { battleId } = h.lastTo(pid, 'm.field');
    assert.ok(m.handle(pid, { t: 'g.columbiaFire', battleId, type: 4, row: 9, col: 5 }).ok);
    assert.equal(target.alive, false);
    h.sched.advance(350);
    const after = frames(251);
    assert.equal(after.own.tempLayers, 50);
    assert.equal(after.watched.tempLayers, 50);
    assert.deepEqual(m.errors, []);
    assert.deepEqual(h.badFrames, []);
    return { before, after, record: data.bonds[BOND] };
  } finally {
    m.dispose();
    setGameData(null);
  }
}

for (const version of VERSIONS) test(version + ' 谬因 hit updates server-combat layers for owner and watchers', () => {
  shotFrames(version);
});

test('an open Columbia popup refreshes both mint values from owner or spectator views after a support shot',
  { skip: process.env.SP_E2E !== '1' || !existsSync(chrome) }, async t => {
    const { before, after, record } = shotFrames(VERSIONS[1]);
    const { startServer } = await import('../../server/index.js');
    const server = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    t.after(() => server.close());
    const puppeteer = (await import('puppeteer-core')).default;
    const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    t.after(() => browser.close());
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    for (const source of ['own', 'watched']) {
      await page.goto(`http://127.0.0.1:${server.port}/dev/game-mock.html?phase=COMBAT&render=fallback&shot=1&version=regulation`,
        { waitUntil: 'networkidle0' });
      await page.waitForSelector('.ff-unit.is-ally');
      await page.evaluate(async ({ record, source }) => {
        const mock = globalThis.__MOCK__, state = mock.store.get();
        clearInterval(mock.S().battle?.timer);
        // The mock keeps its original shop and roster. Add just the tested version's bond.
        const { data } = await import('/js/data.js');
        data.setContent({ id: 'columbia-popup', values: { config: data.get('config'), stages: data.get('stages'),
          bonds: { ...data.get('bonds'), [record.bondId]: record } } });
        if (source === 'watched') {
          mock.store.set({ me: { ...state.me, playerId: 'observer' },
            room: { ...state.room, spectators: [{ playerId: 'observer', name: 'Observer', connected: true }] } });
          const { net } = await import('/js/net.js');
          await net.request('g.watch', { fieldId: 'n:p3' });
        }
      }, { record, source });
      const update = frame => page.evaluate(({ source, entry }) => {
        const { store } = globalThis.__MOCK__, match = store.get().match;
        if (source === 'own') store.patch('match', { private: { ...match.private, bonds: [entry] } });
        else store.patch('match', { public: { ...match.public,
          players: match.public.players.map(p => p.playerId === 'p3' ? { ...p, bonds: [entry] } : p) } });
      }, { source, entry: frame[source] });
      const values = () => page.$$eval('.bpop__desc .rt-mint', spans => spans.map(el => el.textContent));
      await update(before);
      const button = '.bslot[data-bond="columbiaShip"] .bond';
      await page.waitForSelector(button);
      await page.click(button);
      await page.waitForSelector('.bpop__desc');
      assert.deepEqual((await values()).slice(0, 2), ['+655.0%', '177000']);
      await update(after);
      await page.waitForFunction(() => document.querySelector('.bpop__layers b')?.textContent === '251');
      assert.deepEqual((await values()).slice(0, 2), ['+657.5%', '177700']);
      assert.equal(await page.$eval('.bpop__temporary', el => el.textContent), '+50');
    }
    assert.deepEqual(errors, []);
  });
