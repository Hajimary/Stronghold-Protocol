import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { scheduleKnightBounties } from '../../server/match/knightBounties.js';
import { LAST_KNIGHT } from '../../shared/lastKnight.js';
import { makeMatch } from './harness.js';

function setup(t, version, fast, combatSpeed) {
  const h = makeMatch({
    data: getVersionData(version), seed: 137, combatSpeed, instant: false, fake: true,
    humans: fast ? 1 : 2, mode: fast ? 'solo' : 'coop', modeId: fast ? 'mode_single_funny' : 'mode_multi_hard',
  });
  const { m } = h;
  t.after(() => { m.dispose(); h.sched.dispose(); assert.deepEqual(h.logs.error, []); });
  for (const p of m.order) p.lp = 20;
  const [ps] = m.order;
  ps.bandId = LAST_KNIGHT;
  m.startRound(1);
  h.toPrep(1);
  return { m, ps };
}

function contracts(spawns) {
  return spawns.filter(s => s.mods?.knightBounty).sort((a, b) => a.time - b.time);
}

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  for (const fast of [false, true]) for (const speed of [1, 2]) {
    test(`${version} ${fast ? 'fast' : 'regular'} ${speed}×: knight spawns use the HUD clock through boss rounds`, t => {
      const { m, ps } = setup(t, version, fast, speed);
      assert.equal(m.gd.bossRound, fast ? 9 : 14);
      let previous;
      for (let r = 1; r <= (m.gd.hiddenRound || m.gd.bossRound); r++) {
        if (r > 1) { m.startRound(r); m.enterPrep(); }
        const boss = r >= m.gd.bossRound;
        if (!boss) assert.ok(m.pickPersonalChoice(ps, 1 + (r - 1) % 5, ps.personalChoice.id).ok);
        const ids = ps.bounties.map(b => b.id);
        const state = m.rngWaves.state();
        const preview = m.nextEnemiesFor(ps).filter(s => s.tag === 'bounty').map(s => [s.enemyKey, s.t]);
        const start = restart => {
          if (boss) m.startFinalAssault(r === m.gd.hiddenRound, { restart });
          else m.startCombat();
          m.runner.stop();
          return contracts(m.fields[0].battle.spawns);
        };
        const spawns = start(false);
        const duration = (m.deadline - m.sched.now()) / 1000;
        assert.deepEqual(spawns.map(s => [s.enemyKey, s.time]), preview);
        assert.deepEqual(start(true), spawns);
        assert.deepEqual(m.rngWaves.state(), state);
        assert.deepEqual(ps.bounties.map(b => b.id), ids);
        const order = spawns.map(s => s.mods.bountyId);
        assert.deepEqual([...order].sort(), [...ids].sort());
        if (boss) assert.notDeepEqual(order, previous, 'reshuffle the same contracts each round');
        previous = order;
        const times = spawns.map(s => s.time / speed);
        assert.ok(times.every(at => at >= 1 && at < duration - 25));
      }
    });
  }
}

test('two contracts can arrive together early or late, or at opposite ends of the HUD window', () => {
  const gd = { bossRound: 14, combatTimeLimit: () => 90 };
  const bounties = [{ knight: true, id: 'a' }, { knight: true, id: 'b' }];
  const pairs = new Set();
  for (let seed = 1; seed <= 4096; seed++) {
    const ps = { bounties, seat: 0, m: { seed, gameSpeed: 2 } };
    const times = scheduleKnightBounties(gd, 2, ps).map(b => b.knightTime / 2);
    assert.ok(times.every(t => Number.isInteger(t) && t >= 1 && t < 20));
    pairs.add(times.sort((a, b) => a - b).join(','));
  }
  for (const pair of ['1,1', '19,19', '1,19']) assert.ok(pairs.has(pair), pair);
});

test('shortened battles retain all contracts even when the countdown starts below 25 seconds', t => {
  const { m, ps } = setup(t, 'act3autochess@V3_1_1', false, 4);
  assert.ok(m.pickPersonalChoice(ps, 1, ps.personalChoice.id).ok);
  ps.bounties.push({ ...ps.bounties[0], id: 'repeat' });
  const targets = contracts(m._normalOpts(ps).spawns);
  assert.deepEqual(targets.map(s => s.time), [0, 0]);
  assert.deepEqual(targets.map(s => s.mods.bountyId).sort(), ps.bounties.map(b => b.id).sort());
});

test('scheduling paid knight contracts leaves ordinary waves, draft bounties and zero-fund slugs untouched', t => {
  const { m, ps } = setup(t, 'act3autochess@V3_1_1', false, 2);
  const zero = ps.personalChoice.cards[0];
  assert.ok(m.pickPersonalChoice(ps, 0, ps.personalChoice.id).ok);
  m.startRound(2);
  m.enterPrep();
  const draft = m.addBounty(ps, { ...zero, coin: 2 });
  const before = m._normalOpts(ps).spawns;
  assert.ok(before.some(s => s.mods?.bountyId === draft));
  assert.ok(before.some(s => !s.tag && s.enemyKey === zero.enemyKey));
  assert.ok(m.pickPersonalChoice(ps, 5, ps.personalChoice.id).ok);
  const after = m._normalOpts(ps).spawns;
  assert.equal(contracts(after).length, 1);
  assert.deepEqual(after.filter(s => !s.mods?.knightBounty), before);
  assert.deepEqual(contracts(m._normalOpts(ps, { preview: true }).spawns), contracts(after));
  assert.equal(contracts(m._normalOpts(m.order[1]).spawns).length, 0);
});
