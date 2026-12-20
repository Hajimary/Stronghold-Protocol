import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSIONS } from '../../shared/versions.js';
import { BELLONE, YOUNG, ADVISOR, YOUNG_ELITE, ADVISOR_ELITE } from '../../shared/bellone.js';
import { installBelloneFiles, localizeBellone } from '../../shared/belloneData.js';
import { atPotential } from '../../shared/potential.js';
import { getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { specBounds } from '../../server/match/fields.js';
import { attachAudit } from '../../server/match/audit.js';
import { PHASE } from '../../shared/constants.js';
import { strategyProgressModel } from '../../public/js/ui/strategyProgress.js';
import { garrisonText } from '../../public/js/ui/showTags.js';
import { give, giveItem, legalTileFor, makeMatch } from './harness.js';

const season = 'act3autochess@V3_1_1';
const data = getVersionData(season);
const ids = [YOUNG, YOUNG_ELITE, ADVISOR, ADVISOR_ELITE];

function belloneTeam(t, version) {
  const bands = [BELLONE, 'band_protect', 'band_sarkazb'];
  const h = makeMatch({ data: getVersionData(version), humans: bands.length, seed: 137, fake: true, test: true }).start();
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.drive(() => m.phase === PHASE.BAND_DRAFT);
  for (let i = 0; i < bands.length; i++) {
    const ps = m.players.get(m.draftTurn());
    assert.ok(m.handle(ps.playerId, { t: 'g.band', bandId: bands[ps.seat] }).ok);
  }
  return h.toPrep(1);
}

for (const version of ['act3autochess@V3_1', season]) {
  test(version + ' sacrifice uses the lowest eligible teammate and heals only that player', t => {
    const h = belloneTeam(t, version);
    const { m } = h;
    m.startRound(4);
    h.toPrep(4);
    const [owner, mixer, teammate] = m.order;
    teammate.lp = 20;
    const gold = mixer.funds;
    const { effectId, usable } = mixer.privateView().command;
    assert.equal(usable, true);
    assert.ok(m.handle(mixer.playerId, { t: 'g.command', effectId, target: {} }).ok);
    assert.deepEqual(m.order.map(p => p.lp), [1, 20, 20]);
    assert.equal(mixer.funds, gold + 7);
    assert.equal(mixer.commandMarks[0].healPlayerId, teammate.playerId);
    m.dispatch(mixer, 'onPrepEnd', {});
    assert.equal(owner.lp, 1);
    assert.equal(teammate.lp, 27);
  });

  test(version + ' no sacrifice via Bellone after the eligible ally leaves, even with a stale command', t => {
    const h = belloneTeam(t, version);
    const { m } = h;
    m.startRound(4);
    h.toPrep(4);
    const [, mixer, teammate] = m.order;
    assert.equal(mixer.privateView().command.reason, 'noTarget', 'only Bellone is below the issuer');
    teammate.lp = 10;
    m.flush(true);
    const { effectId, usable } = h.lastTo(mixer.playerId, 'm.private').command;
    assert.equal(usable, true);
    m.onLeave(teammate.playerId);
    m.flush(true);
    const view = h.lastTo(mixer.playerId, 'm.private').command;
    assert.equal(view.usable, false);
    assert.equal(view.reason, 'noTarget');
    assert.deepEqual(view.targets, []);
    const gold = mixer.funds;
    assert.equal(m.handle(mixer.playerId, { t: 'g.command', effectId, target: {} }).error, 'BAD_TARGET');
    assert.equal(mixer.lp, 27);
    assert.equal(mixer.funds, gold);
    assert.equal(mixer.privateView().command.usesLeft, 1);
    assert.equal(mixer.commandMarks.length, 0);
  });

  test(version + ' Bellone caps every personal LP grant, including test commands, without preventing defeat', t => {
    const { m } = belloneTeam(t, version);
    const [owner, other] = m.order;
    assert.equal(owner.lp, 1);
    owner.lp += 20;
    assert.equal(owner.lp, 1);
    assert.match(m.gd.band(BELLONE).desc, /目标生命值上限始终为1/);
    assert.equal(m.handle(owner.playerId, { t: 'g.test', cmd: 'lp', args: { value: 77 } }).error, 'BAD_TARGET');
    assert.equal(owner.privateView().lp, 1);
    assert.equal(m.publicView().players.find(p => p.playerId === owner.playerId).lp, 1);
    other.lp = 77;
    assert.equal(other.lp, 77);
    assert.ok(m.handle(owner.playerId, { t: 'g.test', cmd: 'lp', args: { value: 0 } }).ok);
    m.eliminateBroken();
    assert.equal(owner.lp, 0);
    assert.equal(owner.alive, false);
  });

  test(version + ' boss departures leave excess LP with teammates or in the shared pool alone', t => {
    const h = belloneTeam(t, version);
    const { m } = h;
    const [owner, other, leaving] = m.order;
    owner.belloneHunted = true;
    other.lp = 5;
    leaving.lp = 18;
    m.startRound(m.gd.bossRound);
    h.toPrep(m.gd.bossRound);
    m.startFinalAssault(false);
    m.runner.stop();
    const audit = attachAudit(m);
    assert.equal(m.teamLp, 24);
    m.onLeave(leaving.playerId);
    assert.deepEqual(m.order.map(p => p.lp), [1, 23, 0]);
    m.onLeave(other.playerId);
    assert.equal(m.teamLp, 24);
    assert.equal(owner.lp, 1);
    m._teamLpLoss(2);
    assert.equal(m.publicView().teamLp, 22);
    assert.equal(owner.privateView().lp, 1);
    m.finish({ victory: true, reason: 'cleared' });
    assert.equal(m.lastResultMsg.teamLp, 22);
    assert.deepEqual(m.lastResultMsg.players.map(p => p.lp), [1, 0, 0]);
    assert.deepEqual(audit.violations, []);
  });
}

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
    garrisons: Object.fromEntries(Object.entries(data.garrisons).filter(([, g]) => !ids.includes(g.owners?.[0]))),
    tokens: { [wolf.tokenId]: { ...wolf, variants: clean(wolf.variants), owners: wolf.owners.filter(id => !ids.includes(id)) } },
  }));
  installBelloneFiles(input);
  installBelloneFiles(input);
  assert.deepEqual(input.get('bands')[BELLONE], data.bands[BELLONE]);
  assert.deepEqual(input.get('garrisons'), data.garrisons);
  assert.deepEqual(input.get('tokens')[wolf.tokenId], wolf);
  for (const id of ids) {
    const chess = input.get('chess')[id];
    assert.deepEqual(chess, data.chess[id]);
    const trait = data.garrisons[chess.garrisonIds[0]];
    const text = garrisonText(trait, null, { chess, plain: true });
    assert.ok(text.includes(trait.desc));
    assert.equal(text.includes('【精准】Ⅱ仍提升攻击力，但不提供30%防御穿透和30%法术抗性穿透。'), id === YOUNG || id === YOUNG_ELITE);
    assert.match(text, id === YOUNG || id === YOUNG_ELITE ? /150%.*120%/ : /200%.*100%.*15%.*180%/);
  }
});

