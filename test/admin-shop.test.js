import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { commandPlan } from '../server/match/bandCommandEffects.js';
import { registerBuiltins } from '../server/match/builtinMeta.js';
import { makeCtx, MetaRegistry } from '../server/match/effectsMeta.js';
import { validHostMessage } from '../server/match/host/ipc.js';
import { BELLONE } from '../shared/bellone.js';
import { VERSIONS } from '../shared/versions.js';
import { LAST_KNIGHT, isKnight } from '../shared/lastKnight.js';
import { give, giveItem, legalTileFor, makeMatch } from './match/harness.js';

const actor = 'Moderator', section = 'shop';
const read = ps => ps.m.adminMatch(ps.playerId, { actor, section });
function writeShop(ps, { phase, round, revision, shop: { level, refreshSeq } }, edit) {
  return ps.m.adminMatch(ps.playerId, { actor, section, phase, round, revision,
    op: { kind: section, level, refreshSeq, ...edit } });
}
const save = (ps, view, slots, extra = {}) => writeShop(ps, view, { slots, ...extra });
const setRange = (ps, view, chess = [], items = []) => writeShop(ps, view, { range: { chess, items } });
function fixture(t, { version = 'act3autochess@V3_1_1', band, ...opts } = {}) {
  const data = getVersionData(version);
  const h = makeMatch({ data, seed: 2, fake: true, humans: 2, checkFrames: true, ...opts }).start().toPrep(1, { band });
  t.after(() => {
    h.m.dispose();
    h.sched.dispose();
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });
  const ps = band ? h.m.order.find(p => p.bandId === band) : h.ps('p_0');
  assert.ok(ps);
  return { h, ps, m: h.m, other: h.m.order.find(p => p !== ps) };
}

