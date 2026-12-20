// 团结一心 — KG01, https://prts.wiki/w/矿工游击队. A player-owned mobile ally, never a board
// piece or a wave spawn. The strategy gives it one block and makes it pursue instead of following
// a stage script. No pollution, mine facility or breakable rock exists on these battlefields.
import {
  MINER, UNITED, UNITED_ARTILLERY, UNITED_DRONE, UNITED_GUARD, UNITED_STAND_SECONDS, minerCount,
} from '../../../../shared/united.js';
import { createRng, deriveSeed } from '../../rng.js';
import { endFear, moveFeared, stampFear } from '../../fear.js';
import { canTargetEnemy } from '../../targeting.js';
import { directMods, passiveBuff } from '../support/index.js';
import { pursueGroundEnemy } from '../bonds/lethania.js';
import { SALT_CANNON } from '../saltCannon.js';
import { createUnitedDefense } from './unitedDefense.js';
import { advanceDrone, reinforcementOptions } from './unitedReinforcements.js';
import { isolateUnited } from './unitedSolo.js';

const INTERVAL = 0.08;
const INITIAL_CAPACITY = minerCount(1);
const STAND_CAPACITY = 92;
const RAMP_START = 120, RAMP_END = 210;
const DEF = {
  name: '矿工游击队', profession: 'WARRIOR', attackKind: 'melee', dmgType: 'phys', canHitFly: false,
  stats: { maxHp: 3000, atk: 500, def: 150, res: 0, bat: 3, moveSpeed: 0.7, blockCnt: 1,
    massLevel: 0, tauntLevel: -1, cost: 0 },
  rangeGrid: [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]],
};

// Movement and ordinary attacks must agree, including an attack ready on the spawn
// tick. The squad shares a single scan, but each member checks its own orders and
// targeting rules. Splash and burning ground still affect nearby enemies.
function createAssaultOrder(battle) {
  if (battle.kind !== 'boss' && battle.kind !== 'hidden') return null;
  let tick = -1, boss = null;
  return (u) => {
    if (u.blocking.length || u.mem.unitedDefense) return null;
    if (tick !== battle.tickCount) {
      tick = battle.tickCount;
      boss = battle.enemies.find(e => e.isBoss && e.hitArea && e.alive && e.deployed && !e.hidden);
    }
    if (!boss || !canTargetEnemy(u, boss, u.profile)) return null;
    const miss = u.mem.unreachableTarget;
    if (miss?.target === boss && miss.version === battle.grid.version && miss.x === boss.x && miss.y === boss.y
      && miss.r === u.tileR && miss.c === u.tileC) return null;
    return boss;
  };
}

function minerKit() {
  return {
    trait: {
      attack: 'melee', projectile: 'none', dmgType: 'phys', canHitFly: false, groundOnly: true,
      attackRangeRadius: 1, noHeal: true, noHpRecovery: true, canAttack: (_battle, u) => !u.s.flags.fear,
      skipEnemy: (e) => e.defId === SALT_CANNON,
    },
    install(_battle, u) {
      u.motion = 'GROUND';
    },
  };
}

// Fear ordinarily moves enemy entities. KG01 also flees, releasing its block until the same
// status expires or is dispelled. Keep its mobile tile and its continuous coordinates in sync.
function fear(battle, u, source) {
  const buff = u.findBuff('fear');
  if (!buff) return;
  stampFear(battle, u, buff, source);
  buff.flags = { ...buff.flags, noBlock: true };
  u.markDirty();
  battle.releaseBlocked(u);
  // Tick with the status itself so dispel cancels the damage and a full final second still counts.
  buff.interval = 1;
  buff.onTick = () => battle.dealDamage({ source: u, target: u, amount: 200, type: 'true', tags: ['periodic'] });
}

function advance(battle, u, dt) {
  if (!u.s.flags.fear) {
    if (u.mem.fearMove) endFear(u);
    pursueGroundEnemy(battle, u, dt, u.mem.marchRow);
    return;
  }
  u.mem.lethaniaRoute = null;
  u.moving = false;
  if (!u.canAct || u.s.flags.noMove) return;
  moveFeared(battle, u, dt);
  const r = Math.round(u.y), c = Math.round(u.x);
  if (u.tileR !== r || u.tileC !== c) {
    u.tileR = r;
    u.tileC = c;
    u.ground = battle.grid.isLow(r, c);
    battle.refreshRange(u);
  }
}

