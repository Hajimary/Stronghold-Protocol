// Permanent personal bounties are not shared draft rewards or repeatable coin drops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { BELLONE } from '../../shared/bellone.js';
import { isWolfBounty } from '../../shared/belloneHunt.js';
import { normalizePersonalChoice } from '../../public/js/ui/gameLogic/draft.js';
import { keepEarly, noteKnightUnits } from '../../public/js/screens/game/early.js';
import { deployUnited, recallUnited, resetKnightCooldowns } from '../../server/sim/unitedDeploy.js';
import { planUnite } from '../../server/match/unite.js';
import { signKnightBounty } from '../../server/match/knightBounties.js';
import { checkInvariants, give, makeMatch } from './harness.js';

function setup(t, { version = 'act3autochess@V3_1_1', wolf = false, humans = 2 } = {}) {
  const h = makeMatch({ data: getVersionData(version), seed: 137, humans });
  const { m } = h;
  const [ps, other] = m.order;
  ps.bandId = LAST_KNIGHT;
  ps.lp = 28;
  for (const helper of m.order.slice(1)) helper.lp = 20;
  if (wolf) { other.bandId = BELLONE; other.lp = 1; }
  m.startRound(1);
  h.toPrep(1);
  t.after(() => { m.dispose(); assert.deepEqual(h.logs.error, []); });
  return { h, m, ps, other };
}

function pick(m, ps, idx) {
  const { id } = ps.personalChoice;
  assert.equal(m.pickPersonalChoice(ps, idx, id).ok, true);
  assert.equal(ps.personalChoice, null);
  assert.ok(m.pickPersonalChoice(ps, idx, id).error);
  return ps.bounties.at(-1);
}

// Use the real deployment and kill paths. Only compress spawn time and omit unrelated enemies.
function field(m, ps) {
  const opts = m._normalOpts(ps);
  opts.spawns = opts.spawns.filter(s => s.mods?.knightBounty).map(s => ({ ...s, time: 0 }));
  assert.ok(opts.spawns.length);
  const b = m.newBattle(opts);
  b.step();
  const op = b.players[0].units.find(u => u.kind === 'op');
  return { b, op };
}

function finish(b, ps) {
  b.forceEnd();
  assert.deepEqual(b.errors, []);
  return b.result().perPlayer[ps.playerId];
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ': private 0–5 pick on R1 and each normal prep, including when the Wolf Lord is reserved', t => {
    const { m, ps, other } = setup(t, { version, wolf: true });
    for (let round = 1; round <= 3; round++) {
      if (round > 1) { m.startRound(round); m.enterPrep(); }
      checkInvariants(m);
      const pub = { phase: m.phase, round };
      const priv = ps.privateView();
      assert.equal(other.privateView().personalChoice, null);
      assert.equal(normalizePersonalChoice(pub, priv, other.playerId), null);
      const choice = normalizePersonalChoice(pub, priv, ps.playerId);
      assert.ok(choice.knight);
      assert.deepEqual(choice.cards.map(c => c.coin), [0, 1, 2, 3, 4, 5]);
      assert.ok(choice.cards.every(c => c.knight && c.name && c.count === 1 && !isWolfBounty(c)));
      assert.ok(ps.setReady(true).error);
      assert.ok(m.pickPersonalChoice(ps, 6, choice.id).error);
      assert.ok(m.pickPersonalChoice(other, 1, choice.id).error);
      const slugs = p => m.nextEnemiesFor(p).filter(s => s.enemyKey === 'enemy_1007_slime' && s.source === 'wave').reduce((n, s) => n + s.count, 0);
      assert.equal(m.autoPickPersonalChoice(ps, 'random').ok, true);
      assert.equal(ps.bounties.length, 0);
      assert.equal(slugs(ps), slugs(other) + round);
      assert.equal(m._normalOpts(ps).spawns.some(s => s.mods?.knightBounty), false);
      assert.equal(m._normalOpts(other).spawns.some(s => s.mods?.knightBounty), false);
    }
  });
}

