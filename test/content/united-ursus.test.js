import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { reinforcementOptions } from '../../server/sim/content/bands/unitedReinforcements.js';
import { isMiner, setGameData } from '../../server/sim/content/support/index.js';
import { UNITED, UNITED_DRONE } from '../../shared/united.js';
import { chessRec, enemyRec, makeBattle } from '../helpers/battleHarness.js';

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(`${version} 乌萨斯 retains a fallen drone's shell credit without refreshing removed guerrillas`, (t) => {
    const season = getVersionData(version);
    const op = chessRec({ id: 'op', bonds: ['ursusShip'], skill: null });
    const air = enemyRec({ key: 'air', hp: 1000, motion: 'FLY', speed: 0 });
    const data = { ...season, chess: { ...season.chess, op }, enemies: { ...season.enemies, air } };
    setGameData(data);
    t.after(() => setGameData(null));
    const h = makeBattle({ data, hooks: [], players: [{
      playerId: 'p', bandId: UNITED, miners: { count: 63 }, units: [{ uid: 1, chessId: 'op', row: 10, col: 5 }],
      bonds: { ursusShip: { active: true, count: 6, tier: 2, layers: 0 } },
    }] });
    h.run(7.5);
    const [survivor, ...fallen] = h.allies().filter(isMiner);
    assert.equal(fallen.length, 62);
    for (const u of fallen) h.b.kill(u);
    h.b.kill(h.unit('op'));
    const drone = h.b.spawnToken('p', UNITED_DRONE, 9, 3, {
      ...reinforcementOptions(h.b, UNITED_DRONE), lethaniaPursuit: true, position: { x: 3, y: 9 },
    });
    const target = h.spawn('air', { pos: [9, 4], routeIndex: 2 });
    assert.ok(h.runUntil(() => drone.lastAttackAt > 0, 1));
    h.b.kill(drone);
    fallen.push(drone);
    const oldBuffs = fallen.map((u) => u.findBuff('bond:ursus'));
    assert.ok(oldBuffs.every(Boolean));
    assert.ok(target.alive);
    h.run(3.2);
    assert.equal(drone.stats.kills, 1);
    assert.equal(h.b.tempLayers('p', 'ursusShip'), 4);
    assert.equal(survivor.atk, 690);
    assert.ok(h.b.redeploy(h.unit('op')));
    assert.equal(h.unit('op').atk, survivor.atk);
    assert.ok(fallen.every((u, i) => u.findBuff('bond:ursus') === oldBuffs[i]));
    h.invariants();
  });
}
