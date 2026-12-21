import assert from 'node:assert/strict';
import { settlementSnapshot } from '../../server/match/results.js';
import { uniteBattleOpts } from '../../server/match/unite.js';
import { test } from 'node:test';
import { getVersionData } from '../../server/data.js';
import { KNIGHT_BOND, LAST_KNIGHT, isKnight } from '../../shared/lastKnight.js';
import { GameData } from '../../server/match/gamedata.js';
import { computeBonds, pieceBonds } from '../../server/match/bondsMeta.js';
import { knightView, creditKnightKill } from '../../server/match/knightPromotion.js';
import { give, makeMatch, legalTileFor } from './harness.js';

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' Last Knight makes the ten operators available before the first shop, with no cross-room changes', t => {
    const data = getVersionData(version);
    for (const mode of Object.values(data.config.modes)) {
      const gd = new GameData(data, mode.modeId);
      assert.equal(gd.bandAllowed(LAST_KNIGHT), mode.type !== 'LOCAL' && mode.modeId !== 'mode_training_2');
      assert.equal(gd.band(LAST_KNIGHT).totalHp, gd.defaultStartLp);
      assert.match(gd.band(LAST_KNIGHT).desc, /亲手击杀3、5、7个悬赏目标/);
    }
    const opts = { data, mode: 'solo', modeId: 'mode_single_1', seed: 11, fake: true };
    const h = makeMatch(opts), control = makeMatch(opts);
    const { m } = h;
    t.after(() => { m.dispose(); control.m.dispose(); });
    assert.ok(m.staticInactiveBonds.includes(KNIGHT_BOND));
    h.start().toPrep(1, { band: LAST_KNIGHT });
    const ps = m.order[0];
    assert.equal(ps.lp, m.gd.defaultStartLp);
    assert.equal(ps.renown, 6);
    assert.equal(ps.personalChoice.cards.length, 6);
    assert.ok(m.bondPlayable(KNIGHT_BOND));
    assert.equal(m.gd.visibleChess.filter(id => isKnight(m.gd.chess(id)) && m.pool.entries.has(id)).length, 10);
    assert.ok(control.m.gd.modeInactiveBonds.has(KNIGHT_BOND));
    assert.ok(new GameData(data, opts.modeId).modeInactiveBonds.has(KNIGHT_BOND));
    h.invariants();
  });

  test(version + ' Last Knight counts all current bonds, including a benched outsider only while paired', t => {
    const data = getVersionData(version);
    const h = makeMatch({ data, mode: 'coop', modeId: 'mode_multi_hard', humans: 2,
      seed: 1, fake: true, rules: { unequip: 'allow' } });
    const { m } = h;
    t.after(() => m.dispose());
    h.start().toPrep(1, { band: LAST_KNIGHT });
    const ps = m.order.find(p => p.bandId === LAST_KNIGHT);
    const other = m.order.find(p => p !== ps);
    assert.ok(m.pickPersonalChoice(ps, 0, ps.personalChoice.id).ok);
    const fang = give(m, ps, m.gd.visibleChess.find(id => m.gd.chess(id).charId === 'char_1036_fang2'));
    const gravel = give(m, ps, 'chess_char_2_06_a');
    const guest = give(m, ps, 'chess_char_1_02_a');
    give(m, other, gravel.id);
    assert.equal(other.bonds[KNIGHT_BOND].count, 0);
    assert.equal(ps.bonds.visiShip.count, 1, 'Fang counts only once for a normal hand bond');
    assert.equal(ps.bonds.indomShip.count, 1);
    const equip = (p, id) => {
      const item = ps.acquireItem(id, { silent: true });
      assert.ok(ps.equip(item.uid, p.uid).ok);
      return item;
    };
    equip(guest, 'chess_item_4_04_e_a'); // Kazimierz banner alone does not grant membership.
    const counts = () => [ps.bonds[KNIGHT_BOND].count, ps.bonds.sargonShip.count, ps.bonds.soloShip.active];
    assert.deepEqual(counts(), [2, 0, false]);
    const morph = equip(guest, 'chess_item_6_03_e_a');
    assert.deepEqual(counts(), [3, 1, true]);
    assert.equal(knightView(ps, guest), null);
    assert.equal(ps.battleInput().bench.find(p => p.uid === guest.uid).knightStars, undefined);
    assert.equal(ps.battleInput().bonds[KNIGHT_BOND].active, true);
    for (const list of [ps.privateView().bonds, ps.displayBondList(), settlementSnapshot(ps.gd, ps).bonds]) {
      const row = list.find(b => b.bondId === KNIGHT_BOND);
      assert.deepEqual([row.count, row.active, row.countsHand], [3, true, true]);
    }
    assert.ok(ps.unequip(morph.uid).ok);
    assert.deepEqual(counts(), [2, 0, false]);
    assert.ok(ps.equip(morph.uid, fang.uid).ok);
    equip(fang, 'chess_item_1_01_e_a');
    assert.equal(ps.bonds.victoriaShip.count, 1, 'a native knight contributes an equipment-granted bond');
    const [row, col] = legalTileFor(m, ps, fang.id);
    assert.ok(ps.move(fang.uid, { area: 'board', row, col }).ok);
    assert.deepEqual(counts(), [2, 0, false]);
    assert.equal(ps.bonds.victoriaShip.count, 1);
    assert.ok(ps.sell(fang.uid).ok);
    assert.equal(ps.bonds.victoriaShip.count, 0);
    assert.equal(ps.bonds[KNIGHT_BOND].count, 1);
    h.invariants();
  });

  test(version + ' Last Knight includes benched ranks in relief without deploying elites or counting overflow', t => {
    const data = getVersionData(version);
    const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11, fake: true });
    const { m } = h;
    t.after(() => m.dispose());
    h.start().toPrep(1, { band: LAST_KNIGHT });
    const ps = m.order[0];
    const viviana = give(m, ps, 'chess_char_5_11_a');
    const fire = give(m, ps, 'chess_char_5_24_a');
    give(m, ps, 'chess_char_4_12_a');
    const kills = [viviana, fire].flatMap(p => Array.from({ length: 7 }, () => ({ uid: p.uid })));
    m.lastResults = new Map([[ps.playerId, { knightKills: kills }]]);
    for (const preview of [true, false]) {
      const { bonds } = uniteBattleOpts(m, { helpers: [ps], leaked: [] }, 90, { preview }).players[0];
      assert.equal(bonds.arcaneShip.count, 3);
      assert.equal(bonds.preciShip.active, true);
      assert.equal(bonds[KNIGHT_BOND].count, 4);
      assert.equal(bonds.suntShip.count, 0);
    }
    assert.equal(ps.bonds.arcaneShip.count, 1);
    for (const kill of kills) creditKnightKill(ps, kill.uid);
    assert.equal(ps.bonds.arcaneShip.tier, 2);
    assert.equal(ps.bonds.preciShip.count, 2);
    assert.equal(ps.bonds.suntShip.count, 0);
    const overflow = { kind: 'chess', id: 'chess_char_2_06_a' };
    const state = { bandId: ps.bandId, board: ps.board, hand: ps.hand, layers: {}, temp: [overflow] };
    assert.equal(computeBonds(ps.gd, state)[KNIGHT_BOND].count, 4);
  });

  test(version + ' Last Knight ranks belong to one copy and leave the cold bond cache alone', t => {
    const data = getVersionData(version);
    const h = makeMatch({ data, mode: 'coop', modeId: 'mode_multi_hard', humans: 2, seed: 1, fake: true });
    const { m } = h;
    t.after(() => m.dispose());
    h.start().toPrep(1, { band: LAST_KNIGHT });
    const ps = m.order.find(p => p.bandId === LAST_KNIGHT);
    const other = m.order.find(p => p !== ps);
    assert.equal(m.order.filter(p => p.bandId === LAST_KNIGHT).length, 1);
    const viviana = give(m, ps, 'chess_char_5_11_a', 'board', legalTileFor(m, ps, 'chess_char_5_11_a'));
    const fire = give(m, ps, 'chess_char_5_24_a', 'board', legalTileFor(m, ps, 'chess_char_5_24_a'));
    assert.equal(knightView(other, fire), null);
    assert.equal(computeBonds(m.gd, ps).arcaneShip.count, 1);
    const main = { knightKills: Array.from({ length: 7 }, () => ({ uid: viviana.uid })) };
    m.lastResults = new Map([[ps.playerId, main]]);
    const input = uniteBattleOpts(m, { helpers: [ps], leaked: [] }, 90, { preview: true }).players[0];
    assert.equal(input.bonds.arcaneShip.count, 3);
    assert.equal(input.bonds.arcaneShip.tier, 2);
    assert.equal(ps.bonds.arcaneShip.count, 1);
    assert.equal(knightView(ps, viviana).knightStars, 0);
    for (let k = 1; k <= 7; ++k) {
      creditKnightKill(ps, viviana.uid);
      const bonds = computeBonds(m.gd, ps);
      assert.equal(bonds.arcaneShip.count, k < 3 ? 1 : k < 7 ? 2 : 3);
      assert.equal(bonds[KNIGHT_BOND].count, k < 3 ? 2 : 3);
      assert.equal(m.gd.isGolden(viviana.id), k >= 5);
      assert.equal(knightView(ps, fire).knightStars, 0);
    }
    assert.equal(computeBonds(m.gd, ps).arcaneShip.tier, 2);
    for (let k = 0; k < 3; k++) creditKnightKill(ps, fire.uid);
    assert.equal(computeBonds(m.gd, ps).preciShip.count, 1);
    assert.equal(pieceBonds(m.gd, { id: fire.id }).includes('preciShip'), false);
    assert.equal(ps.pieceView(viviana).knightStars, 3);
    assert.equal(ps.pieceView(fire).knightStars, 1);
  });
}