test('first kill pays funds once, further kills still pay renown, and replaying the field never double-pays', t => {
  const { m, ps } = setup(t);
  const piece = give(m, ps, 'chess_char_2_06_a', 'board', [10, 5]); // 砾
  const contract = pick(m, ps, 1);
  const run = () => {
    const { b, op } = field(m, ps);
    for (const e of [...b.enemies]) b.kill(e, op);
    return finish(b, ps);
  };
  const discarded = run();
  const pp = run();
  assert.deepEqual(pp.knightKills, discarded.knightKills);
  assert.equal(contract.claimed, false);
  assert.equal(ps.renown, 0);
  assert.equal(pp.coins, 0);
  m.lastResults.set(ps.playerId, pp);
  m.settle();
  assert.equal(piece.knightKills, 1);
  assert.equal(ps.pendingFunds, 1);
  assert.equal(ps.renown, 4);
  assert.equal(contract.claimed, true);

  m.startRound(2);
  m.enterPrep();
  pick(m, ps, 1);
  const { b, op } = field(m, ps);
  assert.equal(b.enemies.length, 2);
  for (const e of [...b.enemies]) b.kill(e, op);
  assert.equal(op.knightStars, 1, 'third kill upgrades the operator in the current battle');
  m.lastResults.set(ps.playerId, finish(b, ps));
  m.settle();
  assert.equal(ps.pendingFunds, 1, 'only the newly signed contract pays');
  assert.equal(ps.renown, 9);
  assert.equal(piece.knightKills, 3);
  assert.equal(ps.bounties.length, 2);
});

test('leaks keep the first reward available, including when a teammate kills that enemy in 联防', t => {
  const { m, ps, other } = setup(t);
  give(m, ps, 'chess_char_2_06_a', 'board', [10, 5]);
  give(m, other, 'chess_char_1_01_a', 'board', [10, 5]);
  const contract = pick(m, ps, 1);
  const { b } = field(m, ps);
  b.leak(b.enemies[0]);
  m.lastResults.set(ps.playerId, finish(b, ps));
  m.lastResults.set(other.playerId, { perfect: true, leaked: [], unitsEnd: [] });
  const plan = planUnite(m, m.lastResults);
  assert.equal(plan.leaked.length, 1);
  assert.equal(plan.leaked[0].bounty, null);
  const opts = m._uniteOpts(plan, 100);
  for (const s of opts.spawns) s.time = 0;
  const joint = m.newBattle(opts);
  joint.step();
  assert.equal(joint.enemies.length, 1);
  joint.kill(joint.enemies[0], joint.players[0].units[0]);
  const up = finish(joint, other);
  assert.equal(up.knightKills, undefined);
  assert.equal(up.coins, 0);
  m.settle(plan, joint.result());
  assert.equal(ps.lp, 28);
  assert.equal(contract.claimed, false);
  assert.equal(ps.renown, 0);
  assert.equal(ps.pendingFunds, 0);
});

function assistPlan(m, ps, home) {
  m.lastResults.set(ps.playerId, finish(home, ps));
  for (const helper of m.order.slice(1)) {
    if (!helper.board.size) give(m, helper, 'chess_char_1_01_a', 'board', [10, 5]);
    m.lastResults.set(helper.playerId, { perfect: true, leaked: [], unitsEnd: [] });
  }
  return planUnite(m, m.lastResults);
}

