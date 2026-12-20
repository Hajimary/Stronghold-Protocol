// The personal hunt is separate from both the regular Wolf Lord bounty and the shared boss battle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADVISOR, ADVISOR_ELITE, BELLONE, YOUNG, YOUNG_ELITE } from '../../shared/bellone.js';
import { WOLF_LORD, huntStartRound, isHuntTarget, isWolfBounty } from '../../shared/belloneHunt.js';
import { getVersionData } from '../../server/data.js';
import { planUnite } from '../../server/match/unite.js';
import { createRng } from '../../server/sim/rng.js';
import { makeMatch } from './harness.js';

function setup(t, { fast = false, version = 'act3autochess@V3_1_1' } = {}) {
  const data = getVersionData(version);
  const h = makeMatch({ data, seed: 137, ...(fast ? { mode: 'solo', modeId: 'mode_single_funny', difficulty: 'FAST' } : { humans: 2 }) });
  const { m } = h;
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  const [ps, other] = m.order;
  ps.bandId = BELLONE;
  ps.lp = 1;
  if (other) other.lp = 4;
  return { m, ps, other };
}

// Keep its actual route, skills and owner. Strip ordinary enemies to isolate the outcome and move the spawn to t=0.
function field(m, ps, tag = null) {
  const opts = m._normalOpts(ps);
  opts.spawns = opts.spawns.filter(isHuntTarget).map(s => ({ ...s, time: 0, tag: tag ?? s.tag }));
  opts.players[0].units = [{ uid: 1, chessId: 'chess_char_1_01_a', row: 10, col: 5 }];
  const b = m.newBattle(opts);
  b.step();
  const wolf = b.enemies.find(e => e.defId === WOLF_LORD);
  assert.ok(wolf?.alive);
  return { b, wolf };
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  for (const fast of [true, false]) {
    test(version + (fast ? ' FAST' : ' coop') + ' previews exactly one hunt on each eligible personal field', t => {
      const { m, ps, other } = setup(t, { version, fast });
      const first = fast ? 5 : 10;
      assert.equal(huntStartRound(m.gd), first);
      m.startRound(first - 1);
      assert.equal(m.nextEnemiesFor(ps).some(isHuntTarget), false);
      for (let round = first; round < m.gd.bossRound; round++) {
        m.startRound(round);
        const targets = m._normalOpts(ps).spawns.filter(isHuntTarget);
        assert.equal(targets.length, 1);
        const [spec] = targets;
        assert.equal(spec.ownerPlayerId, ps.playerId);
        assert.equal(spec.count, 1);
        assert.equal(spec.bounty, undefined);
        assert.equal(spec.countInTotal, false);
        assert.notEqual(m.wave.routes[spec.routeIndex]?.motion, 'FLY');
        assert.deepEqual(m.nextEnemiesFor(ps).filter(isHuntTarget).map(s => s.t), [spec.time]);
        assert.deepEqual(m._normalOpts(ps, { preview: true }).spawns.filter(isHuntTarget), targets);
        assert.equal(m.wave.spawns.some(isHuntTarget), false);
        assert.equal(ps.bounties.length, 0);
        if (other) assert.equal(m.nextEnemiesFor(other).some(isHuntTarget), false);
      }
    });
  }
}

test('a leaked hunt costs no LP and does not enter 联防, but an ordinary leak still counts', t => {
  const { m, ps, other } = setup(t);
  m.startRound(10);
  const { b, wolf } = field(m, ps);
  b.leak(wolf);
  b.step();
  const result = b.result().perPlayer[ps.playerId];
  assert.equal(result.leaked[0].counted, false);
  assert.equal(b.leakedCount, 0);
  m.lastResults.set(ps.playerId, result);
  m.lastResults.set(other.playerId, { perfect: true, leaked: [] });
  assert.equal(planUnite(m, m.lastResults), null);
  m.settle();
  assert.equal(ps.lp, 1);
  assert.equal(ps.belloneHunted, false);
  m.startRound(11);
  assert.equal(m.nextEnemiesFor(ps).filter(isHuntTarget).length, 1);
  const ordinary = m.wave.spawns[0].enemyKey;
  m.lastResults.set(ps.playerId, { leaked: [...result.leaked, { enemyKey: ordinary, counted: true }] });
  assert.deepEqual(planUnite(m, m.lastResults).leaked.map(s => s.enemyKey), [ordinary]);
  m.settle();
  assert.equal(ps.lp, 0);
  assert.equal(ps.alive, false);
});

