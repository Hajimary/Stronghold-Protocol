import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KNIGHT_BOND, LAST_KNIGHT } from '../../shared/lastKnight.js';
import { mergeHint, shopBlockReason } from '../../public/js/ui/gameLogic/shop.js';
import { canPlace, placementContext } from '../../public/js/ui/gameLogic/placement.js';
import { actions, onRefreshBusy } from '../../public/js/ui/gameActions.js';
import { net } from '../../public/js/net.js';

const knight = { bandId: LAST_KNIGHT, funds: 0, renown: 4, shop: { level: 2, upgradePrice: 4, refreshPrice: 1 } };
const slot = { kind: 'chess', price: 4, currency: 'renown' };
const reason = (kind, priv = knight, offer = slot) => shopBlockReason(kind, { priv, editable: !priv.ready, slot: offer });

test('only a renown-priced slot checks renown, including a frozen one beside external recruits', () => {
  assert.equal(reason('buy'), null);
  assert.equal(reason('buy', knight, { ...slot, frozen: true }), null);
  assert.equal(reason('buy', { ...knight, renown: 3, funds: 99 }), '声望不足');
  assert.equal(reason('buy', knight, { kind: 'chess', price: 1 }), '资金不足');
  assert.equal(reason('buy', knight, { kind: 'item', price: 1 }), '资金不足');
  assert.equal(reason('refresh'), '资金不足');
  assert.equal(reason('levelUp'), '资金不足');
  assert.equal(reason('buy', knight, { ...slot, sold: true }), '已售出');
});

test('exchange and external recruitment use their own prices and the prep gate', () => {
  assert.equal(reason('renown'), '资金不足');
  assert.equal(reason('renown', { ...knight, funds: 1 }), null);
  for (const action of ['funds', 'external']) {
    assert.equal(reason(action, { ...knight, renown: 1, funds: 99 }), '声望不足');
    assert.equal(reason(action, { ...knight, renown: 2 }), null);
  }
  for (const action of ['renown', 'funds', 'external']) {
    assert.ok(reason(action, { ...knight, funds: 1, bandId: null }));
    assert.ok(reason(action, { ...knight, funds: 1, ready: true }));
    assert.ok(reason(action, { ...knight, funds: 1, alive: false }));
  }
});

test('a frozen shop blocks both paid refreshes for the knight and leaves exchanges available', () => {
  const priv = { ...knight, funds: 1, shop: { ...knight.shop, frozen: true } };
  assert.equal(reason('external', priv), '请先解冻商店');
  assert.equal(reason('refresh', priv), '请先解冻商店');
  assert.equal(reason('refresh', { ...priv, bandId: null }), null);
  assert.equal(reason('renown', priv), null);
  assert.equal(reason('funds', priv), null);
});

test('only the native knights lose the ordinary merge preview', () => {
  const priv = { ...knight, hand: [{ kind: 'chess', id: 'a' }, { kind: 'chess', id: 'a' }] };
  const native = () => ({ charId: 'char_237_gravel', bonds: [KNIGHT_BOND] });
  assert.equal(mergeHint(priv, 'a', native), null);
  assert.ok(mergeHint({ ...priv, bandId: null }, 'a', native));
  assert.ok(mergeHint(priv, 'a', () => ({ charId: 'external' })));
});

test('the drag preview blocks both projection grades on personal knights alone', () => {
  const priv = { ...knight, hand: [{ uid: 1, id: 'a', kind: 'chess' }, { uid: 2, id: 'b', kind: 'item' }] };
  for (const key of ['use_equip_upgrade_char', 'equip_round_start_upgrade_char']) {
    const getItem = () => ({ itemType: 'EQUIP', buffs: [{ key }] });
    const canEquip = (player, charId) => {
      const getChess = () => ({ charId, bonds: [KNIGHT_BOND] });
      return canPlace(placementContext({ priv: player, getChess, getItem, editable: true }), 2, { area: 'hand', idx: 0 }).ok;
    };
    assert.equal(canEquip(priv, 'char_237_gravel'), false);
    assert.equal(canEquip(priv, 'external'), true);
    assert.equal(canEquip({ ...priv, bandId: null }, 'char_237_gravel'), true);
  }
});

test('external recruitment and a normal refresh share one in-flight guard, exchanges do not refresh', async () => {
  const calls = [], busy = [];
  const unsubscribe = onRefreshBusy(value => busy.push(value));
  const previous = net.request;
  let release;
  net.request = (type, fields) => {
    calls.push([type, fields]);
    if (type === 'g.refresh' || fields.action === 'external') return new Promise(resolve => { release = resolve; });
    return Promise.resolve();
  };
  try {
    await actions.knightShop('renown');
    await actions.knightShop('funds');
    const first = actions.knightShop('external');
    assert.equal(await actions.refresh(), false);
    assert.equal(await actions.knightShop('external'), false);
    release();
    assert.ok(await first);
    const second = actions.refresh();
    assert.equal(await actions.knightShop('external'), false);
    release();
    assert.ok(await second);
    assert.deepEqual(calls, [
      ['g.knightShop', { action: 'renown' }], ['g.knightShop', { action: 'funds' }],
      ['g.knightShop', { action: 'external' }], ['g.refresh', {}],
    ]);
    assert.deepEqual(busy, [false, true, false, true, false]);
  } finally { unsubscribe(); net.request = previous; }
});
