import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getData, getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { specBounds } from '../../server/match/fields.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { diyRecord } from '../../shared/diy.js';
import { COLUMBIA_BOND as BOND, COLUMBIA_IDS, installColumbiaFiles } from '../../shared/columbiaRoster.js';
import { columbiaReport } from '../../public/js/screens/sweep.js';
import { makeBattle } from '../helpers/battleHarness.js';
import { give, makeMatch } from './harness.js';

const ids = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const unit = (data, name, elite = false) =>
  Object.values(data.chess).find(c => c.name === name && c.isGolden === elite).chessId;

function setup(t, data) {
  const h = makeMatch({ mode: 'solo', modeId: 'mode_single_12', seed: 6, data, fake: true }).start();
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  h.toPrep(1, { band: data.config.bandDraft.timeoutBandId });
  const ps = h.ps('p_0');
  ps.board.clear();
  ps.hand.fill(null);
  ps.temp.fill(null);
  ps.layers = {};
  ps.bandId = null;
  ps.recompute();
  const place = (name, col, elite = false, row = 1) =>
    give(m, ps, unit(data, name, elite), 'board', [row, col]);
  return { m, ps, place, layers: () => ps.layers[BOND] ?? 0 };
}

test('Columbia is absent from legacy seasons', () => {
  assert.ok(!getData().bonds[BOND]);
  for (const id of ['act1autochess', 'act2autochess@V2_1']) assert.ok(!getVersionData(id).bonds[BOND]);
});

