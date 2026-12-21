// 规程 「协议启动！」 and the loading screen after it (ui/regulationBoot.js, §37.388), from the official recording
// BV1hmWL6fEmQ: the doctors' 名片干员, the drawn special enemies' display models and the leader as the cast, the stage as
// a holographic grid, and OPERATION / the mode code / its name over the mode's loading art.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootCast, loadingArtKey, LOADING_ART, HoloMap, RegulationBoot, regBootFamily } from '../../public/js/ui/regulationBoot.js';

const walk = function* (v) {
  if (!v || typeof v !== 'object') return;
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  yield v;
  yield* walk(v.props?.children);
};
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);

test('regBootFamily is the version family', () => {
  assert.equal(regBootFamily({ version: { family: 'regulation' } }), true);
  assert.equal(regBootFamily({ version: { family: 'covenant' } }), false);
  assert.equal(regBootFamily(null), false);
});

test('loading art by difficulty: 标准 prototype, 险境 core, 绝境 hard, 终极 abyss (the recording: 终极 = abyss)', () => {
  assert.equal(loadingArtKey({ difficulty: 'ABYSS' }), 'loading/loading_ac_abyss');
  assert.equal(loadingArtKey({ difficulty: 'HARD' }), 'loading/loading_ac_hard');
  assert.equal(loadingArtKey({ difficulty: 'NORMAL' }), 'loading/loading_ac_core');
  assert.equal(loadingArtKey({ difficulty: 'FUNNY' }), 'loading/loading_ac_prototype');
  assert.equal(loadingArtKey(null), 'loading/loading_ac_prototype', 'unknown: the first art');
  assert.deepEqual(new Set(Object.values(LOADING_ART)), new Set(['prototype', 'core', 'hard', 'abyss']));
});

test('bootCast: seat cards (the pick, else the pool by id), the specials\' showEnemyId, the leader\'s enemyKey', () => {
  const chess = [
    { chessId: 'c1', charId: 'char_a', rarity: 6, visible: true, tier: 6 },
    { chessId: 'c2', charId: 'char_b', rarity: 5, visible: true, tier: 5 },
  ];
  const players = [{ playerId: 'p0', name: 'A' }, { playerId: 'ai_1', name: 'AI', isBot: true }];
  const seats = [{ playerId: 'p0', card: 'char_b' }, { playerId: 'ai_1', isBot: true }];
  const factions = { types: { FLY: { name: '特训敌人·飞行', icon: 'fly_icon', showEnemyId: 'enemy_fly' } } };
  const bosses = { boss_1: { enemyKey: 'enemy_boss' } };
  const cast = bootCast({ players, seats, pub: { factions: ['FLY', 'NONE'], bossId: 'boss_1' }, chess, factions, bosses });
  assert.equal(cast.doctors[0].charId, 'char_b', 'the pick');
  assert.ok(['char_a', 'char_b'].includes(cast.doctors[1].charId), 'a bot gets one of the pool');
  assert.deepEqual(cast.specials.map((s) => [s.name, s.enemyId]), [['特训敌人·飞行', 'enemy_fly'], ['NONE', null]]);
  assert.equal(cast.leader, 'enemy_boss');
  assert.equal(bootCast({ players: [], pub: {} }).leader, null);
});

test('HoloMap: one cell per tile, high / low / nothing for the forbidden', () => {
  const stage = { rows: ['ab#', 'bb'], tiles: { a: { tileKey: 'tile_wall', height: 'HIGH' }, b: { tileKey: 'tile_road', height: 'LOWER' }, '#': { tileKey: 'tile_forbidden', height: 'HIGH' } } };
  const v = HoloMap({ stage });
  const cells = [...walk(v)].filter((x) => hasClass(x, 'rboot__cell'));
  assert.equal(cells.length, 6, 'two rows of the widest row\'s three columns');
  assert.deepEqual(cells.map((c) => c.props.class.split(' ')[1]), ['is-h', 'is-l', 'is-x', 'is-l', 'is-l', 'is-x']);
  assert.ok(hasClass(HoloMap({ stage: null }), 'is-empty'));
});