function jointBattle(m, plan, restart = false) {
  const opts = m._uniteOpts(plan, 100, restart);
  for (const s of opts.spawns) s.time = 0;
  const joint = m.newBattle(opts);
  joint.step();
  return joint;
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(version + ' Mlynar promoted at home pays the actual helper for each contract, including previously claimed ones', t => {
    const { m, ps } = setup(t, { version, humans: 3 });
    const piece = give(m, ps, 'chess_char_4_13_a', 'board', [10, 5]);
    piece.knightKills = 2;
    const card = ps.personalChoice.cards[1];
    const own = pick(m, ps, 1);
    signKnightBounty(ps, card);
    signKnightBounty(ps, card);
    const [, claimed, fresh] = ps.bounties;
    claimed.claimed = true;
    const { b, op } = field(m, ps);
    assert.equal(op.knightStars, 0);
    for (const e of [...b.enemies]) {
      if (e.mods.bountyId === own.id) b.kill(e, op);
      else b.leak(e);
    }
    assert.equal(op.knightStars, 1);
    const plan = assistPlan(m, ps, b);
    assert.equal(plan.helpers.length, 2);
    assert.equal(plan.leaked.length, 2);
    assert.equal(piece.knightKills, 2, 'no early commits');
    const [first, second] = plan.helpers;
    const previous = second.stats.fundsGained;
    for (const restart of [false, true]) {
      const joint = jointBattle(m, plan, restart);
      const helper = restart ? second : first;
      const killer = joint.getPlayer(helper.playerId).units[0];
      for (const e of [...joint.enemies]) joint.kill(e, killer);
      const up = finish(joint, helper);
      assert.equal(up.coins, 2);
      assert.equal(up.knightKills, undefined);
      assert.equal(helper.pendingFunds, 0);
      if (restart) m.settle(plan, joint.result());
    }
    assert.deepEqual([first.pendingFunds, second.pendingFunds], [0, 2]);
    assert.equal(second.stats.fundsGained - previous, 2);
    assert.deepEqual([ps.pendingFunds, ps.renown, piece.knightKills], [1, 1, 3]);
    assert.deepEqual([own.claimed, claimed.claimed, fresh.claimed], [true, true, false]);
  });
}

test('only distinct, valid home contracts count toward a promotion and an assist', t => {
  const { m, ps, other } = setup(t);
  const piece = give(m, ps, 'chess_char_4_13_a', 'board', [10, 5]);
  piece.knightKills = 1;
  const card = ps.personalChoice.cards[1];
  const own = pick(m, ps, 1);
  signKnightBounty(ps, card);
  signKnightBounty(ps, card);
  const { b, op } = field(m, ps);
  for (const e of [...b.enemies]) {
    if (e.mods.bountyId === own.id) b.kill(e, op);
    else b.leak(e);
  }
  const home = finish(b, ps);
  const [k] = home.knightKills;
  home.knightKills.push({ ...k }, { ...k, id: 'invalid' }, { ...k, id: ps.bounties[1].id, enemyKey: 'other' });
  home.leaked.push({ ...home.leaked[0] });
  m.lastResults.set(ps.playerId, home);
  m.lastResults.set(other.playerId, { perfect: true, leaked: [], unitsEnd: [] });
  assert.ok(planUnite(m, m.lastResults).leaked.every(l => !l.bounty));
  piece.knightKills = 2;
  const eligible = planUnite(m, m.lastResults).leaked.filter(l => l.bounty);
  assert.equal(eligible.length, 2, 'a copied leak cannot award another fund');
  assert.equal(new Set(eligible.map(l => l.mods.bountyId)).size, 2);
});

test('Mlynar does not turn zero-fund slugs or ordinary bounty rewards into knight assists', t => {
  const { m, ps, other } = setup(t);
  Object.assign(give(m, ps, 'chess_char_4_13_a'), { knightStars: 1, knightKills: 3 });
  const zero = ps.personalChoice.cards[0];
  pick(m, ps, 0);
  const id = m.addBounty(ps, { ...zero, coin: 3 });
  const opts = m._normalOpts(ps);
  const normal = opts.spawns.findLast(s => s.enemyKey === zero.enemyKey && !s.tag);
  const bounty = opts.spawns.find(s => s.mods?.bountyId === id);
  opts.spawns = [normal, bounty].map(s => ({ ...s, time: 0, count: 1 }));
  const home = m.newBattle(opts);
  home.step();
  for (const enemy of [...home.enemies]) home.leak(enemy);
  const plan = assistPlan(m, ps, home);
  const joint = jointBattle(m, plan);
  assert.equal(joint.enemies.length, 2);
  for (const e of [...joint.enemies]) joint.kill(e, joint.getPlayer(other.playerId).units[0]);
  assert.equal(finish(joint, other).coins, 3);
  m.settle(plan, joint.result());
  assert.equal(other.pendingFunds, 3);
  assert.equal(ps.pendingFunds, 0);
});

