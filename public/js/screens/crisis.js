// The commander is a room member but never owns a defender board. During combat the
// existing field viewer takes over. Only their own unicast carries the live wallet.
import { useState } from '../../vendor/hooks.module.js';
import { N_, t } from '../../../shared/i18n.js';
import { PHASE } from '../../../shared/constants.js';
import { data } from '../data.js';
import { net } from '../net.js';
import { store, useStore, emptyMatch } from '../store.js';
import { html, Countdown } from '../ui/components.js';
import { BondGlyph, Img, UnitThumb, factionIconProps } from '../ui/gameComponents.js';
import { ExitModal } from '../ui/matchChrome.js';
import { REGULATION_BOND_LEGEND } from '../ui/gameLogic/bonds.js';
import { toastError } from '../ui/toasts.js';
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

function Pick({ kind, id, onClick, disabled, active }) {
  const rec = option(kind, id);
  return html`<button type="button" class="cr-pick" disabled=${disabled} onClick=${onClick}
    aria-pressed=${active} title=${rec?.desc || label(kind, id)}>
    ${kind === 'bosses' ? html`<${UnitThumb} kind="enemy" id=${rec?.enemyKey} size="sm" />`
      : kind === 'types' ? html`<${Img} ...${factionIconProps(data.get('assets'), rec?.icon, 'cr-icon')} />`
        : html`<${BondGlyph} bondId=${id} class="cr-icon" />`}
    <span>${label(kind, id)}</span></button>`;
}

function Ban({ c, me, attack, send, busy }) {
  const [vote, set] = useState({});
  const kinds = attack ? ['core', 'addon'] : ['bosses', 'types'];
  const canVote = (attack || c.voters.includes(me)) && !c.submitted.includes(me);
  return html`<div class="cr-intro"><p>${attack ? t(REGULATION_BOND_LEGEND)
    : t('卫戍方按票数禁用各五项，同票随机决定。')}</p>
    <span>${c.submitted.length} / ${c.voters.length + 1}</span>
    <button class="cr-go" disabled=${busy || !canVote || kinds.some(k => vote[k]?.length !== 5)}
      onClick=${() => send({ action: 'ban', ...vote })}>${canVote ? t('提交禁用') : t('等待其他玩家')}</button></div>
    <div class="cr-columns">${kinds.map(kind => {
      const sel = vote[kind] || [];
      return html`<section class="cr-card" key=${kind}><h3>${t(LABEL[kind])}<b>${sel.length} / 5</b></h3>
        <div class="cr-picks">${c.options[kind].map(id => {
          const active = sel.includes(id);
          return html`<${Pick} key=${id} kind=${kind} id=${id} active=${active}
            disabled=${busy || !canVote || (!active && sel.length === 5)}
            onClick=${() => set({ ...vote, [kind]: active ? sel.filter(x => x !== id) : [...sel, id] })} />`;
        })}</div></section>`;
    })}</div>`;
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
    <p>${t('整备 80 秒，作战上限 120 秒。四个战场共用一份编队，剩余资金自动补怪。')}</p>
    <p>${t('每损失一点卫戍生命值，下回合增加一资金。协防后仍存活的悬赏敌人也会带回赏金。')}</p>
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

function Lane({ route }) {
  const points = [route.start, ...route.checkpoints, route.end];
  const path = points.map(([y, x]) => [x, -y].join(',')).join(' ');
  const xs = points.map(p => p[1]);
  const ys = points.map(p => -p[0]);
  const box = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) - Math.min(...xs) + 2,
    Math.max(...ys) - Math.min(...ys) + 2];
  return html`<svg viewBox=${box.join(' ')} class="cr-map" aria-hidden="true">
    <polyline points=${path} fill="none" stroke="#c4a3ff" stroke-width="0.22" />
    <circle cx=${route.start[1]} cy=${-route.start[0]} r=".48" fill="#ff747f" />
    <circle cx=${route.end[1]} cy=${-route.end[0]} r=".48" fill="#75dcff" /></svg>`;
}

