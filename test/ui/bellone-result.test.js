import test from 'node:test';
import assert from 'node:assert/strict';
import { YOUNG, YOUNG_ELITE, ADVISOR, ADVISOR_ELITE } from '../../shared/bellone.js';
import { LineupThumb } from '../../public/js/screens/result.js';
import { normalizeResult } from '../../public/js/ui/gameLogic/result.js';

const items = ['a', 'a', 'b', 'c', 'd', 'e'];
const gd = { chess: () => null };
const thumbnail = (u) => LineupThumb({ u, gd, ownerId: 'p' });

test('result details keep six items in slot order with each Bellone portrait, including duplicate items and elites', () => {
  for (const id of [YOUNG, YOUNG_ELITE, ADVISOR, ADVISOR_ELITE]) {
    const golden = id === YOUNG_ELITE || id === ADVISOR_ELITE;
    const res = normalizeResult({ players: [{ alive: false, lineup: [{ id, golden, items }] }] });
    const [portrait, gear] = thumbnail(res.players[0].lineup[0]).props.children;
    assert.equal(portrait.props.id, id);
    assert.equal(portrait.props.golden, golden);
    assert.equal(portrait.props.ownerId, 'p');
    assert.deepEqual(gear.props.children.map((icon) => icon.props.id), items);
    assert.ok(gear.props.children.every((icon) => icon.props.kind === 'item'));
  }
});

test('result details preserve ordinary portraits and do not invent equipment in old records', () => {
  for (const u of [{ id: 'ordinary', items }, { id: YOUNG }, { id: ADVISOR, items: [] }]) {
    assert.equal(thumbnail(u).props.id, u.id);
  }
  const legacy = items.slice(0, 4);
  const [, gear] = thumbnail({ id: ADVISOR, items: legacy }).props.children;
  assert.deepEqual(gear.props.children.map((icon) => icon.props.id), legacy);
});
