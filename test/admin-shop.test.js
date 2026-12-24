import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { validHostMessage } from '../server/match/host/ipc.js';
import { VERSIONS } from '../shared/versions.js';
import { LAST_KNIGHT, isKnight } from '../shared/lastKnight.js';
import { makeMatch } from './match/harness.js';

const actor = 'Moderator', section = 'shop';
const read = ps => ps.m.adminMatch(ps.playerId, { actor, section });
function save(ps, { phase, round, revision, shop: { level, refreshSeq } }, slots, extra = {}) {
  return ps.m.adminMatch(ps.playerId, { actor, section, phase, round, revision,
    op: { kind: section, level, refreshSeq, slots, ...extra } });
}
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
  assert.ok(!read(ps).shop.chess.some(c => c.id === id));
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
  assert.equal(ps.shop.slots[0].id, id);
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
