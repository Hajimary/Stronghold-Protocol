import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { pieceBonds } from '../../server/match/bondsMeta.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { itemTarget } from '../../server/match/bot.js';
import { MetaRegistry } from '../../server/match/effectsMeta.js';
import { COLUMBIA_BOND as BOND } from '../../shared/columbiaRoster.js';
import { giveItem, makeMatch } from './harness.js';

const MUELSYSE = 'chess_char_6_19_a';
const JACKIE = 'chess_char_1_12_a';
const CUORA = 'chess_char_2_12_a';
const FROSTLEAF = 'chess_char_1_13_a';
const DIY = 'chess_char_5_diy1_a';
const PAGER = 'chess_item_4_01_e_a';
const BEACON = 'chess_item_5_02_e_a';
const TAG = 'chess_item_5_08_e_a';
const MORPH = 'chess_item_6_03_e_a';

function prep(t, data, id = MUELSYSE, { rules, seed = 3, teammate = false } = {}) {
  const registry = registerBuiltins(new MetaRegistry(), data);
  const diy = id === DIY ? { [DIY]: { charId: 'char_134_ifrit', skillIndex: 0, uniEquipId: null } } : {};
  const seats = [{ seat: 0, playerId: 'p_0', name: 'P0', isBot: false, connected: true, diy }];
  if (teammate) seats.push({ seat: 1, playerId: 'p_1', name: 'P1', isBot: false, connected: true, diy: {} });
  // Seed 3 leaves Columbia open in both halves. Five distinct members are legal at shop level 2.
  const h = makeMatch({ mode: 'coop', modeId: 'mode_multi_normal', data, registry, seats, rules, seed, fake: true }).start();
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.toPrep(1, { band: data.config.bandDraft.timeoutBandId });
  const ps = h.ps('p_0');
  for (const p of ps.allChess()) ps.returnCopies(p);
  ps.board.clear();
  ps.hand.fill(null);
  ps.temp.fill(null);
  ps.offers.length = 0;
  ps.bandId = null;
  ps.shop.level = 2;
  ps.rollShop();
  const carrier = ps.acquireChess(id, { source: 'test' });
  assert.ok(carrier);
  assert.equal(ps.bonds[BOND].active, false);
  function equip(item) {
    const itemUid = giveItem(m, ps, item).uid;
    assert.deepEqual(m.handle(ps.playerId, { t: 'g.equip', itemUid, targetUid: carrier.uid }), { ok: true });
  }
  return { h, ps, carrier, equip };
}

