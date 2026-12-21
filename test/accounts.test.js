import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccounts } from '../server/accounts.js';

const credentials = { name: 'Aki', email: 'Aki+game@Example.com', password: '  not trimmed  ' };

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sp-accounts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'private', 'accounts.json');
  return { file, store: createAccounts({ file }) };
}

test('name and email logins use one private persistent record, only configured IDs are admins', async (t) => {
  const { store, file } = fixture(t);
  const user = await store.register({ ...credentials, id: 'custom', admin: true });
  assert.notEqual(user.id, 'custom');
  assert.deepEqual(user, { id: user.id, name: 'Aki', email: 'aki+game@example.com', admin: false, banned: false });
  assert.deepEqual(store.get(user.id), user);
  assert.equal(store.get('missing'), null);
  const raw = readFileSync(file, 'utf8');
  assert.equal(raw.includes(credentials.password), false);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);

  const loaded = createAccounts({ file, adminIds: [user.id] });
  for (const identifier of ['  AKI ', credentials.email]) {
    assert.deepEqual(await loaded.login({ identifier, password: credentials.password }), { ...user, admin: true });
  }
  assert.throws(() => loaded.setBanned(user.id, true), { code: 'FORBIDDEN' });
  assert.deepEqual(loaded.list(), [{ ...user, admin: true }]);
  assert.equal(createAccounts({ file }).get(user.id).admin, false);
});

test('invalid fields never create an account or silently truncate its identifier', async (t) => {
  const { store } = fixture(t);
  for (const name of ['', '   ', 'A@k', 'zero\u200bwidth', 'x'.repeat(13), '🍎'.repeat(7), 123]) {
    await assert.rejects(store.register({ ...credentials, name }), { code: 'INVALID_NAME' });
  }
  for (const email of [null, 'aki', 'aki@', 'aki@example', 'a@a@a.org', '.a@b.c', 'a@-b.c', 'a@b..c', 'a b@c.d']) {
    await assert.rejects(store.register({ ...credentials, email }), { code: 'INVALID_EMAIL' });
  }
  for (const password of [undefined, 12345678, '1234567', 'a'.repeat(129), '1234567\ud800']) {
    await assert.rejects(store.register({ ...credentials, password }), { code: 'INVALID_PASSWORD' });
  }
  assert.deepEqual(store.list(), []);
});

test('overlapping signups enforce unique canonical names and emails and bounded hashing', async (t) => {
  const { store, file } = fixture(t);
  const first = store.register({ ...credentials, name: 'Áki' });
  const second = store.register({ ...credentials, name: 'a\u0301ki', email: 'other@example.org' });
  await assert.rejects(store.login({ identifier: 'Aki', password: credentials.password }), { code: 'BUSY' });
  const results = await Promise.allSettled([first, second]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'DUPLICATE');
  const [existing] = store.list();
  await assert.rejects(store.register({ ...credentials, email: existing.email.toUpperCase() }), { code: 'DUPLICATE' });
  await store.register({ ...credentials, name: 'Other', email: 'new@example.com' });
  const { users } = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(users.length, 2);
  assert.notEqual(users[0].salt, users[1].salt);
  assert.notEqual(users[0].hash, users[1].hash);
});

test('ban takes effect during login and survives restart, bad passwords conceal the ban', async (t) => {
  const { store, file } = fixture(t);
  const user = await store.register(credentials);
  const login = { identifier: user.name, password: credentials.password };
  const pending = store.login(login);
  store.setBanned(user.id, true);
  await assert.rejects(pending, { code: 'BANNED' });
  const loaded = createAccounts({ file });
  assert.equal(loaded.get(user.id).banned, true);
  await assert.rejects(loaded.login({ ...login, password: login.password.trim() }), { code: 'INVALID_LOGIN' });
  await assert.rejects(loaded.login({ ...login, identifier: 'unknown' }), { code: 'INVALID_LOGIN' });
  loaded.setBanned(user.id, false);
  assert.deepEqual(await loaded.login(login), user);
  assert.throws(() => loaded.setBanned('missing', true), { code: 'NOT_FOUND' });
});

test('storage failures do not publish a new record or silently reset an unreadable file', async (t) => {
  const { store, file } = fixture(t);
  mkdirSync(file, { recursive: true });
  await assert.rejects(store.register(credentials));
  assert.deepEqual(store.list(), []);
  rmSync(file, { recursive: true });
  writeFileSync(file, '{"version":1,"users":[{}]}');
  assert.throws(() => createAccounts({ file }), /Invalid account record/);
});

test('an admin alias is persistent and unique but never a login identifier or a source of authority', async (t) => {
  const { store, file } = fixture(t);
  const a = await store.register({ ...credentials, alias: 'Injected' });
  const b = await store.register({ ...credentials, name: 'Lee', email: 'lee@example.org' });
  const adminIds = [a.id, b.id];
  const admin = createAccounts({ file, adminIds });
  assert.equal(admin.aliasFor(a.id), undefined);
  assert.throws(() => store.setAlias(a.id, 'New'), { code: 'FORBIDDEN' });
  for (const alias of [null, 1, '  ', 'bad@name', 'x'.repeat(13), 'a\u200bb']) {
    assert.throws(() => admin.setAlias(a.id, alias), { code: 'INVALID_ALIAS' });
  }
  assert.throws(() => admin.setAlias(a.id, 'lEe'), { code: 'ALIAS_TAKEN' });
  admin.setAlias(a.id, '  Cafe\u0301  猫 ');
  const loaded = createAccounts({ file, adminIds });
  assert.equal(loaded.aliasFor(a.id), 'Café 猫');
  assert.equal(createAccounts({ file }).aliasFor(a.id), undefined);
  assert.throws(() => loaded.setAlias(b.id, 'café 猫'), { code: 'ALIAS_TAKEN' });
  await assert.rejects(loaded.register({ ...credentials, name: 'CAFÉ 猫', email: 'cat@example.org' }), { code: 'DUPLICATE' });
  await assert.rejects(loaded.login({ identifier: 'Café 猫', password: credentials.password }), { code: 'INVALID_LOGIN' });
  assert.equal((await loaded.login({ identifier: a.email, password: credentials.password })).id, a.id);
  loaded.setAlias(a.id, '');
  loaded.setAlias(b.id, 'Café 猫');
  assert.equal(createAccounts({ file, adminIds }).aliasFor(a.id), undefined);

  // A failed atomic replace must neither release the current name nor reserve the proposed one.
  rmSync(file);
  mkdirSync(file);
  assert.throws(() => loaded.setAlias(b.id, 'New'));
  assert.equal(loaded.aliasFor(b.id), 'Café 猫');
  rmSync(file, { recursive: true });
  loaded.setAlias(a.id, 'New');
  assert.throws(() => loaded.setAlias(a.id, 'Café 猫'), { code: 'ALIAS_TAKEN' });
});
