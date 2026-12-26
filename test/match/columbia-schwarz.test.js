import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getData, getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { SharedPool } from '../../server/match/pool.js';
import { columbiaView } from '../../server/match/columbia.js';
import { DataSource } from '../../server/sim/simdata.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';
import { setGameData, unitBonds } from '../../server/sim/content/support/index.js';
import { createRng } from '../../server/sim/rng.js';
import { checkDiyPicks, checkLoadout, loadoutOptions } from '../../shared/protocol.js';
import { diyPool, diyRecord } from '../../shared/diy.js';
import { loadoutRecord, resolveRecordLoadout } from '../../shared/loadoutRecord.js';
import { COLUMBIA_BOND, installColumbiaFiles } from '../../shared/columbiaRoster.js';
import { versionById } from '../../shared/versions.js';
import { createDataStore } from '../../public/js/data.js';
import { pickOptions, sanitizeDiyPicks } from '../../public/js/ui/diyModel.js';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';
import { makeMatch, give } from './harness.js';

const CHAR = 'char_340_shwaz';
const BASE = 'chess_char_3_28_a';
const ELITE = 'chess_char_3_28_b';
const X = 'uniequip_002_shwaz';
const Y = 'uniequip_003_shwaz';

test('Schwarz stays in the original DIY roster outside period three', () => {
  for (const data of [getData(), getVersionData('act2autochess@V2_1')]) {
    for (const tier of [5, 6]) assert.ok(diyPool(tier, { data }).includes(CHAR));
    assert.ok(!Object.values(data.chess).some(c => c.charId === CHAR));
  }
});

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  const data = getVersionData(version);
  const read = key => JSON.parse(readFileSync(new URL(`../../data/${versionById(version).dir}${key}.json`, import.meta.url)));

  function damageField(t, players, kind = 'normal') {
    setGameData(data);
    const dummy = enemyRec({ key: 'dummy', def: 300, hp: 1e6, speed: 0 });
    const h = makeBattle({ data: new DataSource({ ...data, enemies: { dummy } }), players, kind, seed: 200, autoFinish: false });
    t.after(() => { setGameData(null); assert.deepEqual(h.b.errors, []); });
    h.step();
    const target = h.spawn('dummy', { pos: [10, 6] });
    const hit = (uid, opts = {}) => h.b.dealDamage({
      source: h.unit(uid), target, amount: 1300, type: 'phys', isSkill: true, ...opts,
    });
    return { h, hit };
  }

  test(version + ' Schwarz scales her own hits after DEF in complete five-layer steps, even before activation', t => {
    const { h, hit } = damageField(t, [{
      playerId: 'a', bonds: { [COLUMBIA_BOND]: { active: false, count: 1, tier: 0, layers: 4 } },
      units: [{ uid: 1, chessId: BASE, row: 10, col: 4 }, { uid: 2, chessId: ELITE, row: 10, col: 5 }],
    }]);
    const atk = h.unit(1).s.atk;
    assert.equal(hit(1), 1000);
    h.b.addLayers('a', COLUMBIA_BOND, 1);
    assert.equal(hit(1, { isAttack: true, isSkill: false }), 1020);
    assert.equal(hit(2, { isAttack: true }), 1020);
    h.b.addLayers('a', COLUMBIA_BOND, 4);
    assert.equal(hit(1), 1020);
    h.b.addTempLayers('a', COLUMBIA_BOND, 1);
    assert.equal(hit(1), 1040);
    h.b.removeTempLayers('a', COLUMBIA_BOND, 1);
    assert.equal(hit(1), 1020);
    h.b.addLayers('a', COLUMBIA_BOND, 91);
    assert.equal(hit(1), 1400);
    assert.equal(hit(1, { mul: 1.5 }), 2100);
    assert.equal(hit(1, { isSkill: false }), 1000);
    h.b.addLayers('a', COLUMBIA_BOND, 150);
    assert.equal(hit(2), 2000);
    assert.equal(h.unit(1).s.atk, atk);
    h.b.addLayers('a', COLUMBIA_BOND, 749);
    assert.equal(hit(1), 4980);
  });

  test(version + ' reinforcing Schwarz uses only her own carried layers and never boosts allies or support shells', t => {
    const helper = (playerId, layers, units) => ({
      playerId, bonds: { [COLUMBIA_BOND]: { active: true, count: 3, tier: 1, layers } }, units,
    });
    const { h, hit } = damageField(t, [
      helper('a', 50, [{ uid: 1, chessId: BASE, row: 10, col: 3 }, { uid: 2, chessId: 'chess_char_1_07_a', row: 10, col: 4 }]),
      helper('b', 100, [{ uid: 3, chessId: ELITE, row: 10, col: 5 }]),
    ], 'unite');
    assert.equal(hit(1), 1200);
    assert.equal(hit(2), 1000);
    assert.equal(hit(3), 1400);
    assert.equal(hit(1, { source: null, credit: h.unit(1), type: 'true', tags: ['bond:columbia'] }), 1300);
    assert.equal(h.b.addLayers('a', COLUMBIA_BOND, 5), 0);
    assert.equal(hit(1), 1200);
  });

  test(version + ' Schwarz uses shared tier-3 shop stock and leaves no stale DIY selection', () => {
    for (const [mode, copies] of [['mode_single_12', 18], ['mode_multi_normal', 36]]) {
      const gd = new GameData(data, mode);
      const pool = new SharedPool(gd);
      const filter = id => gd.chess(id).charId === CHAR;
      assert.deepEqual(gd.visibleChess.filter(filter), [BASE]);
      assert.equal(pool.cap(BASE), copies);
      assert.equal(pool.has(ELITE), false);
      assert.equal(pool.roll(createRng(1), { maxTier: 2, filter }), null);
      assert.equal(pool.roll(createRng(1), { maxTier: 3, filter }), BASE);
      assert.deepEqual([gd.chess(BASE).price, gd.chess(BASE).sellPrice, gd.chess(BASE).upgradeNum], [3, 1, 3]);
      assert.equal(gd.goldenIdOf(BASE), ELITE);
      assert.equal(gd.bondsExclude(gd.chess(BASE), new Set(['preciShip'])), false);
      assert.equal(gd.bondsExclude(gd.chess(BASE), new Set([COLUMBIA_BOND])), true);
    }
    for (const tier of [5, 6]) {
      const slot = `chess_char_${tier}_diy1_a`;
      assert.ok(!diyPool(tier, { data }).includes(CHAR));
      assert.ok(!pickOptions(slot, {}, data, KITTED_CHARS).some(o => o.charId === CHAR));
      const valid = { chess_char_5_diy2_a: { charId: 'char_134_ifrit', skillIndex: 1, uniEquipId: null } };
      const stored = { ...valid, [slot]: { charId: CHAR, skillIndex: 2, uniEquipId: X } };
      assert.deepEqual(sanitizeDiyPicks(stored, data, KITTED_CHARS), valid);
      assert.deepEqual(checkDiyPicks(stored, { data, kitted: KITTED_CHARS }).picks, valid);
    }
  });

  test(version + ' Schwarz counts once for Columbia and Precision and grants the weapon bonus', t => {
    const h = makeMatch({ mode: 'coop', modeId: 'mode_multi_normal', data, seed: 3, fake: true }).start();
    t.after(() => { h.m.dispose(); assert.deepEqual(h.logs.error, []); });
    h.toPrep(1, { band: data.config.bandDraft.timeoutBandId });
    const ps = h.ps('p_0');
    for (const p of ps.allChess()) ps.returnCopies(p);
    ps.board.clear();
    ps.hand.fill(null);
    ps.temp.fill(null);
    ps.bandId = null;
    const start = h.m.pool.left(BASE);
    ps.acquireChess(BASE);
    ps.acquireChess(BASE);
    assert.equal(ps.acquireChess(BASE).id, ELITE);
    assert.equal(h.m.pool.left(BASE), start - 3);
    for (const [col, name] of ['杰克', '星极', '黑'].entries()) {
      const id = ps.gd.visibleChess.find(k => data.chess[k].name === name);
      give(h.m, ps, id, 'board', [1, col + 1]);
    }
    assert.equal(ps.bonds[COLUMBIA_BOND].count, 3);
    ps.addLayers(COLUMBIA_BOND, 50);
    assert.ok(h.m.handle(ps.playerId, { t: 'g.columbiaEngineer', playerId: ps.playerId, project: 'atk', delta: 1 }).ok);
    assert.equal(columbiaView(ps).effective[ps.playerId].atk, 1.2);
    give(h.m, ps, ELITE, 'board', [1, 4]);
    assert.equal(ps.bonds[COLUMBIA_BOND].count, 3);
    assert.equal(ps.bonds.preciShip.count, 1);
    give(h.m, ps, 'chess_char_1_07_a', 'board', [1, 5]); // 灰喉
    assert.equal(ps.bonds.preciShip.tier, 1);
    give(h.m, ps, 'chess_char_3_14_a', 'board', [1, 6]); // 伺夜
    assert.equal(ps.bonds.preciShip.tier, 2);
  });

  test(version + ' shop Schwarz preserves all skill, module and potential combinations of the source forms', () => {
    const raw = { chess: read('chess'), backups: read('backups') };
    const opts = loadoutOptions(data.chess[BASE], data.chess[ELITE]);
    assert.deepEqual(opts, { skills: [0, 1, 2], defaultSkill: 1, modules: [X, Y, 'none'], defaultModule: X });
    for (const skill of opts.skills) for (const module of opts.modules) {
      assert.ok(checkLoadout({ [BASE]: { skill, module } }, id => data.chess[id]).ok);
      for (const elite of [false, true]) for (const potential of [1, 2, 3, 4, 5, 6]) {
        const rec = data.chess[elite ? ELITE : BASE];
        const pick = { charId: CHAR, skillIndex: skill, uniEquipId: module === 'none' ? null : module };
        const original = diyRecord('chess_char_5_diy1_a', pick, { data: raw, elite, potential });
        const loaded = loadoutRecord(rec, resolveRecordLoadout(rec, { skill, module, potential }));
        assert.deepEqual(loaded.stats, original.stats);
        assert.equal(loaded.skill.skillId, original.skill.skillId);
        assert.deepEqual(loaded.talents.map(t => t.bb), original.talents.map(t => t.bb));
        assert.deepEqual(loaded.rangeGrid, original.rangeGrid);
      }
    }
  });

  test(version + ' both shop forms run the real Schwarz kit, and the client localizes them from the same source', async t => {
    setGameData(data);
    t.after(() => setGameData(null));
    const h = makeBattle({
      data: new DataSource(data), autoFinish: false,
      bonds: { preciShip: { active: true, count: 2, tier: 1, layers: 0 } },
      units: [BASE, ELITE].map((chessId, i) => ({ chessId, row: 10, col: i + 3 })),
    });
    h.step();
    const values = new Map(['chess', 'backups', 'config', 'bonds', 'garrisons'].map(k => [k, read(k)]));
    installColumbiaFiles(values);
    const store = createDataStore();
    store.setContent({ id: version, values, langs: ['en'], overlay: async () => read('i18n/en') });
    await store.setLocale('en');
    const precision = store.lookup('bonds', 'preciShip');
    for (const key of ['members', 'visibleMembers']) {
      assert.deepEqual(precision[key], data.bonds.preciShip[key]);
      assert.deepEqual(precision[key].filter(id => data.chess[id].charId === CHAR), [BASE]);
    }
    for (const [i, id] of [BASE, ELITE].entries()) {
      const unit = h.unit(i + 1);
      assert.deepEqual(unitBonds(unit), [COLUMBIA_BOND, 'preciShip']);
      assert.equal(unit.buffs.find(b => b.key === 'bond:preciShip')?.mods.atkPct, data.bonds.preciShip.bb.base_atk);
      assert.equal(unit.skill.id, 'skchr_shwaz_2');
      assert.equal(unit.kit.skillSource, 'skills');
      assert.deepEqual(store.lookupRaw('chess', id), data.chess[id]);
      const card = store.lookup('chess', id);
      assert.equal(card.name, 'Schwarz');
      assert.equal(card.skill.name, 'Sharp Eye');
      assert.deepEqual(card.bonds, [COLUMBIA_BOND, 'preciShip']);
    }
    assert.deepEqual(h.b.errors, []);
  });
}
