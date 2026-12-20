// 团结一心 — KG01, https://prts.wiki/w/矿工游击队. A player-owned mobile ally, never a board
// piece or a wave spawn. The strategy gives it one block and makes it pursue instead of following
// a stage script. No pollution, mine facility or breakable rock exists on these battlefields.
import {
  MINER, UNITED, UNITED_ARTILLERY, UNITED_DRONE, UNITED_GUARD, UNITED_STAND_SECONDS, minerCount,
} from '../../../../shared/united.js';
import { createRng, deriveSeed } from '../../rng.js';
import { endFear, moveFeared, stampFear } from '../../fear.js';
import { directMods, inRange, onField, passiveBuff } from '../support/index.js';
import { pursueGroundEnemy } from '../bonds/lethania.js';
import { SALT_CANNON } from '../saltCannon.js';
import { createUnitedDefense } from './unitedDefense.js';
import { advanceDrone, reinforcementOptions } from './unitedReinforcements.js';
import { isolateUnited } from './unitedSolo.js';

const INTERVAL = 0.08;
const CAPACITY = minerCount(1);
const DEF = {
  name: '矿工游击队', profession: 'WARRIOR', attackKind: 'melee', dmgType: 'phys', canHitFly: false,
  stats: { maxHp: 3000, atk: 500, def: 150, res: 0, bat: 3, moveSpeed: 0.7, blockCnt: 1,
    massLevel: 0, tauntLevel: -1, cost: 0 },
  rangeGrid: [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]],
};

function minerKit() {
  return {
    trait: {
      attack: 'melee', projectile: 'none', dmgType: 'phys', canHitFly: false, groundOnly: true,
      attackRangeRadius: 1, noHeal: true, canAttack: (_battle, u) => !u.s.flags.fear,
      skipEnemy: (e) => e.defId === SALT_CANNON,
    },
    install(battle, u) {
      u.motion = 'GROUND';
      // KG01 heals itself once per second per medic covering it, independently of their attacks.
      battle.every(1, () => {
        if (!onField(u) || u.hp >= u.maxHp) return;
        for (const m of battle.allyUnits) {
          if (m.kind !== 'op' || m.def.profession !== 'MEDIC' || !onField(m) || m.hidden || !inRange(m, u)) continue;
          battle.heal({ source: u, target: u, amount: m.atk * 0.5 });
          if (!u.alive || u.hp >= u.maxHp) break;
        }
      }, { owner: u });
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

// Boss time is supplied by Match in real seconds. Departures use the same combat clock as
// the initial column. A quota is unlocked once, even when a tick crosses multiple boundaries.
function reserves(seed) {
  const rng = createRng(seed);
  const waiting = [], casualties = [];
  let wave = 0;
  return {
    unlock(elapsed) {
      while ((wave + 1) * 30 <= elapsed) {
        wave++;
        const batch = [];
        if (wave <= 5) batch.push(...Array(4).fill(UNITED_GUARD));
        if (!(wave % 2) && wave <= 8) batch.push(UNITED_ARTILLERY, UNITED_ARTILLERY, UNITED_DRONE, UNITED_DRONE);
        waiting.push(...rng.shuffle(batch));
      }
    },
    replace(id) { if (id !== MINER) casualties.push(id); },
    next() { return casualties.shift() ?? waiting.shift() ?? MINER; },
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
  const count = Math.min(CAPACITY, spec.count);
  const miners = new Set();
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
      trait: base.kit.trait,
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
    if (miners.size >= CAPACITY) return;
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
