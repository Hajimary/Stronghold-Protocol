// Local drafts are pinned to the selected room, match and round. The boss pool and spawns save independently.
import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { DIFFICULTY_NAMES } from '../../../shared/constants.js';
import { PLUGIN_ACTION_UNITS } from '../../../shared/plugins/limits.js';
import { rogueName } from '../../../shared/rogueWave.js';
import { t, N_ } from '../../../shared/i18n.js';
import { accountError, accountRequest } from '../account.js';
import { ROGUE_THEMES } from '../screens/rogueCodex.js';
import { html, Button, Modal, TextField, confirmDialog } from './components.js';

const stats = [
  ['hpMul', N_('生命值')], ['atkMul', N_('攻击力')], ['defMul', N_('防御力')],
  ['resMul', N_('法术抗性')], ['speedMul', N_('移动速度')], ['aspdAdd', N_('攻击速度')],
];

const roundName = r => t('第 {r} 回合', { r });
const number = v => v === '' ? NaN : Number(v);
const within = (v, min, max) => Number.isFinite(number(v)) && v >= min && v <= max;
const validCount = v => Number.isInteger(number(v)) && within(v, 1, PLUGIN_ACTION_UNITS);
const allowed = (r, enemy) => r.fly === enemy?.fly && (!r.onlyEnemy || r.onlyEnemy === enemy?.enemyKey);
const totalOf = rows => rows.reduce((n, row) => n + (number(row.count) || 0), 0);
const digits = n => Number(n.toFixed(3));
const mod = (id, v) => id === 'aspdAdd' ? (v >= 0 ? '+' : '') + digits(v) : '×' + digits(v);
const bounds = id => id === 'aspdAdd' ? [-90, 300] : [0.1, 10];
const validScale = scale => stats.every(([id]) => within(scale[id], ...bounds(id)));
const validRow = (row, limit) => validCount(row.count) && within(row.time, 0, limit) && within(row.interval, 0, limit)
  && number(row.time) + (number(row.count) - 1) * number(row.interval) < limit;

function Numeric({ label, value, set, min, max, step = 'any', valid = within(value, min, max) }) {
  return html`<input type="number" min=${min} max=${max} step=${step} value=${value}
    inputmode=${step === 1 ? 'numeric' : 'decimal'} aria-label=${label} title=${label + ' · ' + min + '–' + max}
    aria-invalid=${!valid} onInput=${e => set(e.currentTarget.value)} />`;
}

function BossHealth({ boss, value, update, valid, status, expired, run }) {
  const auto = boss.hp == null;
  const error = expired ? t('回合已切换，请刷新后重新编辑。')
    : !valid ? t('请输入 1 至 {max} 之间的整数', { max: boss.maxHp.toLocaleString() }) : '';
  return html`<section class="aw-boss">
    <div class="aw-boss-info">
      <b>${boss.provisional ? t('第 14 回合由敌方选择') : boss.name} · ${t('全房共享')}</b>
      ${boss.provisional ? html`<small>${t('预览')} · ${boss.name}</small>` : null}
      <small>${auto ? t('自动') : t('固定血量 {hp}', { hp: boss.hp.toLocaleString() })} ·
        ${t('预计默认血量 {hp}', { hp: boss.defaultHp.toLocaleString() })}</small>
      <span role="status" class=${error || (status && status !== t('操作成功')) ? 't-red' : 't-mint'}>${error || status}</span>
    </div>
    <label>${t('首领总血量')}
      <${Numeric} label=${t('首领总血量')} value=${value} set=${update} min=${1} max=${boss.maxHp} step=${1} valid=${valid} />
    </label>
    <div class="admin-controls">
      <${Button} size="sm" class="aw-boss-reset" disabled=${expired || auto} onClick=${() => run('bossHp', null)}>${t('恢复自动')}<//>
      <${Button} size="sm" class="aw-boss-save" variant="primary" disabled=${!!error || number(value) === boss.hp}
        onClick=${() => run('bossHp', number(value))}>${t('保存血量')}<//>
    </div>
  </section>`;
}