test('RegulationBoot: 协议启动！ with the doctors and the specials; the loading screen only while loading', () => {
  const props = { players: [{ playerId: 'p0', name: '凯尔希' }], myId: 'p0', pub: { modeId: 'mode_x', factions: [] } };
  const boot = RegulationBoot(props);
  assert.equal(boot.props['data-testid'], 'protocol-boot');
  assert.ok(hasClass(boot, 'pboot--reg'));
  assert.equal([...walk(boot)].some((v) => v.props?.['data-testid'] === 'reg-loading'), false);
  const loading = RegulationBoot({ ...props, loading: true });
  assert.ok(hasClass(loading, 'is-loading'));
  assert.ok([...walk(loading)].some((v) => v.type?.name === 'LoadingStage'), 'the loading stage is mounted');
});

// 规程 「准备就绪！」 cards over the briefing's first moments (ui/readyCards.js, §37.389; recording BV1hmWL6fEmQ 0:06.5)
test('readyCardsDue: once per match key; a clocked briefing only in its first seconds, an untimed co-op briefing always once', async () => {
  const { readyCardsDue, READY_MS } = await import('../../public/js/ui/readyCards.js');
  assert.equal(READY_MS, 1600);
  assert.equal(readyCardsDue('', 0), false, 'no key');
  assert.equal(readyCardsDue('k1', 400), true);
  assert.equal(readyCardsDue('k1', 9000), false, 'a reconnect late in a clocked briefing');
  assert.equal(readyCardsDue('k1', NaN), true, 'co-op: no deadline');
});

test('ready cards and boot agree on local, teammate and cross-period picks even before room.card echoes', async () => {
  const { readFileSync } = await import('node:fs');
  const { readyPortraits } = await import('../../public/js/ui/readyCards.js');
  const { introCardData } = await import('../../public/js/ui/introCards.js');
  const { cardStore, CARD_KEY } = await import('../../public/js/ui/seatArt.js');
  const roster = JSON.parse(readFileSync(new URL('../../data/card-roster.json', import.meta.url), 'utf8'));
  const morphs = 'char_4152_morphs';
  const base = 'char_4064_mlynar';
  const players = [{ playerId: 'me', isAdmin: true }, { playerId: 'mate' }, { playerId: 'ai', isBot: true }];
  const seats = [null, { playerId: 'mate', card: morphs, skins: { [morphs]: 'teammate' } }, { playerId: 'me', card: base }];
  const chess = [{ charId: base, rarity: 6 }];
  const assets = { chars: {
    [base]: { portrait: 'base' },
    [morphs]: { portrait: 'morphs', skins: { mine: { portrait: 'mine' }, teammate: { portrait: 'theirs' } } },
  } };
  const prev = cardStore.get()[CARD_KEY];
  try {
    cardStore.set({ [CARD_KEY]: morphs });
    const cards = { ...introCardData(), myId: 'me', roster, chess, backups: {}, pending: false };
    const portraits = (overrides = {}, otherSkins = true) => readyPortraits(players, seats, { ...cards, ...overrides },
      { assets, localSkins: { [morphs]: 'mine' }, otherSkins });
    assert.deepEqual(portraits(), [['mine', 'morphs'], ['theirs', 'morphs'], ['base', null]]);
    assert.equal(portraits({}, false)[1][0], 'morphs', 'respect the other outfits switch');
    assert.equal(portraits({ roster: null, pending: true })[0].length, 0, 'no flash of a random operator');
    assert.equal(portraits({ myId: null })[0][0], 'base', 'an observer sees the room seat');
    const cast = (overrides = {}) => bootCast({ players, seats, pub: {}, ...cards, ...overrides }).doctors.map(d => d.charId);
    assert.deepEqual(cast(), [morphs, morphs, base]);
    assert.deepEqual(cast({ myCard: '', seats: [{ playerId: 'me', card: morphs }] }), [base, base, base], 'explicit reset');
    assert.deepEqual(cast({ myCard: undefined, seats: [{ playerId: 'me', card: morphs }] }), [morphs, base, base], 'seat fallback');
    assert.deepEqual(cast({ roster: null, pending: true }), [null, null, base]);
  } finally {
    cardStore.set({ [CARD_KEY]: prev });
  }
});
