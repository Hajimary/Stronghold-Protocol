// HTTP login and admin API. Login sessions live only in this process, separate from game seat tokens.
import { randomBytes } from 'node:crypto';
import { clientAddress } from '../net.js';
import { listRooms, kickPlayer, disbandRoom, manageMatch, observeMatch } from '../adminRooms.js';
import { sendJson } from './common.js';

const PREFIX = '/api/account/';
const TTL = 7 * 24 * 60 * 60 * 1000;
const STATUS = {
  INVALID_NAME: 400, INVALID_EMAIL: 400, INVALID_PASSWORD: 400, INVALID_LOGIN: 401,
  INVALID_ALIAS: 400, ALIAS_TAKEN: 409,
  DUPLICATE: 409, BANNED: 403, FORBIDDEN: 403, UNAUTHORIZED: 401, NOT_FOUND: 404,
  BUSY: 429, BAD_REQUEST: 400, TOO_LARGE: 413, METHOD: 405,
  WRONG_PHASE: 409, STALE_MATCH: 409, STALE_CONFIG: 409, STALE_PIECE: 409,
  BAD_TARGET: 400, INVALID_EDIT: 400, EDIT_FAILED: 409,
};
function fail(code) { throw Object.assign(new Error(code), { code }); }

// A reverse proxy must preserve the original Host. Browser writes and cookie-authenticated
// upgrades both require an Origin. Cross-origin forms cannot submit our JSON requests.
export function sameOrigin(req) {
  const origin = req.headers.origin;
  return typeof origin === 'string' && /^https?:\/\/[^/]+$/.test(origin)
    && origin.split('://')[1] === req.headers.host && (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin');
}

async function readBody(req, maxBytes) {
  if (!sameOrigin(req)) fail('FORBIDDEN');
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) fail('BAD_REQUEST');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) fail('TOO_LARGE');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail('BAD_REQUEST'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('BAD_REQUEST');
  return body;
}

function cookie(req, res, token) {
  const secure = req.socket.encrypted || req.headers.origin?.startsWith('https://');
  res.setHeader('Set-Cookie', 'sp_session=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age='
    + (token ? TTL / 1000 : 0) + (secure ? '; Secure' : ''));
}