for (const { id: version } of VERSIONS) {
  test(version + ' a private shop range survives paid and free refreshes, reconnects and round changes', t => {
    const { h, ps, m, other } = fixture(t, { version });
    const before = read(ps), { layout, chess, items } = before.shop;
    const oldRow = structuredClone(ps.shop), oldPeer = structuredClone(other.shop);
    const traffic = [h.sent.length, h.bc.length], rng = m.rngShop.state();
    const id = chess[0].id, item = items[0].id;
    const range = { chess: [id], items: layout.item ? [item] : [] };
    assert.deepEqual(before.shop.range, { chess: [], items: [] });
    const saved = writeShop(ps, before, { range: structuredClone(range) });
    assert.ok(saved.ok);
    assert.ok(validHostMessage({ type: 'reply', matchId: 'one', id: 1, result: saved }));
    assert.deepEqual(saved.shop.range, range);
    saved.shop.range.chess.length = 0;
    assert.deepEqual(read(ps).shop.range, range);
    assert.deepEqual(read(other).shop.range, before.shop.range);
    assert.deepEqual(ps.shop, oldRow);
    assert.deepEqual([h.sent.length, h.bc.length], traffic);
    assert.equal(m.rngShop.state(), rng);
    const expected = [...Array(layout.chess).fill(id), ...Array(layout.item).fill(item)];
    const funds = ps.funds;
    assert.ok(ps.refresh().ok);
    assert.equal(ps.funds, funds - ps.gd.refreshPrice);
    assert.deepEqual(ps.shop.slots.map(s => s?.id), expected);
    assert.deepEqual(other.shop, oldPeer);
    m.onDisconnect(ps.playerId);
    m.onReconnect(ps.playerId);
    ps.shop.freeRefreshes = 1;
    assert.ok(ps.refresh().ok);
    assert.equal(ps.funds, funds - ps.gd.refreshPrice);
    assert.deepEqual(ps.shop.slots.map(s => s?.id), expected);
    h.toPrep(2);
    assert.deepEqual(ps.shop.slots.map(s => s?.id), expected);
    assert.deepEqual(read(ps).shop.range, range);
    assert.equal(setRange(ps, saved).error, 'STALE_MATCH');
    h.invariants();
  });

  test(version + ' private one-shot shop overrides preserve normal empty positions, spending and random sequence', t => {
    const { h, ps, m, other } = fixture(t, { version });
    const { ps: control } = fixture(t, { version });
    const old = structuredClone(ps.shop), peer = structuredClone(other.shop);
    const traffic = [h.sent.length, h.bc.length], state = m.rngShop.state();
    const before = read(ps);
    assert.equal(m.adminMatch(ps.playerId, { actor }).canEditShop, true);
    assert.ok(validHostMessage({ type: 'reply', matchId: 'one', id: 1, result: before }));
    const draft = before.shop;
    assert.deepEqual(draft.layout, old.layout);
    assert.deepEqual(draft.slots, old.slots.map(() => null));
    assert.ok(control.refresh().ok);
    const positions = draft.slots.slice();
    const operator = draft.chess.find(c => c.id !== control.shop.slots[1].id);
    positions[1] = operator.id;
    if (draft.layout.item) positions[draft.layout.chess] = draft.items.find(c => c.id !== control.shop.slots.at(-1).id).id;
    const saved = save(ps, before, positions);
    assert.deepEqual(saved.shop.slots, positions);
    saved.shop.slots[1] = null;
    assert.deepEqual(read(ps).shop.slots, positions);
    assert.deepEqual(read(other).shop.slots, draft.slots);
    assert.deepEqual(ps.shop, old);
    assert.deepEqual([h.sent.length, h.bc.length], traffic);
    assert.equal(m.rngShop.state(), state);
    assert.equal(save(ps, before, positions).error, 'STALE_PIECE');
    assert.ok(m.handle(ps.playerId, { t: 'g.refresh' }).ok);
    assert.deepEqual(ps.shop.slots.map(s => s.id), positions.map((id, i) => id ?? control.shop.slots[i].id));
    assert.equal(ps.shop.slots[1].basePrice, operator.price);
    assert.equal(ps.funds, control.funds);
    assert.equal(ps.shop.refreshSeq, old.refreshSeq + 1);
    assert.equal(m.rngShop.state(), control.m.rngShop.state());
    assert.deepEqual(other.shop, peer);
    assert.deepEqual(read(ps).shop.slots, draft.slots);
    assert.equal(save(ps, saved, positions).error, 'STALE_PIECE');
    assert.ok(ps.refresh().ok && control.refresh().ok);
    assert.deepEqual(ps.shop, control.shop);
    h.invariants();
  });
}

test('range edits preserve earlier one-shot picks, and later pins override the range exactly once', t => {
  const { ps, h } = fixture(t);
  const view = read(ps), { chess, items, slots } = view.shop;
  const [a, b, c] = chess.map(row => row.id), [item, other] = items.map(row => row.id);
  const plan = [a, b, null, item];
  const saved = setRange(ps, save(ps, view, plan), [c], [other]);
  assert.deepEqual(saved.shop.slots, plan);
  assert.deepEqual(saved.shop.chess, chess);
  assert.deepEqual(saved.shop.items, items);
  ps.funds = 50;
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [a, b, c, item]);
  assert.ok(save(ps, read(ps), [null, a, null, item]).ok);
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [c, a, c, item]);
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [c, c, c, other]);
  const consumed = read(ps);
  assert.deepEqual(consumed.shop.slots, slots);
  assert.deepEqual(consumed.shop.range, { chess: [c], items: [other] });
  const cleared = setRange(ps, consumed);
  assert.deepEqual(cleared.shop.range, view.shop.range);
  assert.deepEqual(cleared.shop.chess, chess);
  assert.deepEqual(cleared.shop.items, items);
  assert.ok(ps.refresh().ok);
  assert.ok(ps.shop.slots.some(s => s?.kind === 'chess' && s.id !== c));
  h.invariants();
});

