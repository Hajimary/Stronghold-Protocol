import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { creditKnightKill } from '../../server/match/knightPromotion.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { deployUnited, unitedSnapshot } from '../../server/sim/unitedDeploy.js';
import { KNIGHT_BOND, LAST_KNIGHT } from '../../shared/lastKnight.js';
import { checkInvariants } from '../helpers/battleHarness.js';
import { give, legalTileFor, makeMatch } from '../match/harness.js';

// Use the match's actual hand order, inventory UIDs, equipment and six-member bond snapshot.
function field(t, version, { armor = false, guest = false } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11 }).start();
  const { m } = h;
  t.after(() => { m.dispose(); setGameData(null); });
  h.setStage('act3autochess_m12').toPrep(1, { band: LAST_KNIGHT });
  const ps = m.order[0];
  assert.ok(m.pickPersonalChoice(ps, 0, ps.personalChoice.id).ok);
  const place = id => give(m, ps, id, 'board', legalTileFor(m, ps, id));
  const gravel = place('chess_char_2_06_a');
  const nearl = place('chess_char_6_05_a');
  for (let i = 0; i < 3; ++i) creditKnightKill(ps, nearl.uid);
  for (const id of ['chess_char_1_04_a', 'chess_char_4_13_a', 'chess_char_5_11_a']) give(m, ps, id);
  const reserve = give(m, ps, guest ? 'chess_char_1_02_a' : 'chess_char_5_24_a');
  const equip = (card, id) => {
    const item = ps.acquireItem(id, { silent: true });
    assert.ok(ps.equip(item.uid, card.uid).ok);
  };
  if (armor) equip(gravel, 'chess_item_4_08_e_a');
  if (guest) {
    equip(reserve, 'chess_item_4_04_e_a');
    equip(reserve, 'chess_item_6_03_e_a');
  }
  const b = m._normalBattle(ps);
  b.start();
  const player = b.getPlayer(ps.playerId);
  assert.equal(player.bonds[KNIGHT_BOND].tier, 2);
  t.after(() => { checkInvariants(b); assert.deepEqual(b.errors, []); });
  const unit = card => player.units.find(u => u.uid === card.uid);
  const entry = card => {
    const rows = unitedSnapshot(b, ps.playerId).roster.filter(p => p.uid === card.uid);
    assert.equal(rows.length, 1, 'the owner sees exactly one entry for this inventory UID');
    return rows[0];
  };
  const hit = () => b.dealDamage({ source: null, target: unit(gravel), amount: 1e8, type: 'true' });
  return { b, pid: ps.playerId, gravel: unit(gravel), nearl: unit(nearl), reserve, entry, hit };
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' M3茧甲 revives in place at full HP before manual return', t => {
    const { b, gravel, reserve, entry, hit } = field(t, version, { armor: true });
    const { tileR, tileC, deploySeq } = gravel;
    hit();
    assert.ok(gravel.alive && gravel.deploySeq > deploySeq);
    assert.equal(gravel.hp, gravel.s.maxHp);
    assert.equal(b.unitAt(tileR, tileC)?.id, gravel.id);
    assert.equal(entry(gravel).unitId, gravel.id);
    assert.equal(entry(reserve).unitId, null);
    hit();
    assert.ok(!b.unitAt(tileR, tileC), 'the single revive is spent and no reserve is taken');
    assert.equal(entry(reserve).unitId, null);
    assert.equal(entry(gravel).hpPct, 1);
  });

  test(version + ' six members keep the reserve in hand and let the owner redeploy at full HP', t => {
    const { b, pid, gravel, nearl, reserve, entry, hit } = field(t, version);
    const { tileR, tileC } = gravel;
    hit();
    b.step(); // Permanent removals lose their hooks at the end of this step.
    assert.ok(!b.unitAt(tileR, tileC));
    assert.equal(entry(reserve).unitId, null);
    assert.ok(entry(reserve).tiles.length > 0);
    const waiting = entry(gravel);
    assert.equal(waiting.unitId, null);
    assert.equal(waiting.hpPct, 1);
    assert.ok(waiting.cooldown > 0);
    assert.deepEqual(waiting.tiles, []);
    assert.ok(nearl.skill.activate('test', { free: true }));
    const ready = entry(gravel);
    assert.equal(ready.cooldown, 0);
    const [row, col] = ready.tiles[0];
    const deploy = uid => deployUnited(b, pid, { uid, row, col, dir: 'LEFT' });
    assert.equal(entry(reserve).unitId, null);
    assert.equal(deploy(gravel.uid), true);
    assert.equal(gravel.hp, gravel.s.maxHp);
    assert.equal(b.unitAt(row, col)?.id, gravel.id);
    assert.equal(entry(gravel).unitId, gravel.id);
    assert.equal(b.allyUnits.filter(u => u.uid === gravel.uid).length, 1);
    assert.equal(b.allyUnits.some(u => u.uid === reserve.uid), false);
  });

  test(version + ' the six-member bond cannot claim an equipped guest or grant a free first deployment', t => {
    const { b, pid, gravel, reserve, hit } = field(t, version, { guest: true });
    const { uid } = reserve;
    const roster = () => unitedSnapshot(b, pid).roster;
    assert.ok(!roster().some(p => p.uid === uid));
    const [row, col] = roster().find(p => p.tiles.length).tiles[0];
    assert.equal(deployUnited(b, pid, { uid, row, col, dir: 'LEFT' }), false);
    hit();
    assert.ok(!b.unitAt(gravel.tileR, gravel.tileC));
    assert.equal(b.allyUnits.some(u => u.uid === uid), false);
    assert.ok(!roster().some(p => p.uid === uid));
    assert.equal(deployUnited(b, pid, { uid, row, col, dir: 'LEFT' }), false);
  });
}