test('the same contract pays one helper fund each round while Mlynar is owned, even in overflow', t => {
  const { m, ps, other } = setup(t);
  const piece = give(m, ps, 'chess_char_4_13_a');
  Object.assign(piece, { knightStars: 1, knightKills: 3 });
  const contract = pick(m, ps, 1);
  for (const round of [1, 2]) {
    if (round === 2) { m.startRound(round); m.enterPrep(); pick(m, ps, 0); }
    const { b } = field(m, ps);
    b.leak(b.enemies[0]);
    if (round === 1) {
      ps.hand[ps.hand.indexOf(piece)] = null;
      ps.temp[0] = piece;
    }
    const plan = assistPlan(m, ps, b);
    const joint = jointBattle(m, plan);
    joint.kill(joint.enemies[0], joint.getPlayer(other.playerId).units[0]);
    finish(joint, other);
    m.settle(plan, joint.result());
    assert.equal(contract.claimed, false);
    assert.equal(other.pendingFunds, 1);
  }
});

for (const stars of [0, 1, 2, 3]) {
  test('benched Mlynar at rank ' + stars + ' only rewards a helper kill, not terrain, self-destruction, or leaks', t => {
    const { m, ps, other } = setup(t);
    const piece = give(m, ps, stars >= 2 ? 'chess_char_4_13_b' : 'chess_char_4_13_a');
    Object.assign(piece, { knightStars: stars, knightKills: [0, 3, 5, 7][stars] });
    const card = ps.personalChoice.cards[1];
    pick(m, ps, 1);
    for (let n = 0; n < 3; n++) signKnightBounty(ps, card);
    const { b } = field(m, ps);
    for (const e of [...b.enemies]) b.leak(e);
    const plan = assistPlan(m, ps, b);
    const joint = jointBattle(m, plan);
    const [target, terrain, self, leak] = joint.enemies;
    joint.kill(target, joint.getPlayer(other.playerId).units[0]);
    joint.kill(terrain, null);
    joint.kill(self, self);
    joint.leak(leak);
    const up = finish(joint, other);
    assert.equal(up.coins, stars ? 1 : 0);
    m.settle(plan, joint.result());
    assert.equal(other.pendingFunds, stars ? 1 : 0);
    assert.equal(ps.pendingFunds, 0);
    assert.equal(ps.renown, 0);
    assert.equal(ps.lp, 27);
    assert.ok(ps.bounties.every(b => !b.claimed));
  });
}

test('联防 pays only personal kills per 30 across rounds and preserves a perfect home defense', t => {
  const { m, ps, other } = setup(t);
  for (const [idx, count] of [29, 62].entries()) {
    if (idx) { m.startRound(2); m.enterPrep(); }
    pick(m, ps, 1);
    m.lastResults.set(ps.playerId, { perfect: true, leaked: [], creditedKills: 100 });
    m.lastResults.set(other.playerId, { perfect: false, leaked: [{ enemyKey: 'enemy_1007_slime' }] });
    const plan = planUnite(m, m.lastResults);
    const up = { creditedKills: count, killed: 100, leaked: [{ sourcePlayerId: other.playerId }] };
    m.settle(plan, { perPlayer: { [ps.playerId]: up } });
    assert.equal(ps.renown, idx ? 9 : 3);
    assert.equal(ps.knightAssist, idx ? 1 : 29);
  }
});

