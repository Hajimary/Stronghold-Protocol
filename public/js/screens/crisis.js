// The commander is a room member but never owns a defender board. During combat the
// existing field viewer takes over. Only their own unicast carries the live wallet.
import { useLayoutEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { N_, t } from '../../../shared/i18n.js';
import { PHASE } from '../../../shared/constants.js';
import { rogueName } from '../../../shared/rogueWave.js';
import { CRISIS_SPAWN_GAP, crisisFreeSlots } from '../../../shared/crisisSchedule.js';
import { data, useData } from '../data.js';
import { net } from '../net.js';
import { store, useStore, emptyMatch } from '../store.js';
import { html, Countdown } from '../ui/components.js';
import { BondGlyph, Img, UnitThumb, factionIconProps } from '../ui/gameComponents.js';
import { enemyIconUrl } from '../ui/assetUrls.js';
import { ExitModal } from '../ui/matchChrome.js';
import { REGULATION_BOND_LEGEND } from '../ui/gameLogic/bonds.js';
import { toast, toastError } from '../ui/toasts.js';
import { CrisisMap } from './crisisMap.js';
import { ROGUE_THEMES } from './rogueCodex.js';

const LABEL = { core: N_('核心盟约'), addon: N_('附加盟约'), bosses: N_('领袖'), types: N_('战术特训敌人') };
const STAT = {
  hp: [N_('生命值'), 10, '%'], atk: [N_('攻击力'), 5, '%'], def: [N_('防御力'), 10, '%'],
  res: [N_('法术抗性'), 5, ''], aspd: [N_('攻击速度'), 5, ''], speed: [N_('移动速度'), 5, '%'],
};
function option(kind, id) {
  if (kind === 'types') return data.get('factions')?.types?.[id];
  return data.lookup(kind === 'bosses' ? 'bosses' : 'bonds', id);
}
const label = (kind, id) => option(kind, id)?.name || id;

function Pick({ kind, id, onClick, disabled, active, banned, votes }) {
  const rec = option(kind, id);
  return html`<button type="button" class="cr-pick" data-banned=${banned || null} disabled=${disabled} onClick=${onClick}
    aria-pressed=${active} data-votes=${votes || null} title=${rec?.desc || label(kind, id)}>
    ${kind === 'bosses' ? html`<${UnitThumb} kind="enemy" id=${rec?.enemyKey} size="sm" />`
      : kind === 'types' ? html`<${Img} ...${factionIconProps(data.get('assets'), rec?.icon, 'cr-icon')} />`
        : html`<${BondGlyph} bondId=${id} class="cr-icon" />`}
    <span>${label(kind, id)}</span>
    ${votes > 0 && html`<b class="cr-vote-count">${t('{n} 票', { n: votes })}</b>`}</button>`;
}

function Ban({ pub, me, attack, send, busy }) {
  const c = pub.crisis;
  const priv = useStore(s => s.match.private);
  const [pick, setPick] = useState(null);
  const enemyTurn = c.side === 'attack';
  const kinds = enemyTurn ? ['core', 'addon'] : ['bosses', 'types'];
  const own = attack === enemyTurn && c.voters.includes(me);
  // Public updates can be throttled past a private update. Never show another hand's votes.
  const ballot = own && !enemyTurn && priv?.playerId === me && priv.crisisBallot?.id === c.id
    && priv.crisisBallot.turn === c.turn ? priv.crisisBallot : null;
  const votes = ballot?.votes ?? [];
  const voteOf = playerId => votes.find(v => v.playerId === playerId);
  const voters = ballot && pub.players.filter(p => c.voters.includes(p.playerId) || voteOf(p.playerId));
  const mine = voteOf(me);
  const selected = mine || pick;
  const submitted = !!mine || c.submitted.includes(me);
  const canVote = own && !submitted;
  const latest = c.history.at(-1);
  return html`<div class="cr-intro cr-turn" data-side=${c.side} data-turn=${c.turn}>
    <span class="cr-turn-no">${String(c.turn).padStart(2, '0')} / 20</span>
    <strong role="status">${enemyTurn ? t('敌方禁用盟约') : t('卫戍方禁用敌人')}</strong>
    <span>${canVote ? (enemyTurn ? t('请禁用一项') : t('请选择一项投票'))
      : submitted ? t('已提交，等待其他玩家') : t('等待对方选择')}</span>
    ${!enemyTurn && html`<b>${t('已投票')} ${ballot ? votes.length : c.submitted.length} / ${voters?.length ?? c.voters.length}</b>`}
    ${own && html`<button class="cr-go" disabled=${busy || !canVote || !pick}
      onClick=${() => send({ action: 'ban', turn: c.turn, ...pick })}>
      ${enemyTurn ? t('确认禁用') : t('提交投票')}</button>`}</div>
    <div class="cr-history">${['bosses', 'types', 'core', 'addon'].map(kind => html`<div key=${kind}>
      <b>${t(LABEL[kind])} ${c.bans[kind].length}/5</b>
      <div>${c.bans[kind].map(id => html`<span key=${id} class=${latest?.kind === kind && latest.id === id ? 'is-last' : ''}>${label(kind, id)}</span>`)}</div>
    </div>`)}</div>
    ${ballot && html`<div class="cr-ballots" aria-live="polite">${voters.map(p => {
      const vote = voteOf(p.playerId);
      const choice = vote ? label(vote.kind, vote.id) : t('未投票');
      const name = p.connected ? p.name : p.name + ' · ' + t('离线');
      return html`<div class="cr-ballot" key=${p.playerId} data-player-id=${p.playerId} data-voted=${!!vote}
        title=${name + ' → ' + choice}>
        <b>${p.playerId === me ? t('你') : '#' + (p.seat + 1)}</b><span class="cr-voter">${name}</span>
        <span aria-hidden="true">→</span><strong>${choice}</strong>
      </div>`;
    })}</div>`}
    <div class="cr-columns">${kinds.map(kind => {
      const banned = c.bans[kind];
      return html`<section class="cr-card" key=${kind}><h3>${t(LABEL[kind])}<b>${banned.length} / 5</b></h3>
        <div class="cr-picks">${c.options[kind].map(id => {
          const active = selected?.kind === kind && selected.id === id;
          return html`<${Pick} key=${id} kind=${kind} id=${id} active=${active} banned=${banned.includes(id)}
            votes=${votes.filter(v => v.kind === kind && v.id === id).length}
            disabled=${busy || !canVote || banned.length >= 5 || banned.includes(id)}
            onClick=${() => setPick(active ? null : { kind, id })} />`;
        })}</div></section>`;
    })}</div>
    <div class="cr-ban-note">${enemyTurn ? t(REGULATION_BOND_LEGEND)
      : t('卫戍方每手投票禁用一项，平票随机决定。')} ${t('超时按已投票结算，无人选择时自动禁用。')}</div>`;
}

function Brief({ pub, attack, busy, send }) {
  const c = pub.crisis;
  const leader = c.step === 'leader';
  return html`<div class="cr-wrap"><h2>${leader ? attack ? t('选择第 14 回合的领袖') : t('等待敌方选择领袖')
    : pub.phase === PHASE.SETTLE ? t('回合结算') : t('等待卫戍方准备')}</h2>
    ${leader ? html`<div class="cr-leaders">${c.bosses.map(id => html`<${Pick} key=${id} kind="bosses" id=${id}
      disabled=${busy || !attack} onClick=${() => send({ action: 'leader', bossId: id })} />`)}</div>`
      : html`<p>${t('敌方领袖')} · ${pub.bossId ? label('bosses', pub.bossId) : t('第 14 回合由敌方选择')}</p>`}
    <section class="cr-card"><h3>${t('已禁用')}</h3>
      ${Object.entries(c.bans).map(([kind, ids]) => html`<p key=${kind}><b>${t(LABEL[kind])}</b> ${ids.map(id => label(kind, id)).join(' / ')}</p>`)}
    </section>
    <p>${t('整备 80 秒，作战上限 120 秒。所有战场共用一份编队，剩余资金自动补怪。')}</p>
    <p>${t('扣血和漏杀悬赏按本局规则结算，奖励计入下回合。')}</p>
    <${Defenders} pub=${pub} /></div>`;
}

function Defenders({ pub }) {
  return html`<div class="cr-players">${pub.players.map(p => html`<span key=${p.playerId}>${p.name} <b>♥ ${p.lp}</b></span>`)}</div>`;
}

function Tuning({ w, send, locked }) {
  const [theme, setTheme] = useState('');
  return html`<aside class="cr-card cr-tune"><h3>${t('回合点')} <b>${w.points}</b></h3>
    ${Object.entries(STAT).map(([stat, [key, step, unit]]) => {
      const level = w.upgrades[stat];
      const adjust = delta => send({ action: 'adjust', stat, delta });
      return html`<div key=${stat} class="cr-stat"><span title=${t(key) + " +" + step + unit}>${t(key)} <small>+${step}${unit}</small></span><b>+${level * step}${unit}</b>
        <button aria-label=${t(key) + ' −' + step + unit} disabled=${locked || !level} onClick=${() => adjust(-1)}>−</button>
        <button aria-label=${t(key) + ' +' + step + unit} disabled=${locked || !w.points} onClick=${() => adjust(1)}>+</button></div>`;
    })}
    <p>${t('每回合获得 1 点，降低等级可退点。')}</p>
    <h3>${t('集成战略')}</h3>
    ${w.theme ? html`<p>${t(ROGUE_THEMES[w.theme])}</p>` : w.round < 7 ? html`<p>${t('第 7 回合解锁一个主题')}</p>`
      : html`<select aria-label=${t('集成战略')} disabled=${locked} value=${theme} onChange=${e => setTheme(e.target.value)}>
        <option value="">${t('选择主题')}</option>
        ${Object.entries(ROGUE_THEMES).map(([id, name]) => html`<option key=${id} value=${id}>${t(name)}</option>`)}</select>
        <button class="cr-go" disabled=${locked || !theme} onClick=${() => send({ action: 'theme', theme })}>${t('确认主题（不可更改）')}</button>`}
  </aside>`;
}

function Orders({ w, locked, available, selected, select, save, deadline, remaining }) {
  const orders = useRef(null);
  const index = Math.min(selected, w.rows.length - 1);
  const row = w.rows[index];
  const byId = new Map(w.enemies.map(e => [e.enemyKey, e]));
  const enemy = row && byId.get(row.enemyKey);
  const lanes = w.routes.filter(r => r.fly === enemy?.fly);
  const lane = lanes.find(r => r.routeIndex === row?.routeIndex);
  const update = patch => {
    const next = { ...row, ...patch };
    if (!next.path) delete next.path;
    save(w.rows.map((r, i) => i === index ? next : r));
  };
  const change = (routeIndex, path) => update({ routeIndex, path });
  useLayoutEffect(() => {
    const list = orders.current;
    const current = list?.children[index];
    if (!current) return;
    if (current.offsetLeft < list.scrollLeft) list.scrollLeft = current.offsetLeft;
    else if (current.offsetLeft + current.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = current.offsetLeft + current.offsetWidth - list.clientWidth;
    }
  }, [index]);
  const number = (field, title, max, min = 0, step = 0.1) => html`<label>${title}
    <input type="number" disabled=${locked} value=${row[field]} min=${min} max=${max} step=${step}
      onKeyDown=${e => { if (e.key === 'Enter') e.target.blur(); }}
      onChange=${e => {
        const value = e.target.valueAsNumber;
        e.target.value = String(row[field]);
        if (!Number.isFinite(value) || row[field] === value) return;
        if (field === 'count' && (!Number.isInteger(value) || value < 1 || value > max)) {
          return toast(t('数量超出可购买范围。'), 'warn');
        }
        if (value < min || value > max) return conflict();
        update({ [field]: value });
      }} /></label>`;
  return html`<section class="cr-card cr-editor">
    <h3>${t('行进路线')}<b>${w.rows.length - w.autoRows} / ${w.maxRows}${w.autoRows ? ' + ' + w.autoRows : ''}</b></h3>
    <div class="cr-orders" ref=${orders}>
      ${w.rows.map((r,i) => html`<button key=${i} aria-pressed=${i === index} onClick=${() => select(i)}>
        <b>${i+1}</b> ${i >= w.rows.length - w.autoRows ? t('自动') + ' · ' : ''}${byId.get(r.enemyKey)?.name} × ${r.count} · ${r.time}s
      </button>`)}
    </div>
    <${CrisisMap} key=${index} map=${w.map} row=${row} lane=${lane} lanes=${lanes} locked=${locked}
      change=${change} boss=${w.round === 14} deadline=${deadline} />
    ${row && enemy && html`<div class="cr-group">
      <div class="cr-row"><strong>${enemy.name}</strong><b>◆ ${row.count * enemy.price}</b>
        <select disabled=${locked} aria-label=${t('行进路线')} value=${row.path ? '' : row.routeIndex}
          onChange=${e => change(Number(e.target.value), null)}>
          ${row.path && html`<option disabled value="">${t('自定义路线')}</option>`}
          ${lanes.map(r => html`<option key=${r.routeIndex} value=${r.routeIndex}>${t('预设')} #${r.routeIndex + 1} · ${r.gate === 'upper' ? t('上路') : t('下路')} ${r.side || ''}</option>`)}
        </select>
        <button disabled=${locked} onClick=${() => save(w.rows.filter((_, i) => i !== index))}>${t('移除批次')}</button></div>
      <div class="cr-row">${number('count', t('数量'), Math.min(w.maxCount, row.count + Math.floor(available / enemy.price), row.count + remaining(enemy)), 1, 1)}
        ${number('time', t('出场（秒）'), w.timeLimit - .1)}
        ${number('interval', t('间隔（秒）'), w.timeLimit, CRISIS_SPAWN_GAP)}</div>
    </div>`}
  </section>`;
}

const conflict = () => toast(t('出场时间冲突，所有敌人须间隔至少 2 秒并在 120 秒前出场。'), 'warn');

function Shop({ pub, w, send, busy }) {
  useData('assets');
  const assets = data.get('assets');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [rank, setRank] = useState('');
  const [selected, select] = useState(0);
  const canElite = w.eliteCount > 0;
  const locked = busy || pub.crisis.ready;
  const available = w.spendLimit - w.spent;
  const bought = new Map();
  let units = 0;
  for (const row of w.rows) {
    units += row.count;
    bought.set(row.enemyKey, (bought.get(row.enemyKey) ?? 0) + row.count);
  }
  const remaining = e => (e.limit ?? w.maxUnits) - (bought.get(e.enemyKey) ?? 0);
  const next = crisisFreeSlots(w.rows, w.timeLimit)?.[0];
  const save = rows => {
    if (!crisisFreeSlots(rows, w.timeLimit)) return conflict();
    send({ action: 'save', rows });
  };
  const availableTypes = [...new Set(w.enemies.flatMap(e => e.types))];
  const needle = rogueName(query.trim());
  const visible = w.enemies.filter(e => (canElite || e.rank !== 'ELITE') && (!filter || e.theme === filter || e.types.includes(filter))
    && (!rank || e.rank === rank) && e.name.includes(needle));
  return html`<div class="cr-intro">
    <span>${t('剩余资金')} <b>◆ ${available}</b> / ${w.spendLimit}</span>
    <span>${t('基础预算')} ${w.base}</span>
    <span>${t('扣血')} +${w.lossBonus} · ${t('悬赏')} +${w.bountyBonus}</span>
    <span class="cr-capacity" data-full=${next == null || null}>${t('全队 {n}/{max}', { n: units, max: w.maxUnits })}</span>
    <button class="cr-go" disabled=${busy} onClick=${() => send({ action: 'ready', ready: !pub.crisis.ready })}>
      ${pub.crisis.ready ? t('取消准备') : w.rows.length ? t('锁定编队') : t('自动编队并准备')}</button></div>
    <div class="cr-grid">
      <section class="cr-card"><h3>${t('战术特训敌人')} <b>${visible.length}</b></h3>
        <div class="cr-filters"><input type="search" aria-label=${t('搜索敌人')} placeholder=${t('搜索敌人')} value=${query} onInput=${e => setQuery(e.target.value)} />
          <select value=${filter} aria-label=${t('战术特训敌人')} onChange=${e => setFilter(e.target.value)}>
            <option value="">${t('全部')}</option>
            ${w.theme && html`<option value=${w.theme}>${t(ROGUE_THEMES[w.theme])}</option>`}
            ${availableTypes.map(id => html`<option key=${id} value=${id}>${label('types', id)}</option>`)}</select>
          <select value=${rank} aria-label=${t('类别')} onChange=${e => setRank(e.target.value)}>
            <option value="">${t('全部')}</option><option value="NORMAL">${t('普通')}</option><option value="ELITE" disabled=${!canElite}>${t('精英')}</option></select></div>
        ${!canElite && html`<small class="cr-lock">${t('本回合原波次没有精英，只能购买普通敌人。')}</small>`}
        <div class="cr-roster">${visible.map(e => {
          const lane = w.routes.find(r => r.fly === e.fly);
          const left = remaining(e);
          const add = () => {
            select(w.rows.length);
            save([...w.rows, { enemyKey: e.enemyKey, count: 1, time: next, interval: CRISIS_SPAWN_GAP, routeIndex: lane.routeIndex }]);
          };
          return html`<button key=${e.enemyKey} class="cr-buy" data-rank=${e.rank} title=${e.name}
            disabled=${locked || !lane || !left || next == null || e.price > available || w.rows.length >= w.maxRows} onClick=${add}>
            <${Img} class="cr-portrait" src=${enemyIconUrl(assets, e.iconKey || e.enemyKey)}
              fallback=${html`<span class="cr-portrait">${e.name[0]}</span>`} />
            <span class="cr-name">${e.name}<small>${e.rank === 'ELITE' ? t('精英') : t('普通')}${e.fly ? ' · ' + t('空中') : ''}</small>
              ${e.limit != null && html`<small class="cr-limit">${t('每回合限购')} ${e.limit - left}/${e.limit}</small>`}</span>
            <b>${lane ? '◆ ' + e.price : t('无路线')}</b></button>`;
        })}</div>
        <small class="cr-rules">${t('所有批次共用出场时间，相邻敌人至少间隔 2 秒。')} ${t('剩余额度自动补怪，无法花完的资金清零。')}</small>
      </section>
      <${Orders} w=${w} deadline=${pub.deadline} locked=${locked} available=${available} remaining=${remaining} selected=${selected} select=${select} save=${save} />
      <${Tuning} w=${w} send=${send} locked=${locked} />
    </div>`;
}

export function CrisisScreen({ pub, me, result }) {
  const c = pub.crisis;
  const attack = me === c.playerId;
  const w = useStore(s => s.match.crisis);
  const res = useStore(s => s.match.result);
  const [busy, setBusy] = useState(false);
  const [exit, setExit] = useState(false);
  const shop = c.step === 'play' && pub.phase === PHASE.PREP && w?.id === c.id && w.round === pub.round;
  async function send(op) {
    if (busy) return;
    setBusy(true);
    try { await net.request('g.crisis', { op: { matchId: c.id, ...(shop ? { round: pub.round } : {}), ...op } }); }
    catch (err) { toastError(err); }
    finally { setBusy(false); }
  }
  return html`<main class="screen cr-screen">
    <header><span class="cr-mark">V</span><strong>${t('危机降临')}</strong>
      <span>${attack ? t('敌方指挥官') : t('卫戍方')} ${pub.round ? 'R' + pub.round + ' / 14' : ''}</span>
      ${!attack && html`<span class="cr-who">${t('敌方指挥官')} · ${c.name}</span>`}
      ${shop && html`<span class="cr-who">${t('卫戍方')} · ${t('已就绪')} ${pub.players.filter(p => p.alive && p.ready).length} / ${pub.players.filter(p => p.alive).length}</span>`}
      ${!result && pub.deadline > 0 ? html`<${Countdown} deadline=${pub.deadline} gauge=${false} />` : null}
      ${!result && html`<button onClick=${() => setExit(true)}>${t('离开模拟')}</button>`}</header>
    ${result ? html`<div class="cr-wrap"><h2>${!res ? t('回合结算') : res.victory ? t('卫戍方获胜') : t('敌方获胜')}</h2>
      <${Defenders} pub=${pub} /><button class="cr-go" onClick=${() => store.set({ match: emptyMatch() })}>${t('返回同盟')}</button></div>`
      : c.step === 'ban' ? html`<${Ban} key=${c.turn} pub=${pub} me=${me} attack=${attack} busy=${busy} send=${send} />`
        : shop ? html`<${Shop} key=${w.round} pub=${pub} w=${w} send=${send} busy=${busy} />`
          : html`<${Brief} pub=${pub} attack=${attack} busy=${busy} send=${send} />`}
    <${ExitModal} open=${exit} onClose=${() => setExit(false)} solo=${false} />
  </main>`;
}
