import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { openSkillChangeDraft } from '../server/match/bandCommands.js';
import { validHostMessage } from '../server/match/host/ipc.js';
import { setGameData } from '../server/sim/content/support/index.js';
import { makeMatch } from './match/harness.js';

const versions = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const actor = 'Moderator', section = 'followers', pid = 'p_0';
const read = m => m.adminMatch(pid, { actor, section });
const save = (m, { phase, round, revision }, slots, extra = {}) => m.adminMatch(pid, {
  actor, section, phase, round, revision, op: { kind: section, round: round + 1, slots, ...extra },
});
const candidate = (view, band) => view.followers.candidates.find(c => c.bandId === band);
const draft = h => h.lastTo(pid, 'm.private').commandDraft;
const pick = (h, idx = 0) => assert.ok(h.m.handle(pid, { t: 'g.commandChoice', choiceId: draft(h).id, idx }).ok);

function fixture(t, { version = versions[1], crisis = false, band = 'band_random', beforeFirst = false, ...options } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const h = makeMatch({ data, fake: true, checkFrames: true, seed: 137, difficulty: 'ABYSS',
    crisis: crisis ? { playerId: 'enemy', name: 'Enemy' } : null, ...options }).start();
  const { m } = h;
  t.after(() => {
    m.dispose();
    h.sched.dispose();
    setGameData(null);
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });
  if (crisis) {
    assert.ok(h.run(() => m.crisis.step === 'play'));
    assert.ok(m.handle(pid, { t: 'g.infoReady', setupRevision: m.setupRevision }).ok);
  }
  if (beforeFirst) assert.ok(h.drive(() => m.phase === 'BATTLE_CHECK', { band }));
  else h.toPrep(1, { band });
  return h;
}

test('after strategy selection the first pair can be scheduled without initializing the live command', t => {
  const h = fixture(t, { beforeFirst: true }), { m } = h;
  const view = read(m);
  assert.equal(view.followers.round, 1);
  const first = candidate(view, 'band_amedic');
  assert.ok(save(m, view, [first.id, null]).ok);
  assert.equal(h.ps(pid).command, null);
  h.toPrep(1);
  assert.equal(draft(h).cards[0].effectId, first.effectId);
});

test('the last Crisis prep still deals its pair but cannot schedule a hidden round', t => {
  const h = fixture(t, { crisis: true }), { m } = h;
  pick(h);
  m.startRound(m.gd.bossRound);
  h.toPrep(m.gd.bossRound);
  assert.equal(draft(h).cards.length, 2);
  assert.equal(m.adminMatch(pid, { actor }).canEditFollowers, false);
  const view = read(m);
  assert.equal(view.followers, null);
  assert.equal(save(m, view, [null, null]).error, 'WRONG_PHASE');
});

for (const version of versions) for (const crisis of [false, true]) {
  test(version + (crisis ? ' crisis' : ' coop') + ' Followers admin plan is private, ordered and dealt exactly once', t => {
    const h = fixture(t, { version, crisis }), { m } = h;
    const original = draft(h), state = m.rngMeta.state(), traffic = [h.sent.length, h.bc.length];
    assert.equal(m.adminMatch(pid, { actor }).canEditFollowers, true);
    const view = read(m);
    assert.equal(view.followers.round, 2);
    assert.deepEqual(view.followers.slots, [null, null]);
    assert.ok(validHostMessage({ type: 'reply', matchId: 'one', id: 1, result: view }));
    const choices = ['band_dance', 'band_amedic'].map(b => candidate(view, b));
    assert.deepEqual(choices.map(c => c.type), ['ACTIVE', 'PASSIVE']);
    for (const c of choices) {
      const band = m.gd.band(c.bandId), row = band.skills.find(s => s.effectId === c.effectId);
      assert.equal(c.name, band.name);
      assert.equal(c.cost, row.cost);
      assert.equal(c.desc, row.desc);
      assert.equal(c.descRaw, row.descRaw);
    }
    const slots = choices.map(c => c.id);
    assert.deepEqual(save(m, view, slots).followers.slots, slots);
    assert.deepEqual(read(m).followers.slots, slots);
    assert.equal(m.rngMeta.state(), state);
    assert.deepEqual([h.sent.length, h.bc.length], traffic);
    assert.deepEqual(h.ps(pid).privateView().commandDraft, original);
    pick(h);
    h.toPrep(2);
    const edited = draft(h);
    assert.equal(edited.choiceId, 'skill_change_2');
    assert.deepEqual(edited.cards.map(c => c.effectId), choices.map(c => c.effectId));
    assert.ok(m.handle(pid, { t: 'g.ready', ready: true }).error);
    m.onDisconnect(pid);
    m.onReconnect(pid);
    assert.deepEqual(draft(h), edited);
    assert.equal(h.ps(pid).commandDrafts.length, 1);
    pick(h, 1);
    assert.equal(h.ps(pid).command.currentEffectId, choices[1].effectId);
    assert.equal(draft(h), null);
    assert.deepEqual(read(m).followers.slots, [null, null]);
    assert.equal(candidate(read(m), 'band_amedic'), undefined);
  });
}

