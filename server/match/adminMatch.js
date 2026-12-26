// The lobby authorizes and serializes these HTTP calls. This module runs on the actual Match,
// whether in the lobby process or in a version/plugin host. Nothing here is a player intent.
import { NAME_MAX_LEN, PHASE } from '../../shared/constants.js';
import { editInventory, inspectInventory } from './adminInventory.js';
import { canRestart, restartCombat } from './adminRestart.js';
import { editWave, inspectWave } from './adminWave.js';
import { editBounties, inspectBounties } from './adminBounty.js';
import { canEditFollowers, editFollowers, inspectFollowers } from './adminFollowers.js';
import { canEditShop, editShop, inspectShop } from './adminShop.js';

const sections = ['wave', 'bounty', 'followers', 'shop'];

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
    // Future plans leave the current field and every pending player choice alone.
    const result = mode === 'wave' ? editWave(m, ps, op)
      : mode === 'bounty' ? editBounties(m, op)
      : mode === 'followers' ? editFollowers(ps, op)
      : mode === 'shop' ? editShop(ps, op) : editInventory(ps, op, true);
    if (!result.ok) return result;
    revisions.set(m, revision + 1);
    // The test input journal does not contain privileged HTTP commands.
    if (m.test) m.testReplayable = false;
    if (mode === 'bounty') {
      // A pending player click may arrive before the next throttled public frame.
      if (op.round === m.round && m.phase === PHASE.SP_DRAFT) m.flush(true);
      return result;
    }
    if (mode === 'restart') restartCombat(m, ps);
    return result;
  } catch (e) {
    // A hook or restart may have failed after mutating the inventory. Fence stale retries.
    revisions.set(m, revision + 1);
    m.reportError('admin edit', e);
    return { error: 'EDIT_FAILED' };
  } finally {
    if (!sections.includes(mode)) {
      try { m.flush(); } catch (e) { m.reportError('admin flush', e); }
    }
  }
}

export function handleAdminMatch(m, playerId, request) {
  if (m.disposed || m.ended) return { error: 'STALE_MATCH' };
  const ps = m.players.get(playerId);
  if (!ps || ps.isBot || ps.left) return { error: 'NOT_FOUND' };
  if (!request || typeof request.actor !== 'string' || !request.actor.trim() || request.actor.length > NAME_MAX_LEN
      || (request.section !== undefined && !sections.includes(request.section))
      || Object.keys(request).some(k => !['actor', 'op', 'phase', 'round', 'revision', 'section'].includes(k))) return { error: 'INVALID_EDIT' };
  const { actor, op } = request;
  const wave = request.section === 'wave';
  const bounty = request.section === 'bounty';
  if (op !== undefined) {
    if (request.section !== (sections.includes(op?.kind) ? op.kind : undefined)) return { error: 'INVALID_EDIT' };
    // The next round stays the same across phase changes. A live draft must still be open.
    if ((!request.section && request.phase !== m.phase) || request.round !== m.round) return { error: 'STALE_MATCH' };
    if (bounty && op.round === m.round && request.phase !== m.phase) return { error: 'STALE_PIECE' };
    const revision = revisions.get(m) ?? 0;
    if (request.revision !== revision) return { error: 'STALE_PIECE' };
    if (wave && (m.emergencyFrozen || !ps.alive)) return { error: 'WRONG_PHASE' };
    const mode = request.section ?? editMode(m, ps);
    if (mode === 'read') return { error: 'WRONG_PHASE' };
    const result = apply(m, ps, op, mode, revision);
    // A whole batch or the full shop catalogue can exceed the host's log frame limit.
    const summary = wave ? { kind: 'wave', action: op.action, scope: op.scope, round: m.round + 1,
      groups: op.rows?.length, scale: op.scale, hp: op.hp }
      : mode === 'shop' && result.ok && op.range ? { kind: 'shop', level: op.level, refreshSeq: op.refreshSeq,
        range: { chess: op.range.chess.length, items: op.range.items.length } } : op;
    m.log.info?.(`[admin-edit ${m.roomCode}] ${JSON.stringify({
      actor, playerId, matchNo: m.opts.matchNo, phase: m.phase, round: request.round,
      mode, revision, op: result.ok ? summary : undefined, status: result.ok ? 'applied' : result.error,
    })}`);
    if (!result.ok) return result;
  }
  if (request.section === 'shop') return {
    ok: true, phase: m.phase, round: m.round, revision: revisions.get(m) ?? 0, shop: inspectShop(ps),
  };
  if (request.section === 'followers') return {
    ok: true, phase: m.phase, round: m.round, revision: revisions.get(m) ?? 0, followers: inspectFollowers(ps),
  };
  if (bounty) return {
    ok: true, phase: m.phase, round: m.round, revision: revisions.get(m) ?? 0, bounties: inspectBounties(m),
  };
  if (wave) return {
    ok: true, phase: m.phase, round: m.round, revision: revisions.get(m) ?? 0,
    wave: ps.alive && !m.emergencyFrozen ? inspectWave(m, ps) : null,
  };
  return {
    ok: true, phase: m.phase, round: m.round, mode: editMode(m, ps),
    revision: revisions.get(m) ?? 0, canEditFollowers: canEditFollowers(ps), canEditShop: canEditShop(ps), ...inspectInventory(ps),
  };
}
