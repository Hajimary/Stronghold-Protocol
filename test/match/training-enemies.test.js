import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { validateClientResult } from '../../server/match/fields.js';
import { planUnite } from '../../server/match/unite.js';
import { buildUniteWave, previewOf } from '../../server/match/waves.js';
import { buildBattleSpec, compactResult } from '../../server/sim/spec.js';
import { makeMatch } from './harness.js';

const data = getVersionData('act3autochess@V3_1_1');
const predator = 'enemy_1433_dsbasi';

// Compare the roster of the actual battle with every spawned enemy's public UnitInfo.
// Bounties can split a single action in two, so compare units independently of action timing.
function roster(rows) {
  return rows.flatMap(row => Array(row.count).fill([row.enemyKey, row.faction])).sort();
}

function play(m, ps) {
  const battle = m._normalBattle(ps);
  const opening = battle.fieldMeta().nextEnemies;
  const spawned = [];
  for (let tick = 0; tick < 1800 && !battle.finished; tick++) {
    battle.step();
    for (const [event, unit] of battle.drainEvents()) {
      if (event === 'spawn' && unit.side === 'enemy') spawned.push([unit.defId, unit.faction ?? null]);
    }
  }
  assert.deepEqual(spawned.sort(), roster(opening));
  assert.deepEqual(battle.fieldMeta().nextEnemies, opening, 'late spectators see the same roster');
  return opening;
}

test('the same predator comes from DOT then REBORN in consecutive rounds, and fixed slugs have no pool', t => {
  const h = makeMatch({ data, mode: 'coop', difficulty: 'NORMAL', seed: 772, humans: 2 });
  const { m } = h;
  t.after(() => m.dispose());
  const ps = m.order[0];
  assert.ok(m.factions.includes('DOT') && m.factions.includes('REBORN'));
  for (const [round, type] of [[1, 'DOT'], [2, 'REBORN']]) {
    m.startRound(round);
    h.toPrep(round);
    const prep = m.nextEnemiesFor(ps);
    assert.equal(prep.find(e => e.enemyKey === predator).faction, type);
    if (round === 1) assert.equal(prep.find(e => e.enemyKey === 'enemy_1007_slime').faction, null);
    assert.deepEqual(m.prepFieldMeta(ps).nextEnemies, prep);
    assert.deepEqual(play(m, ps), prep);
  }
});

test('a personal bounty sharing the training enemy key stays distinct in prep and combat', t => {
  const h = makeMatch({ data, mode: 'coop', difficulty: 'NORMAL', seed: 8, humans: 2 });
  const { m } = h;
  t.after(() => m.dispose());
  const [ps, partner] = m.order;
  m.startRound(6);
  h.toPrep(6);
  assert.ok(!m.factions.includes('REBORN'));
  ps.bounties = [{ id: 'same-key', card: { enemyKey: predator, count: 1 } }];
  const prep = m.nextEnemiesFor(ps);
  assert.equal(prep.find(e => e.tag === 'bounty').faction, null);
  assert.equal(prep.find(e => !e.tag && e.enemyKey === predator).faction, 'DOT');
  assert.equal(prep.find(e => e.enemyKey === 'enemy_1433_dsbasi_2').faction, 'DOT');
  assert.ok(!m.nextEnemiesFor(partner).some(e => e.tag === 'bounty' && e.enemyKey === predator));
  assert.deepEqual(roster(play(m, ps)), roster(prep));
});

test('leaks retain their training faction through client results and unite without tagging a same-key bounty', t => {
  const h = makeMatch({ data, mode: 'coop', difficulty: 'NORMAL', seed: 772, humans: 2 });
  const { m } = h;
  t.after(() => m.dispose());
  const [ps, helper] = m.order;
  m.startRound(2);
  h.toPrep(2);
  ps.bounties = [{ id: 'same-key', card: { enemyKey: predator, count: 1, coin: 1 } }];
  const opts = m._normalOpts(ps);
  const spec = buildBattleSpec(opts);
  const raw = compactResult(m.newBattle(opts).runToEnd());
  const checked = validateClientResult(spec, raw, { gd: m.gd });
  assert.equal(checked.ok, true, checked.reason);
  const plan = planUnite(m, new Map([
    [ps.playerId, checked.result.perPlayer[ps.playerId]],
    [helper.playerId, { perfect: true, leaked: [] }],
  ]));
  const preview = previewOf(buildUniteWave(m.gd, plan.leaked, 1, 60).spawns);
  const trained = preview.filter(e => e.enemyKey === predator && !e.tag);
  assert.ok(trained.length && trained.every(e => e.faction === 'REBORN'));
  assert.deepEqual(roster(preview.filter(e => e.tag === 'bounty')), [[predator, null]]);
});

test('prep previews Duck Lord swaps without changing the wave or inheriting its training faction', t => {
  const h = makeMatch({ mode: 'solo', seed: 8 }).start().toPrep(1, { band: 'band_ducklord' });
  const { m } = h;
  t.after(() => m.dispose());
  m.startRound(6);
  h.toPrep(6);
  const ps = m.order[0];
  ps.bounties = [];
  const key = 'enemy_2085_skzjxd_2';
  const snapshot = () => structuredClone({
    wave: m.wave.spawns, bounties: ps.bounties, funds: ps.funds,
    rng: [m.rngWaves.state(), m.rngMeta.state()],
  });
  const before = snapshot();
  assert.ok(!before.wave.some(e => e.enemyKey === key));
  const prep = m.nextEnemiesFor(ps);
  assert.equal(prep.find(e => e.enemyKey === key).faction, null);
  assert.ok(prep.some(e => e.faction === 'DOT'));
  assert.deepEqual(m.prepFieldMeta(ps).nextEnemies, prep);
  assert.deepEqual(m.nextEnemiesFor(ps), prep);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(play(m, ps), prep);
});

test('each boss pair previews exactly the two bounties that spawn on its shared field', t => {
  const h = makeMatch({ data, mode: 'coop', difficulty: 'NORMAL', seed: 8, humans: 4, instant: false });
  const { m } = h;
  t.after(() => m.dispose());
  m.startRound(m.gd.bossRound);
  h.toPrep(m.gd.bossRound);
  const keys = ['enemy_1007_slime', predator, 'enemy_1433_dsbasi_2', 'enemy_1043_zomsbr'];
  for (const [i, ps] of m.order.entries()) {
    ps.bounties = [{ id: 'personal-' + i, card: { enemyKey: keys[i], count: 1 } }];
  }
  const prep = new Map(m.order.map(ps => [ps.playerId, m.nextEnemiesFor(ps)]));
  m.startFinalAssault(false);
  assert.equal(m.fields.length, 2);
  for (const { players, battle } of m.fields) {
    assert.equal(players.length, 2);
    const opening = battle.fieldMeta().nextEnemies;
    const expected = players.map(id => h.ps(id).bounties[0].card.enemyKey).sort();
    const bounties = opening.filter(e => e.tag === 'bounty');
    assert.deepEqual(bounties.map(e => e.enemyKey).sort(), expected);
    assert.ok(bounties.every(e => e.faction === null));
    for (const id of players) assert.deepEqual(prep.get(id), opening);
  }
});
