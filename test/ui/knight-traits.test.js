import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isKnight, knightStars } from '../../shared/lastKnight.js';
import { data } from '../../public/js/data.js';
import { BondChips, ChessDetail, GarrisonBlock, resolveDetail } from '../../public/js/ui/detailPanel.js';
import { BondPopup } from '../../public/js/ui/bondStrip.js';
import { popupView } from '../../public/js/ui/watchBonds.js';
import { KnightTraits, knightTraits } from '../../public/js/ui/knightTraits.js';

function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  yield* walk(v.props?.children);
}
const rank = kills => ({ knightKills: kills, knightStars: knightStars(kills) });
const piece = (c, kills) => ({ kind: 'chess', uid: 7, id: c.chessId, ...rank(kills) });
function panelBlocks(detail) {
  const panel = ChessDetail({ ...detail, bonds: [] });
  const blocks = [...walk(panel)].filter(v => v.type === GarrisonBlock);
  return blocks.flatMap(g => [...walk(GarrisonBlock(g.props))].filter(v => v.type === KnightTraits));
}

for (const period of ['v3_1', 'v3_1_1']) {
  test(period + ': Flametail rank grants one Precision member and one chip, distinct from a morph pairing', t => {
    const read = key => JSON.parse(readFileSync(new URL('../../data/versions/act3autochess-' + period + '/' + key + '.json', import.meta.url)));
    const chess = read('chess'), bonds = read('bonds'), items = read('items');
    data.setContent({ id: 'rank-bond-' + period, values: { chess, bonds, items } });
    t.after(() => data.setContent(null));
    const c = chess.chess_char_5_24_a;
    const pair = [Object.values(items).find(i => i.canGiveBond), Object.values(items).find(i => i.giveBondId === 'preciShip')].map(i => ({ id: i.id }));
    const open = { id: 'preciShip', ownerId: 'p1' };
    const chips = detail => [...walk(ChessDetail({ ...detail, bonds: [] }))].find(v => v.type === BondChips).props;
    const members = (priv, onMember) => [...walk(BondPopup({ bondId: open.id, priv, onMember }))].filter(v => v.key === c.baseId);
    const fresh = piece(c, 0), promoted = piece(c, 3);
    assert.equal(members({ hand: [fresh] }).length, 0);
    assert.equal(chips({ chess: c }).bondIds.includes(open.id), false, 'no rank on a shop preview');
    assert.deepEqual(chips({ chess: c, piece: { ...fresh, items: pair } }).granted, [open.id]);
    for (const area of ['hand', 'board']) {
      const p = { ...promoted, items: area === 'board' ? pair : [] };
      let target;
      const [row, duplicate] = members({ [area]: [p] }, (id, items, si, diy, knight) => { target = { kind: 'chess', id, items, knight }; });
      assert.ok(row && !duplicate);
      assert.match(row.props.class, area === 'hand' ? /is-owned/ : /is-on/);
      assert.doesNotMatch(row.props.class, /is-granted/);
      row.props.onClick();
      const detail = resolveDetail(target, new Map([[p.uid, { piece: p }]]), { priv: { playerId: 'p1' } });
      const spectator = resolveDetail({ ...target, owner: 'p1' }, new Map());
      for (const d of [detail, spectator, { chess: c, piece: p }, { chess: c, piece: fresh, knight: p }]) {
        assert.deepEqual(chips(d).bondIds, [...c.bonds, open.id]);
        assert.deepEqual(chips(d).granted, []);
      }
    }
    const priv = { playerId: 'p1', hand: [fresh], board: [] };
    const unit = { kind: 'op', uid: fresh.uid, ownerId: 'p1', defId: c.chessId, ...rank(3) };
    const knights = new Map([[unit.uid, unit]]);
    assert.equal(members(popupView({ open, priv, myId: 'p1', knights }).priv).length, 1, 'live promotion');
    assert.equal(members(priv).length, 0, 'inventory unchanged until settlement');
    assert.equal(members(popupView({ open, myId: 'p2', field: { units: [{ ...unit, area: 'hand' }] } }).priv).length, 1, 'prep scout');
    assert.equal(members(popupView({ open, myId: 'p2', field: { units: [] }, knights }).priv).length, 1, 'observed spawn');
    assert.equal(members(popupView({ open: { ...open, ownerId: 'p3' }, myId: 'p2', field: { units: [] }, knights }).priv).length, 0);
    assert.ok(!bonds.preciShip.visibleMembers.includes(c.baseId));
  });

  test(period + ': only owned Last Knight units get one star table inside the original trait', t => {
    const read = key => JSON.parse(readFileSync(new URL('../../data/versions/act3autochess-' + period + '/' + key + '.json', import.meta.url)));
    const chess = read('chess');
    data.setContent({ id: 'stars-' + period, values: { chess, garrisons: read('garrisons') } });
    t.after(() => data.setContent(null));
    const knights = Object.values(chess).filter(isKnight);
    assert.equal(knights.length, 20);
    const tiers = new Map();
    for (const c of knights) {
      const kills = c.isGolden ? 5 : 0;
      const blocks = panelBlocks({ chess: c, piece: piece(c, kills) });
      assert.equal(blocks.length, 1, c.name);
      const { rows } = blocks[0].props.traits;
      assert.equal(rows.length, 3);
      assert.ok(rows.every(r => r.text.length > 4));
      if (tiers.has(c.charId)) assert.deepEqual(rows.map(r => r.text), tiers.get(c.charId));
      tiers.set(c.charId, rows.map(r => r.text));
      assert.equal(panelBlocks({ chess: c }).length, 0, 'shop / handbook');
      assert.equal(panelBlocks({ chess: c, piece: { kind: 'chess', id: c.chessId } }).length, 0, 'ordinary strategy');
      assert.equal(panelBlocks({ chess: { ...c, isDiy: true }, piece: piece(c, kills) }).length, 0, 'DIY');
    }
    assert.equal(new Set([...tiers.values()].map(r => r[0])).size, 10);
    assert.equal(new Set([...tiers.values()].map(r => r[2])).size, 10);
    const other = Object.values(chess).find(c => !isKnight(c));
    assert.equal(knightTraits({ ...other, bonds: ['kazimierzShip'] }, rank(7)), null, 'equipment cannot grant promotion');
    const c = knights.find(c => !c.isGolden);
    const pieces = new Map([[7, { piece: piece(c, 2) }]]);
    const own = resolveDetail({ kind: 'piece', uid: 7 }, pieces);
    assert.equal(panelBlocks(own)[0].props.traits.kills, 2);
    const unit = { id: 4, uid: 7, defId: c.chessId, kind: 'op', ...rank(5) };
    for (const index of [pieces, new Map()]) {
      const detail = resolveDetail({ kind: 'unit', unit }, index);
      assert.equal(panelBlocks(detail)[0].props.traits.kills, 5, 'unit progress beats the pre-battle card');
    }
    assert.equal(panelBlocks(resolveDetail({ kind: 'chess', id: c.chessId }, pieces)).length, 0, 'a preview has no progress');
  });
}

