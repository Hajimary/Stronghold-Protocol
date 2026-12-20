// 团结一心 — KG01, https://prts.wiki/w/矿工游击队. A player-owned mobile ally, never a board
// piece or a wave spawn. The strategy gives it one block and makes it pursue instead of following
// a stage script. No pollution, mine facility or breakable rock exists on these battlefields.
import { MINER, UNITED, minerCount } from '../../../../shared/united.js';
import { endFear, moveFeared, stampFear } from '../../fear.js';
import { directMods, inRange, onField, passiveBuff } from '../support/index.js';
import { pursueGroundEnemy } from '../bonds/lethania.js';

const DEF = {
  name: '矿工游击队', profession: 'WARRIOR', attackKind: 'melee', dmgType: 'phys', canHitFly: false,
  stats: { maxHp: 3000, atk: 500, def: 150, res: 0, bat: 3, moveSpeed: 0.7, blockCnt: 1,
    massLevel: 0, tauntLevel: -1, cost: 0 },
  rangeGrid: [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]],
};

function kit(hpBonus) {
  return {
    trait: {
      attack: 'melee', projectile: 'none', dmgType: 'phys', canHitFly: false, groundOnly: true,
      attackRangeRadius: 1, noHeal: true, canAttack: (_battle, u) => !u.s.flags.fear,
    },
    install(battle, u) {
      u.motion = 'GROUND';
      if (hpBonus > 0) passiveBuff(battle, u, 'band:united:hp', directMods({ hp: hpBonus }));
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
    pursueGroundEnemy(battle, u, dt);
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

export function installMiners(battle, ps) {
  const spec = ps.input?.miners;
  if (ps.bandId !== UNITED || !Number.isSafeInteger(spec?.count) || spec.count < 1) return;
  const gates = battle.grid.specialTiles('end');
  // Normal and 联防 have one shared goal. A boss/hidden pair has one on either side.
  const home = ps.mirror ? gates.at(-1) : gates[0];
  if (!home) return;
  const [row, col] = home;
  let left = Math.min(minerCount(1), spec.count);
  const miners = new Set();
  const opts = {
    def: DEF, kit: kit(spec.hpBonus), stats: { moveSpeed: DEF.stats.moveSpeed },
    lethaniaPursuit: true, position: { x: col, y: row },
  };
  const send = (n) => {
    for (let i = 0; i < n && left > 0; i++, left--) {
      const u = battle.spawnToken(ps.playerId, MINER, row, col, opts);
      if (u?.alive) miners.add(u);
    }
  };
  battle.on('battleStart', () => {
    send(5);
    // [ASSUMED] Stagger the three reinforcements per lost LP by a quarter combat second per
    // squad. Pending reinforcements have no holdsBattle flag and never postpone a victory.
    if (left) battle.every(0.25, (_, timer) => { send(3); if (!left) timer.cancel(); });
  });
  battle.on('elementHit', ({ target, dmg }) => { if (miners.has(target)) dmg.cancel = true; }, { priority: 1000 });
  battle.on('statusApplied', ({ target, status, source }) => {
    if (status === 'fear' && miners.has(target)) fear(battle, target, source);
  });
  battle.on('death', ({ unit }) => miners.delete(unit));
  battle.on('tick', ({ dt }) => { for (const u of miners) advance(battle, u, dt); });
}
