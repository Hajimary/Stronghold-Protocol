import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVersionData } from '../../server/data.js';
import { editInventory } from '../../server/match/adminInventory.js';
import { commandBattleInput, commandTargets, skillRows } from '../../server/match/bandCommands.js';
import { itemTarget } from '../../server/match/bot.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { applyCard } from '../../server/match/choices.js';
import { MetaRegistry, makeCtx } from '../../server/match/effectsMeta.js';
import { creditKnightKill } from '../../server/match/knightPromotion.js';
import { knightShopAction } from '../../server/match/knightShop.js';
import { LAST_KNIGHT, isKnight } from '../../shared/lastKnight.js';
import { giveItem, legalTileFor, makeMatch } from './harness.js';

const delayed = 'chess_item_5_04_e_a';
const immediate = 'chess_item_5_04_e_b';

function setup(t, version) {
  const data = getVersionData(version);
  const registry = registerBuiltins(new MetaRegistry(), data);
  const h = makeMatch({ data, registry, mode: 'coop', modeId: 'mode_multi_hard', humans: 2, seed: 1, fake: true });
  const { m } = h;
  t.after(() => { m.dispose(); assert.equal(m.errorCount, 0); });
  h.start().toPrep(1, { band: LAST_KNIGHT });
  const ps = m.order.find(p => p.bandId === LAST_KNIGHT);
  assert.ok(m.pickPersonalChoice(ps, 0, ps.personalChoice.id).ok);
  return { h, m, ps, other: m.order.find(p => p !== ps) };
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' Last Knight: 至纯凝结 and 全场聚焦 exclude knights, including a pre-existing mark', t => {
    const { m, ps, other } = setup(t, version);
    const skills = skillRows(ps);
    const upgrade = skills.find(s => s.effectId === 'aceffect_band_99');
    const focus = skills.find(s => s.effectId === 'aceffect_band_102');
    const knightId = ps.shop.slots[0].id;
    const outsiderId = m.gd.visibleChess.find(id => m.pool.has(id) && !isKnight(m.gd.chess(id)) && m.gd.goldenIdOf(id));
    for (const [owner, id, allowed] of [[ps, knightId, false], [ps, outsiderId, true], [other, knightId, true]]) {
      const p = owner.acquireChess(id);
      assert.ok(p);
      for (const skill of [upgrade, focus]) {
        assert.ok(skill);
        assert.equal(commandTargets(owner, skill).some(target => target.uid === p.uid), allowed, skill.effectId);
      }
      // Last Knight normally has no command. Force the battle input path to handle an existing mark too.
      const unit = { uid: p.uid, kind: 'chess', chessId: p.id };
      const marked = Object.assign(Object.create(owner), {
        command: { currentEffectId: focus.effectId },
        commandMarks: [{ round: m.round, uid: p.uid, tag: focus.buffs[0].bbStr.tag }],
      });
      commandBattleInput(marked, [unit]);
      assert.equal(unit.chessId, allowed ? m.gd.goldenIdOf(id) : id);
      assert.equal(p.id, id);
    }
  });

  test(version + ' Last Knight: both grades of 博士投影 refuse every knight before use or replacement', t => {
    const { h, m, ps } = setup(t, version);
    const ctx = makeCtx(m, ps, { kind: 'item', key: 'test' }, 'onEquip');
    const ids = m.gd.visibleChess.filter(id => isKnight(m.gd.chess(id)));
    assert.equal(ids.length, 10);
    const knights = ids.map(id => ps.acquireChess(id));
    const first = knights[0];
    const [row, col] = legalTileFor(m, ps, first.id);
    assert.ok(ps.move(first.uid, { area: 'board', row, col }, 'RIGHT').ok);
    for (const id of ['chess_item_1_01_e_a', 'chess_item_1_02_e_a']) {
      assert.ok(ps.equip(giveItem(m, ps, id, 'temp').uid, first.uid).ok);
    }
    const worn = first.items.map(i => i.uid);
    assert.equal(worn.length, ps.gd.equipSlots(first.id));
    const items = [delayed, immediate].map(id => giveItem(m, ps, id, 'temp'));
    for (const [kills, rank] of [[0, 0], [4, 1], [5, 2], [7, 3]]) {
      for (const [i, knight] of knights.entries()) {
        for (let k = knight.knightKills || 0; k < kills; k++) creditKnightKill(ps, knight.uid);
        for (const item of items) {
          const replaceUid = knight === first ? worn[1] : undefined;
          assert.equal(m.handle(ps.playerId, { t: 'g.equip', itemUid: item.uid, targetUid: knight.uid, replaceUid }).error, 'BAD_TARGET');
          assert.equal(ctx.equipDirect(item.uid, knight.uid), false);
          const op = { kind: 'equip', id: item.id, uid: item.uid, targetId: knight.id, targetUid: knight.uid };
          assert.equal(editInventory(ps, op, true).error, 'BAD_TARGET');
          assert.equal(ps.find(item.uid).piece, item);
        }
        assert.equal(ctx.promote(knight.uid), false);
        assert.equal(knight.id, rank < 2 ? ids[i] : m.gd.goldenIdOf(ids[i]));
        assert.equal(ps.pieceView(knight).knightStars, rank);
        assert.equal(ps.pieceView(knight).knightKills, kills);
        assert.deepEqual(knight.items.map(it => it.uid), knight === first ? worn : []);
      }
      for (const item of items) assert.equal(itemTarget(m, ps, item), null);
    }
    h.invariants();
  });

  test(version + ' Last Knight: 升华 skips a knight, both 博士投影 grades still work on outsiders and other players', t => {
    const { h, m, ps, other } = setup(t, version);
    applyCard(m, ps, { kind: 'tactic', id: 'allybuff_select_6', team: false });
    const nextElite = () => ps.effects.find(e => e.key === 'effect:builtin_next_buy_elite');
    const knightId = ps.shop.slots[0].id;
    assert.ok(isKnight(m.gd.chess(knightId)));
    assert.ok(ps.buy(0).ok);
    const knight = ps.allChess().find(p => p.id === knightId);
    assert.ok(knight && nextElite());
    ps.renown = 2;
    assert.ok(knightShopAction(ps, 'external').ok);
    const outsideId = ps.shop.slots[0].id;
    assert.ok(ps.buy(0).ok);
    assert.ok(ps.someChess(p => p.id === m.gd.goldenIdOf(outsideId)));
    assert.equal(nextElite(), undefined);

    const outsiders = m.gd.visibleChess.filter(id => m.pool.has(id) && !isKnight(m.gd.chess(id)) && m.gd.goldenIdOf(id) && id !== outsideId);
    const knights = m.gd.visibleChess.filter(id => isKnight(m.gd.chess(id)));
    const checks = [];
    for (const [owner, ids] of [[ps, outsiders], [other, knights]]) {
      for (const [i, itemId] of [delayed, immediate].entries()) {
        const piece = owner.acquireChess(ids[i]);
        assert.ok(piece, ids[i]);
        const item = giveItem(m, owner, itemId);
        assert.ok(owner.equip(item.uid, piece.uid).ok);
        const elite = m.gd.goldenIdOf(ids[i]);
        assert.equal(piece.id, itemId === delayed ? ids[i] : elite);
        checks.push({ owner, piece, item, elite });
      }
    }
    h.toPrep(2);
    assert.equal(knight.id, knightId);
    for (const { owner, piece, item, elite } of checks) {
      assert.equal(piece.id, elite);
      assert.ok(!owner.find(item.uid));
    }
    h.invariants();
  });
}