function Group({ row, enemy, w, update, remove, locked, available, auto }) {
  const lanes = w.routes.filter(r => r.fly === enemy.fly);
  const lane = lanes.find(r => r.routeIndex === row.routeIndex);
  const number = (field, title, max, min = 0, step = 0.1) => html`<label>${title}
    <input type="number" disabled=${locked} value=${row[field]} min=${min} max=${max} step=${step}
      onKeyDown=${e => { if (e.key === 'Enter') e.target.blur(); }}
      onChange=${e => {
        const value = e.target.valueAsNumber;
        e.target.value = String(row[field]);
        if (Number.isFinite(value) && row[field] !== value) update({ [field]: value });
      }} /></label>`;
  return html`<div class="cr-group">
    <div class="cr-row"><strong>${auto ? t('自动') + ' · ' : ''}${enemy.name}</strong><b>◆ ${row.count * enemy.price}</b>
      <button disabled=${locked} onClick=${remove}>${t('撤销')}</button></div>
    <div class="cr-row"><${Lane} route=${lane} />
      <select disabled=${locked} aria-label=${t('行进路线')} value=${row.routeIndex} onChange=${e => update({ routeIndex: Number(e.target.value) })}>
        ${lanes.map(r => html`<option key=${r.routeIndex} value=${r.routeIndex}>#${r.routeIndex + 1} ${r.side || ''} (${r.start.join(',')}) → (${r.end.join(',')})</option>`)}
      </select></div>
    <div class="cr-row">${number('count', t('数量'), Math.min(w.maxCount, row.count + Math.floor(available / enemy.price)), 1, 1)}
      ${number('time', t('出场（秒）'), w.timeLimit - .1)}
      ${number('interval', t('间隔（秒）'), w.timeLimit)}</div>
  </div>`;
}

function Shop({ pub, w, send, busy }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [price, setPrice] = useState(0);
  const locked = busy || pub.crisis.ready;
  const available = w.budget - w.spent;
  const save = rows => send({ action: 'save', rows });
  const availableTypes = [...new Set(w.enemies.flatMap(e => e.types))];
  const visible = w.enemies.filter(e => (!filter || e.theme === filter || e.types.includes(filter))
    && (!price || e.price === price) && e.name.includes(query.trim()));
  return html`<div class="cr-intro">
    <span>${t('剩余资金')} <b>◆ ${available}</b> / ${w.budget}</span>
    <span>${t('普通')} ${w.normalCount} × 1 + ${t('精英')} ${w.eliteCount} × 3</span>
    <span>${t('扣血')} +${w.lossBonus} · ${t('悬赏')} +${w.bountyBonus}</span>
    <span>${t('余额自动补怪')}</span>
    <button class="cr-go" disabled=${busy} onClick=${() => send({ action: 'ready', ready: !pub.crisis.ready })}>
      ${pub.crisis.ready ? t('取消准备') : w.rows.length ? t('锁定编队') : t('自动编队并准备')}</button></div>
    <div class="cr-grid">
      <section class="cr-card"><h3>${t('战术特训敌人')} <b>${visible.length}</b></h3>
        <div class="cr-filters"><input type="search" aria-label=${t('搜索敌人')} placeholder=${t('搜索敌人')} value=${query} onInput=${e => setQuery(e.target.value)} />
          <select value=${filter} aria-label=${t('战术特训敌人')} onChange=${e => setFilter(e.target.value)}>
            <option value="">${t('全部')}</option>
            ${w.theme && html`<option value=${w.theme}>${t(ROGUE_THEMES[w.theme])}</option>`}
            ${availableTypes.map(id => html`<option key=${id} value=${id}>${label('types', id)}</option>`)}</select>
          <select value=${price} aria-label=${t('价格')} onChange=${e => setPrice(Number(e.target.value))}>
            <option value="0">${t('全部')}</option><option value="1">${t('普通')} 1</option><option value="3">${t('精英')} 3</option></select></div>
        <div class="cr-roster">${visible.map(e => {
          const lane = w.routes.find(r => r.fly === e.fly);
          const add = () => save([...w.rows, { enemyKey: e.enemyKey, count: 1, time: 0, interval: 1, routeIndex: lane.routeIndex }]);
          return html`<button key=${e.enemyKey} class="cr-buy" disabled=${locked || !lane || e.price > available || w.rows.length >= w.maxRows}
            onClick=${add}><span>${e.name} ${e.fly ? t('空中') : ''}</span><b>${lane ? '◆ ' + e.price : t('无路线')}</b></button>`;
        })}</div></section>
      <section class="cr-card"><h3>${t('行进路线')} <b>${w.rows.length - w.autoRows} / ${w.maxRows}${w.autoRows ? ' + ' + w.autoRows : ''}</b></h3>
        <div class="cr-orders">${w.rows.length ? w.rows.map((row, index) => html`<${Group}
          key=${index + row.enemyKey} auto=${index >= w.rows.length - w.autoRows} row=${row} w=${w} locked=${locked} available=${available}
          enemy=${w.enemies.find(e => e.enemyKey === row.enemyKey)}
          update=${patch => save(w.rows.map((r, i) => i === index ? { ...r, ...patch } : r))}
          remove=${() => save(w.rows.filter((_, i) => i !== index))} />`)
          : html`<p>${t('点击敌人购买，再为每组选择路线、数量和出场时间。锁定或超时后用余额自动补怪。')}</p>`}</div>
      </section>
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
      : c.step === 'ban' ? html`<${Ban} c=${c} me=${me} attack=${attack} busy=${busy} send=${send} />`
        : shop ? html`<${Shop} key=${w.round} pub=${pub} w=${w} send=${send} busy=${busy} />`
          : html`<${Brief} pub=${pub} attack=${attack} busy=${busy} send=${send} />`}
    <${ExitModal} open=${exit} onClose=${() => setExit(false)} solo=${false} />
  </main>`;
}
