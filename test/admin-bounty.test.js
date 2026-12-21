import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { validateC2S } from '../shared/protocol.js';
import { PHASE } from '../shared/constants.js';
import { LAST_KNIGHT } from '../shared/lastKnight.js';
import { BELLONE } from '../shared/bellone.js';
import { WOLF_LORD } from '../shared/belloneHunt.js';
import { VERSIONS } from '../shared/versions.js';
import { makeMatch } from './match/harness.js';
import { FakeBattle } from './match/fakeBattle.js';

const actor = 'Admin';
const section = 'bounty';
const read = (m, pid = 'p_0') => m.adminMatch(pid, { actor, section });
const row = (view, r) => view.bounties.find(d => d.round === r);
const save = (m, { phase, round, revision }, target, slots, extra = {}) => m.adminMatch('p_0', {
  actor, section, phase, round, revision, op: { kind: 'bounty', round: target, slots, ...extra },
});
const pick = (m, idx, cardId) => m.handle(m.spTurn(), { t: 'g.choice', idx, cardId });
function fixture(t, { version = 'act3autochess@V3_1_1', ...options } = {}) {
  const h = makeMatch({ data: getVersionData(version), seed: 1, humans: 2, difficulty: 'HARD', checkFrames: true, ...options });
  t.after(() => {
    h.m.dispose();
    h.sched.dispose();
    assert.deepEqual(h.logs.error, []);
    assert.deepEqual(h.badFrames, []);
  });
  return h;
}

function startDraft(m, round) {
  for (const p of m.order) p.lp = 20;
  m.startRound(round);
  m.afterRoundStart();
  assert.equal(m.phase, PHASE.SP_DRAFT);
}

for (const { id: version } of VERSIONS) {
  test(version + ' the admin catalogue follows the room schedule, season and card count, without drawing', t => {
    const { m } = fixture(t, { version });
    const before = m.rngDraft.state();
    const view = read(m);
    assert.deepEqual(view.bounties.map(r => [r.round, r.pool, r.slots.length]), [[3, 'initial', 6], [9, 'boss', 6], [11, 'hunter', 6]]);
    for (const { pool, candidates, slots } of view.bounties) {
      assert.ok(slots.every(x => x === null));
      const expected = m.gd.choices.cards.bounty.filter(c => c.draft && c.draftPool === pool && m.gd.enemy(c.enemyKey));
      assert.deepEqual(candidates.map(c => c.id), expected.map(c => c.effectId));
      assert.ok(candidates.every(c => c.enemyName && c.rounds === (pool === 'initial' ? 2 : 1)));
    }
    assert.equal(m.rngDraft.state(), before);
  });
}

test('a room plan is private and per round, with the same shuffle and no duplicates if its card was drawn elsewhere', t => {
  const { m } = fixture(t);
  const { m: control } = fixture(t);
  startDraft(control, 3);
  const normal = control.sp.cards;
  const before = m.rngDraft.state();
  const view = read(m);
  const next = row(view, 3), boss = row(view, 9);
  const slots = next.slots.slice();
  slots[0] = normal[4].id;
  slots[2] = next.candidates.find(c => !normal.some(card => card.id === c.id)).id;
  const edited = save(m, view, 3, slots);
  assert.equal(edited.ok, true);
  assert.deepEqual(row(read(m, 'p_1'), 3).slots, slots);
  assert.ok(!JSON.stringify(m.publicView()).includes(slots[2]));
  assert.equal(m.rngDraft.state(), before);
  const later = save(m, edited, 9, boss.slots.with(2, boss.candidates[0].id));
  assert.equal(later.ok, true);
  assert.equal(save(m, edited, 3, slots).error, 'STALE_PIECE');
  startDraft(m, 3);
  assert.deepEqual(m.sp.order, control.sp.order);
  assert.equal(m.rngDraft.state(), control.rngDraft.state());
  assert.deepEqual(m.sp.cards.map(c => c.id), normal.map(c => c.id).with(0, slots[0]).with(2, slots[2]).with(4, normal[0].id));
  assert.equal(new Set(m.sp.cards.map(c => c.enemyKey)).size, 6);
  assert.ok(m.sp.cards.every((c, i) => c.idx === i && c.family === 'bounty'));
  assert.equal(row(read(m), 9).slots[2], boss.candidates[0].id);
  assert.equal(row(read(control), 9).slots[2], null);
});