test('Bellone kill caps agree in both trait records, localized cards and server result checks', () => {
  for (const version of ['act3autochess@V3_1', season]) {
    const raw = getVersionData(version);
    const gd = new GameData(raw, Object.keys(raw.config.modes)[0]);
    const chess = localizeBellone('chess', raw.chess, s => s);
    for (const [chessId, gain, cap] of [[YOUNG, 2, 16], [YOUNG_ELITE, 4, 32], ['chess_char_3_14_a', 2, 8], ['chess_char_3_14_b', 4, 16]]) {
      const rec = chess[chessId];
      const [primary, kill] = rec.garrisonIds.map(id => raw.garrisons[id]);
      assert.equal(kill.bb.max_add_count_per_battle, cap);
      assert.equal(kill.bb.bond_add_count, gain);
      assert.equal(kill.bb.check_cnt, 1);
      for (const trait of [primary, kill]) {
        const text = garrisonText(trait, null, { chess: rec, plain: true });
        assert.ok(text.includes(`层数+${gain}（每回合至多叠加${cap}层）`));
        assert.ok(garrisonText(trait, null, { chess: rec }).includes(`<@ba.vup>+${gain}</>（每回合至多叠加${cap}层）`));
      }
      const players = [{ playerId: 'p', units: [{ uid: 1, chessId }] }];
      const { layerAllow } = specBounds({ players }, gd).players.get('p');
      assert.deepEqual([layerAllow.get('siracusaShip'), layerAllow.get('preciShip')], [cap, cap]);
    }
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
  m.lastResults.set(id, { leaked: [], youngDeaths: 1 });
  m.settle({ notReentered: new Map(), helpers: [ps], leakers: [] },
    { perPlayer: { [id]: { youngDeaths: 1, leaked: [] } } });
  assert.equal(ps.lp, 0);
  assert.equal(ps.alive, false);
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
