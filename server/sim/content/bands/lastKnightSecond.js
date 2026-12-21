// 最后的骑士 — per-unit skill changes. Never edit the shared character data or replay a cast on promotion.
import { KNIGHT_BOND } from '../../../../shared/lastKnight.js';
import { COLS, ROWS } from '../../constants.js';
import { bodyInRange } from '../../body.js';
import { resetKnightCooldowns } from '../../unitedDeploy.js';
import { bondRecord, gainLayers, onField, unitBonds } from '../support/index.js';
import { holdProtect } from '../kits/shared/tier1.js';

const FIELD = Object.freeze(Array.from({ length: COLS * ROWS }, (_, i) => i));
const knight = u => u.kind === 'op' && unitBonds(u).includes(KNIGHT_BOND);

function globalSkill(b, u, hits, maxTargets) {
  const sk = u.skill;
  sk.spec = { ...sk.spec, attack: { ...sk.spec.attack, hits },
    targeting: { ...sk.spec.targeting, maxTargets } };
  if (sk.active) b.setExtraRange(u, FIELD);
  b.on('skillStart', ({ unit }) => { if (unit === u) b.setExtraRange(u, FIELD); }, { owner: u });
  b.on('skillEnd', ({ unit }) => { if (unit === u) b.setExtraRange(u, null); }, { owner: u });
}

function fartooth(b, u) {
  // Share the actual current ranges. 同盟支援 merges these with its own blocked-only tiles.
  const sk = u.skill, spec = sk.spec;
  const sync = () => {
    if (u.knightStars >= 3) return;
    const keys = new Set();
    for (const a of b.allyUnits) {
      if (a === u || !onField(a) || a.hidden || !knight(a)) continue;
      for (const key of a.rangeKeys) keys.add(key);
    }
    const old = u.mem.knightSupport;
    if (old && old.size === keys.size && [...keys].every(k => old.has(k))) return;
    u.mem.knightSupport = keys;
    if (sk.id !== 'skchr_fartth_2') b.setExtraRange(u, keys);
  };
  const start = () => {
    sync();
    if (sk.id === 'skchr_fartth_2') spec.onTick?.({ battle: b, unit: u, skill: sk, dt: 0 });
  };
  sk.spec = { ...spec,
    onStart(ctx) { spec.onStart?.(ctx); start(); },
    onTick(ctx) { sync(); spec.onTick?.(ctx); },
    onEnd(ctx) {
      spec.onEnd?.(ctx);
      u.mem.knightSupport = null;
      b.setExtraRange(u, null);
    },
  };
  if (sk.active) start();
}

function flametail(b, u) {
  b.on('skillStart', ({ unit }) => {
    if (unit !== u) return;
    const three = u.knightStars >= 3;
    gainLayers(b, {
      playerId: u.ownerId, bonds: three ? [KNIGHT_BOND, 'preciShip'] : KNIGHT_BOND,
      n: three ? 10 : 5, cap: three ? 30 : 20, capKey: 'knight:flametail:' + u.ownerId,
      requireActive: false, source: u, reason: 'band',
    });
  }, { owner: u });
  b.on('hit', ({ source, target, dmg }) => {
    if (source !== u || u.knightStars < 3 || target.side !== 'enemy' || !dmg.isAttack) return;
    dmg.defIgnorePct += 0.1;
    dmg.resIgnorePct += 0.1;
  }, { owner: u });
}

function viviana(b, u) {
  b.on('damageApplied', ({ source, target, dmg }) => {
    if (source !== u || !onField(u) || !dmg.isAttack || target.side !== 'enemy' || !bodyInRange(target, u.rangeKeySet)) return;
    let best = null;
    for (const a of b.allyUnits) {
      if (a === u || a.kind !== 'op' || !onField(a) || !b.allySelectable(a, u) || !u.rangeKeySet.has(a.tileR * COLS + a.tileC)) continue;
      if (!best || a.hpRatio < best.hpRatio) best = a;
    }
    if (best) holdProtect(b, best, u.knightStars >= 3 ? 0.6 : 0.3, 3, u);
  }, { owner: u });
}