test('0 → 3 → 5 → 7 personal kills, retained elite, replaced first rank and no 8/7 display', () => {
  const c = { charId: 'char_237_gravel', bonds: ['kazimierzShip'] };
  for (const [kills, next, active] of [[0, 3, []], [2, 3, []], [3, 5, [1]], [4, 5, [1]], [5, 7, [1, 2]],
    [6, 7, [1, 2]], [7, undefined, [2, 3]], [8, undefined, [2, 3]]]) {
    const traits = knightTraits(c, rank(kills));
    assert.equal(traits.next, next);
    assert.deepEqual(traits.rows.map(r => r.goal), [3, 5, 7]);
    assert.deepEqual(traits.rows.filter(r => r.active).map(r => r.stars), active);
    assert.equal(traits.rows[0].replaced, kills >= 7);
    const view = [...walk(KnightTraits({ traits }))];
    assert.equal(view.find(v => v.props?.role === 'status').props.children,
      next ? '悬赏经验 ' + kills + ' / ' + next : '悬赏经验 ' + kills + ' · 已满星');
  }
});

test('Młynar keeps the assist row at three stars, while Nearl and Degenbrecher upgrade their first row', () => {
  const rows = charId => knightTraits({ charId, bonds: ['kazimierzShip'] }, rank(7)).rows;
  const m = rows('char_4064_mlynar');
  assert.ok(m.every(row => row.active && !row.replaced));
  assert.match(m[0].text, /专属委托目标.*击杀者获得1资金.*无需部署/);
  assert.match(m[2].text, /5个百分点.*技能结束后.*200%/);
  const d = rows('char_4116_blkkgt');
  assert.ok(d[0].replaced && d[2].active);
  assert.match(d[0].text, /-5%/);
  assert.match(d[2].text, /-10%/);
  assert.doesNotMatch(d[2].text, /延长/);
  const n = rows('char_1014_nearl2');
  assert.ok(n[0].replaced && n[2].active);
  assert.match(n[2].text, /重置.*技能期间.*二连击/);
  assert.doesNotMatch(n[2].text, /全场/);
});