test('leaving either category unselected keeps the ordinary random draws for that category', t => {
  const { ps } = fixture(t), { ps: control } = fixture(t);
  const view = read(ps), { chess, items } = view.shop;
  const op = chess[0].id, item = items[0].id;
  assert.ok(setRange(ps, view, [op]).ok);
  assert.ok(ps.refresh().ok && control.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [op, op, op, control.shop.slots[3].id]);
  assert.ok(setRange(ps, read(ps), [], [item]).ok);
  assert.ok(ps.refresh().ok && control.refresh().ok);
  assert.deepEqual(ps.shop.slots.slice(0, 3), control.shop.slots.slice(0, 3));
  assert.equal(ps.shop.slots[3].id, item);
  assert.ok(setRange(ps, read(ps)).ok);
  assert.ok(ps.refresh().ok && control.refresh().ok);
  assert.deepEqual(ps.shop, control.shop);
});

test('a range accepts future tiers but only unlocked goods can appear, including after a level change', t => {
  const { ps, h } = fixture(t), { ps: control } = fixture(t);
  const view = read(ps), { rangeChoices } = view.shop;
  const op = rangeChoices.chess.find(c => c.tier === 2);
  const item = rangeChoices.items.find(i => i.tier === 2);
  const saved = setRange(ps, view, [op.id], [item.id]);
  assert.deepEqual(saved.shop.chess, view.shop.chess);
  assert.deepEqual(saved.shop.items, view.shop.items);
  ps.funds = 100;
  assert.ok(ps.refresh().ok && control.refresh().ok);
  assert.deepEqual(ps.shop, control.shop);
  assert.equal(setRange(ps, saved).error, 'STALE_PIECE');
  const old = read(ps);
  assert.ok(ps.levelUp().ok);
  assert.equal(setRange(ps, old).error, 'STALE_PIECE');
  assert.deepEqual(ps.shop.slots, control.shop.slots.toSpliced(3, 0, null));
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [op.id, op.id, op.id, op.id, item.id]);
  assert.deepEqual(ps.shop.slots.map(s => s.basePrice), [op.price, op.price, op.price, op.price, item.price]);
  h.invariants();
});

test('frozen cards survive a range change and only newly filled slots use the range', t => {
  const { ps, h } = fixture(t);
  const old = ps.shop.slots.map(s => s.id);
  const view = read(ps);
  const op = view.shop.chess.find(c => !old.includes(c.id)).id;
  const item = view.shop.items.find(c => !old.includes(c.id)).id;
  ps.funds = 50;
  assert.ok(ps.freeze().ok);
  assert.ok(setRange(ps, read(ps), [op], [item]).ok);
  assert.ok(ps.buy(1).ok);
  h.toPrep(2);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), old.with(1, op));
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [op, op, op, item]);
  h.invariants();
});

test('stock shortages fall back per category, restocking restores picks and unrelated recruitment still works', t => {
  const { ps, m, h, other } = fixture(t);
  const view = read(ps);
  const [a, b] = view.shop.chess.map(c => c.id), item = view.shop.items[0].id;
  const stock = m.pool.left(a), copies = m.itemPool.left(item);
  assert.ok(setRange(ps, view, [a], [item]).ok);
  assert.equal(m.pool.left(a), stock);
  assert.equal(m.itemPool.left(item), copies);
  const ctx = makeCtx(m, ps, { key: 'item' }, 'onEquip');
  assert.equal(ctx.rollChess({ filter: id => id === b }), b);
  assert.ok(ctx.rollItem({ maxTier: 1, exclude: [item] }));
  assert.equal(m.pool.take(a, stock), stock);
  assert.ok(ps.refresh().ok);
  assert.ok(ps.shop.slots.slice(0, 3).every(s => s?.kind === 'chess' && s.id !== a));
  assert.equal(ps.shop.slots[3].id, item);
  assert.ok(Number.isFinite(copies) && copies > 0);
  for (let i = 0; i < copies; i++) assert.ok(other.acquireItem(item));
  assert.equal(m.itemPool.left(item), 0);
  assert.ok(ps.refresh().ok);
  assert.ok(ps.shop.slots.slice(0, 3).every(s => s?.kind === 'chess' && s.id !== a));
  assert.ok(ps.shop.slots[3]?.kind === 'item' && ps.shop.slots[3].id !== item);
  const out = read(ps);
  assert.deepEqual(out.shop.range, { chess: [a], items: [item] });
  assert.deepEqual(out.shop.chess, view.shop.chess.filter(c => c.id !== a));
  assert.deepEqual(out.shop.items, view.shop.items.filter(c => c.id !== item));
  assert.equal(m.pool.give(a, stock), stock);
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.slice(0, 3).map(s => s?.id), [a, a, a]);
  assert.ok(ps.shop.slots[3]?.kind === 'item' && ps.shop.slots[3].id !== item);
  h.invariants();
});