test('future plans can be cleared, skip other event families and honor the actual solo and normal schedules', t => {
  const { m } = fixture(t, { seed: 4 });
  const view = read(m), later = row(view, 11);
  const plan = later.slots.with(0, later.candidates[0].id);
  const edited = save(m, view, 11, plan);
  assert.deepEqual(row(save(m, edited, 11, later.slots), 11).slots, later.slots);
  assert.ok(save(m, read(m), 11, plan).ok);
  startDraft(m, 11);
  assert.equal(m.sp.family, 'shop');
  assert.equal(row(read(m), 11), undefined);
  assert.equal(save(m, read(m), 11, plan).error, 'WRONG_PHASE');
  const normal = fixture(t, { difficulty: 'NORMAL' }).m;
  assert.deepEqual(read(normal).bounties.map(d => [d.round, d.pool]), [[6, 'initial'], [9, 'boss']]);
  const solo = fixture(t, { mode: 'solo', humans: 1, modeId: 'mode_single_12' }).m;
  assert.equal(row(read(solo), 3).slots.length, 3);
});

test('forged data, duplicate enemies, the wrong pool, a stale phase and a reserved wolf cannot reach a draft', t => {
  const { m } = fixture(t);
  let view = read(m);
  const initial = row(view, 3), boss = row(view, 9);
  const wolf = boss.candidates.find(c => c.enemyKey === WOLF_LORD);
  const id = initial.candidates[0].id;
  for (const slots of [[id], initial.slots.with(0, wolf.id), initial.slots.with(0, 'fake'),
    initial.slots.with(1, id).with(2, id), initial.slots.with(2, { enemyKey: wolf.enemyKey })]) {
    assert.equal(save(m, view, 3, slots).error, 'INVALID_EDIT');
  }
  assert.equal(save(m, view, 3, initial.slots, { coin: 100 }).error, 'INVALID_EDIT');
  assert.equal(save(m, view, 5, initial.slots).error, 'WRONG_PHASE');
  assert.equal(read(m).revision, view.revision);
  const withWolf = boss.slots.with(0, wolf.id);
  assert.ok(save(m, view, 9, withWolf).ok);
  m.order[1].bandId = BELLONE;
  view = read(m);
  assert.ok(row(view, 9).candidates.every(c => c.enemyKey !== WOLF_LORD));
  assert.equal(row(view, 9).slots[0], null);
  assert.equal(save(m, view, 9, withWolf).error, 'INVALID_EDIT');
  startDraft(m, 9);
  assert.ok(m.sp.cards.every(c => c.enemyKey !== WOLF_LORD));
  assert.equal(save(m, { ...read(m), phase: PHASE.ROUND_START }, 9, withWolf).error, 'STALE_PIECE');
  assert.equal(save(m, read(m), 3, initial.slots).error, 'WRONG_PHASE');
});

