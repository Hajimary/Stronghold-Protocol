import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { PHASE } from '../../shared/constants.js';
import { validateC2S } from '../../shared/protocol.js';
import { DATA, give, makeMatch } from './harness.js';

const raw = getVersionData('act3autochess@V3_1_1');
const VIGIL = 'chess_char_3_14_a';
const bond = 'siracusaShip';

function startFight(t, clientCombat) {
  setGameData(raw);
  const h = makeMatch({ data: raw, seed: 137, humans: 2, clientCombat, instant: false, pace: 'paced', captureFrames: false });
  const { m } = h;
  t.after(() => {
    h.clients?.closeAll();
    m.dispose();
    h.sched.dispose();
    setGameData(DATA);
    assert.deepEqual(h.logs.error, []);
  });
  const [ps, other] = m.order;
  for (const p of m.order) p.lp = 20;
  m.startRound(1);
  h.toPrep(1);
  // Two slugs on row 9. Vigil kills them one at a time. The other seat lets both through,
  // leaving an interval to observe the finished private field before the shared defense.
  m.wave.spawns = m.wave.spawns.slice(0, 1);
  ps.layers[bond] = 13;
  ps.bondCountBonus[bond] = 3;
  ps.bondCountBonus.preciShip = 2;
  give(m, ps, VIGIL, 'board', [9, 5]);
  m.startCombat();
  const pid = ps.playerId;
  const client = h.clients?.get(pid);
  const field = () => m.fields.find(f => f.players.includes(pid));
  const battle = () => field().battle || client.battles.get(field().battleId).battle;
  // The scripted test client sends legacy progress. Supplement its current packet just as the
  // browser does, exercising protocol validation and the normal match intent path.
  const progress = () => client.log.findLast(msg => msg.t === 'b.progress' && msg.battleId === field().battleId);
  const report = (layers, tempLayers = {}) => client.send({ ...progress(), layers, tempLayers });
  h.sched.advance(500);
  return { h, m, ps, pid, other, client, battle, progress, report };
}

function checkViews(m, ps, siracusa, precision, temp = 0) {
  const pub = m.publicView().players.find(p => p.playerId === ps.playerId);
  for (const view of [pub, ps.privateView()]) {
    const row = id => view.bonds.find(b => b.bondId === id);
    assert.equal(row(bond).layers, siracusa);
    assert.equal(row(bond).tempLayers ?? 0, temp);
    assert.equal(row('preciShip').layers, precision);
  }
}

for (const clientCombat of [false, true]) {
  test(`Vigil's kills raise both bonds during combat, freeze in shared defense and settle once (client=${clientCombat})`, t => {
    const { h, m, ps, pid, client, battle, report } = startFight(t, clientCombat);
    const own = battle();
    const live = own.getPlayer(pid).bonds;
    const duration = () => {
      const vigil = own.getPlayer(pid).units.find(u => u.defId === VIGIL);
      const active = vigil.findBuff('bond:siracusa');
      return (active.timeLeft + own.time) / m.gameSpeed;
    };
    checkViews(m, ps, 13, 0);
    assert.ok(Math.abs(duration() - 37.2) < 1e-6);
    assert.ok(h.run(() => live[bond].layers > 13, { maxTime: 8000 }));
    assert.equal(own.finished, false);
    assert.equal(live[bond].layers, 15);
    assert.ok(Math.abs(duration() - 38) < 1e-6, 'the first kill extends the live deployment by 0.8 real seconds');
    assert.equal(live.preciShip.layers, 2);
    if (client) report({ [pid]: { [bond]: live[bond].layers, preciShip: live.preciShip.layers } });
    h.sched.advance(200);
    checkViews(m, ps, 15, 2);
    const teammate = h.lastBc('m.public').players.find(p => p.playerId === pid);
    for (const frame of [teammate, h.lastTo(pid, 'm.private')]) {
      assert.equal(frame.bonds.find(b => b.bondId === bond).layers, 15);
      assert.equal(frame.bonds.find(b => b.bondId === 'preciShip').layers, 2);
    }
    assert.equal(ps.layers[bond], 13);

    assert.ok(h.run(() => own.finished, { maxTime: 8000 }));
    assert.equal(m.phase, PHASE.COMBAT);
    checkViews(m, ps, 17, 4);
    assert.equal(ps.layers[bond], 13);

    h.runToPhase(PHASE.UNITE, 1);
    h.sched.advance(500);
    const defense = battle();
    assert.equal(defense.getPlayer(pid).bonds[bond].layers, 17);
    assert.equal(defense.addLayers(pid, bond, 2), 0);
    assert.equal(defense.addTempLayers(pid, bond, 3), 0);
    if (client) report({ [pid]: { [bond]: 99 } }, { [pid]: { [bond]: 5 } });
    checkViews(m, ps, 17, 4);
    assert.equal(ps.layers[bond], 13);

    h.runToPhase(PHASE.SETTLE, 1);
    assert.deepEqual(m.lastResults.get(pid).layerGains, { siracusaShip: 4, preciShip: 4 });
    assert.equal(ps.layers[bond], 17);
    assert.equal(ps.layers.preciShip, 4);
    checkViews(m, ps, 17, 4);
  });
}

test('progress is display-only, scoped to its field, and older or foreign reports cannot overwrite it', t => {
  const { h, m, ps, pid, other, client, progress, report } = startFight(t, true);
  const packet = progress();
  const layers = { [pid]: { [bond]: 35 } };
  const tempLayers = { [pid]: { [bond]: 10 } };
  assert.equal(validateC2S(packet), null);
  assert.equal(validateC2S({ ...packet, layers, tempLayers }), null);
  assert.ok(validateC2S({ ...packet, layers: { [pid]: { [bond]: -1 } } }));
  assert.ok(validateC2S({ ...packet, layers: { [pid]: { [bond]: 1000 } } }));
  assert.ok(validateC2S({ ...packet, tempLayers: { [pid]: { [bond]: 10001 } } }));
  const otherBefore = other.privateView().bonds;
  report({ ...layers, [other.playerId]: { [bond]: 400 } }, tempLayers);
  checkViews(m, ps, 35, 0, 10);
  assert.deepEqual(other.privateView().bonds, otherBefore);
  const bogus = { ...packet, layers: { [pid]: { [bond]: 700 } }, tempLayers: {} };
  client.send({ ...bogus, gt: 0 });
  client.send({ ...bogus, battleId: 'not-this-battle' });
  h.clients.get(other.playerId).send(bogus);
  checkViews(m, ps, 35, 0, 10);
  assert.equal(ps.layers[bond], 13);
  client.send({ ...packet, gt: packet.gt + 0.1, layers, tempLayers: {} });
  checkViews(m, ps, 35, 0);
  h.runToPhase(PHASE.UNITE, 1);
  client.send(bogus);
  checkViews(m, ps, 17, 4);
  h.runToPhase(PHASE.SETTLE, 1);
  assert.equal(ps.layers[bond], 17);
  checkViews(m, ps, 17, 4);
});