test('multiple allowed choices stay random through bond guarantees and command replacements', t => {
  const { ps, h, m } = fixture(t, { band: BELLONE, seed: 30 });
  const view = read(ps);
  const chess = ['siracusaShip', 'kjeragShip'].map(bond =>
    view.shop.chess.find(c => ps.gd.chess(c.id).bonds.includes(bond)).id);
  const items = view.shop.items.slice(0, 2).map(i => i.id);
  assert.equal(new Set(chess).size, 2);
  assert.equal(items.length, 2);
  assert.ok(setRange(ps, view, chess, items).ok);
  ps.shop.bondRefresh = [{ bond: 'kjeragShip', count: 2 }];
  ps.shop.freeRefreshes = 12;
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    assert.ok(ps.refresh().ok);
    assert.equal(ps.shop.specialRefresh, i === 0);
    for (const s of ps.shop.slots) seen.add(s.id);
  }
  assert.deepEqual(seen, new Set([...chess, ...items]));
  const ctx = makeCtx(m, ps, { key: 'command' }, 'onCommand');
  const oldItem = ps.shop.slots[3].id;
  commandPlan(ps, { buffs: [{ key: 'skill_change_shop_equip' }] }, {}, ctx).apply();
  commandPlan(ps, { buffs: [{ key: 'skill_transform_char_same_tier' }] }, { slot: 1 }, ctx).apply();
  assert.equal(ps.shop.slots[3].id, items.find(id => id !== oldItem));
  assert.ok(chess.includes(ps.shop.slots[1].id));
  const outside = view.shop.chess.find(c => !chess.includes(c.id)).id;
  assert.ok(setRange(ps, read(ps), [outside]).ok);
  ps.shop.bondRefresh = [{ bond: 'kjeragShip', count: 2 }];
  assert.ok(ps.refresh().ok);
  assert.ok(ps.shop.slots.slice(0, 3).every(s => s.id === outside));
  h.invariants();
});

test('a command refresh fills the selected range when its preferred tier is unavailable', t => {
  const { ps, m, h } = fixture(t);
  const view = read(ps), { chess, items, slots } = view.shop;
  const pick = chess[0].id, pin = chess[1].id, item = items[0].id;
  assert.ok(setRange(ps, save(ps, view, slots.with(1, pin)), [pick], [item]).ok);
  const ctx = makeCtx(m, ps, { key: 'command' }, 'onCommand');
  commandPlan(ps, { buffs: [{ key: 'skill_refresh_shop_high_tier', bb: { lv_up: 1 } }] }, {}, ctx).apply();
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [pick, pick, pick, item]);
  assert.equal(read(ps).shop.slots[1], pin);
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [pick, pin, pick, item]);
  h.invariants();
});