test('final and hidden battles keep existing contracts without new offers, teammates cannot claim them', t => {
  const { m, ps, other } = setup(t);
  give(m, ps, 'chess_char_2_06_a', 'board', [10, 5]);
  const contract = pick(m, ps, 1);
  const { b, op } = field(m, ps);
  b.kill(b.enemies[0], { ...op, ownerId: other.playerId });
  const pp = finish(b, ps);
  assert.equal(pp.knightKills, undefined);
  m._settleBossBounties(ps, pp, true);
  assert.equal(ps.pendingFunds, 0);
  assert.equal(ps.renown, 3);
  assert.equal(contract.claimed, false);
  for (const r of [m.gd.bossRound, m.gd.hiddenRound]) {
    m.startRound(r);
    m.enterPrep();
    assert.equal(ps.personalChoice, null);
    assert.ok(m.nextEnemiesFor(ps).some(s => s.tag === 'bounty' && s.enemyKey === contract.card.enemyKey));
  }
});

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) test(version + ' repeated 1-fund contracts grant 3/5/7 live ranks only to the direct killer', t => {
  const { m, ps } = setup(t, { version });
  const piece = give(m, ps, 'chess_char_2_06_a', 'board', [10, 5]);
  const second = give(m, ps, 'chess_char_1_04_a', 'hand');
  const sameBounty = ps.personalChoice.cards[1];
  let kills = 0;
  for (let round = 1; round <= 5; round++) {
    if (round > 1) { m.startRound(round); m.enterPrep(); }
    ps.personalChoice.cards[1] = sameBounty;
    pick(m, ps, 1);
    const { b, op } = field(m, ps);
    assert.equal(b.enemies.length, round);
    const meta = b.fieldMeta();
    const tracked = noteKnightUnits(new Map(), meta);
    assert.equal(tracked.get(piece.uid).knightKills, kills);
    assert.equal(tracked.has(second.uid), false, 'the undeployed bench stays private');
    for (const enemy of [...b.enemies]) {
      b.kill(enemy, op);
      kills++;
      assert.equal(op.knightStars, kills < 3 ? 0 : kills < 5 ? 1 : kills < 7 ? 2 : 3);
      assert.equal(m.gd.isGolden(op.defId), kills >= 5);
      const events = JSON.parse(JSON.stringify(b.drainEvents())).filter(keepEarly);
      assert.equal(events.filter(e => e[0] === 'knightRank').length, 1, 'also update between promotions');
      noteKnightUnits(tracked, { events });
      noteKnightUnits(tracked, { events });
      noteKnightUnits(tracked, meta);
      const info = tracked.get(piece.uid);
      assert.deepEqual([info.knightKills, info.knightStars, info.defId], [kills, op.knightStars, op.defId]);
      assert.equal(noteKnightUnits(new Map(), b.fieldMeta()).get(piece.uid).knightKills, kills, 'reconnect');
      if (kills === 4) {
        assert.ok(recallUnited(b, ps.playerId, { uid: piece.uid }));
        resetKnightCooldowns(b, ps.playerId);
        assert.ok(deployUnited(b, ps.playerId, { uid: piece.uid, row: 10, col: 5, dir: 'RIGHT' }));
        const redeploy = b.drainEvents().filter(e => e[0] === 'spawn');
        assert.equal(noteKnightUnits(new Map(), { events: redeploy }).get(piece.uid).knightKills, kills);
      }
    }
    m.lastResults.set(ps.playerId, finish(b, ps));
    m.settle();
    assert.equal(piece.knightKills, kills);
    assert.equal(piece.knightStars || 0, op.knightStars);
    assert.equal(m.gd.isGolden(piece.id), kills >= 5);
    assert.equal(second.knightKills || 0, 0);
    assert.equal(ps.pendingFunds, 1);
    assert.equal(ps.renown, kills + round * 3);
  }
});

