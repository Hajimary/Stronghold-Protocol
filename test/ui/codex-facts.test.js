import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STAT_ROWS, combatFacts, damageNames, defaultLabels, immunityNames, prtsUrl, raceNames, statText, statValue,
} from '../../public/js/screens/codexFacts.js';

test('codex shows exact leader stats, sub-second intervals, stationary speed and the correct resistance labels', () => {
  const e = { stats: { maxHp: 150000, moveSpeed: 0, bat: 2.15, aspd: 100, elementRes: 10, elementDmgRes: 0 } };
  const values = Object.fromEntries(STAT_ROWS.map(([k, name]) => [name, statText(k, statValue(e, k))]));
  assert.equal(values['生命值'], '150,000');
  assert.equal(values['移动速度'], '0');
  assert.equal(values['攻击间隔'], '2.15s');
  assert.equal(values['损伤抵抗'], '10');
  assert.equal(values['元素抗性'], '0');
  assert.equal(values['攻击力'], '—');
  assert.equal(statText('interval', 0.375), '0.375s');
  e.unset = ['moveSpeed', 'bat'];
  assert.equal(statValue(e, 'moveSpeed'), null);
  assert.equal(statValue(e, 'interval'), null);
});

test('classifications are independent of a normal attack and the simulator fallback', () => {
  const stats = { dmgTypes: ['phys', 'arts'], bat: 2, aspd: 125, blockCnt: 1, rangeRadius: 2.5 };
  const e = { stats, applyWay: 'RANGED', imported: true, tags: ['infection'] };
  assert.deepEqual(raceNames(e), ['感染生物']);
  assert.equal(statValue(e, 'interval'), 1.6);
  const facts = Object.fromEntries(combatFacts(e));
  assert.equal(facts['基础攻击间隔'], '2s');
  assert.equal(facts['攻击半径'], '2.5 格');
  assert.equal(facts['占用阻挡数'], 1);
  assert.equal(Object.fromEntries(combatFacts({ ...e, applyWay: 'MELEE' }))['攻击半径'], null);
  e.applyWay = 'NONE';
  e.stats.motion = 'FLY';
  assert.deepEqual(damageNames(e), ['物理', '法术']);
  assert.equal(statValue(e, 'interval'), null);
  const passive = Object.fromEntries(combatFacts(e));
  for (const label of ['攻击速度', '基础攻击间隔', '攻击半径', '占用阻挡数']) assert.equal(passive[label], null);
  e.unset = ['aspd', 'tauntLevel', 'blockCnt', 'elementRes'];
  assert.deepEqual(defaultLabels(e), ['损伤抵抗', '嘲讽等级']);
  assert.deepEqual(damageNames({ imported: true, stats: { dmgTypes: [], dmgType: 'phys' } }), []);
  assert.deepEqual(damageNames({ stats: { dmgType: 'heal' } }), ['治疗']);
  assert.deepEqual(damageNames({ stats: { dmgTypes: ['true', 'element'] } }), ['真实伤害', '元素伤害']);
  assert.deepEqual(immunityNames({ immunities: { stun: true, silence: false }, otherImmunities: ['stun', 'frozen'] }), ['晕眩', '冻结']);
});

test('page titles remain on the PRTS wiki, including variants, punctuation and aliases', () => {
  assert.equal(prtsUrl(null), null);
  assert.equal(prtsUrl(' .. '), null);
  assert.equal(decodeURIComponent(prtsUrl('W(敌方)')), 'https://prts.wiki/w/W(敌方)');
  const url = new URL(prtsUrl(' /A B?x=1#y'));
  assert.equal(url.origin, 'https://prts.wiki');
  assert.equal(url.pathname, '/w/%2FA_B%3Fx%3D1%23y');
  assert.equal(url.search + url.hash, '');
});
