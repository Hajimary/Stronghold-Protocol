// An edit replaces a running simulation. Never rewind an already settled fight or
// run the prep-end hooks (sales, rewards, etc.) again. Only the admin HTTP path
// reaches this module. Normal fields are independent. Shared fights restart as one.
import { PHASE } from '../../shared/constants.js';

export function canRestart(m, ps) {
  if (m.disposed || m.ended || !m.fields.some(f => f.live && !f.done)) return false;
  if (m.phase === PHASE.COMBAT) return m.fields.some(f =>
    f.kind === 'normal' && f.live && !f.done && f.players.includes(ps.playerId));
  if (m.phase === PHASE.UNITE) {
    const helpers = m.unitePlan?.helpers;
    return !!helpers?.length && helpers.every(p => p.alive && !p.left);
  }
  const hidden = m.phase === PHASE.HIDDEN_CORE;
  if (!hidden && m.phase !== PHASE.FINAL_ASSAULT) return false;
  const start = m._bossOpening;
  return !m._finalEnding && m.teamLp > 0 && m.bossPool?.hp > 0 && start?.round === m.round
    && start.hidden === hidden && start.players.every(({ ps: player }) => player.alive && !player.left);
}

function retire(m, field) {
  if (!field.cc) return;
  field.live = false;
  field.done = true;
  m._clearFieldTimers(field);
  // Even a player now viewing another field may still run this one in the
  // background. Tell every replica to discard retained reports and timers.
  m.broadcast({ t: 'b.end', fieldId: field.fieldId, battleId: field.battleId, reason: 'restart' });
}

function replayNormal(m, ps) {
  const index = m.fields.findIndex(f => f.players.includes(ps.playerId));
  const old = m.fields[index];
  const { fieldId, kind, players } = old;
  // Re-evaluate the loadout and onBattleStart input modifiers against a
  // detached board. Preview dispatch cannot spend or award live resources.
  const opts = m._normalOpts(ps, { preview: true });
  const fresh = old.cc ? m._ccField({ fieldId, kind, players, opts })
    : { fieldId, kind, players, battle: m.newBattle(opts), live: true, battleId: m._adminRestarting };
  retire(m, old);
  m.fields[index] = fresh;
  m.deadline = m.sched.instant ? 0 : m.sched.now() + Math.round(1000 * opts.timeLimit / m.gameSpeed);
  if (old.cc) {
    const authority = m._authorityFor(fresh);
    if (authority) m._assignClient(fresh, authority);
    else m._runOnServer(fresh, 'no-human');
    m._sendStart(ps.playerId, fresh);
    for (const pid of m.watchersOf(fieldId)) {
      if (pid !== ps.playerId) m._sendStart(pid, fresh, { watch: true });
    }
    // The player's authoritative battle can be running behind a watched ally.
    const watching = m.watchers.get(ps.playerId);
    if (watching && watching !== fieldId) m._resendBattle(ps);
  } else {
    // FieldRunner owns one clock for the whole array. Keep the other Battle
    // objects (including finished results) and give the new battle a full clock.
    m.runner.stop();
    for (const pid of m.watchersOf(fieldId)) m._sendField(pid, fieldId);
    m._runNormalFields();
  }
  m.markPublic();
}

export function restartCombat(m, ps) {
  const paused = m.paused;
  const phase = m.phase;
  m._adminRestarting = 'edit-' + m.battlePrefix + '-' + (++m._battleSeq);
  try {
    if (phase === PHASE.COMBAT) {
      if (paused) m._clearPause();
      replayNormal(m, ps);
    } else {
      const previous = new Map(m.watchers);
      m.runner?.stop();
      m.runner = null;
      for (const field of m.fields) retire(m, field);
      m._stopClientCombat();
      if (phase === PHASE.UNITE) m.startUnite(m.unitePlan, { restart: true });
      else m.startFinalAssault(phase === PHASE.HIDDEN_CORE, { restart: true });
      for (const [pid, fieldId] of previous) {
        if (m.watchers.get(pid) === fieldId || !m.fields.some(f => f.fieldId === fieldId)) continue;
        const viewer = m.players.get(pid) || m.spectators.get(pid);
        if (!viewer || viewer.left || !viewer.connected) continue;
        m.watchers.set(pid, fieldId);
        if (m.clientCombat) m._resendBattle(viewer);
        else m._sendField(pid, fieldId);
      }
    }
    if (paused) m.setPause(ps, true);
  } finally {
    delete m._adminRestarting;
  }
}