function ScaleEditor({ wave, scale, update }) {
  const [metric, setMetric] = useState('hpMul');
  const { curve } = wave;
  const point = curve.find(c => c.round === scale.scaleRound);
  const peak = Math.max(1, ...curve.map(c => c[metric] || 0));
  const baseline = (id, c) => c[id] ?? (id === 'aspdAdd' ? 0 : 1);
  return html`<section class="aw-scale">
    <div class="admin-row"><b>${t('增强曲线')}</b>
      <select value=${metric} aria-label=${t('曲线属性')} onChange=${e => setMetric(e.currentTarget.value)}>
        ${stats.filter(([id]) => !['defMul', 'resMul'].includes(id)).map(([id, label]) =>
          html`<option value=${id}>${t(label)}</option>`)}
      </select>
    </div>
    <div class="aw-chart" role="group" aria-label=${t('强度模板')}>
      ${curve.map(c => html`<button type="button" key=${c.round} aria-pressed=${point === c}
        title=${roundName(c.round) + ' · ' + mod(metric, baseline(metric, c))} onClick=${() => update({ scaleRound: c.round })}>
        <i style=${{ height: Math.max(3, 100 * baseline(metric, c) / peak) + '%' }}></i><span>${c.round}</span>
      </button>`)}
    </div>
    <label class="admin-row">${t('强度模板')}
      <select value=${scale.scaleRound} onChange=${e => update({ scaleRound: Number(e.currentTarget.value) })}>
        ${curve.map(c => html`<option value=${c.round}>${roundName(c.round)} · ${mod(metric, baseline(metric, c))}</option>`)}
      </select>
    </label>
    <div class="aw-attr aw-heading"><span>${t('属性')}</span><span>${t('模板')}</span><span>${t('微调')}</span><span>${t('生效值')}</span></div>
    ${stats.map(([id, label]) => {
      const [min, max] = bounds(id);
      const base = baseline(id, point);
      const v = number(scale[id]);
      const result = id === 'aspdAdd' ? base + v : base * v;
      return html`<label class="aw-attr" key=${id}>
        <span>${t(label)}</span><span>${mod(id, base)}</span>
        <${Numeric} label=${t(label)} value=${scale[id]} set=${val => update({ [id]: val })} min=${min} max=${max} />
        <b>${within(v, min, max) ? mod(id, result) : '—'}</b>
      </label>`;
    })}
    <small>${t('倍率与模板相乘，攻击速度按点数相加。')}</small>
  </section>`;
}

