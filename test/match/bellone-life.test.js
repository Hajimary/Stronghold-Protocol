import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSIONS } from '../../shared/versions.js';
import { BELLONE, YOUNG, ADVISOR, YOUNG_ELITE, ADVISOR_ELITE } from '../../shared/bellone.js';
import { installBelloneFiles, localizeBellone } from '../../shared/belloneData.js';
import { atPotential } from '../../shared/potential.js';
import { getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { PHASE } from '../../shared/constants.js';
import { strategyProgressModel } from '../../public/js/ui/strategyProgress.js';
import { garrisonText } from '../../public/js/ui/showTags.js';
import { give, giveItem, legalTileFor, makeMatch } from './harness.js';

const season = 'act3autochess@V3_1_1';
const data = getVersionData(season);
const ids = [YOUNG, YOUNG_ELITE, ADVISOR, ADVISOR_ELITE];

test('Bellone is opt-in, limited to both regulation seasons, absent from tutorial and normal shops', () => {
  for (const { id } of VERSIONS) {
    const raw = getVersionData(id);
    const eligible = id === season || id === 'act3autochess@V3_1';
    assert.equal(!!raw.bands[BELLONE], eligible, id);
    for (const key of ids) assert.equal(!!raw.chess[key], eligible, key);
    if (!eligible) continue;
    for (const mode of Object.values(raw.config.modes)) {
      const gd = new GameData(raw, mode.modeId);
      assert.equal(gd.bandAllowed(BELLONE), mode.type !== 'LOCAL', mode.modeId);
      assert.equal(gd.startLp(BELLONE), 1);
      for (const key of ids) {
        assert.equal(gd.visibleChess.includes(key), false);
        assert.equal(gd.equipSlots(key), 6);
        assert.deepEqual(gd.chess(key).skills.map(s => s.index), [2]);
      }
    }
  }
});

test('both Bellone seasons keep the young leader’s own stats through localization, loadout and promotion', () => {
  const panel = s => [s.maxHp, s.atk, s.def, s.res];
  for (const version of ['act3autochess@V3_1', season]) {
    const { chess } = getVersionData(version);
    const localized = localizeBellone('chess', chess, s => s);
    for (const id of [YOUNG, YOUNG_ELITE]) {
      for (let potential = 1; potential <= 6; potential++) {
        const form = atPotential(localized[id], potential);
        assert.deepEqual(panel(form.stats), [3138, 652, 270, 5]);
        assert.deepEqual(panel(form.statsBase), panel(form.stats));
      }
    }
    assert.deepEqual(panel(chess.chess_char_3_14_a.stats), [1439, 378, 130, 0]);
    assert.deepEqual(chess[ADVISOR].stats, chess.chess_char_5_13_a.stats);
  }
});

test('browser overlays use the same card records, original traits and wolf variants as the server', () => {
  const clean = x => Object.fromEntries(Object.entries(x).filter(([id]) => !ids.includes(id) && id !== BELLONE));
  const wolf = data.tokens.token_10028_vigil_wolf;
  const input = new Map(Object.entries({
    config: data.config, chess: clean(data.chess), bands: clean(data.bands),
    tokens: { [wolf.tokenId]: { ...wolf, variants: clean(wolf.variants), owners: wolf.owners.filter(id => !ids.includes(id)) } },
  }));
  installBelloneFiles(input);
  installBelloneFiles(input);
  assert.deepEqual(input.get('bands')[BELLONE], data.bands[BELLONE]);
  assert.deepEqual(input.get('tokens')[wolf.tokenId], wolf);
  for (const id of ids) {
    const chess = input.get('chess')[id];
    assert.deepEqual(chess, data.chess[id]);
    const trait = data.garrisons[chess.garrisonIds[0]];
    const text = garrisonText(trait, null, { chess, plain: true });
    assert.ok(text.includes(trait.desc));
    assert.match(text, id === YOUNG || id === YOUNG_ELITE ? /150%.*120%/ : /200%.*100%.*15%.*180%/);
  }
});

function open(t) {
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11, instant: false, clientCombat: true, clients: false }).start();
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.setStage('act3autochess_m12').toPrep(1, { band: BELLONE });
  const ps = m.order[0];
  assert.equal(ps.lp, 1);
  assert.equal(ps.bandProgressView().start, 10);
  assert.match(strategyProgressModel(ps.bandProgressView()).badge, /10/);
  const piece = ps.allChess().find(p => p.id === YOUNG);
  assert.ok(m.handle(ps.playerId, { t: 'g.move', uid: piece.uid, to: { area: 'board', row: 9, col: 3 } }).ok);
  assert.ok(m.handle(ps.playerId, { t: 'g.ready', ready: true }).ok);
  h.runToPhase(PHASE.COMBAT);
  h.sched.advance(100);
  const b = m.fields[0].battle;
  const u = b.allyUnits.find(x => x.defId === YOUNG);
  assert.ok(u.alive && u.deployed);
  return { h, m, ps, b, u };
}