for (const [version, ticket] of [['act1autochess', 'chess_item_5_03_e_a'], ['act3autochess@V3_1_1', 'chess_item_5_09_e_a']]) {
  test(version + ' a full item-driven refresh keeps the range even without a shared bond', t => {
    const registry = registerBuiltins(new MetaRegistry(), getVersionData(version));
    const { ps, m, h } = fixture(t, { version, registry });
    const view = read(ps), { chess, items, layout } = view.shop;
    const carrier = give(m, ps, chess[0].id, 'board', legalTileFor(m, ps, chess[0].id));
    const bonds = ps.gd.chess(carrier.id).bonds;
    const pick = chess.find(c => !ps.gd.chess(c.id).bonds.some(b => bonds.includes(b))).id;
    const item = items[0].id;
    assert.ok(setRange(ps, view, [pick], [item]).ok);
    const itemUid = giveItem(m, ps, ticket).uid;
    assert.deepEqual(m.handle(ps.playerId, { t: 'g.equip', itemUid, targetUid: carrier.uid }), { ok: true });
    const expected = ps.shop.slots.map((_, i) => version === 'act1autochess' || i < layout.chess ? pick : item);
    assert.deepEqual(ps.shop.slots.map(s => s?.id), expected);
    h.invariants();
  });
}

test('invalid ranges cannot overwrite either saved setting or bypass a stale editor', t => {
  const { ps, m } = fixture(t, { modeId: 'mode_multi_hard' });
  const view = read(ps), { slots, chess, items } = view.shop;
  const a = chess[0].id, item = items[0].id;
  const plan = save(ps, view, slots.with(0, a));
  const saved = setRange(ps, plan, [a], [item]);
  assert.equal(setRange(ps, plan).error, 'STALE_PIECE');
  assert.ok(m.pool.banned.length);
  for (const range of [null, [], {}, { chess: [a] }, { items: [] }, { chess: a, items: [] },
    { chess: [a, a], items: [] }, { chess: [], items: [item, item] }, { chess: [item], items: [] },
    { chess: [], items: [a] }, { chess: [m.pool.banned[0]], items: [] }, { chess: ['__proto__'], items: [] },
    { chess: [null], items: [] }, { chess: [], items: Array(1) }, { chess: [], items: [{ id: item }] },
    { chess: [], items: [], extra: 1 }]) {
    assert.equal(writeShop(ps, saved, { range }).error, 'INVALID_EDIT');
  }
  assert.equal(writeShop(ps, saved, { range: saved.shop.range, slots }).error, 'INVALID_EDIT');
  assert.deepEqual(read(ps), saved);
});

test('a knight shop keeps unique renown cards and uses the selected equipment for spare slots', t => {
  const { ps, h } = fixture(t, { band: LAST_KNIGHT, seed: 1, modeId: 'mode_multi_hard' });
  const view = read(ps);
  const { id } = view.shop.chess[0], item = view.shop.items[0].id;
  const outside = view.shop.rangeChoices.chess.find(c => c.tier === 1 && !isKnight(ps.gd.chess(c.id))).id;
  assert.ok(setRange(ps, view, [id, outside], [item]).ok);
  ps.renown = 50;
  assert.ok(ps.refresh({ external: true }).ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [outside, outside, outside, item]);
  assert.ok(ps.refresh().ok);
  const index = ps.shop.slots.findIndex(s => s?.id === id);
  assert.equal(ps.shop.slots.filter(s => s?.id === id).length, 1);
  assert.equal(ps.shop.slots.filter(s => s?.id === item).length, 3);
  assert.equal(ps.shop.slots[index].currency, 'renown');
  assert.ok(ps.buy(index).ok);
  assert.ok(ps.refresh().ok);
  assert.ok(ps.shop.slots.every(s => s?.id === item));
  ps.funds = 100;
  assert.ok(ps.levelUp().ok);
  const upgraded = read(ps);
  assert.ok(upgraded.shop.rangeChoices.chess.some(c => c.id === id));
  assert.equal(upgraded.shop.chess.length, 1);
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s?.id), [upgraded.shop.chess[0].id, item, item, item, item]);
  assert.ok(setRange(ps, read(ps)).ok);
  h.invariants();
});

