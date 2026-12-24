// test/ui/show-tags.test.js — the client's {showtag_value_N} filling (public/js/ui/showTags.js, §37.201): the server's
// live values first, else the record's starting value (定期存折 0, an upgrading 特质's first grant, a round counter 0),
// never the raw placeholder. Server side: test/match/show-tags.test.js.
// Run: node --test test/ui/show-tags.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLang, setMessages } from '../../shared/i18n.js';
import { VERSIONS } from '../../shared/versions.js';
import { fillShowTags, itemShowStart, garrisonShowStart, itemText, garrisonText } from '../../public/js/ui/showTags.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../data/versions/act3autochess-v3_1/${p}`, import.meta.url), 'utf8'));
const ITEMS = read('items.json');
const GARRISONS = read('garrisons.json');

test('铃兰 cards in every season describe one tile and only the elite repeats the trigger', () => {
  const normal = '<进入休整期时>触发身前一格的其他干员的“获得时”类效果';
  for (const { dir, id } of VERSIONS) {
    const gs = JSON.parse(readFileSync(new URL(`../../data/${dir}garrisons.json`, import.meta.url), 'utf8'));
    const elite = Object.values(gs).find((g) => g.effectKey === 'SERVER_TRIGGER_FRONT_COUNT' && g.bbStr.event === 'SERVER_GAIN');
    assert.ok(elite, id);
    assert.equal(garrisonText(gs[elite.garrisonId.replace(/_b$/, '_a')]), normal, id);
    assert.equal(garrisonText(elite), normal + '两次', id);
    if (id === 'act1autochess@V1_1') assert.equal(garrisonText(gs.garrison_62_b), gs.garrison_62_b.descRaw);
  }
});

test('fillShowTags: live value, else the fallback, else 0; texts without a placeholder untouched', () => {
  assert.equal(fillShowTags('获得{showtag_value_1}资金', [5]), '获得5资金');
  assert.equal(fillShowTags('获得{showtag_value_1}资金', [null], [0]), '获得0资金');
  assert.equal(fillShowTags('+{showtag_value_1}', null, [1]), '+1');
  assert.equal(fillShowTags('+{showtag_value_1}', undefined), '+0');
  assert.equal(fillShowTags('a{showtag_value_2}b{showtag_value_1}', [3, 4]), 'a4b3');
  assert.equal(fillShowTags('plain <@ba.vup>+1</>', [9]), 'plain <@ba.vup>+1</>');
  assert.equal(fillShowTags(null, [1]), '');
});

test('定期存折: the shop card reads its starting 0, the held piece what it pays now; the markup stays', () => {
  const rec = ITEMS.chess_item_3_15_e_a;
  assert.deepEqual(itemShowStart(rec), [0]);
  assert.equal(itemText(rec), '<@ba.vdown>装备时销毁</>，获得0资金（持有时每回合<@ba.vup>+1</>）');
  assert.equal(itemText(rec, { showTag: [4] }), '<@ba.vdown>装备时销毁</>，获得4资金（持有时每回合<@ba.vup>+1</>）');
  assert.ok(!itemText(rec).includes('showtag'));
});

const firstBondItems = ['chess_item_2_06_e_a', 'chess_item_2_06_e_b', 'chess_item_4_01_e_a', 'chess_item_5_09_e_a'];
const columbiaNote = '【哥伦比亚】成员以哥伦比亚为第一盟约，含同构转职。';

test('only third-period first-Alliance items add a Columbia note, leaving 信标 unchanged', () => {
  for (const { season, dir, id } of VERSIONS) {
    const items = JSON.parse(readFileSync(new URL(`../../data/${dir}items.json`, import.meta.url), 'utf8'));
    const expected = new Set(season === 'act3autochess' ? firstBondItems : []);
    for (const [key, item] of Object.entries(items)) {
      const base = fillShowTags(item.descRaw || item.desc, null, itemShowStart(item));
      assert.equal(itemText(item), expected.has(key) ? base + '\n' + columbiaNote : base, id + ' ' + key);
      expected.delete(key);
    }
    assert.equal(expected.size, 0, id);
  }
});

test('Columbia recruitment notes follow language changes without altering the original item text', () => {
  for (const lang of ['en', 'ja', 'ko', 'zh-TW']) {
    const pack = JSON.parse(readFileSync(new URL(`../../public/i18n/${lang}.json`, import.meta.url), 'utf8'));
    setMessages(lang, pack);
    try {
      setLang(lang);
      assert.ok(pack[columbiaNote]?.includes(pack['哥伦比亚']), lang);
      for (const key of firstBondItems) assert.equal(itemText(ITEMS[key]), ITEMS[key].descRaw + '\n' + pack[columbiaNote]);
    } finally { setLang('zh'); setMessages(lang, {}); }
  }
});

test('特质: upgrading ones start at their first grant, round counters at 0; a piece\'s garrisonTags win', () => {
  assert.deepEqual(garrisonShowStart(GARRISONS.garrison_50_a), [1]);
  assert.deepEqual(garrisonShowStart(GARRISONS.garrison_74_a), [1]);
  assert.equal(garrisonShowStart(GARRISONS.garrison_36_a), null);
  assert.match(garrisonText(GARRISONS.garrison_50_a), /层数<@ba\.vup>\+1<\/>（/);
  assert.match(garrisonText(GARRISONS.garrison_50_a, { garrisonTags: { garrison_50_a: [3] } }), /层数<@ba\.vup>\+3<\/>（/);
  assert.match(garrisonText(GARRISONS.garrison_36_a), /已获得0名/);
  assert.match(garrisonText(GARRISONS.garrison_36_a, { garrisonTags: { garrison_36_a: [2] } }), /已获得2名/);
  for (const g of Object.values(GARRISONS)) assert.ok(!garrisonText(g).includes('{showtag_value_'), g.garrisonId);
});