for (const knockedOut of [true, false]) {
  test(knockedOut ? 'young lord death charges one LP only at settlement' : 'retreat never costs Bellone LP', t => {
    const { h, m, ps, b, u } = open(t);
    if (knockedOut) b.kill(u);
    else b.retreat(u);
    assert.equal(ps.lp, 1);
    assert.equal(m._pendingLpView(ps).pendingLp ?? 0, Number(knockedOut));
    m.runner.forceAll('cleared');
    assert.equal(ps.lp, 1);
    assert.equal(m._pendingLpView(ps).pendingLp ?? 0, Number(knockedOut), 'no double count during COMBAT_END');
    h.runToPhase(PHASE.SETTLE);
    assert.equal(ps.stats.lpLost, Number(knockedOut));
    assert.equal(ps.alive, !knockedOut);
    assert.equal(ps.lp, Number(!knockedOut));
    assert.equal(ps.stats.leaks, 0);
  });
}

test('personal and reinforcement deaths are separate and a saved leak does not cancel a death', t => {
  const { m, ps } = open(t);
  const id = ps.playerId;
  m.runner.stop();
  ps.lp = 3;
  m.lastResults.set(id, { leaked: [], youngDeaths: 1 });
  m.settle({ notReentered: new Map(), helpers: [ps], leakers: [] },
    { perPlayer: { [id]: { youngDeaths: 1, leaked: [] } } });
  assert.equal(ps.lp, 1);
  assert.equal(ps.stats.lpLost, 2);
});

test('boss settlement deducts each knockdown from the shared pool even on a clear', t => {
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11 }).start().toPrep(1, { band: BELLONE });
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  const ps = m.order[0];
  ps.belloneHunted = true;
  m.startRound(m.gd.bossRound);
  h.toPrep(m.gd.bossRound, { band: BELLONE });
  assert.equal(ps.allChess()[0].id, YOUNG_ELITE);
  m.startFinalAssault(false);
  m.runner.stop();
  assert.equal(m.teamLp, 1);
  m.bossPool.hp = 0;
  m._finishFinal(false, () => ({
    time: 8, errors: 0, perPlayer: { [ps.playerId]: { youngDeaths: 1, leaked: [], perfect: true, layerGains: {}, unitStats: [] } },
  }));
  assert.equal(m.teamLp, 0);
  assert.equal(ps.stats.lpLost, 1);
  h.runToEnd();
  assert.equal(h.ended.victory, false);
});

test('a lethal 少主 defeat keeps the deployed pair, both full equipment lists and active bonds in m.result', t => {
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11, instant: false, clientCombat: true, clients: false }).start();
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.setStage('act3autochess_m12').toPrep(1, { band: BELLONE });
  m.startRound(3);
  h.toPrep(3);
  const ps = m.order[0];
  const gear = numbers => numbers.map(n => `chess_item_3_${n}_e_a`);
  const worn = new Map([
    [YOUNG, gear(['02', '03', '04', '05', '06', '07'])],
    [ADVISOR, gear(['08', '09', '10', '12', '13', '14'])],
  ]);
  for (const [id, items] of worn) {
    const piece = ps.allChess().find(p => p.id === id);
    const [row, col] = legalTileFor(m, ps, id);
    assert.ok(ps.move(piece.uid, { area: 'board', row, col }, 'RIGHT').ok);
    for (const item of items) assert.ok(ps.equip(giveItem(m, ps, item, 'temp').uid, piece.uid).ok);
  }
  const third = 'chess_char_1_18_a';
  give(m, ps, third, 'board', legalTileFor(m, ps, third));
  ps.layers.siracusaShip = 37;
  ps.recompute();
  assert.equal(ps.bonds.siracusaShip.active, true);
  assert.ok(m.handle(ps.playerId, { t: 'g.ready', ready: true }).ok);
  h.runToPhase(PHASE.COMBAT);
  h.sched.advance(100);
  const battle = m.fields[0].battle;
  battle.kill(battle.allyUnits.find(u => u.defId === YOUNG));
  m.runner.forceAll('cleared');
  h.runToEnd();
  const row = h.lastTo(ps.playerId, 'm.result').players[0];
  assert.equal(row.eliminatedRound, 3);
  assert.equal(row.stats.leaks, 0);
  assert.equal(ps.board.size, 0);
  assert.deepEqual(row.lineup.map(u => u.id).sort(), [YOUNG, ADVISOR, third].sort());
  for (const [id, items] of worn) assert.deepEqual(row.lineup.find(u => u.id === id).items, items);
  const bond = row.bonds.find(b => b.bondId === 'siracusaShip');
  assert.deepEqual([bond.count, bond.active, bond.layers, row.stats.activatedLayers], [3, true, 37, 37]);
});
