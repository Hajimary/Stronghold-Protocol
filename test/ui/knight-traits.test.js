import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isKnight, knightStars } from '../../shared/lastKnight.js';
import { data } from '../../public/js/data.js';
import { ChessDetail, GarrisonBlock, resolveDetail } from '../../public/js/ui/detailPanel.js';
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
  test(period + ': only owned Last Knight units get one star table inside the original trait', t => {
    const read = key => JSON.parse(readFileSync(new URL('../../data/versions/act3autochess-' + period + '/' + key + '.json', import.meta.url)));
    const chess = read('chess');
    data.setContent({ id: 'stars-' + period, values: { chess, garrisons: read('garrisons') } });
    t.after(() => data.setContent(null));
    const knights = Object.values(chess).filter(isKnight);
    assert.equal(knights.length, 20);
    const tiers = new Map();
    for (const c of knights) {
      const kills = c.isGolden ? 7 : 0;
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
    assert.equal(knightTraits({ ...other, bonds: ['kazimierzShip'] }, rank(12)), null, 'equipment cannot grant promotion');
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

test('0 → 3 → 7 → 12 personal kills, retained elite, replaced first rank and no 13/12 display', () => {
  const c = { charId: 'char_237_gravel', bonds: ['kazimierzShip'] };
  for (const [kills, next, active] of [[0, 3, []], [2, 3, []], [3, 7, [1]], [6, 7, [1]], [7, 12, [1, 2]],
    [11, 12, [1, 2]], [12, undefined, [2, 3]], [15, undefined, [2, 3]]]) {
    const traits = knightTraits(c, rank(kills));
    assert.equal(traits.next, next);
    assert.deepEqual(traits.rows.map(r => r.goal), [3, 7, 12]);
    assert.deepEqual(traits.rows.filter(r => r.active).map(r => r.stars), active);
    assert.equal(traits.rows[0].replaced, kills >= 12);
    const view = [...walk(KnightTraits({ traits }))];
    assert.equal(view.find(v => v.props?.role === 'status').props.children,
      next ? '悬赏经验 ' + kills + ' / ' + next : '悬赏经验 ' + kills + ' · 已满星');
  }
});