function degenbrecher(b, u) {
  const affected = new Map(), extended = new WeakMap();
  function grant(a) {
    const sk = a.skill;
    if (!sk || !knight(a)) return;
    const three = u.knightStars >= 3;
    const factor = three ? 0.8 : 0.9;
    const bonus = three && (sk.kind === 'duration' || sk.kind === 'ammo') && sk.duration > 0 ? 5 : 0;
    const prev = affected.get(sk);
    if (prev?.factor === factor && prev.bonus === bonus) return;
    sk.spCostMul = sk.spCostMul / (prev?.factor ?? 1) * factor;
    sk.duration += bonus - (prev?.bonus ?? 0);
    affected.set(sk, { factor, bonus });
    if (bonus && sk.active && extended.get(sk) !== sk.activations) {
      // Entering the aura mid-cast or ranking up adds the five seconds once, never once per redeploy.
      sk.extend(bonus);
      extended.set(sk, sk.activations);
      for (const key of ['blkkgt:slashes', 'nearl2:shield']) {
        const buff = a.findBuff(key);
        if (buff) buff.timeLeft += bonus;
      }
    }
  }
  const sync = () => { if (onField(u)) for (const a of b.allyUnits) grant(a); };
  b.on('skillStart', ({ skill }) => {
    if (affected.get(skill)?.bonus) extended.set(skill, skill.activations);
  }, { owner: u });
  b.on('deploy', ({ unit }) => {
    if (unit === u) sync();
    else if (onField(u) && unit.kind === 'op') grant(unit);
  }, { owner: u, priority: 50 });
  function revoke() {
    for (const [sk, { factor, bonus }] of affected) {
      sk.spCostMul /= factor;
      sk.duration -= bonus;
    }
    affected.clear();
  }
  b.on('death', ({ unit }) => { if (unit === u) revoke(); }, { owner: u, priority: 50 });
  b.on('unitedIsolation', revoke, { owner: u });
  b.on('knightRank', sync, { owner: u });
}

function rankBonds(b, u, previous) {
  const { charId } = u.def;
  const increase = (id, n) => {
    const state = u.player.bonds[id], raw = bondRecord(id);
    if (!state || !raw || !n) return; // disabled by the current mode
    const oldTier = state.tier || 0;
    state.count = (state.count || 0) + n;
    state.tier = (raw.thresholds || [raw.activeCount]).filter(t => state.count >= t).length;
    state.active = state.tier > 0;
    b.emit('knightBondChanged', { playerId: u.ownerId, bondId: id, oldTier });
  };
  if (charId === 'char_420_flamtl' && !previous) {
    // A 变形同构体 pairing can already have supplied this membership at prep.
    if (!unitBonds({ kind: u.kind, items: u.items, def: u.def, player: u.player }).includes('preciShip')) increase('preciShip', 1);
  } else if (charId === 'char_4098_vvana') {
    for (const id of unitBonds(u)) increase(id, (previous ? 0 : 1) + (id === 'arcaneShip' && u.knightStars >= 3 ? 1 : 0));
  }
}

/** Called once after kit installation, before the unit's first deployment. Prep already counted these stars. */
export function installKnightSecond(b, u) {
  refreshKnightSecond(b, u, 0, false);
}

export function refreshKnightSecond(b, u, previous, live = true) {
  if (!(u.knightStars > previous) || u.kind !== 'op') return;
  const first = previous < 1;
  const three = u.knightStars >= 3;
  switch (u.def.charId) {
    case 'char_430_fartth':
      if (three) {
        u.mem.knightSupport = null;
        globalSkill(b, u, 3, 2);
      } else if (first) fartooth(b, u);
      break;
    case 'char_420_flamtl': if (first) flametail(b, u); break;
    case 'char_4098_vvana': if (first) viviana(b, u); break;
    case 'char_4116_blkkgt': if (first) degenbrecher(b, u); break;
    case 'char_1014_nearl2':
      if (three) globalSkill(b, u, 2, 1);
      if (first) b.on('skillStart', ({ unit }) => {
        if (unit === u) resetKnightCooldowns(b, u.ownerId);
      }, { owner: u });
      break;
  }
  if (live) {
    rankBonds(b, u, previous);
    b.emit('knightRank', { unit: u });
  }
}