function checkDraw(ps, cards, count, bond = BOND, distinct = true) {
  assert.equal(cards.length, count);
  if (distinct) assert.equal(new Set(cards.map(c => c.id)).size, count);
  for (const { id } of cards) {
    const rec = ps.gd.chess(id);
    assert.ok(rec.bonds.includes(bond), rec.name);
    assert.ok(rec.tier <= ps.shop.level, rec.name);
  }
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  const data = getVersionData(version);
  for (const [rank, n] of [['a', 1], ['b', 2]]) {
    test(version + ' 简易通讯机 ' + rank + ' uses Columbia as the first bond', t => {
      const { ps, carrier, equip } = prep(t, data);
      equip('chess_item_2_06_e_' + rank);
      assert.deepEqual(ps.gd.chess(carrier.id).bonds, [BOND, 'emptyShip']);
      checkDraw(ps, ps.allChess().filter(p => p.uid !== carrier.uid), n, BOND, false);
    });
  }

  test(version + ' 寻呼模块 reads the selected DIY operator’s Columbia membership', t => {
    const { ps, equip } = prep(t, data, DIY);
    assert.equal(ps.gd.chess(DIY).name, '伊芙利特');
    equip(PAGER);
    checkDraw(ps, ps.offers[0]?.slots ?? [], 3);
  });

  test(version + ' 寻呼模块 on Schwarz still recruits Columbia before Precision', t => {
    const { ps, equip } = prep(t, data, 'chess_char_3_28_a', { seed: 8 });
    equip(PAGER);
    checkDraw(ps, ps.offers[0]?.slots ?? [], 3);
  });

  test(version + ' 人事部记录 prioritizes Columbia in the operator slots only', t => {
    const { ps, equip } = prep(t, data);
    const { chess, item } = ps.gd.shopSlots(ps.shop.level);
    equip('chess_item_5_09_e_a');
    checkDraw(ps, ps.shop.slots.filter(s => s?.kind === 'chess'), chess);
    assert.equal(ps.shop.slots.filter(s => s?.kind === 'item').length, item);
  });

  test(version + ' 佣兵名牌 alone keeps the original first bond for 寻呼模块', t => {
    const { ps, equip } = prep(t, data, FROSTLEAF);
    equip(TAG);
    equip(PAGER);
    checkDraw(ps, ps.offers[0]?.slots ?? [], 3, 'skillfulShip');
  });

  test(version + ' 寻呼模块 follows a live 佣兵名牌 pairing', t => {
    const { ps, carrier, equip } = prep(t, data, FROSTLEAF, { rules: { morphPairing: 'plus' } });
    equip(TAG);
    equip(MORPH);
    equip(PAGER);
    assert.deepEqual(pieceBonds(ps.gd, carrier, ps.m.rules), ['skillfulShip', BOND]);
    checkDraw(ps, ps.offers[0]?.slots ?? [], 3);
  });

  test(version + ' a full carrier recruits with its visible pairing once, then loses the replaced tag', t => {
    const { ps, carrier, equip } = prep(t, data, FROSTLEAF);
    equip(TAG);
    equip(MORPH);
    assert.ok(pieceBonds(ps.gd, carrier, ps.m.rules).includes(BOND));
    equip(PAGER);
    checkDraw(ps, ps.offers[0].slots, 3);
    assert.deepEqual(carrier.items.map(i => i.id), [MORPH]);
    assert.deepEqual(pieceBonds(ps.gd, carrier, ps.m.rules), ['skillfulShip']);
    assert.ok(ps.m.handle(ps.playerId, { t: 'g.reward', idx: 0 }).ok);
    equip(PAGER);
    checkDraw(ps, ps.offers[0].slots, 3, 'skillfulShip');
  });

  test(version + ' auto-play scores the same recruitment bond as the item', t => {
    const { ps, carrier } = prep(t, data, CUORA);
    const other = ps.acquireChess(FROSTLEAF, { source: 'test' });
    const item = giveItem(ps.m, ps, 'chess_item_2_06_e_a');
    const select = (focus, second) => itemTarget(ps.m, ps, item, { focus, second }, false);
    assert.equal(select(BOND, 'skillfulShip').uid, carrier.uid);
    assert.equal(select('steadShip', 'skillfulShip').uid, other.uid);
  });

  test(version + ' 寻呼模块 stops at the last eligible Columbia member', t => {
    const { ps, equip } = prep(t, data, CUORA);
    const pool = ps.m.pool;
    for (const id of data.bonds[BOND].members) if (id !== JACKIE) pool.take(id, pool.left(id));
    equip(PAGER);
    assert.deepEqual(ps.offers[0].slots.map(s => s.id), [JACKIE]);
  });

  test(version + ' 进阶通讯机 cannot recruit from the old bond after exhausting Columbia', t => {
    const { ps, carrier, equip } = prep(t, data, CUORA);
    const pool = ps.m.pool;
    for (const id of data.bonds[BOND].members) pool.take(id, pool.left(id) - (id === JACKIE ? 1 : 0));
    equip('chess_item_2_06_e_b');
    assert.equal(pool.left(JACKIE), 0);
    assert.deepEqual(ps.allChess().filter(p => p.uid !== carrier.uid).map(p => p.id), [JACKIE]);
  });

  test(version + ' 人事部记录 keeps its ordinary fallback once Columbia runs out', t => {
    const { ps, equip } = prep(t, data, CUORA);
    const pool = ps.m.pool;
    for (const id of data.bonds[BOND].members) if (id !== JACKIE) pool.take(id, pool.left(id));
    equip('chess_item_5_09_e_a');
    const cards = ps.shop.slots.filter(s => s?.kind === 'chess');
    assert.equal(cards.length, ps.gd.shopSlots(ps.shop.level).chess);
    assert.equal(cards[0].id, JACKIE);
    assert.equal(cards.filter(s => ps.gd.chess(s.id).bonds.includes(BOND)).length, 1);
  });

  test(version + ' a disabled Columbia cannot be recruited through a morph pairing', t => {
    const { ps, equip } = prep(t, data, 'chess_char_1_05_a', { seed: 1, rules: { morphPairing: 'plus' } });
    assert.ok(ps.m.disabledBonds.includes(BOND));
    equip(TAG);
    equip(MORPH);
    equip(PAGER);
    assert.equal(ps.offers.length, 0);
  });

  test(version + ' 信标 keeps the unrestricted tier pool, original gift and free pick', t => {
    const { ps, carrier, equip, h } = prep(t, data, CUORA, { teammate: true });
    equip(BEACON);
    assert.equal(ps.find(carrier.uid), null);
    const offer = ps.offers[0];
    assert.equal(new Set(offer.slots.map(s => s.id)).size, 2);
    assert.ok(offer.slots.every(s => ps.gd.tierOf(s.id) === 2));
    assert.ok(offer.slots.some(s => !ps.gd.chess(s.id).bonds.includes(BOND)), 'fixed seed still offers other bonds');
    const gift = ps.effects.find(e => e.key === 'effect:builtin_gift');
    assert.equal(gift.params.chessId, CUORA);
    assert.equal(gift.params.toPlayerId, 'p_1');
    assert.deepEqual(gift.params.bonds, data.chess[CUORA].bonds);
    assert.deepEqual(h.m.handle('p_0', { t: 'g.reward', idx: 0 }), { ok: true });
    assert.equal(ps.offers.length, 0);
    h.toPrep(2);
    assert.ok(h.ps('p_1').allChess().some(p => p.id === CUORA));
  });
}