export function createAccountApi({ accounts, network, lobby, crisisBalance = null, now = Date.now }) {
  const sessions = new Map();
  const attempts = new Map();
  function revoke(match) {
    for (const [token, session] of sessions) {
      if (!match(session)) continue;
      session.revoked = true;
      sessions.delete(token);
    }
    for (const conn of network.conns.values()) {
      if (conn.login?.revoked && !conn.closing) conn.close(4003, 'login expired');
    }
  }
  function sweep() {
    const time = now();
    revoke((s) => s.expires <= time);
    for (const [key, entry] of attempts) if (entry.until <= time) attempts.delete(key);
  }
  function sessionFor(req) {
    const token = /(?:^|;\s*)sp_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    const session = sessions.get(token);
    return session && session.expires > now() ? session : null;
  }
  // All devices read the latest preference. A socket's login name never changes.
  function sessionInfo(user) {
    const alias = user && accounts.aliasFor(user.id);
    return { user: alias ? { ...user, alias } : user ?? null };
  }
  function limit(req) {
    const { key, ip } = clientAddress(req, network.opts.trustProxy);
    const addr = key || ip;
    let counter = attempts.get(addr);
    if (!counter || counter.until <= now()) {
      if (attempts.size >= 10000) fail('BUSY');
      attempts.set(addr, counter = { until: now() + 60000, count: 0 });
    }
    if (++counter.count > 20 || sessions.size >= 20000) fail('BUSY');
  }
  async function dispatch(req, res, action) {
    const read = ['session', 'admin/users', 'admin/rooms', 'admin/crisis'].includes(action);
    if (req.method !== (read ? 'GET' : 'POST')) fail('METHOD');
    // A wave edit can carry several spawn rows. Only an authenticated administrator
    // gets the larger budget. Re-read the session below after the body has arrived.
    const bytes = sessionFor(req)?.user.admin
      ? (action === 'admin/crisis/save' ? 262144 : action === 'admin/match' ? 32768 : 4096) : 4096;
    const body = read ? null : await readBody(req, bytes);
    const current = sessionFor(req);
    if (action === 'session') return sessionInfo(current?.user);
    if (action === 'logout') {
      if (current) revoke((s) => s === current);
      cookie(req, res, '');
      return { ok: true };
    }
    if (action === 'login' || action === 'register') {
      limit(req);
      const { id, name, admin } = await accounts[action](body);
      const user = { id, name, admin };
      if (current) revoke((s) => s === current);
      const token = randomBytes(32).toString('hex');
      sessions.set(token, { user, expires: now() + TTL, revoked: false });
      cookie(req, res, token);
      return sessionInfo(user);
    }
    if (!current) fail('UNAUTHORIZED');
    if (!current.user.admin) fail('FORBIDDEN');
    if (action === 'admin/crisis' || action === 'admin/crisis/save') {
      if (!crisisBalance) fail('NOT_FOUND');
      return read ? crisisBalance.view() : crisisBalance.save(body);
    }
    if (action === 'admin/alias') {
      if (Object.keys(body).length !== 1 || !Object.hasOwn(body, 'alias')) fail('BAD_REQUEST');
      accounts.setAlias(current.user.id, body.alias);
      return sessionInfo(current.user);
    }
    if (action === 'admin/users') {
      const online = new Set();
      for (const c of network.conns.values()) if (c.session && !c.closing) online.add(c.session.accountId);
      return { users: accounts.list().map((u) => ({ ...u, online: online.has(u.id) })) };
    }
    if (action === 'admin/rooms') return { rooms: listRooms(lobby) };
    if (action === 'admin/match' || action === 'admin/observe') {
      // Do not queue an unbounded number of slow IPC calls behind one room.
      const time = now();
      const gate = current.matchGate ??= { until: time + 1000, count: 0, inflight: 0 };
      if (time >= gate.until) { gate.until = time + 1000; gate.count = 0; }
      if (gate.inflight >= 2 || ++gate.count > 10) fail('BUSY');
      gate.inflight++;
      try {
        const authorize = () => !current.revoked && current.expires > now() && current.user.admin && current.user.name;
        const answer = action === 'admin/match' ? await manageMatch(lobby, body, authorize)
          : await observeMatch(lobby, body, (session, socket) => {
            const conn = network.conns.get(socket);
            // A public player id, or another login of the same account, cannot attach a listener.
            return conn && !conn.closing && conn.login === current && conn.session === session
              && session.accountId === current.user.id && authorize();
          });
        if (!answer.ok) fail(Object.hasOwn(STATUS, answer.error) ? answer.error : 'EDIT_FAILED');
        return answer;
      } finally {
        gate.inflight--;
      }
    }
    if (action === 'admin/kick' || action === 'admin/disband') {
      const ok = action === 'admin/kick' ? await kickPlayer(lobby, body.code, body.playerId)
        : await disbandRoom(lobby, body.code, body.roomId);
      if (!ok) fail('NOT_FOUND');
    } else if (['admin/ban', 'admin/unban', 'admin/disconnect'].includes(action)) {
      const target = accounts.get(body.id);
      if (!target) fail('NOT_FOUND');
      if (target.admin) fail('FORBIDDEN');
      if (action !== 'admin/disconnect') accounts.setBanned(target.id, action === 'admin/ban');
      if (action !== 'admin/unban') revoke((s) => s.user.id === target.id);
    } else fail('NOT_FOUND');
    return { ok: true };
  }

  return {
    sweep,
    sessionFor,
    aliasFor: accounts.aliasFor,
    crisisSnapshot: crisisBalance?.snapshot,
    async handle(req, res, path) {
      try {
        const answer = await dispatch(req, res, path.slice(PREFIX.length));
        sendJson(req, res, 200, answer);
      } catch (e) {
        if (!Object.hasOwn(STATUS, e.code)) throw e;
        sendJson(req, res, STATUS[e.code], { error: e.code });
      }
    },
  };
}