// Build the entire queue once. Equal deadlines share a seeded shuffle, so a delayed
// clock pulse unlocks the same order as many small pulses. Only vacancies consume slots.
function reserves(seed) {
  const rng = createRng(seed);
  const waves = new Map(), casualties = [];
  function schedule(at, id, count = 1) {
    if (!waves.has(at)) waves.set(at, []);
    const batch = waves.get(at);
    for (let i = 0; i < count; i++) batch.push(id);
  }
  for (let at = 30; at <= RAMP_START; at += 30) {
    schedule(at, UNITED_GUARD, 4);
    if (at % 60 === 0) {
      schedule(at, UNITED_ARTILLERY, 2);
      schedule(at, UNITED_DRONE, 2);
    }
  }
  // At 120 s: 16 guards and 4 of each gun. Unlock the remaining slots linearly
  // through 210 s. All 92 slots then belong to specialists (46 / 23 / 23).
  function ramp(id, extra) {
    for (let i = 1; i <= extra; i++) schedule(RAMP_START + (RAMP_END - RAMP_START) * i / extra, id);
  }
  ramp(UNITED_GUARD, STAND_CAPACITY / 2 - 16);
  ramp(UNITED_ARTILLERY, STAND_CAPACITY / 4 - 4);
  ramp(UNITED_DRONE, STAND_CAPACITY / 4 - 4);
  const queue = [];
  for (const [at, batch] of [...waves].sort(([a], [b]) => a - b)) {
    for (const id of rng.shuffle(batch)) queue.push({ at, id });
  }
  let elapsed = 0, next = 0;
  return {
    unlock(seconds) { elapsed = Math.max(elapsed, seconds); },
    replace(id) { if (id !== MINER) casualties.push(id); },
    next() {
      if (casualties.length) return casualties.shift();
      return queue[next]?.at <= elapsed ? queue[next++].id : MINER;
    },
  };
}

export function installMiners(battle, ps) {
  const spec = ps.input?.miners;
  if (ps.bandId !== UNITED || !Number.isSafeInteger(spec?.count) || spec.count < 1) return;
  const gates = battle.grid.specialTiles('end');
  // Normal and 联防 have one shared goal. A boss/hidden pair has one on either side.
  const home = ps.mirror ? gates.at(-1) : gates[0];
  if (!home) return;
  const [row, col] = home;
  const count = Math.min(INITIAL_CAPACITY, spec.count);
  const miners = new Set();
  const pursuitTarget = createAssaultOrder(battle);
  const refreshDefense = createUnitedDefense(battle, home, miners);
  // Each squad has one departure order across all troop types, independent of other summons.
  const firstUpper = (deriveSeed(battle.seed, `united:${battle.round}:${ps.playerId}`) & 1) === 0;
  let sent = 0, reserve = null, timer = null;
  const configs = new Map();
  function options(id) {
    if (configs.has(id)) return configs.get(id);
    const base = id === MINER ? { def: DEF, kit: minerKit(), stats: { moveSpeed: DEF.stats.moveSpeed } }
      : reinforcementOptions(battle, id);
    if (!base) return options(MINER);
    const kit = {
      trait: pursuitTarget ? {
        ...base.kit.trait, pursuitTarget,
        skipEnemy: (e) => (e.isBoss && e.hitArea && e.s.flags.invulnerable) || base.kit.trait.skipEnemy(e),
      } : base.kit.trait,
      install(b, u) {
        base.kit.install(b, u);
        const upper = (sent % 2 === 0) === firstUpper;
        sent++;
        u.mem.marchOrder = upper ? sent : -sent;
        u.mem.marchRow = upper ? b.rect.r1 : u.tileR;
        const { atkBonus = 0, hpBonus = 0 } = spec;
        if (atkBonus > 0 || hpBonus > 0) {
          passiveBuff(b, u, 'band:united:roster', directMods({ atk: atkBonus, hp: hpBonus }));
        }
      },
    };
    const opts = { ...base, kit, lethaniaPursuit: true, position: { x: col, y: row } };
    const result = { id, opts };
    configs.set(id, result);
    return result;
  }
  function send() {
    if (miners.size >= (reserve ? STAND_CAPACITY : count)) return;
    const { id, opts } = options(reserve?.next() ?? MINER);
    const u = battle.spawnToken(ps.playerId, id, row, col, opts);
    if (u?.alive) miners.add(u);
  }
  function march() {
    send();
    if (!reserve && sent >= count) {
      timer.cancel();
      timer = null;
    }
  }
  battle.on('battleStart', () => {
    send();
    // Accumulate exact deadlines so the 30 Hz tick never rounds every interval up to 0.1 s.
    if (sent < count) timer = battle.every(INTERVAL, march);
  });
  battle.on('unitedStand', ({ playerId, elapsed }) => {
    if (playerId !== ps.playerId || !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= UNITED_STAND_SECONDS) return;
    if (!reserve) {
      if (!isolateUnited(battle, playerId)) return;
      reserve = reserves(deriveSeed(battle.seed, `reserve:${battle.round}:${playerId}`));
      // Keep a pending initial column intact. Never start a second gate timer.
      timer ??= battle.every(INTERVAL, march);
    }
    reserve.unlock(elapsed);
  });
  battle.on('elementHit', ({ target, dmg }) => { if (target?.defId === MINER && miners.has(target)) dmg.cancel = true; }, { priority: 1000 });
  battle.on('statusApplied', ({ target, status, source }) => {
    if (status === 'fear' && target?.defId === MINER && miners.has(target)) fear(battle, target, source);
  });
  battle.on('death', ({ unit }) => {
    if (miners.delete(unit)) reserve?.replace(unit.defId);
  });
  battle.on('tick', ({ dt }) => {
    refreshDefense();
    for (const u of miners) {
      if (u.motion === 'FLY') advanceDrone(battle, u, dt);
      else advance(battle, u, dt);
    }
  });
}
