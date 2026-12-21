import assert from 'node:assert/strict';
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
    const main = { knightKills: Array.from({ length: 12 }, () => ({ uid: viviana.uid })) };
    m.lastResults = new Map([[ps.playerId, main]]);
    const input = uniteBattleOpts(m, { helpers: [ps], leaked: [] }, 90, { preview: true }).players[0];
    assert.equal(input.bonds.arcaneShip.count, 3);
    assert.equal(input.bonds.arcaneShip.tier, 2);
    assert.equal(ps.bonds.arcaneShip.count, 1);
    assert.equal(knightView(ps, viviana).knightStars, 0);
    for (let k = 1; k <= 12; ++k) {
      creditKnightKill(ps, viviana.uid);
      const bonds = computeBonds(m.gd, ps);
      assert.equal(bonds.arcaneShip.count, k < 3 ? 1 : k < 12 ? 2 : 3);
      assert.equal(bonds[KNIGHT_BOND].count, k < 3 ? 2 : 3);
      assert.equal(m.gd.isGolden(viviana.id), k >= 7);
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
