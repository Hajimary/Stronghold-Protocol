import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getData, getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { positionTraitsOf, positionTraitValue } from '../../server/match/bot.js';
import { ammoProfile } from '../../server/match/columbia.js';
import { specBounds } from '../../server/match/fields.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData, unitBonds } from '../../server/sim/content/support/index.js';
import { diyRecord } from '../../shared/diy.js';
import { versionById } from '../../shared/versions.js';
import { COLUMBIA_BOND as BOND, COLUMBIA_IDS, installColumbiaFiles } from '../../shared/columbiaRoster.js';
import { morphPairings } from '../../public/js/ui/gameLogic/bonds.js';
import { columbiaReport } from '../../public/js/screens/sweep.js';
import { formatBondEffect, parseRichText, rtClassName } from '../../public/js/ui/richText.js';
import { makeBattle } from '../helpers/battleHarness.js';
import { give, giveItem, makeMatch } from './harness.js';

const ids = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const tags = ['chess_item_5_08_e_a', 'chess_item_5_08_e_b'];
const morph = 'chess_item_6_03_e_a';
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
  return { m, ps, place, layers: () => ps.layers[BOND] ?? 0, sent: h.sent };
}

test('Columbia is absent from legacy seasons', () => {
  assert.ok(!getData().bonds[BOND]);
  for (const id of ['act1autochess', 'act2autochess@V2_1']) assert.ok(!getVersionData(id).bonds[BOND]);
});

