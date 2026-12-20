import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { BOND_LAYER_CAP } from '../../shared/constants.js';
import { UNITED } from '../../shared/united.js';
import { give, makeMatch } from './harness.js';

function setup(t, version, band = UNITED) {
  const h = makeMatch({ mode: 'solo', difficulty: 'FUNNY', data: getVersionData(version), seed: 1, fake: true });
  t.after(() => { h.m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.start().toPrep(1, { band });
  const ps = h.ps('p_0');
  assert.equal(ps.bandId, band);
  return { m: h.m, ps };
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(`${version} 团结一心 converts only own temporary Ursus layers at the next preparation`, (t) => {
    const { m, ps } = setup(t, version);
    ps.layers.ursusShip = 100;
    ps.recompute();
    m.lastResults.set(ps.playerId, { tempLayerGains: { ursusShip: 19, yanShip: 60 } });
    // Even a spurious receipt from the joint field cannot add to the personal balance.
    m.settle({ helpers: [ps], leakers: [], notReentered: new Map() },
      { perPlayer: { [ps.playerId]: { tempLayerGains: { ursusShip: 80 } } } });
    assert.equal(ps.layers.ursusShip, 100);
    assert.equal(ps.tempLayers.ursusShip, 19);
    m.enterPrep();
    assert.equal(ps.layers.ursusShip, 105);
    assert.equal(ps.layers.yanShip || 0, 0);
    assert.equal(ps.tempLayers, undefined);
    m.enterPrep();
    assert.equal(ps.layers.ursusShip, 105, 'never convert the same balance twice');
  });

  test(`${version} 团结一心 consumes its share before 折桠 and 乌啾 draw from the same pool`, (t) => {
    const { m, ps } = setup(t, version);
    give(m, ps, 'chess_char_1_01_a', 'board', [10, 4]);
    give(m, ps, 'chess_char_3_03_a', 'board', [10, 5]);
    ps.tempLayers = { ursusShip: 10 };
    m.enterPrep();
    assert.equal(ps.layers.ursusShip, 7, '3 from the strategy, 2 from each operator');
    ps.tempLayers = { ursusShip: 4 };
    m.enterPrep();
    assert.equal(ps.layers.ursusShip, 11, 'no more than four temporary layers remained');
  });

  test(`${version} 团结一心 rounds down per round, honors the permanent cap and stays owner-only`, (t) => {
    const { m, ps } = setup(t, version);
    for (let i = 0; i < 2; i++) {
      ps.tempLayers = { ursusShip: 3 };
      m.enterPrep();
      assert.equal(ps.layers.ursusShip || 0, 0);
    }
    ps.layers.ursusShip = BOND_LAYER_CAP - 1;
    ps.tempLayers = { ursusShip: 100 };
    m.enterPrep();
    assert.equal(ps.layers.ursusShip, BOND_LAYER_CAP);
    const other = setup(t, version, 'band_sarkazb');
    other.ps.tempLayers = { ursusShip: 100 };
    other.m.enterPrep();
    assert.equal(other.ps.layers.ursusShip || 0, 0);
  });

  test(`${version} 团结一心 highlights only the closing hint in red`, () => {
    const { desc, descRaw } = getVersionData(version).bands[UNITED];
    const hint = '如果并没有背水一战的话……';
    assert.equal(descRaw, desc.replace(hint, `<@autochess.red>${hint}</>`));
    assert.match(desc, /个人生命每少1点，增派2名。矿工无法接受治疗或回复生命。/);
    assert.match(desc, /回防/);
    assert.match(desc, /【乌萨斯】临时层数的30%转为固定层数/);
    assert.equal(desc.split('\n').at(-1), hint);
    assert.equal(desc.match(/背水一战/g)?.length, 1);
  });
}