test('invalid or failed actions do not consume a plan, clear restores ordinary rolls', t => {
  const { ps, m } = fixture(t);
  const view = read(ps);
  const { slots, chess, items } = view.shop;
  const pick = slots.with(0, chess[0].id);
  const saved = save(ps, view, pick);
  for (const bad of [[], null, slots.slice(1), slots.with(0, items[0].id), slots.with(3, chess[0].id),
    slots.with(0, '__proto__'), slots.with(1, 42), slots.with(2, ''), slots.with(1, { id: chess[0].id })]) {
    assert.equal(save(ps, saved, bad).error, 'INVALID_EDIT');
  }
  assert.equal(save(ps, saved, pick, { price: 0 }).error, 'INVALID_EDIT');
  assert.equal(save(ps, saved, pick, { kind: 'followers' }).error, 'INVALID_EDIT');
  ps.funds = 0;
  assert.equal(ps.refresh().error, 'NO_FUNDS');
  assert.deepEqual(read(ps).shop.slots, pick);
  assert.ok(save(ps, saved, slots).ok);
  assert.deepEqual(read(ps).shop.slots, slots);
  m.emergencyFrozen = true;
  assert.equal(read(ps).shop, null);
  assert.equal(save(ps, { ...saved, revision: saved.revision + 1 }, slots).error, 'WRONG_PHASE');
  m.emergencyFrozen = false;
  ps.alive = false;
  assert.equal(read(ps).shop, null);
});

test('item position follows the layout after a level-up, applied on a free refresh', t => {
  const { ps, h } = fixture(t);
  ps.funds = 80;
  const view = read(ps);
  const a = view.shop.chess[0].id, b = view.shop.items[0].id;
  const plan = [null, a, a, b];
  const saved = save(ps, view, plan);
  assert.ok(saved.ok && ps.levelUp().ok);
  assert.equal(save(ps, saved, plan).error, 'STALE_PIECE');
  assert.deepEqual(read(ps).shop.slots, [null, a, a, null, b]);
  const funds = ps.funds;
  ps.shop.freeRefreshes = 1;
  assert.ok(ps.refresh().ok);
  assert.equal(ps.shop.freeRefreshes, 0);
  assert.equal(ps.funds, funds);
  assert.deepEqual(ps.shop.slots.slice(1, 3).map(s => s.id), [a, a]);
  assert.equal(ps.shop.slots[3].kind, 'chess');
  assert.equal(ps.shop.slots[4].id, b);
  assert.ok(ps.buy(1).ok);
  assert.ok(ps.buy(4).ok);
  h.invariants();
});

test('a round start applies only to fresh slots and defers frozen equipment and operators independently', t => {
  const { ps, h } = fixture(t);
  ps.funds = 50;
  const old = ps.shop.slots.map(s => s.id);
  const { chess, items } = read(ps).shop;
  const [a, b] = chess.filter(c => !old.includes(c.id)).map(c => c.id);
  const gear = items.find(c => c.id !== old[3]).id;
  assert.ok(ps.freeze().ok);
  assert.ok(ps.buy(1).ok);
  const view = read(ps);
  assert.equal(view.shop.frozen, true);
  assert.ok(save(ps, view, [a, b, null, gear]).ok);
  h.toPrep(2);
  assert.deepEqual(ps.shop.slots.map(s => s.id), [old[0], b, old[2], old[3]]);
  assert.deepEqual(read(ps).shop.slots, [a, null, null, gear]);
  assert.equal(ps.shop.frozen, false);
  assert.ok(ps.refresh().ok);
  assert.equal(ps.shop.slots[0].id, a);
  assert.equal(ps.shop.slots[3].id, gear);
  assert.ok(read(ps).shop.slots.every(id => id === null));
  h.invariants();
});