test('a rank gained at home carries to 联防 before settlement and replaying that field cannot add a rank or another claim', t => {
  const { m, ps, other } = setup(t);
  const piece = give(m, ps, 'chess_char_2_06_a', 'board', [10, 5]);
  Object.assign(piece, { knightKills: 4, knightStars: 1 });
  pick(m, ps, 1);
  const { b, op } = field(m, ps);
  b.kill(b.enemies[0], op);
  assert.equal(op.knightStars, 2);
  m.lastResults.set(ps.playerId, finish(b, ps));
  m.lastResults.set(other.playerId, { perfect: false, leaked: [{ enemyKey: 'enemy_1007_slime' }] });
  const plan = planUnite(m, m.lastResults);
  for (const restart of [false, true]) {
    const opts = m._uniteOpts(plan, 100, restart);
    const card = opts.players[0].units.find(u => u.uid === piece.uid);
    assert.equal(card.knightStars, 2);
    assert.equal(card.knightKills, 5);
    assert.ok(m.gd.isGolden(card.chessId));
    assert.equal(piece.knightKills, 4);
    assert.equal(ps.renown, 0);
  }
  m.settle(plan, { perPlayer: { [ps.playerId]: { creditedKills: 1, leaked: [] } } });
  assert.equal(piece.knightKills, 5);
  assert.equal(piece.knightStars, 2);
  assert.equal(ps.renown, 4);
});

test('the zero-fund slug is a normal enemy, not a source of bounty rewards or promotion', t => {
  const { m, ps } = setup(t);
  const piece = give(m, ps, 'chess_char_2_06_a', 'board', [10, 5]);
  piece.knightKills = 2;
  const zero = ps.personalChoice.cards[0];
  pick(m, ps, 0);
  assert.equal(ps.bounties.length, 0);
  const count = () => m.nextEnemiesFor(ps).filter(s => s.enemyKey === zero.enemyKey && s.source === 'wave').reduce((n, s) => n + s.count, 0);
  const baseline = m.wave.spawns.filter(s => s.enemyKey === zero.enemyKey).reduce((n, s) => n + s.count, 0);
  assert.equal(count(), baseline + 1);
  const sameEnemy = m.addBounty(ps, { ...zero, coin: 2 });
  const opts = m._normalOpts(ps);
  const normal = opts.spawns.findLast(s => s.enemyKey === zero.enemyKey && !s.tag);
  assert.ok(normal);
  assert.equal(normal.mods.knightBounty, undefined);
  assert.equal(normal.mods.bountyId, undefined);
  assert.equal(normal.bounty, undefined);
  assert.ok(opts.spawns.some(s => s.mods?.bountyId === sameEnemy && s.tag === 'bounty' && s.bounty.coins === 2));
  opts.spawns = [{ ...normal, count: 1, time: 0 }];
  const b = m.newBattle(opts);
  b.step();
  const op = b.players[0].units[0];
  b.kill(b.enemies[0], op);
  assert.equal(op.knightStars, 0);
  const result = finish(b, ps);
  assert.equal(result.knightKills, undefined);
  assert.equal(result.coins, 0);
  m.lastResults.set(ps.playerId, result);
  m.settle();
  assert.equal(ps.renown, 3, 'perfect defense only');
  assert.equal(piece.knightKills, 2);
  assert.equal(ps.pendingFunds, 0);

  const replay = m.newBattle(opts);
  replay.step();
  replay.leak(replay.enemies[0]);
  const leak = finish(replay, ps);
  assert.equal(leak.perfect, false);
  assert.equal(leak.leaked[0].counted, true);
  for (const r of [m.gd.bossRound, m.gd.hiddenRound]) {
    m.startRound(r);
    const wave = m.bossGroupOf(ps).wave;
    const base = wave.spawns.filter(s => s.enemyKey === zero.enemyKey).reduce((n, s) => n + s.count, 0);
    assert.equal(count(), base + 1);
  }
});
