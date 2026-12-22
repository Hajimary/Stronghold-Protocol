// node tools/build-rogue-abilities.mjs <directory with enemy_database.json, enemy_handbook_table.json,
// roguelike/> <third-season verified art list.csv> [--check]
// Join only this resource pack's independent records. A form is pinned to its ID, level AND stage.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getVersionData } from '../server/data.js';
import { buildRogueCodex, loadRogueRosterSync } from '../server/rogue/codex.js';
import { rogueName } from '../shared/rogueWave.js';

const [root, csv, check] = process.argv.slice(2);
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const db = new Map(read('enemy_database.json').enemies.map(e => [e.Key, e.Value]));
const book = read('enemy_handbook_table.json').enemyData;
const roster = loadRogueRosterSync();
const rows = new Map(buildRogueCodex(roster, getVersionData('act3autochess@V3_1')).map(r => [r.name, r]));
const levels = new Map(roster.scenes.map(s => [s.code, s.path]));
const refs = new Map();
const out = {};
const named = {
  身形: ['登场时强制撤退连续三格上的特定单位并限制部署。', '与朔壳、妄躯联动。'],
  痛楚化身: ['优先攻击阻挡数最高的目标。', '【痛吼】范围内的目标共同分担物理伤害，无目标时改为全场晕眩和物理伤害。',
    '【感官共生】化身离场时强化敌军，其他化身恢复生命并发动行于荒原。', '【湮灭】超时离场并扣除目标生命。'],
};
function board(entries = []) {
  const bb = {}, bbStr = {};
  for (const v of entries || []) {
    if (v.valueStr != null) bbStr[v.key] = v.valueStr;
    else bb[v.key] = v.value;
  }
  return { bb, bbStr };
}
function getRow(r) {
  const { key, name, stage, level } = r;
  if (!refs.has(stage.code)) refs.set(stage.code, new Map(read(levels.get(stage.code)).enemyDbRefs.map(e => [e.id, e])));
  const ref = refs.get(stage.code).get(key);
  assert.equal(ref.level, level);
  const layers = ref.useDb ? db.get(key).filter(v => v.level <= level).sort((a, b) => a.level - b.level).map(v => v.enemyData) : [];
  if (ref.overwrittenData) layers.push(ref.overwrittenData);
  let description, skills = [], spData;
  const values = new Map();
  for (const data of layers) {
    if (data.description?.m_defined) description = data.description.m_value;
    // Stage overrides may set just a single talent field. Preserve all other inherited keys.
    for (const v of data.talentBlackboard || []) values.set(v.key, v);
    if (data.skills) skills = data.skills.map(({ blackboard, ...meta }) => ({ ...meta, ...board(blackboard) }));
    if (data.spData) spData = data.spData;
  }
  const hb = book[key];
  const clean = text => text.replace(/<[$@][^>]*>|<\/>/gu, '').trim();
  const alias = { 全息影像: '全息幻影', 萨卡兹魔剑组长: '萨卡兹魔剑士组长' };
  const correct = rogueName(hb?.name?.trim() ?? '') === (alias[name] ?? name);
  let abilities = correct ? (hb?.abilityList || []).map(a => ({ text: clean(a.text), format: a.textFormat })) : [];
  let source = abilities.length ? (alias[name] ? 'alias' : 'handbook') : null;
  if (!abilities.length && named[r.page]) {
    abilities = named[r.page].map(text => ({ text, format: 'NORMAL' }));
    source = 'page';
  }
  if (!abilities.length && description && /^(?:空值体|二重身|温迪戈大盾|“中点”[ABC]|仅剩的创意|饮泣之刺|巨壳藤蔓)/u.test(name)) {
    abilities = [{ text: clean(description), format: 'NORMAL' }];
    source = 'stage';
  }
  return { id: key, level, stage: stage.code, source, abilities, skills, talents: board(values.values()), spData };
}
// The audit CSV has no quoted fields. Reject a changed schema rather than silently shifting IDs.
const [header, ...lines] = readFileSync(csv, 'utf8').replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
assert.ok(header.startsWith('半期,图鉴名称,') && header.split(',')[10] === '模型来源');
for (const line of lines) {
  const fields = line.split(',');
  assert.equal(fields.length, header.split(',').length);
  if (fields[0] !== '上半' || fields[10] !== '本包实测') continue;
  const r = rows.get(fields[1]);
  assert.ok(r?.stats && r.key === fields[4] && !Object.hasOwn(out, r.name), fields[1]);
  out[r.name] = getRow(r);
}
assert.equal(Object.keys(out).length, 626);
const file = new URL('../server/rogue/abilities.json', import.meta.url);
const text = '{\n' + Object.entries(out).map(([k, v]) => JSON.stringify(k) + ':' + JSON.stringify(v)).join(',\n') + '\n}\n';
if (check === '--check') assert.equal(readFileSync(file, 'utf8'), text);
else writeFileSync(file, text);
console.log('Imported ' + Object.keys(out).length + ' records, ' + Object.values(out).filter(v => v.abilities.length).length + ' with ability descriptions.');