for (const id of ids) {
  const data = getVersionData(id);
  test(id + ' Columbia is a core with 19 shop members, 7 DIY and no lost original bonds or traits', () => {
    const gd = new GameData(data, 'mode_multi_abyss');
    const bond = gd.bond(BOND);
    assert.deepEqual(bond.thresholds, [3, 6]);
    assert.equal(bond.isCore, true);
    assert.equal(bond.visibleMembers.length, 19);
    assert.equal(gd.bondIds.filter(i => gd.bond(i).isCore).length, 11);
    assert.ok(data.effects[bond.effectId]);
    assert.ok(Object.values(data.config.modes).every(m => m.activeBondIds.includes(BOND)));
    const diy = Object.entries(data.backups.diy.operators).filter(([, o]) => o.bonds.includes(BOND));
    assert.equal(diy.length, 7);
    const shop = bond.visibleMembers.map(x => gd.chess(x).charId);
    assert.deepEqual(new Set([...shop, ...diy.map(([c]) => c)]), new Set(COLUMBIA_IDS));
    for (const base of bond.visibleMembers) {
      for (const key of [base, gd.goldenIdOf(base)]) {
        const rec = gd.chess(key);
        assert.deepEqual(rec.bonds.filter(b => b === BOND), [BOND]);
        assert.ok(rec.garrisonIds.length > 1);
        const g = gd.garrison(rec.garrisonIds.at(-1));
        assert.ok(g.desc && !g.desc.includes('{'));
        assert.equal(g.columbiaTrait, rec.charId);
      }
    }
    const { regular, custom } = columbiaReport(bond.visibleMembers.map(x => gd.chess(x)), data);
    assert.deepEqual([regular.length, custom.length], [19, 7]);
    for (const row of [...regular, ...custom]) assert.ok(row.normal && row.elite);
    const jack = regular.find(x => x.rec.name === '杰克');
    assert.match(jack.normal, /弱点伤害/);
    assert.match(jack.elite, /普通攻击.*哥伦比亚/);
    const magallan = custom.find(x => x.rec.name === '麦哲伦');
    assert.match(magallan.elite, /重力弹.*20层/);
    assert.deepEqual(gd.chess(unit(data, '塞雷娅')).bonds, ['steadShip', 'emptyShip', BOND]);
    const passenger = gd.chess(unit(data, '异客'));
    assert.equal(gd.bondsExclude(passenger, new Set([BOND])), false);
    assert.equal(gd.bondsExclude(passenger, new Set([BOND, 'sargonShip'])), true);
    for (const [charId] of diy) for (const elite of [false, true]) {
      const rec = diyRecord('chess_char_5_diy1_a', { charId, skillIndex: 0 }, { elite, data });
      assert.deepEqual(rec.bonds, charId === 'char_1028_texas2' ? ['yanShip', 'siracusaShip', BOND] : ['emptyShip', BOND]);
      assert.equal(rec.garrisonIds.length, 1);
      assert.equal(gd.garrison(rec.garrisonIds[0]).columbiaTrait, charId);
      assert.equal(rec.garrisonIds[0].endsWith('_b'), elite);
    }
  });

  test(id + ' browser installation is idempotent and uses the same records as the server', () => {
    const raw = new Map(Object.entries(data));
    raw.set('bonds', Object.fromEntries(Object.entries(data.bonds).filter(([key]) => key !== BOND)));
    const c = unit(data, '杰克');
    raw.set('chess', { ...data.chess, [c]: { ...data.chess[c], bonds: ['raidShip'], garrisonIds: data.chess[c].garrisonIds.slice(0, -1) } });
    installColumbiaFiles(raw);
    const result = raw.get('chess');
    installColumbiaFiles(raw);
    assert.equal(raw.get('chess'), result);
    assert.deepEqual(result[c], data.chess[c]);
    assert.deepEqual(raw.get('bonds')[BOND], data.bonds[BOND]);
  });

  test(id + ' gain, two-copy Astesia merge, activation and bench exclusions', t => {
    const { ps, m, place, layers } = setup(t, data);
    const buy = (name, elite) => ps.acquireChess(unit(data, name, elite));
    buy('霜叶');
    buy('锡人');
    assert.deepEqual([layers(), ps.layers.skillfulShip, ps.layers.investShip], [6, 2, 4]);
    buy('星极');
    assert.equal(layers(), 6);
    assert.equal(buy('星极').id, unit(data, '星极', true));
    assert.equal(layers(), 16);
    buy('星极', true);
    assert.equal(layers(), 16, 'an elite bought directly has not been merged');
    place('蛇屠箱', 1);
    place('杰克', 2);
    place('杰克', 3, true);
    give(m, ps, unit(data, '蛇屠箱', true));
    assert.equal(ps.bonds[BOND].count, 2);
    m.dispatch(ps, 'onPrepEnd');
    assert.equal(layers(), 16);
    place('霜叶', 4);
    assert.equal(ps.bonds[BOND].tier, 1);
    m.dispatch(ps, 'onPrepEnd');
    assert.equal(layers(), 20, 'only the deployed snake grants layers');
    place('锡人', 5);
    place('山', 6);
    place('霍尔海雅', 7);
    assert.equal(ps.bonds[BOND].tier, 2);
  });

  for (const elite of [false, true]) {
    const k = elite ? 2 : 1;
    test(id + ' prep grants use independent caps without clamping the original traits, elite=' + elite, t => {
      const { ps, m, place, layers } = setup(t, data);
      for (const [i, name] of ['罗比菈塔', '涤火杰西卡', '溯光星源', '蛇屠箱', '杰克'].entries()) {
        const p = place(name, i + 1, elite);
        p.items.push(ps.newPiece('item', 'chess_item_1_01_a'));
      }
      ps.round.spent = 34;
      ps.bondCountBonus.arcaneShip = 3;
      ps.recompute();
      m.dispatch(ps, 'onPrepEnd');
      assert.equal(layers(), (6 + 8 + 10 + 4) * k);
      assert.equal(ps.layers.steadShip, (10 + 10 + 4) * k);
      assert.equal(ps.layers.arcaneShip, 18 * k);
    });

    test(id + ' Jackie counts normal attacks, not skill attacks or individual hits, elite=' + elite, t => {
      const chessId = unit(data, '杰克', elite);
      const gd = new GameData(data, 'mode_multi_abyss');
      const players = [{ playerId: 'p', units: [{ uid: 1, chessId }] }];
      assert.equal(specBounds({ players }, gd).players.get('p').layerAllow.get(BOND), 4 * k);
      setGameData(data);
      t.after(() => setGameData(null));
      for (const [kind, active] of [['normal', true], ['normal', false], ['unite', true]]) {
        const h = makeBattle({ data: new DataSource(data), autoFinish: false, kind,
          units: [{ chessId, row: 10, col: 3 }], bonds: { [BOND]: { active, count: active ? 3 : 0, tier: active ? 1 : 0, layers: 0 } } });
        h.step();
        const attacker = h.unit(1);
        const attack = isSkill => h.b.emit('attack', { attacker, targets: [attacker, attacker], isSkill });
        const count = () => h.result().perPlayer.p1.layerGains[BOND] ?? 0;
        attack(true);
        for (let i = 0; i < 3; i++) attack(false);
        assert.equal(count(), 0);
        attack(false);
        const gain = active && kind === 'normal' ? k : 0;
        assert.equal(count(), gain);
        for (let i = 0; i < 24; i++) attack(false);
        assert.equal(count(), 4 * gain);
        assert.deepEqual(h.b.errors, []);
      }
    });
  }
}