test('bans, tiers and shared stock are checked again on application without reserving stock', t => {
  const { ps, m, h } = fixture(t, { modeId: 'mode_multi_hard' });
  const view = read(ps);
  const { slots, chess, items, level } = view.shop;
  const higher = [...m.pool.entries.keys()].find(id => ps.gd.tierOf(id) > level);
  const banned = m.pool.banned.find(id => ps.gd.tierOf(id) <= level);
  for (const id of [higher, banned]) {
    assert.ok(id);
    assert.equal(save(ps, view, slots.with(1, id)).error, 'INVALID_EDIT');
  }
  const [a, b] = chess.map(c => c.id);
  const qty = m.pool.left(a);
  assert.ok(save(ps, view, [a, b, null, items[0].id]).ok);
  assert.equal(m.pool.left(a), qty);
  assert.equal(m.pool.take(a, qty), qty);
  const depleted = read(ps);
  assert.equal(depleted.shop.chess.some(c => c.id === a), false);
  assert.equal(depleted.shop.slots[0], a);
  assert.equal(depleted.shop.unavailable[0], chess[0].name);
  assert.equal(save(ps, depleted, slots.with(1, a)).error, 'INVALID_EDIT');
  assert.ok(ps.refresh().ok);
  assert.ok(ps.shop.slots[0] && ps.shop.slots[0].id !== a);
  assert.equal(ps.shop.slots[1].id, b);
  assert.equal(ps.shop.slots[3].id, items[0].id);
  assert.equal(m.pool.give(a, qty), qty);
  assert.deepEqual(read(ps).shop.slots, slots);
  h.invariants();
});

test('personal roster choices belong to one player and a purchase consumes their personal stock', t => {
  const id = 'chess_char_5_diy1_a', charId = 'char_609_acguad';
  const seats = [
    { playerId: 'p_0', seat: 0, name: 'P0', connected: true, diy: { [id]: { charId } } },
    { playerId: 'p_1', seat: 1, name: 'P1', connected: true },
  ];
  const { ps, other, h, m } = fixture(t, { version: 'act2autochess', seats, seed: 11 });
  const early = read(ps);
  assert.ok(!early.shop.chess.some(c => c.id === id));
  assert.equal(early.shop.rangeChoices.chess.find(c => c.id === id)?.charId, charId);
  assert.equal(setRange(other, read(other), [id]).error, 'INVALID_EDIT');
  assert.ok(setRange(ps, early, [id]).ok);
  for (const p of [ps, other]) {
    p.funds = 200;
    while (p.shop.level < 5) assert.ok(p.levelUp().ok);
  }
  const view = read(ps), peer = read(other);
  assert.equal(view.shop.chess.find(c => c.id === id)?.charId, charId);
  const slots = view.shop.slots.with(0, id);
  assert.equal(save(other, peer, slots).error, 'INVALID_EDIT');
  assert.ok(save(ps, view, slots).ok);
  const qty = ps.diyStock.left(id);
  assert.ok(qty > 0 && !m.pool.has(id));
  assert.ok(ps.refresh().ok);
  assert.ok(ps.shop.slots.slice(0, view.shop.layout.chess).every(s => s?.id === id));
  assert.ok(ps.buy(0).ok);
  assert.equal(ps.diyStock.left(id), qty - 1);
  h.invariants();
});

test('Last Knight respects unique offers, renown prices, external rolls and purchased knight exclusions', t => {
  const { ps, h } = fixture(t, { band: LAST_KNIGHT, seed: 1, modeId: 'mode_multi_hard' });
  const view = read(ps), { chess, slots, knight } = view.shop;
  assert.ok(knight && chess.length === 1);
  const [{ id, price, currency }] = chess;
  assert.ok(isKnight(ps.gd.chess(id)));
  assert.equal(currency, 'renown');
  assert.equal(price, 2 * ps.gd.chessPrice(id));
  const plan = slots.with(2, id);
  assert.equal(save(ps, view, plan.with(0, id)).error, 'INVALID_EDIT');
  assert.ok(save(ps, view, plan).ok);
  ps.renown = 50;
  assert.ok(ps.refresh({ external: true }).ok);
  assert.deepEqual(read(ps).shop.slots, plan);
  assert.ok(ps.refresh().ok);
  assert.deepEqual(ps.shop.slots.map(s => s.kind), ['item', 'item', 'chess', 'item']);
  assert.equal(ps.shop.slots[2].id, id);
  const { funds, renown } = ps;
  assert.ok(ps.buy(2).ok);
  assert.deepEqual([ps.funds, ps.renown], [funds, renown - price]);
  assert.ok(!read(ps).shop.chess.some(c => c.id === id));
  h.invariants();
});

