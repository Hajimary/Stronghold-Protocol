// Combat speed belongs to the battle input. The scheduler, observer and replay use the same simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../../server/sim/Battle.js';
import { buildBattleSpec, createBattleFromSpec } from '../../server/sim/spec.js';
import { planUnite } from '../../server/match/unite.js';
import { replayTestMatch } from '../../server/match/testReplay.js';
import { DATA, makeMatch } from './harness.js';

test('standalone battles and old specs use 1× without a positive finite combat speed', () => {
  for (const combatSpeed of [undefined, null, '2', NaN, Infinity, -1, 0]) {
    const opts = { content: 'none', combatSpeed };
    assert.equal(new Battle(opts).combatSpeed, 1);
    const spec = buildBattleSpec(opts);
    assert.ok(!Object.hasOwn(spec, 'combatSpeed'));
    assert.equal(createBattleFromSpec(spec).combatSpeed, 1);
  }
});

test('journal replay preserves a non-default speed when rebuilding the battle spec', t => {
  const entries = [];
  const prefix = '[test-input TEST] ';
  const log = { info(line) { if (line.startsWith(prefix)) entries.push(JSON.parse(line.slice(prefix.length))); } };
  const h = makeMatch({ test: true, log, humans: 2, clientCombat: true, clients: false, instant: false, combatSpeed: 1.5 }).start();
  t.after(() => { h.m.dispose(); h.sched.dispose(); });
  h.toPrep(1);
  h.drive(() => h.m.phase === 'COMBAT');
  const copy = replayTestMatch(DATA, entries);
  t.after(() => copy.dispose());
  assert.equal(h.m.fields[0].spec.combatSpeed, 1.5);
  assert.equal(copy.fields[0].spec.combatSpeed, 1.5);
});

for (const kind of ['normal', 'unite', 'boss', 'hidden']) {
  test(kind + ' fields carry the match speed through server, client and verification', t => {
    for (const clientCombat of [false, true]) for (const combatSpeed of [1, 1.5, undefined]) {
      const h = makeMatch({ humans: 2, clients: false, instant: false, clientCombat, combatSpeed });
      const { m } = h;
      t.after(() => { m.dispose(); h.sched.dispose(); });
      for (const ps of m.order) ps.lp = 20;
      const round = kind === 'hidden' ? m.gd.hiddenRound : kind === 'boss' ? m.gd.bossRound : 1;
      m.startRound(round);
      h.toPrep(round);
      if (kind === 'normal') m.startCombat();
      else if (kind === 'unite') {
        m.lastResults = new Map([['p_0', { perfect: true }], ['p_1', { leaked: [{ enemyKey: 'enemy_1007_slime' }] }]]);
        m.startUnite(planUnite(m, m.lastResults));
      } else {
        if (kind === 'hidden') m._openTeamLp();
        m.startFinalAssault(kind === 'hidden');
      }
      const expected = combatSpeed ?? 2;
      assert.equal(m.gameSpeed, expected);
      const f = m.fields[0];
      assert.equal(f.kind, kind);
      if (clientCombat) {
        const message = h.lastTo('p_0', 'b.start');
        const spec = JSON.parse(JSON.stringify(message.spec));
        assert.equal(message.speed, expected);
        assert.equal(spec.combatSpeed, expected);
        assert.equal(createBattleFromSpec(spec, m.ds).combatSpeed, expected);
        assert.equal(m._specBattle(f.spec).combatSpeed, expected);
      } else {
        assert.equal(f.battle.combatSpeed, expected);
        assert.equal(f.battle.opts.combatSpeed, expected);
      }
      assert.deepEqual(h.logs.error, []);
    }
  });
}
