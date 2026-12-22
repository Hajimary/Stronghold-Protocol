import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { createRogueCodex } from '../../server/http/rogueCodex.js';
import { versionById } from '../../shared/versions.js';
import { codexAbilityState, usesSummonerRoute } from '../../public/js/screens/sweep.js';

test('ability badges require a matching hook on this form and cover a whole statement only', () => {
  const abilities = [{ text: '隐匿' }, { text: '隐匿，平时不攻击，失去隐匿时反击' },
    { text: '只能被阻挡数大于等于3的单位阻挡' }, { text: '第一形态', format: 'TITLE' }, { text: '停止攻击' }];
  const e = { abilities, implementedEffects: ['隐匿', '占用2阻挡'] };
  assert.equal(codexAbilityState({ abilities }, 0), null);
  assert.equal(codexAbilityState({ abilities, implementedEffects: [] }, 0), 'pending');
  assert.deepEqual(abilities.map((_, i) => codexAbilityState(e, i)), ['active', 'pending', 'pending', null, 'phase']);
  assert.equal(codexAbilityState({ ...e, implementedEffects: ['占用3阻挡'] }, 2), 'active');
  assert.equal(usesSummonerRoute({ key: 'enemy_1_spnshd', implementedEffects: ['击倒后召唤'] }), false);
});

test('both season halves distinguish applied effects, dependencies and adapted summon routes', async () => {
  const codex = createRogueCodex({ data: getVersionData, entry: versionById });
  for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
    const rows = JSON.parse((await codex(version)).body);
    const find = name => rows.find(e => e.name === name);
    const states = name => find(name).abilities.map((_, i) => codexAbilityState(find(name), i));
    assert.deepEqual(states('“剧团喉舌”'), ['invincible', 'active', 'link', 'link']);
    assert.deepEqual(states('“红标”渗透者'), ['active', 'active', 'field']);
    assert.deepEqual(states('圣徒卡门'), ['active', 'active']);
    assert.deepEqual(states('昭烈君'), ['active', 'active', 'active']);
    assert.equal(states('梅菲斯特，“歌者”')[2], 'active');
    assert.equal(states('弗莱蒙特，诸思之解答')[1], 'active');
    assert.notEqual(states('弗莱蒙特，诸思之解答')[2], 'active');
    assert.deepEqual(states('“寒灾”'), ['active', 'pending', 'device']);
    assert.deepEqual(states('伤心的大锁').slice(0, 4), ['active', 'reinforcements', 'reinforcements', 'active']);
    assert.equal(usesSummonerRoute(find('“中点”A')), true);
    assert.equal(usesSummonerRoute(find('“红标”渗透者')), false);
    const seen = new Set();
    for (const e of rows) {
      for (const [i, line] of (e.abilities || []).entries()) {
        const state = codexAbilityState(e, i);
        if (e.implementedEffects && line.format !== 'TITLE') assert.ok(state, e.name);
        else assert.equal(state, null);
        seen.add(state);
      }
    }
    for (const state of ['route', 'phase', 'resource']) assert.ok(seen.has(state));
  }
});
