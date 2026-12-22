import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { openSkillChangeDraft } from '../../server/match/bandCommands.js';
import { makeMatch } from '../match/harness.js';

const versions = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const pick = (id, idx = 0) => ({ t: 'g.commandChoice', choiceId: id, idx });
const changeStrategy = h => id => assert.ok(h.m.handle('p_0', { t: 'g.test', cmd: 'strategy', args: { id } }).ok);

function start(t, version, options) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeMatch({ data, fake: true, seed: 137, ...options }).start();
  t.after(() => {
    h.m.dispose();
    setGameData(null);
    assert.deepEqual(h.logs.error, []);
  });
  return h;
}

for (const version of versions) for (const crisis of [false, true]) {
  test(version + (crisis ? ' crisis' : ' coop') + ' Followers deals once per prep, including after a shared draft', t => {
    const h = start(t, version, { difficulty: 'ABYSS', crisis: crisis ? { playerId: 'enemy', name: 'Enemy' } : null });
    const { m } = h;
    const guard = msg => m.handle('p_0', msg);
    const view = () => h.lastTo('p_0', 'm.private');
    if (crisis) {
      assert.ok(h.run(() => m.crisis.step === 'play'));
      assert.ok(guard({ t: 'g.infoReady', setupRevision: m.setupRevision }).ok);
    }
    const ids = new Set();
    for (let r = 1; r <= 3; r++) {
      h.toPrep(r, { band: 'band_random' });
      const draft = view().commandDraft;
      assert.equal(view().bandId, 'band_random');
      assert.equal(draft?.choiceId, 'skill_change_2');
      assert.equal(draft.cards.length, 2);
      assert.equal(new Set(draft.cards.map(c => c.effectId)).size, 2);
      assert.ok(!ids.has(draft.id));
      ids.add(draft.id);
      assert.equal(view().canReady, false);
      assert.ok(guard({ t: 'g.ready', ready: true }).error);
      m.onDisconnect('p_0');
      m.onReconnect('p_0');
      assert.deepEqual(view().commandDraft, draft);
      assert.equal(h.ps('p_0').commandDrafts.length, 1);
      if (crisis && r === 3) {
        h.sched.advance(m.deadline - h.sched.now());
        assert.ok(draft.cards.some(c => c.effectId === view().command.effectId));
      } else {
        assert.ok(guard(pick(draft.id)).ok);
        assert.equal(view().command.effectId, draft.cards[0].effectId);
        assert.ok(guard(pick(draft.id, 1)).error);
      }
      assert.equal(view().commandDraft, null);
    }
    assert.ok(h.bc.some(msg => msg.phase === 'SP_DRAFT' && msg.round === 3));
  });
}

test('changing strategy during prep deals the Followers choice immediately, without rerolling', t => {
  const h = start(t, versions[1], { test: true }).toPrep(1, { band: 'band_amiya' });
  const change = changeStrategy(h);
  const pending = () => h.lastTo('p_0', 'm.private').commandDraft;
  change('band_random');
  const draft = pending();
  assert.equal(draft?.cards.length, 2);
  change('band_random');
  assert.deepEqual(pending(), draft);
  assert.equal(h.ps('p_0').commandDrafts.length, 1);
  change('band_amiya');
  assert.equal(pending(), null);
  assert.ok(h.m.handle('p_0', pick(draft.id)).error);
  change('band_random');
  assert.deepEqual(pending(), draft);
  assert.ok(h.m.handle('p_0', pick(draft.id)).ok);
  change('band_amiya');
  change('band_random');
  assert.equal(pending(), null);
  h.toPrep(2);
  assert.equal(pending()?.cards.length, 2);
  assert.notEqual(pending().id, draft.id);
});

test('switching to Followers cancels Ready normally and switching away preserves a queued dice draft', t => {
  const h = start(t, versions[1], { test: true }).toPrep(1, { band: 'band_amiya' });
  const change = changeStrategy(h), ps = h.ps('p_0');
  assert.ok(h.m.handle('p_0', { t: 'g.ready', ready: true }).ok);
  const offer = ps.pushRewardOffer('command');
  assert.equal(ps.offerDue(offer), ps.prepsEnded + 1);
  change('band_random');
  h.sched.advance(1);
  assert.equal(h.m.phase, 'PREP');
  assert.equal(ps.ready, false);
  assert.equal(ps.offerDue(offer), ps.prepsEnded);
  assert.equal(ps.privateView().commandDraft?.choiceId, 'skill_change_2');
  assert.ok(openSkillChangeDraft(ps, 'skill_change_1'));
  const dice = ps.commandDrafts.at(-1);
  change('band_amiya');
  assert.deepEqual(ps.commandDrafts, [dice]);
  assert.equal(ps.privateView().commandDraft?.choiceId, 'skill_change_1');
});

for (const opening of ['band_random', 'band_amedic']) {
  test(opening + ' grants the team medic in prep and combat for the correct duration', t => {
    const h = start(t, versions[1], { humans: 2, fake: false, seed: 8 });
    const { m } = h;
    assert.ok(h.drive(() => m.phase === 'BAND_DRAFT'));
    const id = m.draftTurn();
    assert.ok(m.handle(id, { t: 'g.band', bandId: opening }).ok);
    h.toPrep(1, { band: 'band_amiya' });
    const owner = h.ps(id), mate = m.order.find(p => p !== owner);
    const hasMedic = expected => {
      const medics = list => list.filter(u => u.defId === 'char_605_cmedic').length;
      assert.equal(medics(h.lastTo(mate.playerId, 'm.private').prepMapChars), expected);
      const battle = m._normalBattle(mate);
      battle.start();
      assert.equal(battle.errorCount, 0);
      assert.equal(medics(battle.allyUnits), expected);
    };
    if (opening === 'band_random') {
      hasMedic(0);
      const draft = owner.privateView().commandDraft;
      // Seed 8 offers Touch in the first real two-card draft.
      const idx = draft.cards.findIndex(c => c.effectId === m.gd.band('band_amedic').effectId);
      assert.ok(idx >= 0);
      assert.ok(m.handle(id, pick(draft.id, idx)).ok);
    }
    hasMedic(1);
    assert.ok(openSkillChangeDraft(owner, 'skill_change_1'));
    assert.ok(m.handle(id, pick(owner.privateView().commandDraft.id)).ok);
    hasMedic(opening === 'band_amedic' ? 1 : 0);
  });
}