test('one fixed slot displaces a colliding random draw without extra RNG, and clearing restores the normal draft', t => {
  const control = fixture(t);
  pick(control);
  control.toPrep(2);
  const normal = draft(control);
  for (const reset of [false, true]) {
    const h = fixture(t), { m } = h;
    pick(h);
    const view = read(m);
    const forced = view.followers.candidates.find(c => c.effectId === normal.cards[0].effectId);
    assert.ok(h.drive(() => m.phase === 'COMBAT'));
    const [field] = m.fields;
    const saved = save(m, view, [null, forced.id]);
    assert.equal(saved.revision, view.revision + 1);
    assert.equal(m.fields[0], field, 'a prep editor saved in combat must not restart this fight');
    assert.equal(save(m, view, [null, null]).error, 'STALE_PIECE');
    if (reset) assert.ok(save(m, saved, [null, null]).ok);
    h.toPrep(2);
    assert.equal(m.rngMeta.state(), control.m.rngMeta.state());
    const actual = draft(h);
    if (reset) assert.deepEqual(actual, normal);
    else {
      assert.equal(actual.cards[1].effectId, forced.effectId);
      assert.notEqual(actual.cards[0].effectId, forced.effectId);
    }
    assert.equal(save(m, saved, [null, null]).error, 'STALE_MATCH');
  }
});

test('R3 and R4 plans coexist during the shared draft, resolving shop and round unlocks at the target prep', t => {
  const h = fixture(t), { m } = h, ps = h.ps(pid);
  pick(h);
  h.toPrep(2);
  pick(h);
  const r3 = read(m);
  assert.equal(candidate(r3, 'band_jenga'), undefined);
  assert.equal(candidate(r3, 'band_takecare').effectId, 'aceffect_band_31');
  assert.ok(save(m, r3, [candidate(r3, 'band_takecare').id, null]).ok);
  ps.funds = 100;
  assert.ok(ps.levelUp().ok && ps.levelUp().ok);
  assert.ok(h.drive(() => m.round === 3 && m.phase === 'SP_DRAFT'));
  const r4 = read(m);
  const pair = ['band_dance', 'band_jenga'].map(b => candidate(r4, b));
  assert.deepEqual(pair.map(c => c.effectId), ['aceffect_band_108', 'aceffect_band_89']);
  assert.ok(save(m, r4, pair.map(c => c.id)).ok);
  h.toPrep(3);
  assert.equal(draft(h).cards[0].effectId, 'aceffect_band_32');
  pick(h);
  h.toPrep(4);
  assert.deepEqual(draft(h).cards.map(c => c.effectId), pair.map(c => c.effectId));
});

test('dice do not consume the plan, and a newly held chain falls back without losing the other fixed slot', t => {
  const h = fixture(t), { m } = h, ps = h.ps(pid);
  pick(h);
  const view = read(m), a = candidate(view, 'band_dance'), b = candidate(view, 'band_amedic');
  assert.ok(save(m, view, [a.id, b.id]).ok);
  const rng = { shuffle: rows => rows.sort((x, y) => Number(y.effectId === a.effectId) - Number(x.effectId === a.effectId)) };
  assert.ok(openSkillChangeDraft(ps, 'skill_change_1', { rng }));
  const dice = ps.privateView().commandDraft;
  assert.equal(dice.cards.length, 3);
  assert.ok(ps.pickCommand(dice.id, 0).ok);
  assert.equal(ps.command.currentEffectId, a.effectId);
  h.toPrep(2);
  const cards = draft(h).cards.map(c => c.effectId);
  assert.equal(cards.length, 2);
  assert.equal(cards[1], b.effectId);
  assert.ok(!cards.includes(a.effectId));
  assert.notEqual(cards[0], cards[1]);
});

test('forged choices, ineligible seats and stale targets cannot change a plan', t => {
  const h = fixture(t, { spectators: ['viewer'] }), { m } = h;
  pick(h);
  const view = read(m), id = candidate(view, 'band_dance').id;
  const held = h.ps(pid).privateView().command.bandId;
  for (const bad of [null, [id], [id, id], [id, null, null], [id, {}], [id, 'unknown'], [id, 'band_random'], [id, 'band_jenga'], [id, held]]) {
    assert.equal(save(m, view, bad).error, 'INVALID_EDIT');
  }
  for (const extra of [{ kind: 'wave' }, { round: 1 }, { round: 3 }, { cost: 0 }]) {
    assert.equal(save(m, view, [id, null], extra).error, 'INVALID_EDIT');
  }
  assert.equal(m.adminMatch(pid, { actor: '', section }).error, 'INVALID_EDIT');
  assert.equal(m.adminMatch('viewer', { actor, section }).error, 'NOT_FOUND');
  assert.ok(m.handle(pid, { t: 'g.adminMatch', section, op: { kind: section, round: 2, slots: [id, null] } }).error);
  assert.deepEqual(read(m), view);
  h.ps(pid).left = true;
  assert.equal(save(m, view, [id, null]).error, 'NOT_FOUND');
  const other = fixture(t, { band: 'band_amiya' }).m;
  assert.equal(other.adminMatch(pid, { actor }).canEditFollowers, false);
  assert.equal(read(other).followers, null);
  assert.equal(save(other, read(other), [id, null]).error, 'WRONG_PHASE');
});
