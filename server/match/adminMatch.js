// The lobby authorizes and serializes these HTTP calls. This module runs on the actual Match,
// whether in the lobby process or in a version/plugin host. Nothing here is a player intent.
import { NAME_MAX_LEN, PHASE } from '../../shared/constants.js';
import { msg } from '../../shared/i18n.js';
import { editInventory, inspectInventory } from './adminInventory.js';
import { canRestart, restartCombat } from './adminRestart.js';

// A restart changes the fight for the whole room without changing its round or phase.
// Invalidate old editors for all seats together. A new Match always starts at revision zero.
const revisions = new WeakMap();

function editMode(m, ps) {
  if (!ps.alive || ps.autoplay || m.emergencyFrozen || m.disposed || m.ended) return 'read';
  if (m.phase === PHASE.PREP) return !ps.ready && !m.fields.some(f => f?.live) ? 'now' : 'read';
  return canRestart(m, ps) ? 'restart' : 'read';
}

function apply(m, ps, op, mode, revision) {
  try {
    // editInventory validates the entire operation, including the current piece UID and form.
    const result = editInventory(ps, op, true);
    if (!result.ok) return result;
    revisions.set(m, revision + 1);
    // The test input journal does not contain privileged HTTP commands.
    if (m.test) m.testReplayable = false;
    if (mode === 'restart') restartCombat(m, ps);
    m.toast(ps, 'info', msg('管理员已调整你的本局配置'));
    return result;
  } catch (e) {
    // A hook or restart may have failed after mutating the inventory. Fence stale retries.
    revisions.set(m, revision + 1);
    m.reportError('admin edit', e);
    return { error: 'EDIT_FAILED' };
  } finally {
    try { m.flush(); } catch (e) { m.reportError('admin flush', e); }
  }
}

export function handleAdminMatch(m, playerId, request) {
  if (m.disposed || m.ended) return { error: 'STALE_MATCH' };
  const ps = m.players.get(playerId);
  if (!ps || ps.isBot || ps.left) return { error: 'NOT_FOUND' };
  if (!request || typeof request.actor !== 'string' || !request.actor.trim() || request.actor.length > NAME_MAX_LEN
      || Object.keys(request).some(k => !['actor', 'op', 'phase', 'round', 'revision'].includes(k))) return { error: 'INVALID_EDIT' };
  const { actor, op } = request;
  if (op !== undefined) {
    if (request.phase !== m.phase || request.round !== m.round) return { error: 'STALE_MATCH' };
    const revision = revisions.get(m) ?? 0;
    if (request.revision !== revision) return { error: 'STALE_PIECE' };
    const mode = editMode(m, ps);
    if (mode === 'read') return { error: 'WRONG_PHASE' };
    const result = apply(m, ps, op, mode, revision);
    m.log.info?.(`[admin-edit ${m.roomCode}] ${JSON.stringify({
      actor, playerId, matchNo: m.opts.matchNo, phase: request.phase, round: request.round,
      mode, revision, op: result.ok ? op : undefined, status: result.ok ? 'applied' : result.error,
    })}`);
    if (!result.ok) return result;
  }
  return {
    ok: true, phase: m.phase, round: m.round, mode: editMode(m, ps),
    revision: revisions.get(m) ?? 0, ...inspectInventory(ps),
  };
}