// Names in the catalogue mix full-width punctuation, spaces and Chinese quotation marks.
const searchText = value => value.normalize('NFKC').trim().toLowerCase();
const compactName = value => value.replace(/[\s"'“”‘’·,:、。!?「」『』()《》-]+/gu, '');

function EnemyPicker({ wave, select, cancel }) {
  const [q, setQ] = useState('');
  const [rank, setRank] = useState('all');
  const [theme, setTheme] = useState('');
  const showThemes = wave.enemies.some(e => e.themes?.length);
  const search = rogueName(searchText(q));
  const name = compactName(search) || search;
  const rows = wave.enemies.filter(e => (rank === 'all' || rank === (e.leader ? 'leader' : e.elite ? 'elite' : 'normal'))
    && (!theme || (theme === 'season' ? !e.imported : e.themes?.includes(theme)))
    && (!search || searchText(e.sourceKey || e.enemyKey).includes(search) || searchText(e.name).includes(search)
      || compactName(searchText(e.name)).includes(name))
    && wave.routes.some(r => allowed(r, e)));
  return html`<section class="aw-picker">
    <div class="admin-row">
      <${Button} size="sm" icon="chevronLeft" onClick=${cancel}>${t('返回')}<//>
      <${TextField} size="sm" icon="search" autoFocus value=${q} onInput=${setQ}
        ariaLabel=${t('搜索中文名或 ID')} placeholder=${t('搜索中文名或 ID')} />
      <select aria-label=${t('敌人')} value=${rank} onChange=${e => setRank(e.currentTarget.value)}>
        <option value="all">${t('全部')}</option>
        <option value="normal">${t('普通')}</option>
        <option value="elite">${t('精英')}</option>
        <option value="leader">${t('领袖')}</option>
      </select>
      <small>${rows.length} / ${wave.enemies.length}</small>
    </div>
    ${showThemes ? html`<div class="admin-controls">
      <select aria-label=${t('敌人分类')} value=${theme} onChange=${e => setTheme(e.currentTarget.value)}>
        <option value="">${t('全部分类')}</option>
        <option value="season">${t('卫戍协议')}</option>
        ${Object.entries(ROGUE_THEMES).map(([id, label]) => html`<option key=${id} value=${id}>${t(label)}</option>`)}
      </select>
      <small>${t('集成战略')} · ${t('仅收录属性，未收录能力说明')}</small>
    </div>` : null}
    <div class="aw-candidates"><div class="am-grid">
      ${rows.map(e => html`<button type="button" class="am-option" key=${e.enemyKey} onClick=${() => select(e)}>
        <b>${e.name}</b> <small class="t-mint">${e.fly ? t('飞行') : t('地面')} ${e.leader ? t('领袖') : e.elite ? t('精英') : ''}</small>
        <small>${e.imported ? t('集成战略') + ' · ' : ''}${e.sourceKey || e.enemyKey}</small>
      </button>`)}
    </div>${!rows.length ? html`<p role="status">${t('未找到匹配的内容')}</p>` : null}</div>
  </section>`;
}

function routeName(route) {
  const side = route.side === 'L' ? t('左侧') : route.side === 'R' ? t('右侧')
    : route.gate === 'upper' ? t('上路') : t('下路');
  return side + ' ' + (route.routeIndex + 1);
}

function WaveRows({ wave, rows, change }) {
  const [chosen, choose] = useState([]);
  const [picker, pick] = useState(null);
  const [batch, setBatch] = useState('1');
  const checked = chosen.length > 0;
  const update = (indexes, fn) => change(rows.map((row, i) => indexes.includes(i) ? { ...row, ...fn(row) } : row));
  const selectEnemy = enemy => {
    const routes = wave.routes.filter(r => allowed(r, enemy));
    const apply = row => ({ enemyKey: enemy.enemyKey,
      routeIndex: routes.some(r => r.routeIndex === row.routeIndex) ? row.routeIndex : routes[0].routeIndex });
    if (picker.length) update(picker, apply);
    else change([...rows, { ...apply({}), count: 1, time: 0, interval: 1 }]);
    pick(null);
  };
  const remove = indexes => {
    change(rows.filter((r, i) => !indexes.includes(i)));
    choose([]);
  };
  if (picker) return html`<${EnemyPicker} wave=${wave} select=${selectEnemy} cancel=${() => pick(null)} />`;
  return html`<section class="aw-rows">
    <div class="admin-controls aw-tools">
      <label><input type="checkbox" checked=${checked && chosen.length === rows.length} disabled=${!rows.length}
        onChange=${e => choose(e.currentTarget.checked ? rows.map((r, i) => i) : [])} /> ${t('全选')}</label>
      <${Button} size="sm" icon="plus" disabled=${rows.length >= wave.maxRows} onClick=${() => pick([])}>${t('添加批次')}<//>
      ${checked ? html`<${Numeric} label=${t('统一数量')} value=${batch} min=${1} max=${PLUGIN_ACTION_UNITS}
        step=${1} valid=${validCount(batch)} set=${setBatch} />
        <${Button} size="sm" disabled=${!validCount(batch)} onClick=${() => update(chosen, () => ({ count: number(batch) }))}>${t('统一数量')}<//>
        <${Button} size="sm" onClick=${() => pick(chosen)}>${t('批量换怪')}<//>
        <${Button} size="sm" variant="danger" onClick=${() => remove(chosen)}>${t('删除所选')}<//>`
        : html`<small>${t('勾选多个批次可统一改数量或类型。')}</small>`}
    </div>
    <div class="aw-table">
      <div class="aw-spawn aw-heading"><span>#</span><span>${t('敌人')}</span><span>${t('数量')}</span>
        <span>${t('出场秒数')}</span><span>${t('间隔（秒）')}</span><span>${t('路线')}</span><span></span></div>
      ${rows.map((row, i) => {
        const enemy = wave.enemies.find(e => e.enemyKey === row.enemyKey);
        const patch = values => update([i], () => values);
        const selected = chosen.includes(i);
        return html`<div class="aw-spawn" key=${i} data-selected=${selected} data-invalid=${!validRow(row, wave.timeLimit)}>
          <label><input type="checkbox" aria-label=${t('选择批次 {n}', { n: i + 1 })} checked=${selected}
            onChange=${e => choose(e.currentTarget.checked ? [...chosen, i] : chosen.filter(j => j !== i))} /></label>
          <button type="button" class="aw-enemy" title=${enemy?.sourceKey || row.enemyKey} onClick=${() => pick([i])}>
            <b>${enemy?.name || row.enemyKey}</b><small>${enemy?.fly ? t('飞行') : t('地面')} · ${enemy?.sourceKey || row.enemyKey}</small></button>
          <${Numeric} label=${t('数量')} value=${row.count} set=${count => patch({ count })} min=${1} max=${PLUGIN_ACTION_UNITS}
            valid=${validCount(row.count)} step=${1} />
          <${Numeric} label=${t('出场秒数')} value=${row.time} set=${time => patch({ time })} min=${0} max=${wave.timeLimit} />
          <${Numeric} label=${t('间隔（秒）')} value=${row.interval} set=${interval => patch({ interval })} min=${0} max=${wave.timeLimit} />
          <select value=${row.routeIndex} aria-label=${t('路线')} onChange=${e => patch({ routeIndex: Number(e.currentTarget.value) })}>
            ${wave.routes.filter(r => allowed(r, enemy)).map(r => html`<option value=${r.routeIndex}>${routeName(r)}</option>`)}
          </select>
          <button type="button" class="aw-delete" title=${t('移除')} aria-label=${t('移除')} onClick=${() => remove([i])}>×</button>
        </div>`;
      })}
      ${!rows.length ? html`<p class="t-lo">${t('没有普通敌人，可添加批次。')}</p>` : null}
    </div>
  </section>`;
}

function editorRows(rows) {
  return rows.map(({ enemyKey, count, time, interval, routeIndex }) =>
    ({ enemyKey, count: number(count), time: number(time), interval: number(interval), routeIndex }));
}

export function AdminWave({ room, player, round, onClose }) {
  const [view, setView] = useState(null);
  const [rows, setRows] = useState([]);
  const [scale, setScale] = useState(null);
  const [hpDraft, setHpDraft] = useState(null);
  const [hpStatus, setHpStatus] = useState('');
  const [scope, setScope] = useState('player');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const gate = useRef(false);
  const wave = view?.wave;
  const boss = wave?.bossHealth;
  const hpValue = hpDraft ?? boss?.hp ?? boss?.defaultHp;
  const validHp = boss && Number.isSafeInteger(number(hpValue)) && within(hpValue, 1, boss.maxHp);
  const total = totalOf(rows);
  const expired = view && Number.isInteger(round) && round !== view.round;
  const waveDirty = wave && (rows !== wave.rows || scale !== wave.scale);
  const dirty = waveDirty || (boss && hpDraft !== null && number(hpDraft) !== boss.hp);
  const whole = scope === 'room';
  const target = whole ? t('全房间') : wave?.boss ? t('「{name}」所在战场', { name: player.name }) : player.name;
  const error = !wave ? '' : expired ? t('回合已切换，请刷新后重新编辑。')
    : rows.length > wave.maxRows || total > wave.maxTotal ? t('出怪数量超出限制')
    : !validScale(scale) ? t('请检查增强参数')
    : rows.some(row => !validRow(row, wave.timeLimit)) ? t('每批 1–50 个，最后一只需在 {n} 秒前出场。', { n: wave.timeLimit }) : '';

  const discard = async () => !dirty || await confirmDialog({ title: t('放弃未保存的修改？'), okText: t('放弃') });
  const close = async () => {
    if (!gate.current && await discard() && mounted.current) onClose();
  };
  async function run(action, hp) {
    if (gate.current) return;
    gate.current = true;
    const changingHp = action === 'bossHp';
    const report = changingHp ? setHpStatus : setStatus;
    try {
      const save = action === 'save';
      if (changingHp) {
        if (!boss || expired || (hp !== null && !validHp)) return;
        const name = boss.provisional ? t('敌方领袖') : boss.name;
        if (!await confirmDialog({ title: [room.code, roundName(wave.round), t('全房间')].join(' · '),
          text: hp === null ? t('「{name}」的总血量将按开战时的存活人数计算。', { name })
            : t('「{name}」的总血量将固定为 {hp}，全房间共享。', { name, hp: hp.toLocaleString() }),
          okText: hp === null ? t('恢复自动') : t('保存血量'), danger: true })) return;
      } else if (action) {
        if (!wave || expired || (save && error)) return;
        const description = save ? t('{b} 批，共 {n} 个敌人', { b: rows.length, n: total }) : t('恢复默认出怪');
        const warning = boss ? t('覆盖全房间的杂兵设置，保留首领血量') : t('覆盖全房间已有的下一波设置');
        if (!await confirmDialog({ title: roundName(wave.round) + ' · ' + target,
          text: description + (whole ? ' · ' + warning : ''), okText: save ? t('保存整波') : t('恢复默认'),
          danger: whole || !save || !rows.length })) return;
      } else if (!await discard()) return;
      if (!mounted.current) return;
      setBusy(true);
      setStatus('');
      setHpStatus('');
      const op = changingHp ? { kind: 'wave', scope: 'room', action, hp } : action ? { kind: 'wave', scope, action } : null;
      if (save) {
        op.rows = editorRows(rows);
        op.scale = Object.fromEntries(Object.entries(scale).map(([k, v]) => [k, number(v)]));
      }
      const answer = await accountRequest('admin/match', {
        code: room.code, roomId: room.roomId, matchNo: room.matchNo, playerId: player.playerId, section: 'wave',
        ...(op ? { op, phase: view.phase, round: view.round, revision: view.revision } : {}),
      });
      if (!mounted.current) return;
      // Both writes advance the same revision. Preserve any unsaved changes in the other editor.
      if (!changingHp || !waveDirty) {
        setRows(answer.wave?.rows || []);
        setScale(answer.wave?.scale ?? null);
      }
      if (changingHp || !action) setHpDraft(null);
      setView(answer);
      if (action) report(t('操作成功'));
    } catch (err) {
      if (mounted.current) report(['STALE_MATCH', 'STALE_PIECE'].includes(err?.code)
        ? t('对局或出怪设置已变化，请刷新。') : accountError(err));
    } finally {
      gate.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    run();
    return () => { mounted.current = false; };
  }, []);

  const title = [t('编辑下一波'), room.code, wave && roundName(wave.round),
    wave && (DIFFICULTY_NAMES[wave.difficulty] ? t(DIFFICULTY_NAMES[wave.difficulty]) : wave.difficulty), wave?.edited && t('已调整')].filter(Boolean).join(' · ');
  return html`<${Modal} open closeX closeOnBackdrop=${false} class="admin-panel admin-match admin-wave" title=${title} onClose=${close}>
    <div class="admin-row aw-header">
      <div class="admin-controls">
        <${Button} size="sm" icon="chevronLeft" onClick=${close} disabled=${busy}>${t('对局管理')}<//>
        ${boss ? html`<small>${t('杂兵范围')}</small>` : null}
        ${wave ? html`<select value=${scope} aria-label=${boss ? t('杂兵范围') : t('应用范围')} disabled=${busy} onChange=${e => setScope(e.currentTarget.value)}>
          <option value="player">${wave.boss ? t('「{name}」所在战场', { name: player.name }) : player.name}</option>
          <option value="room">${t('全房间')}</option>
        </select>` : null}
        ${wave ? html`<span class="aw-limit">${t('{b} 批，共 {n} 个敌人', { b: rows.length, n: total })} / ${wave.maxTotal}</span>` : null}
      </div>
      <${Button} size="sm" icon="refresh" loading=${busy} onClick=${() => run()}>${t('刷新')}<//>
    </div>
    ${wave ? html`<fieldset disabled=${busy} class=${boss ? 'aw-body aw-with-boss' : 'aw-body'}>
      ${boss ? html`<${BossHealth} boss=${boss} value=${hpValue} valid=${validHp} status=${hpStatus}
        expired=${expired} run=${run} update=${v => { setHpDraft(v); setHpStatus(''); }} />` : null}
      <${WaveRows} key=${view.round + '/' + view.revision} wave=${wave} rows=${rows} change=${v => { setRows(v); setStatus(''); }} />
      <${ScaleEditor} wave=${wave} scale=${scale} update=${delta => { setScale({ ...scale, ...delta }); setStatus(''); }} />
    </fieldset>` : html`<p>${busy ? t('加载中…') : status || t('当前没有可编辑的下一波。')}</p>`}
    ${wave ? html`<div class="admin-row aw-foot">
      <div role="status" class=${error || (status && status !== t('操作成功')) ? 't-red' : 't-mint'}>
        ${error || status || (wave.boss ? t('整波设置只调整杂兵，首领血量单独保存。') : t('仅影响下一回合，悬赏和狩猎不变。'))}
      </div>
      <div class="admin-controls">
        <${Button} size="sm" disabled=${busy || expired} onClick=${() => run('reset')}>${t('恢复默认')}<//>
        <${Button} size="sm" variant="primary" disabled=${busy || !!error || (!waveDirty && !whole)} onClick=${() => run('save')}>
          ${t('保存整波')}<//>
      </div>
    </div>` : null}
  <//>`;
}