test('command and test-only replacement rows do not use the next ordinary roll', t => {
  const { ps, m } = fixture(t, { test: true });
  const view = read(ps);
  const pick = view.shop.chess.find(c => c.id !== ps.shop.slots[0].id);
  const row = ps.shop.slots.map(({ id, kind }) => ({ id, kind }));
  const plan = view.shop.slots.with(0, pick.id);
  assert.ok(save(ps, view, plan).ok);
  assert.equal(m.testReplayable, false);
  ps.rollShop({ skipBondRefresh: true });
  assert.deepEqual(read(ps).shop.slots, plan);
  ps._testShopNext = row;
  ps.funds = 50;
  assert.ok(ps.refresh().ok);
  assert.equal(ps.shop.slots[0].id, row[0].id);
  assert.deepEqual(read(ps).shop.slots, plan);
  assert.ok(ps.refresh().ok);
  assert.equal(ps.shop.slots[0].id, pick.id);
  assert.deepEqual(read(ps).shop.slots, view.shop.slots);
});

test('a combat edit survives a reconnect without restarting combat and is consumed on the next round', t => {
  const { ps, h, m } = fixture(t);
  assert.ok(h.drive(() => m.phase === 'COMBAT'));
  const field = m.fields[0];
  const view = read(ps);
  const plan = view.shop.slots.with(2, view.shop.chess[0].id);
  const saved = save(ps, view, plan);
  assert.ok(saved.ok);
  assert.equal(m.fields[0], field);
  m.onDisconnect(ps.playerId);
  m.onReconnect(ps.playerId);
  assert.deepEqual(read(ps).shop.slots, plan);
  h.toPrep(2);
  assert.equal(ps.shop.slots[2].id, plan[2]);
  assert.deepEqual(read(ps).shop.slots, view.shop.slots);
  assert.equal(save(ps, saved, plan).error, 'STALE_MATCH');
  h.invariants();
});

test('final offers keep slot discounts and special roll markers without rerunning refresh effects', t => {
  const { ps, m } = fixture(t);
  const view = read(ps);
  const { chess, items, slots } = view.shop;
  const plan = slots.with(0, chess[0].id).with(3, items[0].id);
  assert.ok(save(ps, view, plan).ok);
  const dispatch = m.dispatch.bind(m);
  let calls = 0;
  m.dispatch = (p, event, args, options) => {
    const result = dispatch(p, event, args, options);
    if (p === ps && event === 'onRefresh') {
      calls++;
      args.slots[0].id = chess[1].id;
      args.slots[0].frozen = true;
      args.slots[3].basePrice = 0;
    }
    return result;
  };
  ps.shop.bondRefresh = [{ bond: ps.gd.chess(chess[1].id).bonds[0], count: 1 }];
  assert.ok(ps.refresh().ok);
  assert.equal(calls, 1);
  assert.equal(ps.shop.specialRefresh, true);
  assert.equal(ps.shop.bondRefresh, undefined);
  assert.equal(ps.shop.slots[0].id, plan[0]);
  assert.equal(ps.shop.slots[0].frozen, true);
  assert.equal(ps.shop.slots[3].id, plan[3]);
  assert.equal(ps.priceOf(ps.shop.slots[3]), 0);
  const funds = ps.funds;
  assert.ok(ps.buy(3).ok);
  assert.equal(ps.funds, funds);
});
