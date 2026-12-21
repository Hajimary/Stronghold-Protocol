import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderInfo } from '../../public/js/render/app/info.js';

globalThis.PIXI ||= { Container: class {}, Graphics: class {}, Sprite: class {} };
const { UnitView } = await import('../../public/js/render/units.js');

test('knight badges reuse one HUD node, light three stars independently and hide on roster changes', () => {
  const fills = [], outlines = [], rects = [], nodes = [];
  class Graphics {
    clear() { fills.length = outlines.length = rects.length = 0; }
    lineStyle() {}
    beginFill(color) { fills.push(color); }
    endFill() {}
    drawPolygon(points) { outlines.push(points); }
    drawRect(x, y, w, h) { rects.push({ x, y, w, h }); }
  }
  const v = Object.assign(Object.create(UnitView.prototype), { P: { Graphics }, prep: true, hud: { addChild(n) { nodes.push(n); } } });
  v.setKnightRank(undefined);
  assert.equal(nodes.length, 0);
  for (const rank of [0, 1, 2, 3]) {
    v.setKnightRank(rank);
    assert.equal(nodes.length, 1);
    assert.equal(fills.length, 3);
    assert.equal(fills.filter(x => x === 0xffcc46).length, rank);
    assert.equal(outlines.length, 6);
    assert.ok(outlines.every(p => p.length === 20 && p.every(Number.isFinite)));
  }
  v.setKnightRank(3, 0.5);
  assert.equal(rects.at(-1).w, 23);
  v.setKnightRank(3, 0);
  assert.equal(rects.at(-1).w, 1);
  v.setKnightRank(undefined);
  assert.equal(nodes[0].visible, false);
  v.setKnightRank(3, 0);
  assert.equal(nodes[0].visible, true);
});

test('reconnect and observation keep zero stars as well as elite status', () => {
  const info = { id: 1, kind: 'op', side: 'ally', defId: 'chess_char_5_11_a', ownerId: 'p_0', x: 1, y: 2, maxHp: 500 };
  assert.equal(renderInfo(info).knightStars, undefined);
  for (const knightStars of [0, 1, 2, 3]) assert.equal(renderInfo({ ...info, knightStars }).knightStars, knightStars);
});
