import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { PHASE } from '../../shared/constants.js';
import { getVersionData } from '../../server/data.js';
import { uniteBattleOpts } from '../../server/match/unite.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { give, makeMatch } from './harness.js';

const gravel = 'chess_char_2_06_a';
function setup(t, version) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_12', seed: 11, instant: false,
    clientCombat: true, clients: false, spectators: ['viewer'], checkFrames: true }).start();
  t.after(() => { h.m.dispose(); setGameData(null); });
  h.setStage('act3autochess_m12');
  h.toPrep(1, { band: LAST_KNIGHT, maxSteps: 500 });
  assert.equal(h.m.order[0].bandId, LAST_KNIGHT);
  assert.equal(h.m.clientCombat, false);
  return h;
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' server accepts a private hand deployment and persists only its final wounds', t => {
    const h = setup(t, version);
    const { m } = h;
    const ps = m.order[0];
    const owner = ps.playerId;
    const p = give(m, ps, gravel);
    p.knightHpPct = 0.375;
    const guest = give(m, ps, 'chess_char_1_02_a');
    assert.ok(h.drive(() => m.phase === PHASE.COMBAT));
    h.sched.advance(150);
    const { battleId } = h.lastTo(owner, 'm.field');
    const snap = () => h.lastTo(owner, 'b.snap').united;
    const entry = () => snap().roster.find(e => e.uid === p.uid);
    assert.equal(h.lastTo('viewer', 'b.snap').united, undefined);
    assert.equal(snap().cap, ps.deployCap);
    assert.equal(entry().hpPct, 0.375);
    const [row, col] = entry().tiles[0];
    const order = { t: 'g.unitedDeploy', battleId, uid: p.uid, row, col, dir: 'LEFT' };
    assert.ok(m.handle(owner, { ...order, uid: guest.uid }).error);
    assert.ok(m.handle(owner, order).ok);
    const battle = m.fields[0].battle;
    const u = battle.allyUnits.find(x => x.uid === p.uid);
    assert.equal(u.hpRatio, 0.375);
    u.hp = u.s.maxHp * 0.125;
    assert.ok(m.handle(owner, { t: 'g.unitedRecall', battleId, uid: p.uid }).ok);
    assert.equal(p.knightHpPct, 0.375);
    h.sched.advance(150);
    assert.equal(entry().hpPct, 0.125);
    h.toPrep(2);
    assert.equal(p.knightHpPct, 0.125);
    assert.equal(ps.battleInput().bench.find(c => c.uid === p.uid).carryState.hpPct, 0.125);
    assert.equal(guest.knightHpPct, undefined);
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });
}

test('联防 carries instantaneous ranks and wounds by uid without changing the prep hand or double counting on replay', t => {
  const { m } = setup(t, 'act3autochess@V3_1_1');
  const ps = m.order[0];
  const p = give(m, ps, gravel);
  Object.assign(p, { knightHpPct: 0.6, knightKills: 6, knightStars: 1 });
  const guest = give(m, ps, 'chess_char_1_02_a');
  const own = { knightKills: [{ uid: p.uid }, { uid: guest.uid }, { uid: null }],
    unitsEnd: [{ uid: p.uid, alive: false, knightHpPct: 0.3, knightCooldown: 7 }] };
  m.lastResults = new Map([[ps.playerId, own]]);
  const plan = { helpers: [ps], leaked: [] };
  for (const preview of [true, false]) {
    const input = uniteBattleOpts(m, plan, 90, { preview }).players[0];
    const card = input.bench.find(c => c.uid === p.uid);
    assert.deepEqual(card.carryState, { hpPct: 0.3, withdrawn: true, cooldown: 7 });
    assert.deepEqual([card.chessId, card.knightStars, card.knightKills], [ps.gd.goldenIdOf(gravel), 2, 7]);
    assert.equal(input.bench.find(c => c.uid === guest.uid).knightStars, undefined);
    assert.deepEqual([p.id, p.knightStars, p.knightKills, p.knightHpPct], [gravel, 1, 6, 0.6]);
  }
  ps.commitKnightHp(own);
  assert.equal(p.knightHpPct, 0.3);
  ps.commitKnightHp({ unitsEnd: [{ uid: p.uid, knightHpPct: 0 }, { uid: guest.uid, knightHpPct: 0 }] });
  assert.equal(p.knightHpPct, 0);
  assert.equal(guest.knightHpPct, undefined);
});