for (const round of [3, 9, 11]) {
  test('R' + round + ' live edits broadcast complete cards, preserve taken cards and reject stale player picks', t => {
    const { m, bc } = fixture(t, { seed: 2, test: true });
    startDraft(m, round);
    const view = read(m), draft = row(view, round);
    assert.ok(draft.live);
    const first = m.spTurn(), original = m.sp.cards[0];
    assert.ok(pick(m, 0, original.id).ok);
    const other = m.spTurn(), firstBounty = structuredClone(m.players.get(first).bounties);
    assert.equal(row(read(m), round).taken[0], m.players.get(first).name);
    const { order, turnDeadline } = m.sp;
    const pool = draft.candidates.filter(c => !draft.slots.includes(c.id));
    const replacement = pool[0];
    assert.equal(save(m, view, round, draft.slots.with(0, replacement.id)).error, 'STALE_PIECE');
    assert.equal(save(m, view, round, draft.slots.with(1, null)).error, 'INVALID_EDIT');
    const updated = save(m, view, round, draft.slots.with(1, replacement.id));
    assert.equal(updated.ok, true);
    assert.equal(m.testReplayable, false);
    assert.equal(m.spTurn(), other);
    assert.equal(m.sp.order, order);
    assert.equal(m.sp.turnDeadline, turnDeadline);
    assert.equal(m.sp.cards[0], original);
    assert.deepEqual(m.players.get(first).bounties, firstBounty);
    const frame = bc.findLast(f => f.t === 'm.public');
    const card = frame.sp.cards[1];
    for (const key of ['id', 'enemyKey', 'coin', 'rounds', 'tier', 'name', 'count']) assert.equal(card[key], replacement[key], key);
    assert.equal(card.idx, 1);
    assert.equal(card.replaced, undefined);
    assert.equal(frame.sp.taken[0], first);
    assert.equal(pick(m, 1, draft.slots[1]).error, 'BAD_TARGET');
    assert.equal(pick(m, 1).error, 'BAD_TARGET');
    assert.equal(m.spTurn(), other);
    assert.ok(pick(m, 1, replacement.id).ok);
    const ps = m.players.get(other);
    const b = ps.bounties.at(-1);
    assert.equal(b.card.effectId, replacement.id);
    assert.equal(b.card.coin, replacement.coin);
    assert.equal(b.roundsLeft, replacement.rounds);
    assert.ok(m.nextEnemiesFor(ps).some(s => s.tag === 'bounty' && s.enemyKey === replacement.enemyKey));
  });
}

test('a shared replacement appears in both R3 and R4 of the picking player, not the teammate', t => {
  const h = fixture(t, { fake: true, seed: 911, humans: 1, bots: 1 }).start();
  const { m } = h;
  assert.ok(h.drive(() => m.phase === PHASE.SP_DRAFT && m.round === 3 && m.spTurn() === 'p_0', { ready: true, band: LAST_KNIGHT }));
  const view = read(m), r = row(view, 3);
  const i = r.taken.findIndex(x => x === null);
  const next = r.candidates.find(c => !r.slots.includes(c.id));
  assert.ok(save(m, view, 3, r.slots.with(i, next.id)).ok);
  assert.ok(pick(m, i, next.id).ok);
  const bounty = h.ps('p_0').bounties.find(b => b.card.effectId === next.id);
  assert.ok(h.drive(() => m.phase === PHASE.ROUND_START && m.round === 6, { ready: true }));
  const actual = FakeBattle.instances.flatMap(f => f.spawns.filter(s => s.tag === 'bounty' && s.mods?.bountyId === bounty.id)
    .map(s => [f.round, f.players, s.enemyKey, s.bounty?.coins]));
  assert.deepEqual(actual, [3, 4].map(r => [r, ['p_0'], next.enemyKey, next.coin]));
});

test('the host test console can still select a replaced slot by its current index', t => {
  const { m } = fixture(t, { mode: 'solo', humans: 1, modeId: 'mode_single_12', test: true });
  startDraft(m, 3);
  const view = read(m), r = row(view, 3);
  const next = r.candidates.find(c => !r.slots.includes(c.id));
  assert.ok(save(m, view, 3, r.slots.with(0, next.id)).ok);
  assert.ok(m.handle('p_0', { t: 'g.test', cmd: 'choice', args: { idx: 0 } }).ok);
  assert.equal(m.players.get('p_0').bounties.at(-1).card.effectId, next.id);
});

test('public card identity and private choice identity cannot be mixed', () => {
  const msg = { t: 'g.choice', idx: 2, cardId: 'enemyeffect_10_4' };
  assert.equal(validateC2S(msg), null);
  assert.ok(validateC2S({ ...msg, cardId: 7 }));
  assert.ok(validateC2S({ ...msg, choiceId: 'old.choice.3' }));
});
