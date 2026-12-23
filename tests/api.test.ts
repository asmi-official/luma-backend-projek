// Menjalankan hasil build (dist/) dengan Postgres kosong. DB_* diisi lewat env, dan DB_NAME wajib berakhiran _test:
//   npm run build && npm run test:db && npm run migrate:prod && npm run test:api
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { assertTestDatabase } from './test-database';

const PORT = 4999;
const URL = `http://127.0.0.1:${PORT}`;

let server: ChildProcess | undefined;
let output = '';

const post = (route: string, body: unknown): Promise<Response> =>
  fetch(`${URL}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const register = async (name: string) => {
  const unique = `${name}_${Date.now()}`;
  const account = {
    full_name: name,
    email: `${unique}@example.com`,
    phone: `08${Math.floor(Math.random() * 1e10)}`,
    username: unique,
    password: 'Rahasia123!',
    role: 'Owner',
    company_name: `Toko ${name}`,
    agree: true,
  };
  const res = await post('/api/users/register', account);
  const body = (await res.json()) as { data: { access_token: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  return { account, token: body.data.access_token };
};

before(async () => {
  assertTestDatabase();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'dist', 'index.js')], {
    env: { ...process.env, NODE_ENV: 'production', DB_SYNC_ALTER: 'false', PORT: String(PORT) },
  });
  server = child;
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));

  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) break;
    if (await fetch(URL).then((res) => res.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Server tidak siap:\n${output}`);
});

after(() => {
  server?.kill();
});

describe('API', () => {
  it('register, login, dan profil', async () => {
    const { account } = await register('Budi');

    const login = await post('/api/users/login', { email: account.email, password: account.password });
    assert.equal(login.status, 200);
    const { data } = (await login.json()) as { data: { access_token: string } };

    const profile = await fetch(`${URL}/api/users/profile`, {
      headers: { Authorization: `Bearer ${data.access_token}` },
    });
    assert.equal(profile.status, 200);
    const text = await profile.text();
    assert.ok(text.includes(account.email));
    assert.ok(!text.includes('$2b$'), 'hash password tidak boleh ikut terkirim');
  });

  it('password salah ditolak', async () => {
    const { account } = await register('Sari');
    const res = await post('/api/users/login', { email: account.email, password: 'salah' });
    assert.equal(res.status, 401);
  });

  it('data usaha butuh login', async () => {
    for (const route of ['/api/products', '/api/purchases', '/api/inventories', '/api/karyawan', '/api/cabangs']) {
      const res = await fetch(`${URL}${route}`);
      assert.equal(res.status, 401, route);
    }
  });

  it('list utama bisa dibuka usaha baru', async () => {
    const { token } = await register('Dewi');
    for (const route of [
      '/api/products',
      '/api/purchases',
      '/api/inventories',
      '/api/karyawan',
      '/api/cabangs',
      '/api/promos',
      '/api/feedbacks',
      '/api/marketing-contents',
      '/api/marketing-schedules',
    ]) {
      const res = await fetch(`${URL}${route}`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 200, `${route}: ${await res.text()}`);
    }
  });
});