test('timing out with the target alive allows a fresh hunt on the next field', t => {
  const { m, ps } = setup(t, { fast: true });
  m.startRound(5);
  const { b } = field(m, ps);
  b.timeLimit = b.time;
  b.step();
  assert.equal(b.result().reason, 'timeout');
  m.lastResults.set(ps.playerId, b.result().perPlayer[ps.playerId]);
  m.settle();
  assert.equal(ps.lp, 1);
  assert.equal(ps.belloneHunted, false);
  m.startRound(6);
  assert.equal(m.nextEnemiesFor(ps).filter(isHuntTarget).length, 1);
});

test('only final death of the personal Wolf Lord, credited to an own unit, completes a hunt at settlement', t => {
  const { m, ps, other } = setup(t);
  other.bandId = BELLONE;
  m.startRound(1);
  m.enterPrep();
  m.startRound(3);
  m.enterPrep();
  const young = ps.allChess().find(p => p.id === YOUNG);
  const advisor = ps.allChess().find(p => p.id === ADVISOR);
  assert.ok(young && advisor);
  m.startRound(13);
  for (const tag of ['bounty', null]) {
    const { b, wolf } = field(m, ps, tag);
    const [ally] = b.allies();
    b.kill(wolf, ally);
    assert.equal(wolf.alive, true, 'the first form revives');
    assert.equal(b._pp(ps.playerId).belloneHunted, undefined);
    while (b.time < 10 && !b.finished) b.step();
    b.kill(wolf, ally);
    b.step();
    assert.equal(wolf.alive, false);
    const result = b.result().perPlayer[ps.playerId];
    assert.equal(result.belloneHunted, tag ? undefined : true);
    assert.equal(result.coins, 0);
    assert.equal(ps.belloneHunted, false);
    m.lastResults.set(ps.playerId, result);
  }
  m.settle();
  assert.equal(ps.privateView().belloneHunted, true);
  assert.equal(m.publicView().players[0].belloneHunted, true);
  assert.equal(other.belloneHunted, false);
  assert.equal(m.nextEnemiesFor(ps).some(isHuntTarget), false);
  assert.deepEqual([young.id, advisor.id], [YOUNG, ADVISOR]);
  m.startRound(m.gd.bossRound);
  assert.equal(ps.alive, true);
  assert.equal(other.alive, false);
  assert.equal(other.stats.lpLost, 1);
  assert.deepEqual(m.bossPairs, [[ps.playerId]]);
  m.enterPrep();
  assert.deepEqual([young.id, advisor.id], [YOUNG_ELITE, ADVISOR_ELITE]);
});

test('loss at FAST boss entry ends a solo game before team LP opens', t => {
  const { m, ps } = setup(t, { fast: true });
  assert.equal(huntStartRound({ difficulty: 'TRAINING' }), Infinity);
  m.startRound(m.gd.bossRound);
  assert.equal(ps.alive, false);
  assert.equal(ps.lp, 0);
  assert.equal(m.ended, true);
  assert.equal(m.bossWaves, null);
});

test('room-wide bounty exclusion applies to draft, personal choice and direct awards, without touching another room', t => {
  const { m, ps, other } = setup(t);
  const { m: ordinary, ps: control } = setup(t);
  control.bandId = null;
  for (const match of [m, ordinary]) {
    match.startRound(9);
    match.rngDraft = createRng(19);
    match.enterSpDraft();
  }
  assert.ok(ordinary.sp.cards.some(isWolfBounty));
  assert.equal(m.sp.cards.some(isWolfBounty), false);
  const cards = m.gd.choices.cards.bounty;
  const wolf = cards.find(isWolfBounty);
  const good = cards.find(c => !isWolfBounty(c) && m.gd.enemy(c.enemyKey));
  assert.ok(ordinary.addBounty(control, wolf));
  assert.equal(m.addBounty(ps, wolf), null);
  assert.equal(m.addBounty(other, wolf), null);
  assert.equal(m.addBounty(other, { ...good, adds: [wolf] }), null);
  m.phase = 'PREP';
  assert.equal(m.offerBountyChoice(other, [wolf, good], 'test').ok, true);
  assert.deepEqual(other.personalChoice.cards, [good]);
  assert.ok(m.addBounty(other, good));
});
