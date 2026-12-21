// One server process owns one private account file. Format v1 fixes the scrypt parameters below.
// Roles come only from the operator's account IDs, never from a self-declared name or unverified email.
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { NAME_MAX_LEN } from '../shared/constants.js';
import { sanitizeName } from './net.js';

const derive = promisify(scrypt);
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const DUMMY = { salt: randomBytes(16).toString('hex'), hash: randomBytes(32).toString('hex') };

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function callsign(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  // The wire format caps UTF-16 length. Never silently truncate a registration or a login.
  if (name.length > NAME_MAX_LEN || name.includes('@') || sanitizeName(name) !== name) return null;
  return name;
}

function mailbox(raw) {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (email.length > 254) return null;
  const parts = email.split('@');
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (local.length > 64 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)
      || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))) return null;
  return email;
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 128 && value.isWellFormed();
}

function readUsers(file) {
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  if (data?.version !== 1 || !Array.isArray(data.users)) throw new Error('Invalid account file');
  return data.users;
}

function saveUsers(file, users) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(tmp, JSON.stringify({ version: 1, users }), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export function createAccounts({ file, adminIds = [] }) {
  const admins = new Set(adminIds);
  const users = new Map();
  const identifiers = new Map();
  // Reserve display names separately. Only the callsign and email can identify a login.
  const aliases = new Set();
  let active = 0;

  function index(user) {
    users.set(user.id, user);
    identifiers.set(user.name.toLowerCase(), user.id);
    identifiers.set(user.email, user.id);
  }

  function replace(updated) {
    saveUsers(file, Array.from(users.values(), (u) => u.id === updated.id ? updated : u));
    users.set(updated.id, updated);
  }

  for (const u of readUsers(file)) {
    if (!u || typeof u.id !== 'string' || !u.id || users.has(u.id) || typeof u.banned !== 'boolean'
        || !u.name || callsign(u.name) !== u.name || !u.email || mailbox(u.email) !== u.email
        || identifiers.has(u.name.toLowerCase()) || identifiers.has(u.email)
        || typeof u.salt !== 'string' || !/^[a-f0-9]{32}$/.test(u.salt)
        || typeof u.hash !== 'string' || !/^[a-f0-9]{64}$/.test(u.hash)) {
      throw new Error('Invalid account record');
    }
    index(u);
  }
  for (const { alias } of users.values()) {
    if (alias === undefined) continue;
    if (!alias || callsign(alias) !== alias || identifiers.has(alias.toLowerCase()) || aliases.has(alias.toLowerCase())) {
      throw new Error('Invalid account alias');
    }
    aliases.add(alias.toLowerCase());
  }

  function profile(user) {
    if (!user) return null;
    const { id, name, email, banned } = user;
    return { id, name, email, admin: admins.has(id), banned };
  }

  async function hashPassword(password, salt) {
    // Bound both memory and libuv work even when requests come from many different networks.
    if (active >= 2) fail('BUSY');
    active++;
    try { return await derive(password, Buffer.from(salt, 'hex'), 32, SCRYPT); }
    finally { active--; }
  }

  return {
    get: (id) => profile(users.get(id)),
    list: () => Array.from(users.values(), profile),
    aliasFor: (id) => admins.has(id) ? users.get(id)?.alias : undefined,

    setAlias(id, raw) {
      const current = users.get(id);
      if (!current || !admins.has(id)) fail('FORBIDDEN');
      const alias = raw === '' ? undefined : callsign(raw);
      if (alias === null) fail('INVALID_ALIAS');
      if (current.alias === alias) return;
      const previous = current.alias?.toLowerCase();
      const key = alias?.toLowerCase();
      if (key && (identifiers.has(key) || (key !== previous && aliases.has(key)))) fail('ALIAS_TAKEN');
      const updated = { ...current };
      if (alias) updated.alias = alias;
      else delete updated.alias;
      replace(updated);
      if (previous) aliases.delete(previous);
      if (key) aliases.add(key);
    },

    async register(input) {
      const name = callsign(input?.name);
      const email = mailbox(input?.email);
      if (!name) fail('INVALID_NAME');
      if (!email) fail('INVALID_EMAIL');
      if (!validPassword(input.password)) fail('INVALID_PASSWORD');
      const salt = randomBytes(16).toString('hex');
      const hash = (await hashPassword(input.password, salt)).toString('hex');
      // Check uniqueness after the last await. Only publish the update once the rename succeeds.
      if (identifiers.has(name.toLowerCase()) || identifiers.has(email) || aliases.has(name.toLowerCase())) fail('DUPLICATE');
      const user = { id: randomUUID(), name, email, salt, hash, banned: false };
      saveUsers(file, [...users.values(), user]);
      index(user);
      return profile(user);
    },

    async login(input) {
      if (!validPassword(input?.password)) fail('INVALID_LOGIN');
      const key = mailbox(input.identifier) || callsign(input.identifier)?.toLowerCase();
      const id = identifiers.get(key);
      const record = users.get(id) || DUMMY;
      const hash = await hashPassword(input.password, record.salt);
      const user = users.get(id); // a ban may have landed while scrypt ran
      if (!timingSafeEqual(hash, Buffer.from(record.hash, 'hex')) || !user) fail('INVALID_LOGIN');
      if (user.banned) fail('BANNED');
      return profile(user);
    },

    setBanned(id, banned) {
      const current = users.get(id);
      if (!current) fail('NOT_FOUND');
      if (admins.has(id) || typeof banned !== 'boolean') fail('FORBIDDEN');
      if (current.banned === banned) return profile(current);
      const updated = { ...current, banned };
      replace(updated);
      return profile(updated);
    },
  };
}