for (const id of ids) {
  const data = getVersionData(id);
  test(id + ' Columbia is a core with 13 shop members, 5 DIY and no lost original bonds or traits', () => {
    const gd = new GameData(data, 'mode_multi_abyss');
    const native = JSON.parse(readFileSync(new URL(`../../data/${versionById(id).dir}chess.json`, import.meta.url), 'utf8'));
    for (const name of ['蛇屠箱', '锡人']) for (const elite of [false, true]) {
      const key = unit(data, name, elite);
      assert.deepEqual(data.chess[key], native[key], name);
    }
    const bond = gd.bond(BOND);
    assert.deepEqual(bond.thresholds, [3, 6]);
    assert.equal(bond.isCore, true);
    assert.equal(bond.visibleMembers.length, 13);
    assert.deepEqual(bond.members, bond.visibleMembers);
    assert.equal(gd.bondIds.filter(i => gd.bond(i).isCore).length, 11);
    assert.ok(data.effects[bond.effectId]);
    assert.ok(Object.values(data.config.modes).every(m => m.activeBondIds.includes(BOND)));
    const diy = Object.entries(data.backups.diy.operators).filter(([, o]) => o.bonds.includes(BOND));
    assert.equal(diy.length, 5);
    const shop = bond.visibleMembers.map(x => gd.chess(x).charId);
    assert.deepEqual(new Set([...shop, ...diy.map(([c]) => c)]), new Set(COLUMBIA_IDS));
    for (const base of bond.visibleMembers) {
      for (const key of [base, gd.goldenIdOf(base)]) {
        const rec = gd.chess(key);
        if (rec.charId === 'char_340_shwaz') {
          assert.deepEqual(rec.bonds, [BOND, 'preciShip']);
          assert.equal(rec.garrisonIds.length, 1);
        } else {
          assert.deepEqual(rec.bonds, [BOND, ...native[key].bonds], rec.name);
          assert.ok(rec.garrisonIds.length > 1);
        }
        const g = gd.garrison(rec.garrisonIds.at(-1));
        assert.ok(g.desc && !g.desc.includes('{'));
        assert.equal(g.columbiaTrait, rec.charId);
      }
    }
    const { regular, custom } = columbiaReport(bond.visibleMembers.map(x => gd.chess(x)), data);
    assert.deepEqual(new Set(regular.map(x => x.rec.name)), new Set([
      '杰克', '星极', '罗比菈塔', '溯光星源', '青枳', '星源', '黑', '山', '机械师', '淬羽赫默', '迷迭香', '塞雷娅', '缪尔赛思',
    ]));
    assert.deepEqual(new Set(custom.map(x => x.rec.name)), new Set(['娜斯提', '谬因', '多萝西', '伊芙利特', '麦哲伦']));
    const traits = Object.values(data.garrisons).filter(g => g.columbiaTrait);
    assert.equal(traits.length, 36);
    assert.deepEqual(new Set(traits.map(g => g.columbiaTrait)), new Set(COLUMBIA_IDS));
    for (const row of [...regular, ...custom]) assert.ok(row.normal && row.elite);
    const jack = regular.find(x => x.rec.name === '杰克');
    assert.match(jack.normal, /弱点伤害/);
    assert.match(jack.elite, /普通攻击.*哥伦比亚/);
    assert.match(bond.desc, /五种弹药共用/);
    assert.match(bond.desc, /支援弹造成2000点基础真实伤害.*35%/);
    assert.match(bond.desc, /选中地块及周围8格，共9格/);
    assert.match(bond.desc, /力量弹.*30%.*每层.*2\.5%.*10秒/);
    for (const [layers, atk, damage] of [[0, '+30.0%', '2000'], [250, '+655.0%', '177000'], [251, '+657.5%', '177700']]) {
      const text = formatBondEffect(bond, layers);
      assert.match(text, /（受层数影响）/);
      assert.doesNotMatch(text, /\{[^{}]+\}/);
      const values = parseRichText(text).filter(s => s.cls?.some(c => rtClassName(c) === 'rt-mint')).map(s => s.text);
      assert.deepEqual(values, [atk, damage]);
    }
    assert.equal(data.effects[bond.effectId].desc, bond.desc);
    const rosmontis = regular.find(x => x.rec.name === '迷迭香');
    assert.match(rosmontis.normal, /支援弹的真实伤害提高5%/);
    assert.match(rosmontis.elite, /支援弹的真实伤害提高10%/);
    const nasti = custom.find(x => x.rec.name === '娜斯提');
    for (const desc of [nasti.normal, nasti.elite]) {
      assert.match(desc, /永久层数每满100层.*计入获得前的层数/);
      assert.doesNotMatch(desc, /不追溯/);
    }
    const mechanist = regular.find(x => x.rec.name === '机械师');
    assert.match(mechanist.normal, /每累计获得150层.*不追溯/);
    assert.match(mechanist.elite, /每累计获得100层.*不追溯/);
    const magallan = custom.find(x => x.rec.name === '麦哲伦');
    assert.match(magallan.elite, /重力弹.*20层/);
    assert.deepEqual(gd.chess(unit(data, '塞雷娅')).bonds, [BOND, 'steadShip', 'emptyShip']);
    for (const [charId] of diy) for (const elite of [false, true]) {
      for (const slot of ['chess_char_5_diy1_a', 'chess_char_6_diy1_a']) {
        const rec = diyRecord(slot, { charId, skillIndex: 0 }, { elite, data });
        assert.deepEqual(rec.bonds, [BOND, 'emptyShip']);
        assert.equal(rec.garrisonIds.length, 1);
        assert.equal(gd.garrison(rec.garrisonIds[0]).columbiaTrait, charId);
        assert.equal(rec.garrisonIds[0].endsWith('_b'), elite);
      }
    }
  });

  test(id + ' former Columbia operators keep their original traits, bonds and ban rules', () => {
    const gd = new GameData(data, 'mode_multi_abyss');
    const originals = [
      ['蛇屠箱', ['steadShip'], 201],
      ['锡人', ['investShip'], 120],
      ['霜叶', ['skillfulShip'], 135],
      ['云迹', ['skillfulShip', 'miraShip'], 104],
      ['霍尔海雅', ['arcaneShip', 'preciShip'], 101],
      ['涤火杰西卡', ['victoriaShip', 'steadShip'], 83],
      ['异客', ['sargonShip', 'arcaneShip'], 161],
    ];
    const check = (rec, bonds, traits) => {
      assert.ok(!COLUMBIA_IDS.includes(rec.charId));
      assert.deepEqual(rec.bonds, bonds);
      assert.deepEqual(rec.garrisonIds, traits);
      assert.equal(gd.bondsExclude(rec, new Set([BOND])), false);
      assert.equal(gd.bondsExclude(rec, new Set(bonds)), true);
      if (bonds.length === 2) {
        assert.equal(gd.bondsExclude(rec, new Set([bonds[0]])), gd.bond(bonds[0]).isCore && !gd.bond(bonds[1]).isCore);
        assert.equal(gd.bondsExclude(rec, new Set([bonds[1]])), false);
      }
    };
    for (const elite of [false, true]) {
      for (const [name, bonds, trait] of originals) {
        check(gd.chess(unit(data, name, elite)), bonds, ['garrison_' + trait + (elite ? '_b' : '_a')]);
      }
      const charId = 'char_1028_texas2';
      assert.equal(data.backups.diy.operators[charId].columbiaTraits, undefined);
      for (const slot of ['chess_char_5_diy1_a', 'chess_char_6_diy1_a']) {
        const texas = diyRecord(slot, { charId, skillIndex: 0 }, { elite, data });
        check(texas, ['yanShip', 'siracusaShip'], []);
      }
    }
  });

  test(id + ' browser installation is idempotent and uses the same records as the server', () => {
    const raw = new Map(Object.entries(data));
    raw.set('bonds', Object.fromEntries(Object.entries(data.bonds).filter(([key]) => key !== BOND)));
    const c = unit(data, '杰克');
    raw.set('chess', { ...data.chess, [c]: { ...data.chess[c], bonds: ['raidShip'], garrisonIds: data.chess[c].garrisonIds.slice(0, -1) } });
    const items = { ...data.items };
    for (const key of tags) items[key] = { ...items[key], giveBondId: null };
    raw.set('items', items);
    installColumbiaFiles(raw);
    const result = raw.get('chess');
    const installed = raw.get('items');
    for (const key of tags) {
      assert.equal(items[key].giveBondId, null);
      assert.deepEqual(installed[key], data.items[key]);
    }
    installColumbiaFiles(raw);
    assert.equal(raw.get('chess'), result);
    assert.equal(raw.get('items'), installed);
    assert.deepEqual(result[c], data.chess[c]);
    assert.deepEqual(raw.get('bonds')[BOND], data.bonds[BOND]);
  });

  for (const tag of tags) {
    test(id + ' 佣兵名牌 grants Columbia only with 变形同构体 in prep, detail and battle: ' + tag, t => {
      const { m, ps, place } = setup(t, data);
      const equip = (target, item, replaceUid) => {
        const itemUid = giveItem(m, ps, item).uid;
        assert.ok(m.handle(ps.playerId, { t: 'g.equip', itemUid, targetUid: target.uid, replaceUid }).ok);
        return itemUid;
      };
      assert.equal(data.items[tag].giveBondId, BOND);
      ps.layers[BOND] = 250;
      const jackie = place('杰克', 1);
      place('星源', 2);
      const wearer = place('霜叶', 3);
      const first = tag === tags[0] ? tag : morph;
      const replaced = equip(wearer, first);
      assert.equal(ps.bonds[BOND].count, 2);
      equip(wearer, first === tag ? morph : tag);
      assert.equal(ps.bonds[BOND].count, 3);
      assert.equal(ps.bonds[BOND].tier, 1);
      const carried = wearer.items.map(i => i.id);
      const row = morphPairings(Object.values(data.items), Object.values(data.bonds), { carried }).find(r => r.bondId === BOND);
      assert.equal(row.worn, true);
      assert.deepEqual(row.items, [{ id: tags[0], name: '佣兵名牌', worn: true }]);
      for (const [i, name] of ['星极', '黑', '山'].entries()) place(name, i + 4);
      assert.equal(ps.bonds[BOND].count, 6);
      assert.equal(ammoProfile(ps).capacity, 3);

      setGameData(data);
      t.after(() => setGameData(null));
      const h = makeBattle({ data: new DataSource(data), autoFinish: false, units: [
        { chessId: wearer.id, row: 10, col: 3, items: carried },
        { chessId: jackie.id, row: 10, col: 4, items: carried },
        { chessId: wearer.id, row: 10, col: 5, items: [tag] },
      ] });
      h.step();
      assert.deepEqual(unitBonds(h.unit(1)), ['skillfulShip', BOND]);
      assert.equal(unitBonds(h.unit(2)).filter(x => x === BOND).length, 1);
      assert.ok(!unitBonds(h.unit(3)).includes(BOND));
      assert.deepEqual(h.b.errors, []);

      equip(wearer, 'chess_item_1_01_e_a', replaced);
      assert.equal(ps.bonds[BOND].count, 5);
      assert.equal(ammoProfile(ps), null);
    });
  }

  test(id + ' gain, two-copy Astesia merge, activation and bench exclusions', t => {
    const { ps, m, place, layers } = setup(t, data);
    const buy = (name, elite) => ps.acquireChess(unit(data, name, elite));
    buy('霜叶');
    buy('锡人');
    assert.deepEqual([layers(), ps.layers.skillfulShip, ps.layers.investShip], [0, 2, 4]);
    buy('星极');
    assert.equal(layers(), 0);
    assert.equal(buy('星极').id, unit(data, '星极', true));
    assert.equal(layers(), 10);
    buy('星极', true);
    assert.equal(layers(), 10, 'an elite bought directly has not been merged');
    place('罗比菈塔', 1);
    place('杰克', 2);
    place('杰克', 3, true);
    give(m, ps, unit(data, '罗比菈塔', true));
    assert.equal(ps.bonds[BOND].count, 2);
    m.dispatch(ps, 'onPrepEnd');
    assert.equal(layers(), 10);
    place('霜叶', 4);
    assert.equal(ps.bonds[BOND].count, 2);
    place('星极', 5);
    assert.equal(ps.bonds[BOND].tier, 1);
    m.dispatch(ps, 'onPrepEnd');
    assert.equal(layers(), 16, 'only the deployed Roberta grants layers');
    place('黑', 6);
    place('山', 7);
    place('霍尔海雅', 8);
    assert.equal(ps.bonds[BOND].count, 5);
    place('青枳', 9);
    assert.equal(ps.bonds[BOND].tier, 2);
  });

  test(id + ' 塞雷娅 copies both 溯光星源 grants with separate caps for each bond and each operator', t => {
    for (const [elite, sourceElite, spent, total] of [
      [false, true, 6, 16], [true, true, 6, 24], [true, false, 15, 28], [true, true, 15, 56], [true, true, 27, 72],
    ]) {
      const { ps, m, place, layers } = setup(t, data);
      place('塞雷娅', 1, elite);
      place('溯光星源', 2, sourceElite);
      place('杰克', 3);
      ps.bondCountBonus.arcaneShip = 3;
      ps.round.spent = spent;
      ps.recompute();
      m.dispatch(ps, 'onPrepEnd');
      assert.deepEqual([layers(), ps.layers.arcaneShip], [total, total], `elite=${elite}, sourceElite=${sourceElite}, spent=${spent}`);
    }
  });

  test(id + ' 精锐塞雷娅 copies 罗比菈塔 twice, sharing only the capped grant', t => {
    const { ps, m, place, sent } = setup(t, data);
    place('塞雷娅', 1, true);
    place('罗比菈塔', 2);
    place('杰克', 3, false, 2);
    ps.bondCountBonus.steadShip = 3;
    ps.recompute();
    m.dispatch(ps, 'onPrepEnd');
    const grants = bond => sent.filter(([, msg]) => msg.t === 'm.layer' && msg.bondId === bond).map(([, msg]) => msg.add);
    assert.deepEqual(grants('steadShip'), [4, 4, 4], 'three independent uncapped triggers');
    assert.deepEqual(grants(BOND).sort(), [2, 4, 4], 'original +4, copies +4 and +2 under their shared +6 cap');
  });

  test(id + ' 塞雷娅 has a fresh cap each round and the bot accounts for it when choosing a facing', t => {
    const { ps, m, place, layers } = setup(t, data);
    const saria = place('塞雷娅', 1, true);
    place('溯光星源', 2, true);
    place('杰克', 3);
    const [trait] = positionTraitsOf(m, ps, ps.gd.chess(saria.id));
    const estimate = dir => positionTraitValue(m, ps, { at: ps.board }, b => b === BOND ? 1 : 0, saria, '1,1', dir, trait, false);
    assert.equal(estimate('RIGHT'), 36, 'two 20-stack estimates at 15 funds share a 36-stack cap');
    assert.equal(estimate('LEFT'), 0);
    for (let i = 1; i <= 2; i++) {
      m.round = i;
      ps.round.spent = 27;
      m.dispatch(ps, 'onPrepEnd');
      assert.equal(layers(), i * 72);
    }
  });

  test(id + ' 精锐塞雷娅 follows her facing, never skips a gap or repeats a copy loop', t => {
    const { ps, m, place } = setup(t, data);
    place('蛇屠箱', 1);
    const saria = place('塞雷娅', 2, true);
    ps.bondCountBonus.steadShip = 3;
    ps.recompute();
    saria.dir = 'LEFT';
    m.dispatch(ps, 'onPrepEnd');
    assert.equal(ps.layers.steadShip, 12);
    saria.dir = 'RIGHT';
    place('蛇屠箱', 4);
    m.dispatch(ps, 'onPrepEnd');
    assert.equal(ps.layers.steadShip, 20, 'only the two originals');
    place('塞雷娅', 3, true).dir = 'LEFT';
    m.dispatch(ps, 'onPrepEnd');
    assert.equal(ps.layers.steadShip, 28, 'two copies facing one another grant nothing');
  });

  for (const elite of [false, true]) {
    const k = elite ? 2 : 1;
    test(id + ' 锡人 and 蛇屠箱 grant only their original layers even with Columbia active, elite=' + elite, t => {
      const { ps, m, place, layers } = setup(t, data);
      for (const [i, name] of ['杰克', '星极', '黑'].entries()) place(name, i + 1);
      assert.equal(ps.bonds[BOND].tier, 1);
      ps.acquireChess(unit(data, '锡人', elite));
      assert.equal(ps.layers.investShip, 4 * k);
      assert.equal(layers(), 0);
      place('蛇屠箱', 4, elite);
      assert.equal(ps.bonds[BOND].count, 3);
      m.dispatch(ps, 'onPrepEnd');
      assert.equal(ps.layers.steadShip ?? 0, 0);
      ps.bondCountBonus.steadShip = 2;
      ps.recompute();
      m.dispatch(ps, 'onPrepEnd');
      assert.equal(ps.layers.steadShip, 4 * k);
      assert.equal(layers(), 0);
    });

    test(id + ' 溯光星源 counts actual spending per complete 3 funds, elite=' + elite, t => {
      const { ps, m, place, layers } = setup(t, data);
      const p = place('溯光星源', 2, elite);
      ps.funds = 50;
      ps.spend(3);
      m.dispatch(ps, 'onPrepEnd');
      assert.equal(layers(), 0, 'inactive Columbia');
      place('杰克', 3);
      place('黑', 4);
      ps.round.spent = 0;
      const trait = data.garrisons[data.chess[p.id].garrisonIds.at(-1)];
      assert.ok(trait.desc.includes('每消耗3资金'));
      assert.ok(trait.desc.includes('层数+' + 2 * k));
      assert.ok(trait.desc.includes('每回合至多叠加' + 18 * k + '层'));
      for (const [spent, gain] of [[2, 0], [3, 2], [5, 2], [6, 4], [26, 16], [27, 18], [30, 18]]) {
        ps.layers = {};
        assert.ok(ps.spend(spent - ps.round.spent));
        const before = ps.funds;
        m.dispatch(ps, 'onPrepEnd');
        assert.equal(layers(), gain * k, 'spent ' + spent);
        assert.equal(ps.funds, before, 'no second payment at prep end');
        assert.equal(ps.layers.arcaneShip ?? 0, 0, 'inactive Arcane');
      }
    });

    test(id + ' prep grants use independent caps without clamping the original traits, elite=' + elite, t => {
      const { ps, m, place, layers } = setup(t, data);
      for (const [i, name] of ['罗比菈塔', '涤火杰西卡', '溯光星源', '蛇屠箱', '杰克'].entries()) {
        const p = place(name, i + 1, elite);
        p.items.push(ps.newPiece('item', 'chess_item_1_01_e_a'));
      }
      ps.round.spent = 34;
      ps.bondCountBonus.arcaneShip = 3;
      ps.recompute();
      m.dispatch(ps, 'onPrepEnd');
      assert.equal(layers(), (6 + 18) * k);
      assert.equal(ps.layers.steadShip, (10 + 10 + 4) * k);
      assert.equal(ps.layers.arcaneShip, 18 * k);
    });

    test(id + ' 云迹 and 霍尔海雅 skill casts only charge their original bonds, elite=' + elite, t => {
      setGameData(data);
      t.after(() => setGameData(null));
      const bonds = Object.fromEntries([BOND, 'skillfulShip', 'miraShip', 'arcaneShip', 'preciShip']
        .map(key => [key, { active: true, count: 3, tier: 1, layers: 0 }]));
      const units = ['云迹', '霍尔海雅'].map((name, i) => ({ chessId: unit(data, name, elite), row: 10, col: i + 4 }));
      const h = makeBattle({ data: new DataSource(data), autoFinish: false, units, bonds });
      h.step();
      for (const u of [h.unit(1), h.unit(2)]) h.b.emit('skillStart', { unit: u, skill: u.skill, reason: 'test' });
      const gains = h.result().perPlayer.p1.layerGains;
      assert.equal(gains[BOND] ?? 0, 0);
      assert.deepEqual([gains.skillfulShip, gains.miraShip, gains.arcaneShip, gains.preciShip], [3 * k, 3 * k, 4 * k, 4 * k]);
      assert.deepEqual(h.b.errors, []);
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
