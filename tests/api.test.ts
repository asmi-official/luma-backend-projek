// Menjalankan hasil build (dist/) dengan Postgres kosong. DB_* diisi lewat env, dan DB_NAME wajib berakhiran _test:
//   npm run build && npm run test:db && npm run migrate:prod && npm run test:api
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Sequelize } from 'sequelize';
import sharp from 'sharp';
import { assertTestDatabase } from './test-database';
import { decrypt, encrypt } from '../src/utils/encryption';
import { wibDate } from '../src/utils/time';

const PORT = 4999;
const URL = `http://127.0.0.1:${PORT}`;

let server: ChildProcess | undefined;
let output = '';

// pengganti Middleware AI: akun otomatis, lalu chat yang isinya dicatat supaya bisa diperiksa
const AI_PORT = 4998;
let lastChat: any;
const chats: any[] = [];
let aiAnswer = 'Jawaban AI';
/** Diisi = chat ditolak dengan error ini */
let aiFailure: { status: number; message: string } | null = null;
/** Akun AI milik usaha di middleware, dipakai bila Luma meminta X-AI-Source */
let hasAIAccount = false;
const aiAccounts: any[] = [];
const aiAccountCalls: any[] = [];
const isChatAI = (chat: any) => /^Kamu Chat AI/.test(chat.messages[0].content);
const isSummary = (chat: any) => /^Tulis ringkasan obrolan/.test(chat.messages[0].content);
// Program Pemasaran: rancangan gambar & pemeriksaannya dijawab JSON, dan satu rancangan bisa dibuat gagal sekali
const imageRequests: any[] = [];
// konten dari tes lain bisa ikut dibuat di antrean yang sama: tes slide dikenali dari warna brand-nya
const SLIDE_COLOR = '#4e5bd7';
const isSlideTest = ({ prompt }: any) => String(prompt).startsWith('Rancangan ') && String(prompt).includes(SLIDE_COLOR);
let failImagePrompt: string | null = null;
const marketingAnswer = (chat: any): string | null => {
  const system = String(chat.messages[0].content);
  if (/^You are an art director/.test(system)) {
    const count = Number(/CAROUSEL of exactly (\d+)/.exec(system)?.[1] ?? 0);
    return JSON.stringify({ image_prompt: 'Satu gambar', image_prompts: Array.from({ length: count }, (_, index) => `Rancangan ${index + 1}`) });
  }
  if (/^Kamu analis media sosial/.test(system)) return '- Edukasi paling ramai, interaksi 9';
  return /^You check an AI-generated/.test(system) ? '{"problems": []}' : null;
};
const paint = (width: number, height: number, background = '#4e5bd6') =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
const fakeMiddleware = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
  if (req.url === '/v1/chat/completions') {
    body.source = req.headers['x-ai-source'];
    chats.push(body);
    // worker pemasaran juga memakai AI di belakang layar, kapan saja
    if (isChatAI(body)) lastChat = body;
  }
  const isChat = req.url === '/v1/chat/completions';
  if (isChat && aiFailure) {
    return void res.writeHead(aiFailure.status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: aiFailure.message } }));
  }
  const byAccount = isChat && body.source && hasAIAccount;
  if (byAccount) res.setHeader('X-AI-Source', 'account');
  if (isChat && body.source === 'account-only' && !byAccount) {
    const error = { message: 'belum ada akun AI yang terhubung', type: 'no_ai_account' };
    return void res.writeHead(402, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }));
  }
  if (req.url?.startsWith('/api/ai/accounts') && req.method !== 'GET') {
    aiAccountCalls.push({ method: req.method, url: req.url, body });
    if (body.api_key === 'sk-salah') {
      return void res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'API key ditolak ChatGPT' }));
    }
    if (req.method === 'POST') aiAccounts.push({ id: 'akun-1', provider_id: body.provider_id, name: body.name, status: 'ok' });
    return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: aiAccounts[0] }));
  }
  if (req.url?.startsWith('/v1/images/')) {
    imageRequests.push({ url: req.url, ...body });
    if (failImagePrompt && isSlideTest(body) && String(body.prompt).startsWith(failImagePrompt)) {
      failImagePrompt = null;
      return void res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: 'kuota gambar habis' } }));
    }
    // model cadangan kadang membalas gambar kotak bila diberi gambar contoh
    const isSquare = req.url === '/v1/images/edits' && String(body.prompt).startsWith('Rancangan 3');
    const image = await paint(1024, isSquare ? 1024 : 1280);
    return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ b64_json: image.toString('base64') }] }));
  }
  const data: Record<string, unknown> = {
    '/api/ai/accounts': { data: aiAccounts },
    '/api/auth/register': { data: { access_token: 'token' } },
    '/api/api-keys': { data: { key: 'msk_tes', prefix: 'msk_' } },
    '/v1/chat/completions': { choices: [{ message: { content: isChat && isSummary(body) ? 'RINGKASAN' : ((isChat && marketingAnswer(body)) ?? aiAnswer) } }] },
  };
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data[req.url ?? ''] ?? { data: [] }));
});

// pengganti Midtrans: hanya SERVER-KEY-TES (Production) dan SERVER-KEY-SANDBOX yang diterima, status tiap order bisa diubah dari tes
const MIDTRANS_PORT = 4997;
const qrisOrders = new Map<string, string>();
/** Jam lunas menurut Midtrans (WIB), kalau tes butuh yang berbeda-beda */
const settlementTimes = new Map<string, string>();
let callbackOnExpire: (() => Promise<unknown>) | null = null;
// nomor VA dibalas di kolom yang berbeda untuk tiap bank, seperti Midtrans
const vaReplies = new Map<string, object>();
const vaExpiries = new Map<string, { expiry_duration: number; unit: string }>();
const vaReply = (body: any): object | null => {
  if (body.payment_type === 'echannel') return { bill_key: '778347787706', biller_code: '70012' };
  if (body.payment_type === 'permata') return { permata_va_number: '850003072869607' };
  return body.payment_type === 'bank_transfer' ? { va_numbers: [{ bank: body.bank_transfer.bank, va_number: '81277003' }] } : null;
};
const ewalletOrders = new Map<string, string>();
// GoPay dan ShopeePay dibalas dengan link ke aplikasinya, OVO langsung menagih nomor HP
const ewalletReply = (body: any): object | null => {
  const link = { name: 'deeplink-redirect', url: `https://${body.payment_type}.test/bayar` };
  switch (body.payment_type) {
    case 'gopay':
      return { expiry_time: '2030-01-01 10:15:00', actions: [{ name: 'generate-qr-code', url: 'https://gopay.test/qr' }, link] };
    case 'shopeepay':
      return { expiry_time: '2030-01-01 10:15:00', actions: [link] };
    case 'ovo':
      return body.ovo.payer_phone_number === '081234567890' ? { expiry_time: '2030-01-01 10:01:05' } : null;
    default:
      return null;
  }
};
const qrisCallbacks = new Map<string, string | undefined>();
const fakeMidtrans = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
  const send = (code: number, data: object = {}) =>
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status_code: String(code), ...data }));
  // key Sandbox dan Production ditolak di tempat yang bukan asalnya
  const isSandbox = req.url?.startsWith('/sandbox/');
  const key = isSandbox ? 'SERVER-KEY-SANDBOX' : 'SERVER-KEY-TES';
  if (req.headers.authorization !== `Basic ${Buffer.from(`${key}:`).toString('base64')}`) return void res.writeHead(401).end('{}');
  if (isSandbox) req.url = req.url!.slice('/sandbox'.length);

  if (req.url === '/v2/charge') {
    const { order_id, gross_amount } = body.transaction_details;
    const va = vaReply(body);
    if (body.bank_transfer?.bank === 'cimb') return void send(402, { status_message: 'Payment channel is not activated.' });
    const ewallet = ewalletReply(body);
    if (body.payment_type === 'ovo' && !ewallet) return void send(404, { status_message: "User with requested phone number doesn't exist" });
    if ((body.payment_type !== 'qris' && !va && !ewallet) || gross_amount > 10_000_000) return void send(400, { validation_messages: ['gross_amount terlalu besar'] });
    qrisOrders.set(order_id, 'pending');
    qrisCallbacks.set(order_id, req.headers['x-override-notification'] as string | undefined);
    if (va) {
      vaExpiries.set(order_id, body.custom_expiry);
      assert.equal(body.custom_expiry.unit, 'minute');
      vaReplies.set(order_id, va);
      return void send(201, { transaction_status: 'pending', transaction_id: `mid-${order_id}`, expiry_time: '2030-01-01 11:00:00', ...va });
    }
    if (ewallet) {
      ewalletOrders.set(order_id, body.payment_type);
      return void send(201, { transaction_status: 'pending', transaction_id: `mid-${order_id}`, payment_type: body.payment_type, ...ewallet });
    }
    return void send(201, {
      transaction_status: 'pending', expiry_time: '2030-01-01 10:15:00', actions: [{ name: 'generate-qr-code', url: `http://qr.test/${order_id}` }],
    });
  }
  const [, , order = '', action] = (req.url ?? '').split('/');
  const status = qrisOrders.get(order);
  if (!status) return void res.writeHead(404).end('{}');
  if (action === 'expire') {
    if (status !== 'pending') return void send(412);
    qrisOrders.set(order, 'expire');
    await callbackOnExpire?.();
    return void send(407, { transaction_status: 'expire' });
  }
  send(200, {
    transaction_status: status, fraud_status: 'accept', transaction_id: `mid-${order}`, gross_amount: '11000.00',
    ...(vaReplies.get(order) ?? (ewalletOrders.has(order) ? { payment_type: ewalletOrders.get(order) } : { acquirer: 'gopay' })),
    ...(status === 'settlement' && { settlement_time: settlementTimes.get(order) ?? '2026-12-24 10:15:00', ...(!vaReplies.has(order) && !ewalletOrders.has(order) && { issuer: 'gopay', reference_id: 'REF-1' }) }),
  });
});

// pengganti luma-mcp: mencatat header yang sampai, supaya terlihat siapa yang dikenali backend
const LUMA_MCP_PORT = 4996;
let lumaMcpStatus = 200;
let lastMcpRequest: { headers: http.IncomingHttpHeaders; body: any } | null = null;
const fakeLumaMcp = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  lastMcpRequest = { headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) };
  res.writeHead(lumaMcpStatus, { 'Content-Type': 'application/json' }).end('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}');
});

// pengganti SMTP Gmail: menyimpan isi email yang dikirim
const SMTP_PORT = 4995;
const mails: { to: string; body: string }[] = [];
let smtpDown = false;
const fakeSmtp = net.createServer((socket) => {
  let to = '';
  let body: string | null = null;
  let pending = '';
  const command = (line: string) => {
    if (/^EHLO/i.test(line)) return '250-tes\r\n250 AUTH PLAIN';
    if (/^AUTH/i.test(line)) return smtpDown ? '535 ditolak' : '235 ok';
    if (/^RCPT/i.test(line)) to = /<(.+)>/.exec(line)![1]!;
    if (!/^DATA/i.test(line)) return '250 ok';
    body = '';
    return '354 lanjut';
  };
  socket.on('error', () => undefined);
  socket.write('220 tes\r\n');
  socket.on('data', (chunk) => {
    const lines = (pending + chunk.toString()).split('\r\n');
    pending = lines.pop()!;
    for (const line of lines) {
      if (body === null) socket.write(`${command(line)}\r\n`);
      else if (line !== '.') body += `${line}\n`;
      else {
        mails.push({ to, body });
        body = null;
        socket.write('250 terkirim\r\n');
      }
    }
  });
});

// pengganti GOWA: satu perangkat per Owner, tertaut setelah tes memasangnya
const WHATSAPP_PORT = 4992;
const waDevices = new Map<string, { is_logged_in: boolean; is_connected: boolean; jid: string }>();
const waMessages: { device: string; key: string; phone: string; caption: string; file: File }[] = [];
const fakeWhatsapp = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const content = Buffer.concat(chunks);
  const isFile = req.url === '/send/file';
  const body = isFile ? {} : JSON.parse(content.toString() || '{}');
  const send = (status: number, results: object | null = null) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 'X', message: `balasan ${status}`, results }));
  if (req.headers.authorization !== `Basic ${Buffer.from('luma:sandi').toString('base64')}`) return void send(401);

  if (req.url === '/devices') {
    if (waDevices.has(body.device_id)) return void send(409);
    waDevices.set(body.device_id, { is_logged_in: false, is_connected: false, jid: '' });
    return void send(200, {});
  }
  if (isFile) {
    const id = String(req.headers['x-device-id']);
    const device = waDevices.get(id);
    if (!device?.is_logged_in) return void send(device ? 409 : 404);
    const form = await new Response(new Uint8Array(content), { headers: { 'Content-Type': String(req.headers['content-type']) } }).formData();
    waMessages.push({ device: id, key: String(req.headers['idempotency-key']), ...(Object.fromEntries(form) as any) });
    return void send(200, { message_id: '1' });
  }
  const [, , id = '', action] = (req.url ?? '').split('/');
  const device = waDevices.get(id);
  if (!device) return void send(404);
  if (req.method === 'DELETE') return void (waDevices.delete(id), send(200));
  send(200, action === 'status' ? device : { pair_code: `KODE-${body.phone}` });
});

// pengganti Graph API Meta: satu akun Instagram dengan 200 pengikut
const META_PORT = 4994;
const metaRequests: string[] = [];
const fakeMeta = http.createServer((req, res) => {
  const { pathname, searchParams } = new globalThis.URL(req.url ?? '', 'http://graph');
  metaRequests.push(pathname);
  const metric = searchParams.get('metric') ?? '';
  const value = (names: string) => ({ data: names.split(',').map((name) => ({ name, total_value: { value: 30 } })) });
  const people = searchParams.get('breakdown') === 'gender' ? [['F', 150], ['M', 50]] : [];
  const reply = !pathname.endsWith('/insights')
    ? { followers_count: 200 }
    : metric.endsWith('_demographics')
      ? { data: [{ name: metric, total_value: { breakdowns: [{ results: people.map(([label, count]) => ({ dimension_values: [label], value: count })) }] } }] }
      : value(metric);
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply));
});

// pengganti API Claude: mencatat panggilan ke tugas terjadwal milik Owner
const CLAUDE_PORT = 4993;
let claudeStatus = 200;
const claudeCalls: { url: string; authorization: string | undefined; text: string }[] = [];
const fakeClaude = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  claudeCalls.push({ url: req.url ?? '', authorization: req.headers.authorization, text: JSON.parse(Buffer.concat(chunks).toString()).text });
  res.writeHead(claudeStatus, { 'Content-Type': 'application/json' }).end('{"type":"routine_fire"}');
});

const aiEnv = {
  CLAUDE_API_URL: `http://127.0.0.1:${CLAUDE_PORT}`,
  META_GRAPH_URL: `http://127.0.0.1:${META_PORT}`,
  INSTAGRAM_GRAPH_URL: `http://127.0.0.1:${META_PORT}`,
  META_GRAPH_VERSION: 'v1',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(SMTP_PORT),
  SMTP_USER: 'pengirim@luma.test',
  SMTP_PASSWORD: 'sandi aplikasi',
  LUMA_MCP_URL: `http://127.0.0.1:${LUMA_MCP_PORT}/mcp`,
  LUMA_MCP_API_KEY: 'key-backend-ke-luma-mcp',
  FRONTEND_URL: 'https://app.luma.test/',
  WHATSAPP_GATEWAY_URL: `http://127.0.0.1:${WHATSAPP_PORT}`,
  WHATSAPP_GATEWAY_AUTH: 'luma:sandi',
  MIDTRANS_SANDBOX_URL: `http://127.0.0.1:${MIDTRANS_PORT}/sandbox`,
  MIDTRANS_PRODUCTION_URL: `http://127.0.0.1:${MIDTRANS_PORT}`,
  PUBLIC_BASE_URL: 'https://api.luma.test/',
  MIDDLEWARE_BASE_URL: `http://127.0.0.1:${AI_PORT}`,
  NINEROUTER_URL: 'http://127.0.0.1:1/v1',
  NINEROUTER_KEY: 'tes',
  NINEROUTER_MODEL: 'tes',
  LUMA_CONTEXT_SECRET: 'rahasia-khusus-tes-minimal-32-karakter',
  LUMA_APP_ENV: 'dev',
  ENCRYPTION_KEY: 'ab'.repeat(32),
};

const post = (route: string, body: unknown): Promise<Response> =>
  fetch(`${URL}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

// selalu 12 digit: angka acak yang kecil tanpa nol di depan ditolak sebagai nomor terlalu pendek
const randomPhone = () => `08${String(Math.floor(Math.random() * 1e10)).padStart(10, '0')}`;

const register = async (name: string) => {
  const unique = `${name}_${Date.now()}`;
  const account = {
    full_name: name,
    email: `${unique}@example.com`,
    phone: randomPhone(),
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

const api = (token: string) => async (method: string, route: string, body?: unknown) => {
  const res = await fetch(`${URL}/api${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};

// untuk data yang tidak bisa dibuat lewat API
const openDatabase = () => {
  const { DB_NAME, DB_USER, DB_PASSWORD, DB_HOST, DB_PORT } = process.env;
  return new Sequelize(DB_NAME!, DB_USER!, DB_PASSWORD, { host: DB_HOST, port: Number(DB_PORT), dialect: 'postgres', logging: false });
};

const query = async (sql: string, replacements: Record<string, unknown>) => {
  const db = openDatabase();
  try {
    return await db.query(sql, { replacements });
  } finally {
    await db.close();
  }
};

/** Menjalankan service hasil build di proses terpisah, seperti worker di server */
const runServices = async (code: string): Promise<void> => {
  const script = `(async () => { await require('./dist/databases').connectDB(); ${code} process.exit(0); })().catch((err) => { console.error(err); process.exit(1); })`;
  await promisify(execFile)(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ...aiEnv, NODE_ENV: 'production', DB_SYNC_ALTER: 'false' },
  });
};

/** Data master bersama (menu, metode bayar, platform), yang di aplikasi diisi lewat migration atau database */
const createMaster = async (type_param: string, value_param: string, header_id: string | null = null): Promise<string> => {
  const db = openDatabase();
  const id = crypto.randomUUID();
  await db.query(
    `INSERT INTO flex_params (id, type_param, value_param, header_id, user_id, level, active, created_by, updated_by, created_at, updated_at)
     VALUES (:id, :type_param, :value_param, :header_id, gen_random_uuid(), 1, true, 'tes', 'tes', now(), now())`,
    { replacements: { id, type_param, value_param, header_id } }
  );
  await db.close();
  return id;
};

before(async () => {
  assertTestDatabase();
  fakeMiddleware.listen(AI_PORT, '127.0.0.1');
  fakeMidtrans.listen(MIDTRANS_PORT, '127.0.0.1');
  fakeWhatsapp.listen(WHATSAPP_PORT, '127.0.0.1');
  fakeLumaMcp.listen(LUMA_MCP_PORT, '127.0.0.1');
  fakeClaude.listen(CLAUDE_PORT, '127.0.0.1');
  fakeMeta.listen(META_PORT, '127.0.0.1');
  fakeSmtp.listen(SMTP_PORT, '127.0.0.1');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'dist', 'index.js')], {
    env: { ...process.env, ...aiEnv, NODE_ENV: 'production', DB_SYNC_ALTER: 'false', PORT: String(PORT) },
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
  fakeMiddleware.close();
  fakeMidtrans.close();
  fakeWhatsapp.close();
  fakeLumaMcp.close();
  fakeClaude.close();
  fakeMeta.close();
  fakeSmtp.close();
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

  describe('lupa password', () => {
    const reset = async (route: string, body: unknown) => {
      const res = await post(`/api/password-resets${route}`, body);
      return { status: res.status, body: (await res.json()) as any };
    };
    const codeFor = (email: string) => /(\d{6}) adalah kode/.exec(mails.filter((mail) => mail.to === email).pop()!.body)![1]!;
    const wrong = (code: string) => (code === '000000' ? '111111' : '000000');
    const ageCodes = async (email: string, age: string) => {
      const db = openDatabase();
      await db.query(
        `UPDATE password_resets SET created_at = created_at - CAST(:age AS interval), expires_at = expires_at - CAST(:age AS interval)
         WHERE user_id = (SELECT id FROM users WHERE email = :email)`,
        { replacements: { age, email } }
      );
      await db.close();
    };

    it('kode dari email mengganti password, lalu hangus dan sesi lama keluar', async () => {
      const { account } = await register('Lupa');
      const { email } = account;
      const login = (await (await post('/api/users/login', { email, password: account.password })).json()) as any;
      await new Promise((resolve) => setTimeout(resolve, 1100)); // waktu terbit token dihitung per detik

      assert.equal((await reset('', { email })).status, 200);
      const code = codeFor(email);
      assert.equal((await reset('/verify', { email, code: wrong(code) })).body.errors[0].field, 'code');
      assert.equal((await reset('/verify', { email, code })).status, 200);
      assert.equal((await reset('/confirm', { email, code, password: 'pendek' })).body.errors[0].field, 'password');
      assert.equal((await reset('/confirm', { email, code, password: 'SandiBaru123' })).status, 200);

      assert.equal((await reset('/confirm', { email, code, password: 'SandiLain123' })).status, 400, 'kode hanya sekali pakai');
      assert.equal((await post('/api/users/login', { email, password: account.password })).status, 401);
      const relogin = await post('/api/users/login', { email, password: 'SandiBaru123' });
      assert.equal(relogin.status, 200);
      assert.equal((await post('/api/users/refresh-token', { refresh_token: login.data.refresh_token })).status, 401);
      const { data } = (await relogin.json()) as any;
      assert.equal((await post('/api/users/refresh-token', { refresh_token: data.refresh_token })).status, 200);
    });

    it('tebakan, jeda, masa berlaku, dan jumlah kode dibatasi', async () => {
      const { email } = (await register('Batas')).account;
      assert.equal((await reset('', { email })).status, 200);
      const early = await post('/api/password-resets', { email });
      assert.equal(early.status, 429);
      assert.ok(Number(early.headers.get('retry-after')) > 0);

      const code = codeFor(email);
      await Promise.all(Array.from({ length: 8 }, () => reset('/verify', { email, code: wrong(code) })));
      assert.match((await reset('/verify', { email, code })).body.errors[0].message, /Terlalu banyak/);

      await ageCodes(email, '2 minutes');
      assert.equal((await reset('', { email })).status, 200);
      const second = codeFor(email);
      await ageCodes(email, '11 minutes');
      assert.match((await reset('/verify', { email, code: second })).body.errors[0].message, /tidak berlaku/);

      for (let i = 2; i < 10; i++) {
        assert.equal((await reset('', { email })).status, 200);
        await ageCodes(email, '2 minutes');
      }
      assert.match((await reset('', { email })).body.message, /terlalu banyak meminta kode/);
    });

    it('email yang salah atau gagal dikirim langsung ketahuan', async () => {
      assert.equal((await reset('', {})).body.errors[0].field, 'email');
      assert.equal((await reset('', { email: 'tidak-ada@example.com' })).body.errors[0].message, 'Email tidak terdaftar');

      const { email } = (await register('Gagal')).account;
      smtpDown = true;
      assert.equal((await reset('', { email })).status, 502);
      smtpDown = false;
      assert.equal((await reset('', { email })).status, 200, 'kode yang gagal terkirim tidak menahan percobaan berikutnya');
    });
  });

  it('data usaha butuh login', async () => {
    for (const route of ['/api/products', '/api/transactions', '/api/purchases', '/api/inventories/batches', '/api/karyawan', '/api/cabangs']) {
      const res = await fetch(`${URL}${route}`);
      assert.equal(res.status, 401, route);
    }
  });

  it('list utama bisa dibuka usaha baru', async () => {
    const { token } = await register('Dewi');
    for (const route of [
      '/api/products',
      '/api/transactions',
      '/api/purchases',
      '/api/inventories/batches',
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

describe('inventory terhubung dengan produk', () => {
  // satu usaha dengan bantuan panggilan API dan data yang dipakai semua skenario
  const setup = async (name: string) => {
    const { token } = await register(name);
    const call = async (method: string, route: string, body?: unknown) => {
      const res = await fetch(`${URL}/api${route}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as any };
    };

    const units = await call('GET', '/flex-params/type/UNIT?limit=100');
    const unit = (value: string): string => units.body.data.find((row: any) => row.value_param === value).id;
    const company_id: string = (await call('GET', '/cabangs')).body.data[0].id;
    const category = await call('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan' });
    const product = async (productName: string): Promise<string> => {
      const res = await call('POST', '/products', {
        name: productName, category: 'Makanan', category_id: category.body.data.id, unit: 'porsi', cost_price: 1, sell_price: 10000, stock: 5,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.id;
    };
    const batch = (body: Record<string, unknown>) => call('POST', '/inventories/batches', { company_id, ...body });

    return { call, unit, company_id, product, batch };
  };

  it('satu belanja dipakai banyak produk, dan belanja berikutnya mengantre di belakangnya', async () => {
    const { call, unit, product, batch } = await setup('Warung');
    const nasiGoreng = await product('Nasi Goreng');
    const nasiUduk = await product('Nasi Uduk');
    const items = [
      { product_id: nasiGoreng, quantity: 150, unit_id: unit('gram') },
      { product_id: nasiUduk, quantity: 0.2, unit_id: unit('kg') },
    ];

    const lama = await batch({ name: 'Beras', unit_id: unit('kg'), stock: 100, items });
    assert.equal(lama.status, 201, JSON.stringify(lama.body));
    const baru = await batch({ name: 'beras', unit_id: unit('kg'), stock: 50.5, items });
    assert.equal((await batch({ name: 'Gula', unit_id: unit('kg'), stock: 30, items })).body.data.queue_position, 1);

    const list = await call('GET', '/inventories/batches?search=beras');
    assert.deepEqual(
      list.body.data.map((row: any) => [row.stock, row.remaining_stock, row.queue_position, row.items.length]).sort((a: any, b: any) => a[2] - b[2]),
      [[100, 100, 1, 2], [50.5, 50.5, 2, 2]]
    );
    assert.deepEqual(
      lama.body.data.items.map((item: any) => [item.product.name, item.quantity, item.unit.value_param]).sort(),
      [['Nasi Goreng', 150, 'gram'], ['Nasi Uduk', 0.2, 'kg']]
    );

    // yang lama hilang, yang baru naik ke depan
    assert.equal((await call('DELETE', `/inventories/batches/${lama.body.data.id}`)).status, 200);
    assert.equal((await call('GET', `/inventories/batches/${baru.body.data.id}`)).body.data.queue_position, 1);
    // menghubungkan produk tidak menyentuh stok produknya
    assert.equal((await call('GET', `/products/${nasiGoreng}`)).body.data.stock, 5);
  });

  it('jumlah dan produknya bisa dikoreksi, satuannya tidak', async () => {
    const { call, unit, product, batch } = await setup('Koreksi');
    const nasi = await product('Nasi');
    const { body } = await batch({
      name: 'Beras', unit_id: unit('kg'), stock: 10, items: [{ product_id: nasi, quantity: 1, unit_id: unit('ons') }],
    });
    const route = `/inventories/batches/${body.data.id}`;

    // produk yang sama diperbarui di baris yang sama, bukan dihapus lalu dibuat ulang
    const takaran = await call('PUT', route, { items: [{ product_id: nasi, quantity: 2, unit_id: unit('ons') }] });
    assert.deepEqual(
      takaran.body.data.items.map((item: any) => [item.id, item.quantity]),
      [[body.data.items[0].id, 2]]
    );

    // items yang tidak dikirim tidak berubah
    const diubah = await call('PUT', route, { stock: 12.5 });
    assert.deepEqual([diubah.body.data.stock, diubah.body.data.remaining_stock, diubah.body.data.items.length], [12.5, 12.5, 1]);
    // produk yang sudah dilepas bisa dihubungkan lagi
    const mie = await product('Mie');
    const diganti = await call('PUT', route, { items: [{ product_id: mie, quantity: 1, unit_id: unit('ons') }] });
    assert.deepEqual(diganti.body.data.items.map((item: any) => item.product.name), ['Mie']);
    const kembali = await call('PUT', route, { items: [{ product_id: nasi, quantity: 3, unit_id: unit('ons') }] });
    assert.deepEqual([kembali.status, kembali.body.data.items.length], [200, 1]);
    assert.equal((await call('PUT', route, { unit_id: unit('gram') })).status, 400);
  });

  it('wajib minimal 1 produk, dan produk yang sama hanya boleh sekali', async () => {
    const { call, unit, product, batch } = await setup('Wajib');
    const nasi = await product('Nasi');
    const beras = { name: 'Beras', unit_id: unit('kg'), stock: 10 };
    const item = { product_id: nasi, quantity: 1, unit_id: unit('ons') };

    assert.equal((await batch(beras)).status, 400);
    assert.equal((await batch({ ...beras, items: [] })).status, 400);
    const kembar = await batch({ ...beras, items: [item, { ...item, quantity: 2 }] });
    assert.deepEqual([kembar.status, kembar.body.errors[0].field], [400, 'items[1].product_id']);
    // yang ditolak tidak meninggalkan baris stok tanpa produk
    assert.equal((await call('GET', '/inventories/batches')).body.meta.total, 0);

    const { body } = await batch({ ...beras, items: [item] });
    const route = `/inventories/batches/${body.data.id}`;
    assert.equal((await call('PUT', route, { items: [] })).status, 400);
    assert.equal((await call('PUT', route, { items: [item, item] })).status, 400);
    assert.equal((await call('GET', route)).body.data.items.length, 1);
  });

  it('satuan tidak sejenis dan data usaha lain ditolak, master satuan terkunci', async () => {
    const a = await setup('UsahaA');
    const b = await setup('UsahaB');
    const produkA = await a.product('Nasi');
    const beras = { name: 'Beras', unit_id: a.unit('kg'), stock: 10 };
    const item = (product_id: string, unit: string) => ({ ...beras, items: [{ product_id, quantity: 1, unit_id: a.unit(unit) }] });

    assert.equal((await a.batch(item(produkA, 'ml'))).status, 400);
    assert.equal((await b.batch(item(produkA, 'gram'))).status, 400);
    assert.equal((await b.batch({ ...item(produkA, 'gram'), company_id: a.company_id })).status, 404);

    const milikA = await a.batch(item(produkA, 'gram'));
    const route = `/inventories/batches/${milikA.body.data.id}`;
    assert.equal((await b.call('GET', route)).status, 404);
    assert.equal((await b.call('PUT', route, { stock: 1 })).status, 404);
    assert.equal((await b.call('DELETE', route)).status, 404);

    assert.equal((await a.call('PUT', `/flex-params/${a.unit('gram')}`, { conversion: 5 })).status, 403);
    assert.equal((await a.call('DELETE', `/flex-params/${a.unit('gram')}`)).status, 403);
    assert.equal((await a.call('POST', '/flex-params', { type_param: 'UNIT', value_param: 'x' })).status, 403);
  });
});

describe('akses karyawan mengikuti role dan cabang', () => {
  // satu usaha: pusat + 2 cabang, dan bantuan untuk membuat role serta karyawan yang bisa login
  const setup = async (name: string) => {
    const { account, token } = await register(name);
    const owner = api(token);

    const menus = (await owner('GET', '/flex-params/type/MENU_APP_LUMA?limit=100')).body.data;
    const menu = (value_param: string): string => menus.find((row: any) => row.value_param === value_param).id;

    const pusat: string = (await owner('GET', '/cabangs')).body.data[0].id;
    const cabang = async (company_name: string): Promise<string> => {
      const res = await owner('POST', '/cabangs', { company_name, address: 'Jl. A', phone: '081', open_time: '08:00', close_time: '20:00' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.id;
    };
    const role = async (role_name: string, names: string[]): Promise<string> => {
      const res = await owner('POST', '/role-menu-permissions', { role_name, flex_param_menu_id: names.map(menu) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data[0].flex_param_role_id;
    };
    const payload = (flexParamsRoleId: string, cabangId: string, cabangIds?: string[]) => {
      const unique = `k${Date.now()}${Math.floor(Math.random() * 1e6)}`;
      return {
        namaLengkap: 'Karyawan', email: `${unique}@example.com`, nomorHp: `08${Math.floor(1e9 + Math.random() * 9e9)}`,
        cabangId, cabangIds, role: 'x', flexParamsRoleId, loginAccess: true, username: unique, password: 'Rahasia123!',
      };
    };
    const karyawan = async (...args: Parameters<typeof payload>) => {
      const input = payload(...args);
      const res = await owner('POST', '/karyawan', input);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const login = await post('/api/users/login', { email: input.email, password: input.password });
      const { data } = (await login.json()) as { data: { access_token: string } };
      return { id: res.body.data.id as string, data: res.body.data, call: api(data.access_token) };
    };
    const belanja = (company_id: string) => ({
      company_id, purchase_date: '2026-12-23', items: [{ item_name: 'Beras', quantity: 1, unit: 'kg', unit_price: 1000 }],
    });

    return { token, owner, account, pusat, cabang, role, payload, karyawan, belanja };
  };

  it('menu di luar role ditolak, menu yang diberikan ikut membuka turunannya', async () => {
    const { owner, pusat, role, karyawan, belanja } = await setup('Menu');
    const kasir = await karyawan(await role('Kasir', ['Kasir', 'Data Master']), pusat);

    // menyambungkan AI ke seluruh data usaha hanya untuk Owner
    assert.equal((await kasir.call('GET', '/mcp-connections')).status, 403);
    assert.equal((await kasir.call('POST', '/mcp-connections', { name: 'x' })).status, 403);

    const profil = (await kasir.call('GET', '/users/profile')).body.data;
    assert.deepEqual(profil.menus.sort(), ['Data Master', 'Event Promo', 'Kasir', 'Kategori', 'Metode Pembayaran', 'Role Pengguna']);
    assert.equal((await owner('GET', '/users/profile')).body.data.menus, null);

    // data yang dipakai layar Kasir tetap terbaca
    for (const route of ['/products', '/promos/active', '/payment-methods', '/cabangs']) {
      assert.equal((await kasir.call('GET', route)).status, 200, route);
    }
    for (const route of ['/purchases', '/inventories/batches', '/karyawan', '/marketing-contents', `/cabangs/${pusat}`]) {
      assert.equal((await kasir.call('GET', route)).status, 403, route);
    }
    assert.equal((await kasir.call('POST', '/purchases', belanja(pusat))).status, 403);
    assert.equal((await kasir.call('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Minuman' })).status, 201);
  });

  type Call = (method: string, route: string, body?: any) => Promise<any>;

  const tungguSalinan = async (call: Call, id: string): Promise<any> => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const kabar = (await call('GET', '/notifications?limit=100')).body.data.find((row: any) => row.id === id);
      if (!kabar.type.endsWith('_COPY_RUNNING')) return kabar;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Salinannya tidak selesai');
  };

  /** Salinannya berjalan di latar belakang: ditunggu sampai selesai, lalu hasilnya dibaca dari notifikasinya */
  const salinDitunggu = async (call: Call, route: string, isian: Record<string, unknown>): Promise<{ status: number; body: any; kabar?: any }> => {
    const res = await call('POST', route, isian);
    if (res.status !== 202) return res;
    const kabar = await tungguSalinan(call, res.body.data.id);
    return { status: res.status, body: { ...res.body, data: kabar.details?.results }, kabar };
  };


  // usaha dengan Kasir yang siap dipakai: Tunai aktif dan satu produk
  const setupKasir = async (name: string) => {
    const usaha = await setup(name);
    const { owner, pusat, role, karyawan } = usaha;
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { tax_rate: 10 })).status, 200);
    const kasir = (await karyawan(await role('Kasir', ['Kasir']), pusat)).call;
    const category = await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan' });
    const produk = async (productName: string, sell_price: number, stock: number): Promise<string> => {
      const res = await owner('POST', '/products', {
        name: productName, category: 'Makanan', category_id: category.body.data.id, unit: 'porsi', cost_price: 4000, sell_price, stock,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.id;
    };
    const metode = async (value_param: string) => {
      const res = await owner('POST', '/payment-methods', { key_payment_param_id: await createMaster('PAYMENT_METHODS', value_param) });
      return (active: boolean) => owner('PUT', `/payment-methods/${res.body.data.id}`, { active });
    };
    const stok = async (id: string): Promise<number> => (await owner('GET', `/products/${id}`)).body.data.stock;
    return { ...usaha, kasir, produk, metode, stok };
  };

  it('Tunai tersimpan lunas dengan harga dari server, dan stoknya berkurang', async () => {
    const { owner, pusat, cabang, role, karyawan, kasir, produk, metode, stok } = await setupKasir('Tunai');
    const [nasi, teh] = [await produk('Nasi Goreng', 20000, 5), await produk('Es Teh', 5000, 9)];
    const today = wibDate(new Date());
    const promo = await owner('POST', '/promos', {
      name: 'Hemat', discount_type: 'percentage', discount_value: 20, start_date: today, end_date: '2099-01-01', status: 'Aktif',
      company_id: pusat, products: [{ id: nasi }],
    });
    assert.equal(promo.status, 201, JSON.stringify(promo.body));

    // (2 x 16.000 + 3 x 5.000) + pajak 10%
    const pesanan = { payment_method: 'TUNAI', total: 51700, items: [{ product_id: nasi, quantity: 2 }, { product_id: teh, quantity: 3 }] };
    assert.match((await kasir('POST', '/transactions', pesanan)).body.message, /nonaktif/);
    assert.equal((await (await metode('Tunai'))(true)).status, 200);

    const res = await kasir('POST', '/transactions', pesanan);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { transaction } = res.body.data;
    assert.match(transaction.transaction_no, /^TRX-\d{8}-[0-9A-F]{12}$/);
    assert.deepEqual(
      [transaction.status, transaction.subtotal, transaction.discount, transaction.tax, transaction.total].map(String),
      ['paid', '47000.00', '8000.00', '4700.00', '51700.00']
    );
    assert.deepEqual([transaction.source.value_param, transaction.payment_method.value_param, transaction.company.id], ['LUMA', 'Tunai', pusat]);
    assert.deepEqual(
      transaction.items.map((item: any) => [item.product_name, item.quantity, Number(item.normal_price), Number(item.price), item.promo_id]),
      [['Es Teh', 3, 5000, 5000, null], ['Nasi Goreng', 2, 20000, 16000, promo.body.data.id]]
    );
    assert.deepEqual([await stok(nasi), await stok(teh)], [3, 6]);

    // yang ditolak tidak menyentuh stok
    const ditolak = async (body: object, status: number) => {
      const hasil = await kasir('POST', '/transactions', { ...pesanan, ...body });
      assert.equal(hasil.status, status, JSON.stringify(hasil.body));
    };
    await ditolak({ total: 1 }, 409);
    await ditolak({ items: [{ product_id: nasi, quantity: 4 }] }, 409);
    await ditolak({ items: [] }, 400);
    await ditolak({ items: [{ product_id: nasi, quantity: 1.5 }] }, 400);
    await ditolak({ items: [{ product_id: nasi, quantity: 1 }, { product_id: nasi, quantity: 1 }] }, 400);
    await ditolak({ payment_method: 'KARTU' }, 400);
    await ditolak({ company_id: await cabang('B') }, 404);
    assert.deepEqual([await stok(nasi), await stok(teh)], [3, 6]);

    // harga di riwayat tidak ikut berubah saat produknya diedit
    await owner('PUT', `/products/${teh}`, { name: 'Teh Manis', sell_price: 9000 });
    const detail = (await owner('GET', `/transactions/${transaction.id}`)).body.data;
    assert.deepEqual([detail.items[0].product_name, Number(detail.items[0].price)], ['Es Teh', 5000]);

    // Kasir tidak lagi mengubah stok produk langsung, dan gudang tidak bisa membuka transaksi
    assert.equal((await kasir('PUT', `/products/${teh}`, { stock: 99 })).status, 403);
    const gudang = (await karyawan(await role('Gudang', ['Produk']), pusat)).call;
    assert.equal((await gudang('GET', '/transactions')).status, 403);
    assert.equal((await gudang('POST', '/transactions', pesanan)).status, 403);
  });

  it('pajak diatur Owner per cabang, dan tarif lama tetap di transaksi lama', async () => {
    const { owner, pusat, cabang, role, karyawan, kasir, produk, metode } = await setupKasir('Pajak');
    await (await metode('TUNAI'))(true);
    const nasi = await produk('Nasi', 10000, 10);
    const jual = (total: number) => kasir('POST', '/transactions', { payment_method: 'TUNAI', total, items: [{ product_id: nasi, quantity: 1 }] });
    const pajak = (tax_rate: unknown) => owner('PUT', `/cabangs/${pusat}`, { tax_rate });

    // cabang baru tanpa pajak
    assert.equal(Number((await owner('GET', `/cabangs/${await cabang('Baru')}`)).body.data.tax_rate), 0);

    const lama = (await jual(11000)).body.data.transaction;
    assert.equal((await pajak(0)).status, 200);
    assert.equal((await jual(11000)).status, 409);
    const tanpa = (await jual(10000)).body.data.transaction;
    assert.deepEqual([tanpa.tax_rate, tanpa.tax, tanpa.total], ['0.00', '0.00', '10000.00']);
    assert.equal((await pajak('2.5')).status, 200);
    assert.equal((await jual(10250)).status, 201);
    assert.equal((await owner('GET', `/transactions/${lama.id}`)).body.data.tax_rate, '10.00');

    for (const salah of [-1, 101, 1.234, 'sepuluh', null, '']) assert.equal((await pajak(salah)).status, 400, String(salah));
    const staf = (await karyawan(await role('Cabang', ['Cabang']), pusat)).call;
    assert.equal((await staf('PUT', `/cabangs/${pusat}`, { tax_rate: 0 })).status, 403);
  });

  it('jenis usaha diatur Owner per cabang, bawaannya Layanan & Penjualan', async () => {
    const { owner, pusat, cabang, role, karyawan } = await setup('JenisUsaha');
    const depok = await cabang('Depok');
    const pilihan = (await owner('GET', '/flex-params/type/BUSINESS_TYPE?sort=created_at&order=asc')).body.data;
    assert.deepEqual(pilihan.map((row: any) => row.value_param), ['Layanan & Penjualan', 'Supply Chain', 'Keduanya']);
    const [layanan, supply, keduanya] = pilihan.map((row: any) => row.id);
    const jenis = async (id: string) => (await owner('GET', `/cabangs/${id}`)).body.data.business_type_id;
    const ubah = (id: string, business_type_id: unknown) => owner('PUT', `/cabangs/${id}`, { business_type_id });
    assert.deepEqual([await jenis(pusat), await jenis(depok)], [layanan, layanan]);

    assert.equal((await ubah(depok, supply)).status, 200);
    assert.equal((await ubah(pusat, keduanya)).status, 200);
    assert.deepEqual([await jenis(pusat), await jenis(depok)], [keduanya, supply]);
    const filter = encodeURIComponent(JSON.stringify([{ key: 'business_type_id', operator: 'equal', value: supply }]));
    assert.deepEqual((await owner('GET', `/cabangs?filter=${filter}`)).body.data.map((row: any) => row.id), [depok]);

    // mengubah isian lain tidak mengembalikannya ke bawaan
    assert.equal((await owner('PUT', `/cabangs/${depok}`, { address: 'Jl. Baru 1' })).status, 200);
    assert.equal(await jenis(depok), supply);

    // baris flex_params jenis lain bukan jenis usaha
    const satuan = (await owner('GET', '/flex-params/type/UNIT')).body.data[0].id;
    for (const salah of ['Supply Chain', null, crypto.randomUUID(), satuan]) assert.equal((await ubah(depok, salah)).status, 400, String(salah));
    const staf = (await karyawan(await role('Cabang', ['Cabang']), depok)).call;
    assert.equal((await staf('PUT', `/cabangs/${depok}`, { business_type_id: layanan })).status, 403);

    const pabrik = { company_name: 'Pabrik', address: 'Jl. Pabrik 1', phone: '081234567890', open_time: '08:00', close_time: '17:00' };
    const dibuat = await owner('POST', '/cabangs', { ...pabrik, business_type_id: keduanya });
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    assert.equal(await jenis(dibuat.body.data.id), keduanya);
  });

  it('isian supply chain di produk: tersimpan, tidak hilang, dan tidak dijual lewat Kasir atau menu QR', async () => {
    const { owner, pusat, cabang, kasir, produk, metode } = await setupKasir('ProdukPartai');
    await (await metode('TUNAI'))(true);
    const eceran = await produk('Parfum', 10000, 5);
    const satu = async (id: string) => (await owner('GET', `/products/${id}`)).body.data;
    const partai = ({ bulk_price, min_order, lead_time_days }: any) => [bulk_price, min_order, lead_time_days];
    const { category_id, ...awal } = await satu(eceran);
    assert.deepEqual(partai(awal), [null, null, null]);

    const isian = { bulk_price: 7500, min_order: 500, lead_time_days: 14 };
    assert.equal((await owner('PUT', `/products/${eceran}`, isian)).status, 200);
    // isian yang tidak dikirim tidak berubah, dan yang dikosongkan menjadi null
    assert.equal((await owner('PUT', `/products/${eceran}`, { name: 'Parfum Rose', lead_time_days: '' })).status, 200);
    const diubah = await satu(eceran);
    assert.deepEqual([...partai(diubah), diubah.sell_price, diubah.stock], ['7500.00', 500, null, '10000.00', 5]);
    for (const salah of [{ bulk_price: 0 }, { bulk_price: 'mahal' }, { min_order: 0 }, { min_order: 1.5 }, { lead_time_days: -1 }]) {
      assert.equal((await owner('PUT', `/products/${eceran}`, salah)).status, 400, JSON.stringify(salah));
    }

    const dibuat = await owner('POST', '/products', { name: 'Bibit', category: 'Makanan', category_id, unit: 'liter', cost_price: 5000, ...isian });
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    const bibit = dibuat.body.data.id;
    const menu = async () => (await owner('GET', `/customer-menus/${pusat}`)).body.data.products.map((row: any) => row.id);
    const jual = (product_id: string, total: number) => kasir('POST', '/transactions', { payment_method: 'TUNAI', total, items: [{ product_id, quantity: 1 }] });
    assert.deepEqual(await menu(), [eceran]);
    const ditolak = await jual(bibit, 0);
    assert.deepEqual([ditolak.status, ditolak.body.message], [409, 'Pembayaran dibatalkan: Bibit belum punya harga jual']);
    const menipis = (await owner('GET', `/cabangs/${pusat}/summary`)).body.data.low_stock.items.map((row: any) => row.id);
    assert.deepEqual(menipis, [eceran]);

    // selama jenisnya Supply Chain cabang tidak berjualan langsung, dan kembali seperti semula saat diganti
    const jenis = new Map<string, string>((await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.map((row: any) => [row.value_param, row.id]));
    const ubah = async (nama: string) => assert.equal((await owner('PUT', `/cabangs/${pusat}`, { business_type_id: jenis.get(nama) })).status, 200);
    await ubah('Supply Chain');
    assert.deepEqual(await menu(), []);
    assert.match((await jual(eceran, 11000)).body.message, /Jenis usaha cabang ini Supply Chain/);
    await ubah('Keduanya');
    assert.deepEqual(await menu(), [eceran]);
    assert.equal((await jual(eceran, 11000)).status, 201);

    // salinan membawa isiannya, dan asal yang kosong tidak mengosongkan produk tujuan
    const b = await cabang('B');
    const kategoriB = await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan', company_id: b });
    const bibitB = (await owner('POST', '/products', {
      name: 'Bibit', category: 'Makanan', category_id: kategoriB.body.data.id, company_id: b, unit: 'liter', cost_price: 1, sell_price: 9000,
    })).body.data.id;
    await salinDitunggu(owner, '/products/copy', { from_company_id: pusat, company_ids: [b], update_existing: true, update_price: true });
    const salinan = await satu(bibitB);
    assert.deepEqual([...partai(salinan), salinan.sell_price, salinan.cost_price], ['7500.00', 500, 14, '9000.00', '5000.00']);
  });

  it('toko online: pembeli berakun memesan partai, satu SO per cabang, dan supplier menjawabnya', async () => {
    const { owner, pusat, cabang, role, karyawan, produk } = await setupKasir('TokoPartai');
    const publik = async (route: string) => {
      const res = await fetch(`${URL}/api${route}`);
      return { status: res.status, body: (await res.json()) as any };
    };
    const pabrik = await cabang('Pabrik');
    const jenis = new Map<string, string>((await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.map((row: any) => [row.value_param, row.id]));
    const ubahJenis = async (id: string, nama: string) =>
      assert.equal((await owner('PUT', `/cabangs/${id}`, { business_type_id: jenis.get(nama) })).status, 200);

    const parfum = await produk('Parfum', 45000, 5);
    assert.equal((await owner('PUT', `/products/${parfum}`, { bulk_price: 25000, min_order: 500, lead_time_days: 14 })).status, 200);
    const eceran = await produk('Sampel', 5000, 5);
    const kategori = await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Bibit', company_id: pabrik });
    const bibit = (await owner('POST', '/products', {
      name: 'Bibit', category: 'Bibit', category_id: kategori.body.data.id, company_id: pabrik, unit: 'liter', cost_price: 1, bulk_price: 850000, min_order: 5,
    })).body.data.id;

    // semua cabang masih Layanan & Penjualan, jadi tokonya belum ada
    assert.equal((await publik(`/shops/${pusat}`)).status, 404);
    await ubahJenis(pusat, 'Keduanya');
    await ubahJenis(pabrik, 'Supply Chain');
    const toko = (await publik(`/shops/${pusat}`)).body.data;
    assert.deepEqual(new Set(toko.products.map((row: any) => row.id)), new Set([parfum, bibit]));
    assert.deepEqual(toko.branches.map((row: any) => [row.id, row.sells_direct]).sort(), [[pusat, true], [pabrik, false]].sort());
    assert.deepEqual(Object.keys(toko.products[0]).filter((key) => ['cost_price', 'stock', 'owner_id', 'sku'].includes(key)), []);
    for (const salah of [pabrik, crypto.randomUUID(), 'x']) assert.equal((await publik(`/shops/${salah}`)).status, 404);

    // satu QR code untuk eceran dan partai: menunya menunjuk ke tokonya, dan cabang Supply Chain hanya punya toko itu
    const menuQr = async (id: string) => {
      const { shop_id, sells_direct } = (await publik(`/customer-menus/${id}`)).body.data;
      return [shop_id, sells_direct];
    };
    assert.deepEqual([await menuQr(pusat), await menuQr(pabrik)], [[pusat, true], [pusat, false]]);

    const daftar = async (nama: string) => {
      const phone = `08${crypto.randomInt(1e9, 9e9)}`;
      const res = await post('/api/users/register', {
        full_name: nama, email: `${nama}-${phone}@luma.test`.toLowerCase(), phone, password: 'rahasia123', role: 'Pembeli', agree: true,
      });
      const { data } = (await res.json()) as any;
      assert.deepEqual([res.status, data.user.type_user], [201, 'pembeli']);
      return api(data.access_token);
    };
    const pembeli = await daftar('Rina');
    const pesanan = {
      shop_id: pusat, buyer_name: 'Toko Harum', contact_name: 'Rina', contact_phone: '+62 812-3456-7890', address: 'Jl. Contoh 10', customer_po_no: 'PO-18',
      items: [{ product_id: parfum, quantity: 600 }, { product_id: bibit, quantity: 5 }], total: 19250000,
    };
    const tanpaAkun = await post('/api/buyer-orders', pesanan);
    assert.equal(tanpaAkun.status, 401);
    assert.equal((await pembeli('POST', '/buyer-orders', { ...pesanan, address: ' ' })).body.errors[0].message, 'Alamat pengiriman wajib diisi');
    assert.match((await pembeli('POST', '/buyer-orders', { ...pesanan, total: 1 })).body.message, /Harga baru saja berubah/);
    const kurang = await pembeli('POST', '/buyer-orders', { ...pesanan, items: [{ product_id: parfum, quantity: 499 }] });
    assert.deepEqual([kurang.status, kurang.body.message], [409, 'Jumlahnya kurang dari minimal order: Parfum minimal 500 porsi']);
    assert.match((await pembeli('POST', '/buyer-orders', { ...pesanan, items: [{ product_id: eceran, quantity: 1 }] })).body.message, /sudah tidak dijual/);

    const dibuat = await pembeli('POST', '/buyer-orders', pesanan);
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    assert.deepEqual(dibuat.body.data.map((row: any) => [row.company_id, row.total, row.contact_phone, row.status]).sort(), [
      [pusat, '15000000.00', '081234567890', 'waiting'], [pabrik, '4250000.00', '081234567890', 'waiting'],
    ].sort());
    for (const { so_no, owner_id } of dibuat.body.data) {
      assert.match(so_no, /^SO\/\d{4}\/\w+\/\d{7}$/);
      assert.equal(owner_id, undefined);
    }
    const soPusat = dibuat.body.data.find((row: any) => row.company_id === pusat);
    const soPabrik = dibuat.body.data.find((row: any) => row.company_id === pabrik);

    // pembeli hanya melihat pesanannya sendiri, dan tidak bisa membuka data usaha mana pun
    const lain = await daftar('Budi');
    assert.equal((await lain('GET', `/buyer-orders/${soPusat.id}`)).status, 404);
    assert.equal((await lain('GET', '/buyer-orders')).body.meta.total, 0);
    assert.deepEqual((await pembeli('GET', '/buyer-orders/suppliers')).body.data.map((row: any) => [row.shop_id, row.order_count]), [[pusat, 2]]);
    assert.deepEqual((await pembeli('GET', '/users/profile')).body.data.menus, []);
    for (const alamat of ['/sales-orders', `/sales-orders/${soPusat.id}`, '/products', '/transactions', '/karyawan', '/inventories/batches', '/purchases']) {
      const { status } = await pembeli('GET', alamat);
      assert.equal(status, 403, alamat);
    }
    assert.equal((await pembeli('POST', `/sales-orders/${soPusat.id}/confirm`)).status, 403);

    // karyawan hanya melihat SO cabangnya, dan harus punya menunya
    const staf = (await karyawan(await role('Gudang', ['Sales Order']), pabrik)).call;
    assert.deepEqual((await staf('GET', '/sales-orders')).body.data.map((row: any) => row.id), [soPabrik.id]);
    assert.equal((await staf('POST', `/sales-orders/${soPusat.id}/confirm`)).status, 404);
    const kabar = (await staf('GET', '/notifications')).body.data.filter((row: any) => row.type === 'SALES_ORDER_NEW');
    assert.deepEqual(kabar.map((row: any) => row.reference_id), [soPabrik.id]);

    assert.equal((await staf('POST', `/sales-orders/${soPabrik.id}/reject`, {})).status, 400);
    assert.equal((await staf('POST', `/sales-orders/${soPabrik.id}/reject`, { reason: 'Bahan habis' })).body.data.status, 'rejected');
    const berebut = await Promise.all([1, 2].map(() => owner('POST', `/sales-orders/${soPusat.id}/confirm`)));
    assert.deepEqual(berebut.map(({ status }) => status).sort(), [200, 409]);
    const dilihat = (await pembeli('GET', `/buyer-orders/${soPabrik.id}`)).body.data;
    assert.deepEqual([dilihat.status, dilihat.reject_reason], ['rejected', 'Bahan habis']);

    assert.deepEqual((await owner('GET', '/sales-orders?status=confirmed&search=harum')).body.data.map((row: any) => row.id), [soPusat.id]);
    assert.equal((await owner('GET', '/sales-orders?status=salah')).status, 400);

    // isi SO tidak ikut berubah saat produknya diedit
    assert.equal((await owner('PUT', `/products/${parfum}`, { name: 'Parfum Baru', bulk_price: 1 })).status, 200);
    const [isi] = (await owner('GET', `/sales-orders/${soPusat.id}`)).body.data.items;
    assert.deepEqual([isi.product_name, isi.quantity, isi.price, isi.lead_time_days], ['Parfum', 600, '25000.00', 14]);

    // Owner usaha lain memesan dengan akun Luma-nya sendiri, tetapi tidak melihat SO supplier
    const usahaLain = await setupKasir('PembeliOwner');
    assert.equal((await usahaLain.owner('POST', '/buyer-orders', { ...pesanan, items: [{ product_id: bibit, quantity: 5 }], total: 4250000 })).status, 201);
    assert.equal((await usahaLain.owner('GET', '/sales-orders')).body.meta.total, 0);
    assert.equal((await usahaLain.owner('GET', `/sales-orders/${soPusat.id}`)).status, 404);
  });

  it('Sales Order: dibuat admin, dibayar penuh lewat Midtrans atau transfer yang dicek, dikerjakan, dikirim, dan di-refund', async () => {
    const { token, owner, pusat, cabang, role, karyawan, produk, metode, stok } = await setupKasir('BayarSO');
    const publik = async (method: string, route: string, body?: object) => {
      const res = await fetch(`${URL}/api/sales-invoices${route}`, {
        method, headers: { 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: (await res.json()) as any };
    };
    const jenis = new Map<string, string>((await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.map((row: any) => [row.value_param, row.id]));
    const parfum = await produk('Parfum', 45000, 5);
    assert.equal((await owner('PUT', `/products/${parfum}`, { bulk_price: 25000, min_order: 100, lead_time_days: 14 })).status, 200);
    const isian = { company_id: pusat, customer_name: 'Toko Harum', customer_phone: '081234567890', items: [{ product_id: parfum, quantity: 100 }], total: 2500000 };
    assert.match((await owner('POST', '/sales-orders', isian)).body.message, /Jenis Usaha/);

    // rekening ikut di Cabang: ketiganya atau tidak sama sekali
    const ubahCabang = (body: object) => owner('PUT', `/cabangs/${pusat}`, body);
    assert.equal((await ubahCabang({ business_type_id: jenis.get('Keduanya') })).status, 200);
    assert.equal((await ubahCabang({ bank_name: 'BCA' })).body.errors[0].field, 'bank_account_no');
    assert.equal((await ubahCabang({ bank_name: 'BCA', bank_account_no: 'abc', bank_account_name: 'PT Wangi' })).status, 400);

    const profil = (await owner('GET', '/users/profile')).body.data;
    waDevices.set(profil.id, { is_logged_in: true, is_connected: true, jid: '628111@s.whatsapp.net' });
    const pesanWa = () => waMessages.filter((row) => row.device === profil.id);
    const waTerakhir = () => pesanWa().slice(-1)[0]!;
    assert.equal((await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' })).status, 201);
    await (await metode('QRIS'))(true);
    await (await metode('VA'))(true);

    for (const [salah, status] of [[{ customer_name: ' ' }, 400], [{ customer_phone: '12' }, 400], [{ total: 1 }, 409], [{ items: [{ product_id: parfum, quantity: 99 }] }, 409]] as [object, number][]) {
      assert.equal((await owner('POST', '/sales-orders', { ...isian, ...salah })).status, status);
    }
    const buat = async () => {
      const res = await owner('POST', '/sales-orders', isian);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const so = await buat();
    assert.deepEqual([so.status, so.buyer_id, so.address, so.invoice_error, Boolean(so.invoice_sent_at)], ['confirmed', null, null, null, true]);
    const [tagihanWa] = pesanWa();
    assert.deepEqual([tagihanWa!.phone, tagihanWa!.file.type], ['6281234567890', 'application/pdf']);
    assert.match(tagihanWa!.caption, new RegExp(`/tagihan/${so.id}`));

    // link tagihan terbuka tanpa login, tanpa data internal
    const tagihan = async (id: string) => (await publik('GET', `/${id}`)).body.data;
    const awal = await tagihan(so.id);
    assert.deepEqual([awal.status, awal.customer.phone, awal.options.methods, awal.options.transfer, awal.payment], ['confirmed', '0812****7890', ['QRIS', 'VA'], null, null]);
    for (const rahasia of ['cost_price', 'owner_id', '081234567890', 'SERVER-KEY']) assert.ok(!JSON.stringify(awal).includes(rahasia), rahasia);
    assert.equal((await publik('GET', `/${crypto.randomUUID()}`)).status, 404);
    assert.equal((await publik('POST', `/${so.id}/pay`, { payment_method: 'TUNAI' })).status, 400);

    // mengganti cara bayar menutup yang lama, dan VA-nya berlaku sehari
    const qris = await publik('POST', `/${so.id}/pay`, { payment_method: 'QRIS' });
    assert.equal(qris.status, 201, JSON.stringify(qris.body));
    const va = (await publik('POST', `/${so.id}/pay`, { payment_method: 'VA', bank: 'bca' })).body.data;
    assert.deepEqual([va.payment.bank, va.payment.va_number], ['bca', '81277003']);
    const riwayat = async () => (await owner('GET', '/transactions?source=SALES%20ORDER')).body.data as any[];
    assert.deepEqual((await riwayat()).map((row) => row.status).sort(), ['cancelled', 'pending']);
    const menunggu = (await riwayat()).find((row) => row.status === 'pending');
    assert.equal(vaExpiries.get(menunggu.transaction_no)!.expiry_duration, 1440);

    qrisOrders.set(menunggu.transaction_no, 'settlement');
    await Promise.all([1, 2].map(() => post(`/api/transactions/${menunggu.id}/midtrans-callback`, {})));
    const lunas = (await owner('GET', `/sales-orders/${so.id}`)).body.data;
    assert.equal(lunas.status, 'paid');
    assert.equal((await tagihan(so.id)).status, 'paid');
    assert.match(waTerakhir().caption, /sudah kami terima/);
    assert.equal(pesanWa().length, 2);
    const [tx] = (await riwayat()).filter((row) => row.status === 'paid');
    assert.deepEqual([tx.total, tx.customer_name, tx.sales_order_id, tx.items[0].quantity, await stok(parfum)], ['2500000.00', 'Toko Harum', so.id, 100, 5]);
    assert.equal((await owner('GET', '/transactions/customer-orders?order_state=open')).body.meta.total, 0);
    assert.equal((await owner('POST', `/transactions/${tx.id}/delivery`, { delivered: true })).status, 404);
    assert.equal((await fetch(`${URL}/api/customer-orders/${tx.id}`)).status, 404);
    assert.equal((await publik('POST', `/${so.id}/pay`, { payment_method: 'QRIS' })).status, 409);
    assert.equal((await owner('POST', `/sales-orders/${so.id}/cancel`, { reason: 'x' })).status, 409);

    // QR di invoice: isi yang tersimpan, tanpa data yang bisa disalahgunakan, dan id tagihannya tidak bisa ditebak darinya
    const kodeCek = async (table: string, id: string) =>
      ((await query(`SELECT check_code FROM ${table} WHERE id = :id`, { id }))[0] as any[])[0].check_code as string;
    const cek = async (route: string) => ((await (await fetch(`${URL}/api${route}`)).json()) as any).data;
    const jenisFile = async (route: string, headers = {}) => (await fetch(`${URL}/api${route}`, { headers })).headers.get('content-type');
    const cekSo = `/document-checks/so/${await kodeCek('sales_orders', so.id)}`;
    const invoice = await cek(cekSo);
    assert.deepEqual([invoice.state, invoice.no, invoice.total.amount, invoice.items], ['official', so.so_no, 2500000, [{ name: 'Parfum', quantity: 100, unit: 'porsi', pack_unit: null, pack_size: null, price: 25000 }]]);
    for (const rahasia of [so.id, '81234567890', 'owner_id', 'cost_price']) assert.ok(!JSON.stringify(invoice).includes(rahasia), rahasia);
    for (const salah of [`so/${so.id}`, 'so/abc', `xx/${so.id}`, `toString/${so.id}`]) assert.equal((await fetch(`${URL}/api/document-checks/${salah}`)).status, 404, salah);
    assert.equal(await jenisFile(`/sales-invoices/${so.id}/pdf`), 'application/pdf');
    assert.equal(await jenisFile(`/sales-orders/${so.id}/invoice`, { Authorization: `Bearer ${token}` }), 'application/pdf');

    // DO bertahap: SO baru selesai sesudah semua barangnya punya foto surat jalan yang ditandatangani
    const deliveries = `/sales-orders/${so.id}/deliveries`;
    const item_id = lunas.items[0].id;
    const buatDo = (quantity: number, lain = {}) =>
      owner('POST', deliveries, { items: [{ item_id, quantity }], recipient_name: 'Rina', sender_name: 'Budi', address: 'Jl. Mawar 1', ...lain });
    const unggahFoto = async (id: string, isi: Buffer) => {
      const form = new FormData();
      form.set('photo', new Blob([new Uint8Array(isi)], { type: 'image/png' }), 'foto.png');
      const res = await fetch(`${URL}/api${deliveries}/${id}/receipt`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, data: ((await res.json()) as any).data };
    };
    const FOTO = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    assert.equal((await buatDo(0)).status, 400);
    assert.equal((await buatDo(10, { recipient_name: ' ' })).status, 400);
    assert.equal((await buatDo(101)).status, 409);
    // SO boleh dipesan walau stoknya belum ada; stoknya baru diperiksa dan dipotong saat DO
    const kurang = await buatDo(60);
    assert.deepEqual([kurang.status, kurang.body.message, lunas.items[0].stock], [409, 'Stok kurang: Parfum tinggal 5 porsi', 5]);
    assert.equal((await owner('PUT', `/products/${parfum}`, { stock: 105 })).status, 200);
    const doPertama = await buatDo(60);
    assert.deepEqual([doPertama.body.data.order.items[0].stock, doPertama.body.data.order.deliveries[0].items[0].stock_before], [45, 105]);
    assert.equal(doPertama.status, 201, JSON.stringify(doPertama.body));
    const pertama = doPertama.body.data.delivery_id;
    assert.match(doPertama.body.data.order.deliveries[0].do_no, /^DO\/\d{4}\/\w+\/0000001$/);
    // dua orang mengirim sisa yang sama bersamaan: hanya satu yang jadi
    const rebutan = await Promise.all([buatDo(40), buatDo(40)]);
    assert.deepEqual(rebutan.map((res) => res.status).sort(), [201, 409]);
    const salah = rebutan.find((res) => res.status === 201)!.body.data.delivery_id;
    // DO & POD: dua-duanya menunggu POD, yang paling lama di atas
    const daftarDo = async (query: string) => (await owner('GET', `/delivery-orders?${query}`)).body;
    const idDo = async (query: string) => (await daftarDo(query)).data.map((row: any) => row.id);
    const [barisDo] = (await daftarDo('')).data;
    assert.deepEqual([barisDo.sales_order.so_no, barisDo.sales_order.items[0].product_name, barisDo.items[0].quantity, barisDo.sales_order.company.id], [so.so_no, 'Parfum', 60, so.company_id]);
    assert.deepEqual(await idDo('status=running'), [pertama, salah]);
    assert.deepEqual([await idDo(`search=${so.so_no}`), await idDo('search=tidak-ada'), await idDo('search=%25')], [[pertama, salah], [], []]);
    assert.equal((await daftarDo('limit=1')).meta.total, 2);
    assert.equal((await owner('GET', '/delivery-orders?status=xx')).status, 400);
    assert.equal((await owner('POST', `${deliveries}/${salah}/cancel`)).status, 400);
    const dibatalkan = (await owner('POST', `${deliveries}/${salah}/cancel`, { reason: 'Salah alamat' })).body.data.deliveries.find((row: any) => row.id === salah);
    assert.deepEqual([dibatalkan.status, dibatalkan.cancel_reason], ['cancelled', 'Salah alamat']);
    assert.deepEqual([await idDo(''), await idDo('status=cancelled')], [[pertama], [salah]]);
    assert.equal(await stok(parfum), 45, 'DO yang batal mengembalikan stoknya');
    assert.ok(dibatalkan.issued_by && dibatalkan.cancelled_by === dibatalkan.issued_by);
    assert.equal((await unggahFoto(salah, FOTO)).status, 409);
    const nota = await fetch(`${URL}/api${deliveries}/${pertama}/note`, { headers: { Authorization: `Bearer ${token}` } });
    assert.deepEqual([nota.status, nota.headers.get('content-type'), Buffer.from(await nota.arrayBuffer()).subarray(0, 5).toString()], [200, 'application/pdf', '%PDF-']);
    assert.equal((await unggahFoto(pertama, Buffer.from('<script>'))).status, 400);
    // DO tim sendiri: customer baru mendapat surat jalan resminya sesudah diterima
    assert.equal((await owner('POST', `${deliveries}/${pertama}/note/send`)).status, 409);
    const cekDo = `/document-checks/do/${await kodeCek('delivery_orders', pertama)}`;
    assert.deepEqual([(await cek(cekDo)).state, (await cek(cekDo)).total], ['pending', undefined]);
    assert.equal((await unggahFoto(pertama, FOTO)).data.status, 'paid');
    assert.match(waTerakhir().caption, /tercatat diterima/);
    assert.match(waTerakhir().file.name, /-DITERIMA\.pdf$/);
    assert.deepEqual([(await cek(cekDo)).status, (await cek(cekDo)).items], ['tercatat diterima', [{ name: 'Parfum', quantity: 60, unit: 'porsi', pack_unit: null, pack_size: null }]]);
    const dikirimUlang = await owner('POST', `${deliveries}/${pertama}/note/send`);
    assert.ok(dikirimUlang.body.data.deliveries.find((row: any) => row.id === pertama).note_sent_at);
    assert.equal(await jenisFile(`/delivery-notes/${pertama}/pdf`), 'application/pdf');
    assert.equal((await owner('POST', `${deliveries}/${pertama}/cancel`, { reason: 'x' })).status, 409);
    const dilihatCustomer = await tagihan(so.id);
    assert.deepEqual(dilihatCustomer.deliveries.map((row: any) => [row.status, row.items[0].quantity]), [['received', 60]]);
    for (const rahasia of ['Rina', 'Jl. Mawar', 'receipt_url']) assert.ok(!JSON.stringify(dilihatCustomer).includes(rahasia), rahasia);

    // lewat jasa angkut: customer mengunggah fotonya lewat link, penjual mencocokkan, ongkir penjual masuk Pengeluaran
    const jasa = { courier: 'Lalamove', sender_name: 'Joko', driver_phone: '0812-9999-8888', vehicle_no: 'b 1234 xyz', shipping_paid_by: 'company', shipping_cost: 45000 };
    // surat jalan tidak terbit sebelum driver dan penanggung ongkirnya jelas
    for (const [field, value] of Object.entries({ sender_name: ' ', driver_phone: '12', vehicle_no: '', shipping_paid_by: undefined, shipping_cost: 0 })) {
      assert.equal((await buatDo(40, { ...jasa, [field]: value })).status, 400, field);
    }
    const lewatJasa = await buatDo(40, jasa);
    assert.equal(lewatJasa.status, 201, JSON.stringify(lewatJasa.body));
    const sisa = lewatJasa.body.data.delivery_id;
    const doJasa = `${deliveries}/${sisa}`;
    const linkFoto = waTerakhir().caption;
    assert.match(linkFoto, new RegExp(`Lalamove[^]*/surat-jalan/${sisa}$`));
    const suratJalan = async (id = sisa) => ((await (await fetch(`${URL}/api/delivery-notes/${id}`)).json()) as any).data;
    const dibuka = await suratJalan();
    assert.deepEqual([dibuka.status, dibuka.driver, dibuka.items[0].quantity], ['shipping', { name: 'Joko', phone: '081299998888', vehicle_no: 'B 1234 XYZ' }, 40]);
    for (const rahasia of ['Jl. Mawar', '45000', 'receipt_url', 'owner_id']) assert.ok(!JSON.stringify(dibuka).includes(rahasia), rahasia);
    const fotoCustomer = async (id: string, isi: Buffer) => {
      const form = new FormData();
      form.set('photo', new Blob([new Uint8Array(isi)], { type: 'image/png' }), 'foto.png');
      return (await fetch(`${URL}/api/delivery-notes/${id}/receipt`, { method: 'POST', body: form })).status;
    };
    assert.equal((await owner('POST', `${doJasa}/receipt/accept`)).status, 409);
    assert.deepEqual([await fotoCustomer(pertama, FOTO), await fotoCustomer(crypto.randomUUID(), FOTO), await fotoCustomer(sisa, Buffer.from('<script>'))], [409, 404, 400]);
    assert.deepEqual((await Promise.all([1, 2].map(() => fotoCustomer(sisa, FOTO)))).sort(), [201, 409]);
    assert.ok((await owner('GET', '/notifications')).body.data.some((row: any) => row.type === 'DELIVERY_RECEIPT' && row.reference_id === so.id));
    assert.deepEqual([await idDo('status=checking'), await idDo(''), await idDo('status=received')], [[sisa], [sisa], [pertama]]);
    assert.equal((await owner('POST', `${doJasa}/cancel`, { reason: 'x' })).status, 409);
    assert.equal((await owner('POST', `${doJasa}/receipt/reject`, { reason: ' ' })).status, 400);
    assert.equal((await owner('POST', `${doJasa}/receipt/reject`, { reason: 'Tanda tangan belum ada' })).status, 200);
    assert.match(waTerakhir().caption, /Tanda tangan belum ada/);
    assert.deepEqual([(await suratJalan()).status, (await suratJalan()).receipt_reject_reason], ['shipping', 'Tanda tangan belum ada']);
    assert.equal(await fotoCustomer(sisa, FOTO), 201);
    assert.equal((await owner('POST', `${doJasa}/original`, { returned: true })).status, 409);
    const ongkir = async () => (await owner('GET', '/purchases')).body.data.filter((row: any) => row.note?.startsWith('Ongkir DO/')).map((row: any) => [row.supplier_name, row.status, Number(row.total_amount)]);
    assert.deepEqual(await ongkir(), []);
    const disetujui = await Promise.all([1, 2].map(() => owner('POST', `${doJasa}/receipt/accept`)));
    assert.deepEqual(disetujui.map(({ status }) => status).sort(), [200, 409]);
    const tuntas = disetujui.find(({ status }) => status === 200)!.body.data;
    assert.equal(tuntas.status, 'sent');
    assert.ok(tuntas.deliveries.every((row: any) => row.status === 'cancelled' || row.received_by));
    assert.deepEqual(await ongkir(), [['Lalamove', 'Selesai', 45000]]);
    const asli = async (returned: boolean) =>
      (await owner('POST', `${doJasa}/original`, { returned })).body.data.deliveries.find((row: any) => row.id === sisa).original_returned_at;
    assert.ok(await asli(true));
    assert.equal(await asli(false), null);
    assert.equal((await buatDo(1)).status, 409);
    assert.deepEqual((await owner('GET', '/sales-orders?status=history')).body.data.map((row: any) => row.id), [so.id]);
    // uang SO yang masih berlaku hanya kembali lewat Return
    const lewatRiwayat = await owner('POST', `/transactions/${tx.id}/refund`, { reason: 'Barang rusak' });
    assert.deepEqual([lewatRiwayat.status, /menu Return/.test(lewatRiwayat.body.message)], [409, true]);
    assert.deepEqual([(await owner('GET', `/sales-orders/${so.id}`)).body.data.status, await stok(parfum)], ['sent', 5]);

    // transfer: tidak bisa lunas tanpa bukti, dan isi filenya diperiksa
    assert.equal((await ubahCabang({ bank_name: 'Bca', bank_account_no: '123-456 7890', bank_account_name: 'PT Wangi' })).status, 200);
    const kedua = await buat();
    const unggah = async (isi: Buffer, nama = 'bukti.png') => {
      const form = new FormData();
      form.set('proof', new Blob([new Uint8Array(isi)], { type: 'image/png' }), nama);
      const res = await fetch(`${URL}/api/sales-invoices/${kedua.id}/transfer-proof`, { method: 'POST', body: form });
      return { status: res.status, body: (await res.json()) as any };
    };
    const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    assert.deepEqual((await tagihan(kedua.id)).options.transfer, { bank_name: 'BCA', account_no: '1234567890', account_name: 'PT Wangi' });
    assert.equal((await owner('POST', `/sales-orders/${kedua.id}/transfer/accept`)).status, 409);
    assert.equal((await unggah(Buffer.from('<script>alert(1)</script>'), 'bukti.html')).status, 400);
    assert.equal((await unggah(PNG, 'bukti.html')).status, 201);
    const dicek = (await owner('GET', '/sales-orders?status=checking')).body.data;
    assert.deepEqual(dicek.map((row: any) => row.id), [kedua.id]);
    assert.match(dicek[0].transfer_proof_url, /\.png$/);
    assert.equal((await unggah(PNG)).status, 409);
    assert.equal((await publik('POST', `/${kedua.id}/pay`, { payment_method: 'QRIS' })).status, 409);

    assert.equal((await owner('POST', `/sales-orders/${kedua.id}/transfer/reject`, { reason: 'Uang belum masuk' })).status, 200);
    assert.equal((await tagihan(kedua.id)).transfer.reject_reason, 'Uang belum masuk');
    assert.match(waTerakhir().caption, /Uang belum masuk/);
    assert.equal((await unggah(PNG)).status, 201);
    const cabangLain = (await karyawan(await role('Gudang', ['Sales Order']), await cabang('B'))).call;
    assert.equal((await cabangLain('POST', `/sales-orders/${kedua.id}/transfer/accept`)).status, 404);
    const cocok = await Promise.all([1, 2].map(() => owner('POST', `/sales-orders/${kedua.id}/transfer/accept`)));
    assert.deepEqual(cocok.map(({ status }) => status).sort(), [200, 409]);
    const [transfer] = (await riwayat()).filter((row) => row.status === 'paid');
    assert.deepEqual([transfer.payment_method.value_param, transfer.payment_proof.account_no, transfer.sales_order_id], ['Transfer Bank', '1234567890', kedua.id]);
    assert.match(waTerakhir().caption, /sudah kami terima/);
    assert.deepEqual((await owner('GET', '/sales-orders?status=paid')).body.data.map((row: any) => row.id), [kedua.id]);

    // dibatalkan sebelum dibayar: pembayarannya ditutup, tetapi yang terlanjur dibayar tetap lunas
    const ketiga = await buat();
    assert.equal((await publik('POST', `/${ketiga.id}/pay`, { payment_method: 'QRIS' })).status, 201);
    assert.equal((await owner('POST', `/sales-orders/${ketiga.id}/cancel`, { reason: 'Tidak jadi' })).body.data.status, 'cancelled');
    const keempat = await buat();
    assert.equal((await publik('POST', `/${keempat.id}/pay`, { payment_method: 'QRIS' })).status, 201);
    qrisOrders.set((await riwayat()).find((row) => row.status === 'pending').transaction_no, 'settlement');
    assert.equal((await owner('POST', `/sales-orders/${keempat.id}/cancel`, { reason: 'Tidak jadi' })).status, 409);
    assert.equal((await owner('GET', `/sales-orders/${keempat.id}`)).body.data.status, 'paid');

    // tanpa WhatsApp, SO tetap jadi dan kirim ulang menjelaskan sebabnya
    waDevices.delete(profil.id);
    const kelima = await buat();
    assert.deepEqual([kelima.invoice_sent_at, kelima.invoice_error], [null, null]);
    assert.match((await owner('POST', `/sales-orders/${kelima.id}/invoice`)).body.message, /belum terhubung/);
    waMessages.length = 0;
  });

  it('Return: dari DO yang diterima, diganti barang tanpa mengubah SO atau uangnya kembali dan penjualan berkurang', async () => {
    const { token, owner, pusat, cabang, role, karyawan, produk, stok } = await setupKasir('ReturSO');
    const jenis = (await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.find((row: any) => row.value_param === 'Keduanya').id;
    const rekening = { bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'PT Wangi' };
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { business_type_id: jenis, ...rekening })).status, 200);
    const [rose, oud] = [await produk('Rose', 45000, 125), await produk('Oud', 50000, 15)];
    for (const [id, bulk_price] of [[rose, 25000], [oud, 42000]] as const) {
      assert.equal((await owner('PUT', `/products/${id}`, { bulk_price, min_order: 1, lead_time_days: 1 })).status, 200);
    }
    const FOTO = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    const kirimFile = async (route: string, field: string, isian: Record<string, string> = {}, isi: Buffer | null = FOTO, auth = token) => {
      const form = new FormData();
      Object.entries(isian).forEach(([key, value]) => form.set(key, value));
      if (isi) form.set(field, new Blob([new Uint8Array(isi)], { type: 'image/png' }), 'foto.png');
      const res = await fetch(`${URL}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${auth}` }, body: form });
      return { status: res.status, body: (await res.json()) as any };
    };

    // SO lunas lewat transfer, lalu dikirim sebagian: 60 Rose dan 10 Oud dari 100 dan 10
    const isian = { company_id: pusat, customer_name: 'Toko Harum', customer_phone: '081234567890', items: [{ product_id: rose, quantity: 100 }, { product_id: oud, quantity: 10 }], total: 2920000 };
    const so = (await owner('POST', '/sales-orders', isian)).body.data;
    assert.equal((await kirimFile(`/sales-invoices/${so.id}/transfer-proof`, 'proof')).status, 201);
    assert.equal((await owner('POST', `/sales-orders/${so.id}/transfer/accept`)).status, 200);
    const itemRose = so.items.find((row: any) => row.product_id === rose).id;
    const itemOud = so.items.find((row: any) => row.product_id === oud).id;
    const tujuan = { recipient_name: 'Rina', address: 'Jl. Mawar 1' };
    const kirim = async (items: object[]) => (await owner('POST', `/sales-orders/${so.id}/deliveries`, { items, ...tujuan })).body.data.delivery_id as string;
    const terima = (id: string) => kirimFile(`/sales-orders/${so.id}/deliveries/${id}/receipt`, 'photo');
    const doPertama = await kirim([{ item_id: itemRose, quantity: 60 }, { item_id: itemOud, quantity: 10 }]);

    const buat = (items: object[], lain: Record<string, string> = {}, isi: Buffer | null = FOTO) =>
      kirimFile('/return-orders', 'photo', { delivery_order_id: doPertama, items: JSON.stringify(items), reason: 'Botol retak', resolution: 'replacement', ...lain }, isi);
    const setuju = (id: string, lain: Record<string, string> = {}, isi: Buffer | null = FOTO) => kirimFile(`/return-orders/${id}/approval`, 'proof', { name: 'Rina', ...lain }, isi);
    const rusak = (quantity: number) => [{ item_id: itemRose, quantity }];
    assert.equal((await buat(rusak(20))).status, 409);
    assert.equal((await owner('GET', '/return-orders/deliveries')).body.meta.total, 0);
    assert.equal((await terima(doPertama)).status, 200);
    const pilihan = (await owner('GET', '/return-orders/deliveries?search=harum')).body.data;
    assert.deepEqual(pilihan.map((row: any) => [row.id, row.items.map((item: any) => item.rest).sort()]), [[doPertama, [10, 60]]]);

    for (const [field, value] of [['reason', ' '], ['resolution', 'lain'], ['items', 'bukan json'], ['items', '[]']] as const) {
      assert.equal((await buat(rusak(20), { [field]: value })).status, 400, field);
    }
    assert.equal((await buat(rusak(20), {}, null)).body.errors[0].field, 'photo');
    assert.equal((await buat(rusak(20), {}, Buffer.from('<script>'))).status, 400);
    assert.equal((await buat(rusak(61))).status, 409);
    // dua orang me-return barang yang sama bersamaan: tidak melebihi yang dikirim
    const rebutan = await Promise.all([buat(rusak(40)), buat(rusak(40))]);
    assert.deepEqual(rebutan.map(({ status }) => status).sort(), [201, 409]);
    const salah = rebutan.find(({ status }) => status === 201)!.body.data;
    assert.match(salah.return_no, /^RT\/\d{4}\/\w+\/0000001$/);
    assert.equal((await owner('POST', `/return-orders/${salah.id}/cancel`)).status, 400);
    const batal = (await owner('POST', `/return-orders/${salah.id}/cancel`, { reason: 'Salah jumlah' })).body.data;
    assert.deepEqual([batal.status, batal.cancel_reason, batal.cancelled_by], ['cancelled', 'Salah jumlah', batal.issued_by]);
    assert.equal((await owner('POST', `/return-orders/${salah.id}/replacement`, tujuan)).status, 409);

    // barang pengganti: DO baru di luar hitungan SO, dan return selesai saat DO itu diterima
    const ganti = (await buat(rusak(20))).body.data;
    assert.match((await owner('POST', `/return-orders/${ganti.id}/replacement`, tujuan)).body.message, /belum resmi/);
    assert.equal((await setuju(ganti.id, {}, null)).body.errors[0].field, 'proof');
    assert.equal((await setuju(ganti.id, { name: ' ' })).status, 400);
    const resmi = (await setuju(ganti.id)).body.data;
    assert.deepEqual([resmi.status, resmi.approved_by, resmi.approval_recorded_by, resmi.check_code], ['open', 'Rina', resmi.issued_by, undefined]);
    assert.equal((await setuju(ganti.id)).status, 409);
    assert.equal((await kirimFile(`/return-orders/${ganti.id}/refund`, 'proof')).status, 409);
    const kirimGanti = () => owner('POST', `/return-orders/${ganti.id}/replacement`, tujuan);
    const pengganti = await Promise.all([kirimGanti(), kirimGanti()]);
    assert.deepEqual(pengganti.map(({ status }) => status).sort(), [201, 409]);
    const doSalah = pengganti.find(({ status }) => status === 201)!.body.data.delivery_id;
    assert.equal((await owner('POST', `/return-orders/${ganti.id}/cancel`, { reason: 'x' })).status, 409);
    assert.equal((await owner('POST', `/sales-orders/${so.id}/deliveries/${doSalah}/cancel`, { reason: 'Salah alamat' })).status, 200);
    const doGanti = (await kirimGanti()).body.data.delivery_id;
    const nota = await fetch(`${URL}/api/sales-orders/${so.id}/deliveries/${doGanti}/note`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(nota.status, 200);
    // sisa SO tetap 40, walau 20 pengganti sedang dikirim
    const doKedua = await kirim(rusak(40));
    assert.equal((await terima(doGanti)).body.data.status, 'paid');
    const selesai = (await owner('GET', `/return-orders/${ganti.id}`)).body.data;
    assert.deepEqual([selesai.status, Boolean(selesai.finished_by), selesai.replacements.map((row: any) => row.status)], ['done', true, ['received', 'cancelled']]);
    assert.equal((await terima(doKedua)).body.data.status, 'sent');
    // 60 dan 40 dari SO, ditambah 20 pengganti; barang yang rusak tidak kembali ke stok
    assert.deepEqual([await stok(rose), await stok(oud), selesai.items[0].stock], [5, 5, 5]);
    const tagihan = ((await (await fetch(`${URL}/api/sales-invoices/${so.id}`)).json()) as any).data;
    assert.deepEqual(tagihan.deliveries.map((row: any) => row.is_replacement).sort(), [false, false, true]);

    // uang kembali: tidak melebihi harga barangnya, dan mengurangi semua laporan penjualan sekali
    const angka = async () => {
      const dashboard = (await owner('GET', `/dashboard?period=today&company_id=${pusat}`)).body.data;
      const [hariIni] = (await owner('GET', '/cabangs/today-totals')).body.data.filter((row: any) => row.company_id === pusat);
      const riwayat = (await owner('GET', '/transactions')).body;
      return { sales: dashboard.totals.sales.value, profit: dashboard.totals.profit.value, count: dashboard.totals.transactions.value, cabang: hariIni.sales_total, riwayat: [riwayat.total_sales, riwayat.total_returned] };
    };
    const sebelum = await angka();
    assert.deepEqual([sebelum.sales, sebelum.count, sebelum.cabang, sebelum.riwayat], [2920000, 1, 2920000, [2920000, 0]]);
    const uangRusak = (refund_amount: string) => buat([{ item_id: itemRose, quantity: 10 }, { item_id: itemOud, quantity: 5 }], { resolution: 'refund', refund_amount });
    for (const amount of ['0', '1.5', 'abc', '460001']) assert.equal((await uangRusak(amount)).status, 400, amount);
    const uang = (await uangRusak('400000')).body.data;
    assert.deepEqual([uang.status, uang.refund_amount], ['proposed', '400000.00']);
    const tx = (await owner('GET', '/transactions')).body.data[0];
    const refundPenuh = () => owner('POST', `/transactions/${tx.id}/refund`, { reason: 'Rusak semua' });
    assert.match((await refundPenuh()).body.message, /menu Return/);
    assert.equal((await setuju(uang.id)).body.errors[0].field, 'account');
    assert.equal((await setuju(uang.id, { account: 'BCA 99887766 a.n. Rina' })).body.data.refund_account, 'BCA 99887766 a.n. Rina');
    const bayar = (isi: Buffer | null = FOTO) => kirimFile(`/return-orders/${uang.id}/refund`, 'proof', {}, isi);
    assert.equal((await bayar(null)).status, 400);
    assert.deepEqual(await angka(), sebelum);
    const lunas = await Promise.all([bayar(), bayar()]);
    assert.deepEqual(lunas.map(({ status }) => status).sort(), [200, 409]);
    const { items, refund_amount, refund_proof_url } = lunas.find(({ status }) => status === 200)!.body.data;
    assert.deepEqual([refund_amount, items.reduce((sum: number, row: any) => sum + Number(row.refund_amount), 0)], ['400000.00', 400000]);
    assert.match(refund_proof_url, /\.png$/);
    assert.deepEqual(await angka(), { sales: 2520000, profit: sebelum.profit - 400000, count: 1, cabang: 2520000, riwayat: [2920000, 400000] });
    const perProduk = (await owner('GET', `/dashboard/products?period=today&company_id=${pusat}`)).body.data;
    assert.equal(perProduk.reduce((sum: number, row: any) => sum + row.revenue, 0), 2520000);
    assert.deepEqual(perProduk.map((row: any) => row.sold).sort(), [10, 100]);
    assert.equal((await owner('GET', `/products/${rose}/sales-analytics`)).status, 200);
    assert.match((await refundPenuh()).body.message, /menu Return/);
    assert.deepEqual((await owner('GET', `/transactions/${tx.id}`)).body.data.returns.map((row: any) => [row.id, row.refund_amount]), [[uang.id, '400000.00']]);
    assert.equal((await owner('GET', `/sales-orders/${so.id}`)).body.data.status, 'sent');

    // menu Return cukup untuk mengurus return dan DO penggantinya di cabangnya, tidak untuk membuat DO pesanan
    const staf = (await karyawan(await role('Gudang', ['Return']), pusat)).call;
    assert.equal((await staf('GET', '/return-orders?status=done')).body.meta.total, 2);
    assert.equal((await staf('GET', '/sales-orders')).status, 403);
    assert.equal((await staf('GET', '/delivery-orders')).status, 403);
    assert.equal((await staf('POST', `/sales-orders/${so.id}/deliveries`, { items: rusak(1), ...tujuan })).status, 403);
    assert.equal((await staf('POST', `/sales-orders/${so.id}/deliveries/${doGanti}/cancel`, { reason: 'x' })).status, 409);
    const lain = (await karyawan(await role('Cabang B', ['Return']), await cabang('B'))).call;
    assert.deepEqual([(await lain('GET', '/return-orders')).body.meta.total, (await lain('GET', `/return-orders/${uang.id}`)).status], [0, 404]);
    const tanpaMenu = (await karyawan(await role('Admin SO', ['Sales Order']), pusat)).call;
    const adminLain = (await karyawan(await role('Admin SO B', ['Sales Order']), await cabang('C'))).call;
    assert.ok((await tanpaMenu('GET', '/delivery-orders?status=received')).body.meta.total > 0);
    assert.deepEqual([(await adminLain('GET', '/delivery-orders?status=received')).body.meta.total, (await adminLain('GET', `/delivery-orders?company_id=${pusat}`)).status], [0, 404]);
    assert.equal((await tanpaMenu('GET', '/return-orders')).status, 403);
  });

  it('Return Tidak Bisa Dipenuhi: disetujui customer lewat link, dokumennya resmi, lalu SO dan transaksinya mengikuti', async () => {
    const { token, owner, pusat, cabang, role, karyawan, produk } = await setupKasir('TidakPenuh');
    const jenis = (await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.find((row: any) => row.value_param === 'Keduanya').id;
    const rekening = { bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'PT Wangi' };
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { business_type_id: jenis, address: 'Jl. Rahasia 9', ...rekening })).status, 200);
    const [rose, oud] = [await produk('Rose', 45000, 500), await produk('Oud', 50000, 500)];
    for (const [id, bulk_price] of [[rose, 25000], [oud, 40000]] as const) {
      assert.equal((await owner('PUT', `/products/${id}`, { bulk_price, min_order: 1, lead_time_days: 1 })).status, 200);
    }
    const profil = (await owner('GET', '/users/profile')).body.data;
    waDevices.set(profil.id, { is_logged_in: true, is_connected: true, jid: '628111@s.whatsapp.net' });
    const pesanWa = () => waMessages.filter((row) => row.device === profil.id);
    const waTerakhir = () => pesanWa().slice(-1)[0]!;
    const FOTO = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    const kirimFile = async (route: string, field: string, isian: Record<string, string> = {}, isi: Buffer | null = FOTO) => {
      const form = new FormData();
      Object.entries(isian).forEach(([key, value]) => form.set(key, value));
      if (isi) form.set(field, new Blob([new Uint8Array(isi)], { type: 'image/png' }), 'foto.png');
      const res = await fetch(`${URL}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, body: (await res.json()) as any };
    };
    const publik = async (id: string, aksi = '', isi?: object) => {
      const res = await fetch(`${URL}/api/return-documents/${id}${aksi}`, { ...(isi && { method: 'POST', body: JSON.stringify(isi), headers: { 'Content-Type': 'application/json' } }) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const buatSo = async (jumlah: [string, number, number][]) => {
      const total = jumlah.reduce((sum, [, quantity, price]) => sum + quantity * price, 0);
      const items = jumlah.map(([product_id, quantity]) => ({ product_id, quantity }));
      const so = (await owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko Harum', customer_phone: '081234567890', items, total })).body.data;
      assert.equal((await kirimFile(`/sales-invoices/${so.id}/transfer-proof`, 'proof')).status, 201);
      assert.equal((await owner('POST', `/sales-orders/${so.id}/transfer/accept`)).status, 200);
      return { id: so.id as string, so_no: so.so_no as string, item: (product_id: string) => so.items.find((row: any) => row.product_id === product_id).id as string };
    };
    const lihatSo = async (id: string) => (await owner('GET', `/sales-orders/${id}`)).body.data;
    const buat = (sales_order_id: string, items: object[]) =>
      kirimFile('/return-orders', 'photo', { kind: 'unfulfilled', sales_order_id, items: JSON.stringify(items), reason: 'Bahan baku kosong' }, null);
    const kirim = (id: string, items: object[]) => owner('POST', `/sales-orders/${id}/deliveries`, { items, recipient_name: 'Rina', address: 'Jl. Mawar 1' });
    const kode = async (id: string) => ((await query('SELECT check_code FROM return_orders WHERE id = :id', { id }))[0] as any[])[0].check_code as string;
    const cek = async (code: string) => {
      const res = await fetch(`${URL}/api/document-checks/rt/${code}`);
      return { status: res.status, data: ((await res.json()) as any).data };
    };

    // sebagian: 100 Rose dan 10 Oud, 60 Rose sudah masuk DO
    const so = await buatSo([[rose, 100, 25000], [oud, 10, 40000]]);
    const doPertama = (await kirim(so.id, [{ item_id: so.item(rose), quantity: 60 }])).body.data.delivery_id;
    const [pilihan] = (await owner('GET', `/return-orders/orders?order_id=${so.id}`)).body.data;
    assert.deepEqual([pilihan.has_shipped, pilihan.items.map((row: any) => row.rest).sort()], [true, [10, 40]]);
    assert.match((await buat(so.id, [{ item_id: so.item(rose), quantity: 41 }])).body.message, /tinggal 40/);
    const usulan = await buat(so.id, [{ item_id: so.item(rose), quantity: 40 }]);
    assert.equal(usulan.status, 201, JSON.stringify(usulan.body));
    const { id, return_no } = usulan.body.data;
    assert.deepEqual([usulan.body.data.status, usulan.body.data.refund_amount, usulan.body.data.photo_url], ['proposed', '1000000.00', null]);
    assert.match(waTerakhir().caption, new RegExp(`/persetujuan/${id}$`));
    assert.match(waTerakhir().file.name, /-USULAN\.pdf$/);
    // yang sedang dirundingkan tidak bisa ikut terkirim, dan belum bisa dicek lewat QR
    assert.match((await kirim(so.id, [{ item_id: so.item(rose), quantity: 1 }])).body.message, /menu Return/);
    assert.equal((await cek(await kode(id))).status, 404);
    assert.equal((await kirimFile(`/return-orders/${id}/refund`, 'proof')).status, 409);

    // customer membuka link, minta diubah, lalu penjual mengusulkan jumlah baru
    const dibuka = (await publik(id)).body.data;
    assert.deepEqual([dibuka.version, dibuka.needs_account, dibuka.refund_amount, dibuka.kept_items], [1, true, 1000000, 'Oud 10 porsi']);
    for (const rahasia of ['81234567890', 'Jl. Rahasia', 'owner_id', 'check_code', so.id]) assert.ok(!JSON.stringify(dibuka).includes(rahasia), rahasia);
    assert.equal((await publik(crypto.randomUUID())).status, 404);
    assert.equal((await publik(id, '/change-request', { name: 'Rina', note: '', version: 1 })).status, 400);
    assert.equal((await publik(id, '/change-request', { name: 'Rina', note: 'Saya masih butuh 10 Rose', version: 1 })).status, 200);
    assert.equal((await owner('GET', `/return-orders/${id}`)).body.data.status, 'revising');
    assert.equal((await publik(id, '/approve', { name: 'Rina', account: 'BCA 99887766 a.n. Rina', version: 1 })).status, 409);
    assert.ok((await owner('GET', '/notifications')).body.data.some((row: any) => row.type === 'RETURN_CHANGE_REQUESTED' && row.reference_id === id && row.menu === 'Return'));
    assert.equal((await owner('POST', `/return-orders/${id}/send`)).status, 409);
    assert.deepEqual((await owner('GET', `/return-orders/${id}/goods`)).body.data.map((row: any) => [row.name, row.quantity, row.rest]).sort(), [['Oud', 0, 10], ['Rose', 40, 40]]);
    const baru = (await owner('PUT', `/return-orders/${id}`, { items: [{ item_id: so.item(rose), quantity: 30 }] })).body.data;
    assert.deepEqual([baru.status, baru.refund_amount, baru.history.map((row: any) => row.type)], ['proposed', '750000.00', ['proposed', 'change_requested', 'proposed']]);

    // jawaban atas usulan lama ditolak; dua kali menekan setuju hanya sekali jadi resmi
    assert.match((await publik(id, '/approve', { name: 'Rina', account: 'BCA 99887766 a.n. Rina', version: 1 })).body.message, /baru saja diubah/);
    assert.equal((await publik(id, '/approve', { name: 'Rina', version: 3 })).body.errors[0].field, 'account');
    const setuju = await Promise.all([1, 2].map(() => publik(id, '/approve', { name: 'Rina', account: 'BCA 99887766 a.n. Rina', version: 3 })));
    assert.deepEqual(setuju.map(({ status }) => status).sort(), [200, 409]);
    assert.match(waTerakhir().file.name, /-RESMI\.pdf$/);
    assert.equal((await owner('PUT', `/return-orders/${id}`, { items: [{ item_id: so.item(rose), quantity: 1 }] })).status, 409);
    const resmi = await cek(await kode(id));
    assert.deepEqual([resmi.data.state, resmi.data.no, resmi.data.total.amount, resmi.data.items[0].quantity], ['official', return_no, 750000, 30]);
    assert.match(JSON.stringify(resmi.data), /BCA \*\*\*\*7766/);
    for (const rahasia of ['99887766', 'a.n. Rina', '81234567890', 'Jl. Rahasia', id, so.id]) assert.ok(!JSON.stringify(resmi.data).includes(rahasia), rahasia);
    for (const [route, headers] of [[`/return-documents/${id}/pdf`, {}], [`/return-orders/${id}/pdf`, { Authorization: `Bearer ${token}` }]] as const) {
      assert.equal((await fetch(`${URL}/api${route}`, { headers })).headers.get('content-type'), 'application/pdf');
    }

    // uang kembali: SO tetap lunas untuk sisanya, lalu selesai saat semua sisanya diterima
    assert.equal((await kirimFile(`/return-orders/${id}/refund`, 'proof')).body.data.status, 'done');
    assert.match(waTerakhir().caption, /sudah ditransfer/);
    assert.equal((await lihatSo(so.id)).status, 'paid');
    assert.equal((await kirim(so.id, [{ item_id: so.item(rose), quantity: 11 }])).status, 409);
    const doKedua = (await kirim(so.id, [{ item_id: so.item(rose), quantity: 10 }, { item_id: so.item(oud), quantity: 10 }])).body.data.delivery_id;
    for (const delivery of [doPertama, doKedua]) assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${delivery}/receipt`, 'photo')).status, 200);
    const tuntas = await lihatSo(so.id);
    assert.deepEqual([tuntas.status, tuntas.returns.map((row: any) => [row.return_no, row.kind])], ['sent', [[return_no, 'unfulfilled']]]);
    const tagihan = ((await (await fetch(`${URL}/api/sales-invoices/${so.id}`)).json()) as any).data;
    assert.deepEqual([tagihan.returns[0].return_no, tagihan.returns[0].id], [return_no, undefined]);

    // semuanya, dalam dua return: SO batal, transaksinya batal, dan penjualan hanya berkurang sekali
    const angka = async () => {
      const dashboard = (await owner('GET', `/dashboard?period=today&company_id=${pusat}`)).body.data.totals;
      const [hariIni] = (await owner('GET', '/cabangs/today-totals')).body.data.filter((row: any) => row.company_id === pusat);
      const riwayat = (await owner('GET', '/transactions')).body;
      const produkTerjual = (await owner('GET', `/dashboard/products?period=today&company_id=${pusat}`)).body.data.reduce((sum: number, row: any) => sum + row.revenue, 0);
      return [dashboard.sales.value, hariIni.sales_total, riwayat.total_sales - riwayat.total_returned, produkTerjual];
    };
    assert.deepEqual(await angka(), [2150000, 2150000, 2150000, 2150000]);
    const penuh = await buatSo([[rose, 20, 25000]]);
    assert.deepEqual(await angka(), [2650000, 2650000, 2650000, 2650000]);
    const catat = async (jumlah: number) => {
      const dibuat = (await buat(penuh.id, [{ item_id: penuh.item(rose), quantity: jumlah }])).body.data;
      const dicatat = await kirimFile(`/return-orders/${dibuat.id}/approval`, 'proof', { name: 'Rina', account: 'BCA 99887766 a.n. Rina' });
      assert.equal(dicatat.status, 200, JSON.stringify(dicatat.body));
      return dibuat.id as string;
    };
    const [awal, akhir] = [await catat(5), await catat(15)];
    assert.equal((await owner('GET', `/return-orders/orders?order_id=${penuh.id}`)).body.meta.total, 0);
    assert.equal((await kirimFile(`/return-orders/${awal}/refund`, 'proof')).status, 200);
    assert.equal((await lihatSo(penuh.id)).status, 'paid');
    assert.equal((await kirimFile(`/return-orders/${akhir}/refund`, 'proof')).status, 200);
    const batal = await lihatSo(penuh.id);
    assert.deepEqual([batal.status, batal.reject_reason], ['cancelled', 'Bahan baku kosong']);
    const transaksi = (await owner('GET', '/transactions')).body.data.find((row: any) => row.sales_order_id === penuh.id);
    assert.deepEqual([transaksi.status, transaksi.return_order_id], ['refunded', akhir]);
    assert.equal((await owner('GET', `/transactions/${transaksi.id}`)).body.data.returns.length, 2);
    assert.deepEqual(await angka(), [2150000, 2150000, 2150000, 2150000]);
    assert.equal((await fetch(`${URL}/api/sales-invoices/${penuh.id}/pdf`)).status, 409);

    // yang dibatalkan melepas jumlahnya, dan dokumennya terlihat batal
    const ketiga = await buatSo([[oud, 5, 40000]]);
    const salah = (await buat(ketiga.id, [{ item_id: ketiga.item(oud), quantity: 5 }])).body.data;
    assert.equal((await kirimFile(`/return-orders/${salah.id}/approval`, 'proof', { name: 'Rina', account: 'BCA 99887766 a.n. Rina' })).status, 200);
    assert.equal((await owner('POST', `/return-orders/${salah.id}/cancel`, { reason: 'Barangnya ternyata ada' })).status, 200);
    assert.equal((await cek(await kode(salah.id))).data.state, 'cancelled');
    assert.match(waTerakhir().file.name, /-BATAL\.pdf$/);
    assert.equal((await kirim(ketiga.id, [{ item_id: ketiga.item(oud), quantity: 5 }])).status, 201);

    // cabang lain tidak bisa menyentuhnya
    const lain = (await karyawan(await role('Cabang B', ['Return']), await cabang('B'))).call;
    for (const [method, route] of [['PUT', ''], ['POST', '/send'], ['GET', '/pdf'], ['POST', '/cancel']] as const) {
      const isi = method === 'GET' ? undefined : { items: [{ item_id: so.item(rose), quantity: 1 }], reason: 'x' };
      assert.equal((await lain(method, `/return-orders/${id}${route}`, isi)).status, 404, route);
    }
    waDevices.delete(profil.id);
    waMessages.length = 0;
  });

  /** Cabang Supply Chain dengan rekening, dan pembantu untuk SO yang dibayar transfer */
  const setupPartai = async (name: string) => {
    const kasir = await setupKasir(name);
    const { token, owner, pusat } = kasir;
    const jenis = new Map<string, string>((await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.map((row: any) => [row.value_param, row.id]));
    const rekening = { bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'PT Wangi' };
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { business_type_id: jenis.get('Keduanya'), ...rekening })).status, 200);
    const FOTO = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    const kirimFile = async (route: string, fields: string[], isian: Record<string, string> = {}) => {
      const form = new FormData();
      Object.entries(isian).forEach(([key, value]) => form.set(key, value));
      fields.forEach((field) => form.set(field, new Blob([new Uint8Array(FOTO)], { type: 'image/png' }), 'foto.png'));
      const res = await fetch(`${URL}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, body: (await res.json()) as any };
    };
    const partai = async (nama: string, stock: number) => {
      const id = await kasir.produk(nama, 45000, stock);
      assert.equal((await owner('PUT', `/products/${id}`, { bulk_price: 10000, min_order: 1, lead_time_days: 1 })).status, 200);
      return id;
    };
    const pesan = async (product_id: string, quantity: number) => {
      const isian = { company_id: pusat, customer_name: 'Toko Harum', customer_phone: '081234567890', items: [{ product_id, quantity }], total: quantity * 10000 };
      const res = await owner('POST', '/sales-orders', isian);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const bukti = async (id: string) => assert.equal((await kirimFile(`/sales-invoices/${id}/transfer-proof`, ['proof'])).status, 201);
    const transfer = async (id: string, amount?: unknown) => {
      await bukti(id);
      return owner('POST', `/sales-orders/${id}/transfer/accept`, amount === undefined ? undefined : { amount });
    };
    const kirimDo = async (so: any, quantity: number) =>
      (await owner('POST', `/sales-orders/${so.id}/deliveries`, { items: [{ item_id: so.items[0].id, quantity }], recipient_name: 'Rina', address: 'Jl. Mawar 1' })).body;
    const tagihan = async (id: string) => ((await (await fetch(`${URL}/api/sales-invoices/${id}`)).json()) as any).data;
    /** Halaman cek keaslian dari QR di dokumennya */
    const cek = async (jenisDokumen: string, table: string, id: string) => {
      const [[row]] = (await query(`SELECT check_code FROM ${table} WHERE id = :id`, { id })) as any[];
      return ((await (await fetch(`${URL}/api/document-checks/${jenisDokumen}/${row.check_code}`)).json()) as any).data;
    };
    return { ...kasir, jenis, kirimFile, partai, pesan, bukti, transfer, kirimDo, tagihan, cek };
  };

  it('DO diterima kurang: kekurangannya jadi sisa kirim, hanya yang kembali masih baik yang masuk stok', async () => {
    const { owner, kirimFile, partai, pesan, transfer, kirimDo, stok, tagihan, cek } = await setupPartai('TerimaKurang');
    const rose = await partai('Rose', 200);
    const so = await pesan(rose, 100);
    assert.equal((await transfer(so.id)).status, 200);
    const item_id = so.items[0].id;
    const { delivery_id } = (await kirimDo(so, 60)).data;
    const rute = `/sales-orders/${so.id}/deliveries/${delivery_id}`;
    const terima = (items: object[], reason = '') => kirimFile(`${rute}/receipt`, ['photo'], { items: JSON.stringify(items), reason });
    const salah = async (items: object[], reason = 'Pecah') => (await terima(items, reason)).body.errors[0].field;
    assert.equal(await salah([{ item_id, received: 61 }]), 'items[0].received');
    assert.equal(await salah([{ item_id, received: 50, returned: 11 }]), 'items[0].returned');
    assert.equal(await salah([{ item_id, received: 50, returned: 4 }], ' '), 'reason');
    assert.equal(await salah([{ item_id, received: 0, returned: 60 }]), 'items');
    assert.equal(await salah([{ item_id: so.id, received: 1 }]), 'items[0].item_id');
    assert.equal(await stok(rose), 140);

    // 55 diterima, 3 kembali masih bagus, 2 pecah
    const kurang = (await terima([{ item_id, received: 55, returned: 3 }], 'Pecah di jalan')).body.data;
    const [diterima] = kurang.deliveries;
    assert.deepEqual([kurang.status, diterima.shortage_reason, diterima.items[0].received_quantity, diterima.items[0].returned_quantity], ['paid', 'Pecah di jalan', 55, 3]);
    assert.deepEqual([await stok(rose), kurang.items[0].outstanding], [143, 45]);
    assert.equal((await tagihan(so.id)).deliveries[0].items[0].received_quantity, 55);
    // surat jalan resminya memakai jumlah yang benar-benar diterima
    const suratJalan = await cek('do', 'delivery_orders', delivery_id);
    assert.equal(suratJalan.items[0].quantity, 55);
    assert.deepEqual(suratJalan.facts.slice(-2).map((row: any) => row.value), ['Rose: dikirim 60 porsi, diterima 55 porsi', 'Pecah di jalan']);
    assert.equal((await owner('GET', '/return-orders/deliveries')).body.data[0].items[0].rest, 55);
    // kekurangannya juga bisa dikembalikan uangnya, bukan hanya dikirim lagi
    assert.equal((await owner('GET', `/return-orders/orders?order_id=${so.id}`)).body.data[0].items[0].rest, 45);

    // batal: hanya yang kembali yang masuk stok, sisanya hilang
    assert.match((await kirimDo(so, 46)).message, /tinggal 45/);
    const hilang = (await kirimDo(so, 45)).data.delivery_id;
    const batal = (body: object) => owner('POST', `/sales-orders/${so.id}/deliveries/${hilang}/cancel`, { reason: 'Truk kecelakaan', ...body });
    assert.equal((await batal({ items: [{ item_id, returned: 46 }] })).status, 400);
    assert.equal((await batal({ items: [{ item_id, returned: 40 }] })).status, 200);
    assert.equal(await stok(rose), 138);

    // sisanya dikirim lagi dan diterima semua, jadi SO selesai
    const sisa = (await kirimDo(so, 45)).data.delivery_id;
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${sisa}/receipt`, ['photo'])).body.data.status, 'sent');

    // pengganti return yang diterima kurang dikirim lagi sebelum return-nya selesai
    const isian = { delivery_order_id: delivery_id, items: JSON.stringify([{ item_id, quantity: 10 }]), reason: 'Retak', kind: 'damaged', resolution: 'replacement' };
    assert.equal((await kirimFile('/return-orders', ['photo'], { ...isian, items: JSON.stringify([{ item_id, quantity: 56 }]) })).status, 409);
    const retur = (await kirimFile('/return-orders', ['photo'], isian)).body.data;
    assert.equal((await kirimFile(`/return-orders/${retur.id}/approval`, ['proof'], { name: 'Rina' })).status, 200);
    const ganti = async () => {
      const res = await owner('POST', `/return-orders/${retur.id}/replacement`, { recipient_name: 'Rina', address: 'Jl. Mawar 1' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body;
    };
    const statusRetur = async () => (await owner('GET', `/return-orders/${retur.id}`)).body.data;
    const pertama = (await ganti()).data.delivery_id;
    const kurangLagi = { items: JSON.stringify([{ item_id, received: 7, returned: 0 }]), reason: 'Pecah lagi' };
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${pertama}/receipt`, ['photo'], kurangLagi)).status, 200);
    assert.equal((await statusRetur()).status, 'open');
    assert.match((await owner('POST', `/return-orders/${retur.id}/cancel`, { reason: 'x' })).body.message, /sudah diterima customer/);
    const kedua = (await ganti()).data.delivery_id;
    assert.deepEqual((await statusRetur()).replacements.map((row: any) => row.items[0].quantity), [3, 10]);
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${kedua}/receipt`, ['photo'])).status, 200);
    assert.equal((await statusRetur()).status, 'done');
  });

  it('satuan besar: SO per karton dan satuan lepas dari produk yang sama, sampai DO dan return-nya', async () => {
    const { token, owner, pusat, cabang, kirimFile, partai, transfer, stok, cek } = await setupPartai('SatuanBesar');
    const rose = await partai('Rose', 245);
    const ubah = (isian: object) => owner('PUT', `/products/${rose}`, isian);
    const karton = { bulk_price: 25000, pack_unit: 'karton', pack_size: 24, pack_price: 576000, min_order: 24 };
    for (const [salah, field] of [
      [{ pack_unit: 'karton' }, 'pack_size'], [{ pack_size: 24 }, 'pack_unit'], [{ pack_price: 1000 }, 'pack_price'],
      [{ pack_unit: 'karton', pack_size: 1 }, 'pack_size'], [{ pack_unit: 'Porsi', pack_size: 24 }, 'pack_unit'],
    ] as [object, string][]) {
      assert.equal((await ubah(salah)).body.errors[0].field, field, JSON.stringify(salah));
    }
    assert.equal((await ubah(karton)).status, 200);
    // yang tidak dikirim tidak berubah
    const produk = (await ubah({ name: 'Rose' })).body.data;
    assert.deepEqual([produk.pack_unit, produk.pack_size, produk.pack_price, produk.stock], ['karton', 24, '576000.00', 245]);
    const etalase = async () => ((await (await fetch(`${URL}/api/shops/${pusat}`)).json()) as any).data.products[0];
    assert.deepEqual([(await etalase()).price, (await etalase()).pack], [25000, { unit: 'karton', size: 24, price: 576000 }]);

    const pesan = (item: object, total: number) =>
      owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko Harum', customer_phone: '081234567890', items: [{ product_id: rose, ...item }], total });
    assert.equal((await pesan({ packs: 10 }, 5760000)).body.errors[0].field, 'items[0].pack_size');
    assert.equal((await pesan({ packs: 0, quantity: 0 }, 0)).status, 400);
    assert.match((await pesan({ packs: 10, pack_size: 12 }, 5760000)).body.message, /Isi karton Rose baru saja berubah menjadi 24 porsi/);
    assert.match((await pesan({ quantity: 23 }, 575000)).body.message, /Rose minimal 24 porsi/);
    const dibuat = await pesan({ packs: 10, pack_size: 24, quantity: 6 }, 5910000);
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    const so = dibuat.body.data;
    const baris = (items: any[]) => items.map((row) => [row.pack_unit, row.pack_size, row.quantity, row.price]);
    const isi = [['karton', 24, 240, '24000.00'], [null, null, 6, '25000.00']];
    assert.deepEqual([so.total, baris(so.items)], ['5910000.00', isi]);

    // isi dan harga yang diganti kemudian tidak mengubah pesanan yang sudah terbit
    assert.equal((await ubah({ pack_size: 12, pack_price: 300000 })).status, 200);
    assert.equal((await transfer(so.id)).status, 200);
    const lunas = (await owner('GET', `/sales-orders/${so.id}`)).body.data;
    assert.deepEqual([baris(lunas.items), lunas.items.map((row: any) => row.outstanding)], [isi, [246, 246]]);
    const [penjualan] = (await query('SELECT SUM(ti.quantity * ti.price) AS total, COUNT(*) AS baris FROM transaction_items ti JOIN transactions t ON t.id = ti.transaction_id WHERE t.sales_order_id = :id', { id: so.id })) as any[];
    assert.deepEqual([Number(penjualan[0].total), Number(penjualan[0].baris)], [5910000, 2]);

    // kedua barisnya memotong satu stok, jadi kurangnya dihitung bersama
    const [satuKarton, lepas] = so.items.map((row: any) => row.id);
    const kirim = (items: object[]) => owner('POST', `/sales-orders/${so.id}/deliveries`, { items, recipient_name: 'Rina', address: 'Jl. Mawar 1' });
    assert.match((await kirim([{ item_id: satuKarton, quantity: 240 }, { item_id: lepas, quantity: 6 }])).body.message, /Rose tinggal 245 porsi/);
    assert.equal(await stok(rose), 245);
    assert.match((await kirim([{ item_id: satuKarton, quantity: 241 }])).body.message, /Rose tinggal 10 karton yang belum dikirim/);
    const kiriman = await kirim([{ item_id: satuKarton, quantity: 216 }, { item_id: lepas, quantity: 6 }]);
    assert.equal(kiriman.status, 201, JSON.stringify(kiriman.body));
    const { delivery_id } = kiriman.body.data;
    assert.equal(await stok(rose), 23);
    const tercatat = kiriman.body.data.order.deliveries[0].items;
    assert.deepEqual([satuKarton, lepas].map((id) => tercatat.find((row: any) => row.sales_order_item_id === id).stock_before), [245, 29]);

    // 3 pecah di dalam karton; 2 lepas dan 1 dari karton kembali masih bagus
    const diterima = [{ item_id: satuKarton, received: 212, returned: 1 }, { item_id: lepas, received: 4, returned: 2 }];
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${delivery_id}/receipt`, ['photo'], { items: JSON.stringify(diterima), reason: 'Pecah' })).status, 200);
    assert.equal(await stok(rose), 26);
    const surat = await cek('do', 'delivery_orders', delivery_id);
    assert.match(surat.facts.find((row: any) => row.label === 'Diterima kurang').value, /Rose: dikirim 9 karton, diterima 8 karton \+ 20 porsi/);
    for (const route of [`/sales-orders/${so.id}/invoice`, `/sales-orders/${so.id}/deliveries/${delivery_id}/note`]) {
      assert.equal((await fetch(`${URL}/api${route}`, { headers: { Authorization: `Bearer ${token}` } })).headers.get('content-type'), 'application/pdf');
    }

    // satuan dari dalam karton dikembalikan seharga karton dibagi isinya
    const retur = (await kirimFile('/return-orders', ['photo'], {
      delivery_order_id: delivery_id, items: JSON.stringify([{ item_id: satuKarton, quantity: 26 }]), reason: 'Macet', resolution: 'refund',
    })).body.data;
    assert.deepEqual([retur.refund_amount, retur.history[0].text], ['624000.00', 'Rose 1 karton + 2 porsi']);

    // satuan besarnya ikut tersalin ke cabang lain bersama harganya
    const b = await cabang('B');
    await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan', company_id: b });
    await salinDitunggu(owner, '/products/copy', { from_company_id: pusat, company_ids: [b] });
    const salinan = (await owner('GET', '/products?limit=100')).body.data.find((row: any) => row.company_id === b);
    assert.deepEqual([salinan.pack_unit, salinan.pack_size, salinan.pack_price], ['karton', 12, '300000.00']);
  });

  it('satuan besar saja: satuan lepas ditolak, dan harga yang tidak habis dibagi tetap pas totalnya', async () => {
    const { owner, pusat, partai } = await setupPartai('KartonSaja');
    const rose = await partai('Rose', 1000);
    const isian = { bulk_price: '', pack_unit: 'karton', pack_size: 24, pack_price: 100000, min_order: 30 };
    assert.equal((await owner('PUT', `/products/${rose}`, isian)).status, 200);
    const pesan = (item: object, total: number) =>
      owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko Harum', customer_phone: '081234567890', items: [{ product_id: rose, ...item }], total });
    assert.match((await pesan({ quantity: 48 }, 0)).body.message, /Rose hanya dijual per karton/);
    assert.match((await pesan({ packs: 1, pack_size: 24 }, 100000)).body.message, /Rose minimal 2 karton/);
    const so = (await pesan({ packs: 7, pack_size: 24 }, 700000)).body.data;
    assert.deepEqual([so.total, so.items.length, Math.round(so.items[0].price * so.items[0].quantity)], ['700000.00', 1, 700000]);

    // menghapus satuan besarnya ikut menghapus harganya
    const dihapus = (await owner('PUT', `/products/${rose}`, { bulk_price: 5000, pack_unit: '', pack_size: '' })).body.data;
    assert.deepEqual([dihapus.pack_unit, dihapus.pack_size, dihapus.pack_price], [null, null, null]);
    assert.match((await pesan({ packs: 2, pack_size: 24 }, 200000)).body.message, /sekarang hanya dijual per porsi/);
  });

  it('PO per karton: stok, harga modal, dan return tetap per satuan kecil', async () => {
    const { owner, pusat, kirimFile, produk } = await setupPartai('BeliKarton');
    const parfum = await produk('Parfum Rose', 45000, 5);
    const satuan = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data;
    const pcs = satuan.find((row: any) => row.value_param === 'pcs').id;
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' })).status, 200);
    const supplier_id = (await owner('POST', '/suppliers', {
      company_id: pusat, name: 'CV Kaca', contact_name: 'Rina', phone: '081234567890', address: 'Jl. Melati 1',
      bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'CV Kaca',
    })).body.data.id;
    const botol = { name: 'Botol 30ml', quantity: 10, price: 120000, pack_unit: 'karton', pack_size: 48, unit_id: pcs, products: [{ product_id: parfum, quantity: 1, unit_id: pcs }] };
    const buat = (item: object) => owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: wibDate(new Date()), items: [{ ...botol, ...item }] });
    for (const [salah, field] of [[{ quantity: 1.5 }, 'quantity'], [{ pack_size: 1 }, 'pack_size'], [{ pack_size: undefined }, 'pack_size'], [{ pack_unit: 'PCS' }, 'pack_unit']] as [object, string][]) {
      assert.equal((await buat(salah)).body.errors[0].field, `items[0].${field}`);
    }
    const po = (await buat({})).body.data;
    const [baris] = po.items;
    assert.deepEqual([po.total, baris.quantity, baris.unit, baris.price, baris.pack_unit, baris.pack_size], [1200000, 480, 'pcs', 2500, 'karton', 48]);

    // PO berikutnya sudah tahu isi kartonnya
    const [dikenal] = (await owner('GET', `/purchase-orders/materials?company_id=${pusat}&search=botol`)).body.data;
    assert.deepEqual([dikenal.last_price, dikenal.pack_unit, dikenal.pack_size], [2500, 'karton', 48]);

    const datang = await kirimFile(`/purchase-orders/${po.id}/receipts`, ['photo', 'reject_photo'], {
      items: JSON.stringify([{ item_id: baris.id, quantity: 480, rejected: 5, reject_reason: 'Pecah' }]), received_by: 'Andi',
    });
    assert.equal(datang.status, 201, JSON.stringify(datang.body));
    const [stokMasuk] = (await owner('GET', '/inventories/batches?search=botol')).body.data;
    assert.deepEqual([stokMasuk.remaining_stock, stokMasuk.pack_unit, stokMasuk.pack_size, stokMasuk.unit_cost], [475, 'karton', 48, 2500]);

    assert.equal((await kirimFile(`/purchase-orders/${po.id}/payment`, ['proof'], { paid_date: wibDate(new Date()) })).status, 200);
    const [belanja] = (await owner('GET', '/purchases')).body.data;
    assert.deepEqual([Number(belanja.items[0].quantity), belanja.items[0].unit, Number(belanja.items[0].unit_price), belanja.total_amount], [10, 'karton', 120000, '1200000.00']);
    const retur = (await kirimFile('/purchase-returns', ['photo'], {
      purchase_order_id: po.id, items: JSON.stringify([{ item_id: baris.id, quantity: 50 }]), reason: 'Retak', resolution: 'refund',
    })).body.data;
    assert.deepEqual([retur.refund_amount, retur.history[0].text], ['125000.00', 'Botol 30ml 1 karton + 2 pcs']);
    // harga yang tidak habis dibagi isinya tetap pas totalnya
    assert.equal((await buat({ quantity: 7, price: 100001 })).body.data.total, 700007);
  });

  it('transfer SO kurang ditagih sisanya, dan yang lebih dikembalikan dengan bukti', async () => {
    const { owner, pusat, kirimFile, partai, pesan, bukti, transfer, kirimDo, tagihan, metode, cek } = await setupPartai('TransferPas');
    assert.equal((await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' })).status, 201);
    await (await metode('QRIS'))(true);
    const rose = await partai('Rose', 200);
    const so = await pesan(rose, 10);
    const penjualan = async () => (await owner('GET', '/transactions')).body.total_sales;
    await bukti(so.id);
    for (const salah of [0, -1, 1.5, '100']) {
      assert.equal((await owner('POST', `/sales-orders/${so.id}/transfer/accept`, { amount: salah })).body.errors[0].field, 'amount');
    }
    const kurang = (await owner('POST', `/sales-orders/${so.id}/transfer/accept`, { amount: 60000 })).body;
    assert.deepEqual([kurang.data.status, kurang.data.transfers.map((row: any) => Number(row.amount)), kurang.message], ['confirmed', [60000], 'Transfer dicatat, sisanya ditagih ke customer']);
    assert.equal(await penjualan(), 0);
    assert.deepEqual((await cek('so', 'sales_orders', so.id)).facts.slice(-2).map((row: any) => row.value), ['Rp60.000', 'Rp40.000']);
    // DO hanya untuk yang uangnya sudah pas
    assert.match((await kirimDo(so, 10)).message, /sudah lunas/);
    const sisa = await tagihan(so.id);
    assert.deepEqual([sisa.transferred, sisa.remaining, sisa.options.methods, Boolean(sisa.options.transfer), sisa.transfer], [60000, 40000, ['QRIS'], true, null]);
    assert.ok(!JSON.stringify(sisa).includes('proof_url'));
    const qris = await fetch(`${URL}/api/sales-invoices/${so.id}/pay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payment_method: 'QRIS' }) });
    // sisanya juga boleh lewat QRIS, dan nominalnya hanya sisanya
    const [ditagih] = (await owner('GET', '/transactions?source=SALES%20ORDER')).body.data;
    assert.deepEqual([qris.status, ditagih.status, Number(ditagih.total)], [201, 'pending', 40000]);

    // sisanya ditransfer lebih 5.000: penjualannya tetap sebesar tagihan
    const lebih = (await transfer(so.id, 45000)).body.data;
    assert.deepEqual([lebih.status, Number(lebih.refund_due), lebih.refunded_at, await penjualan()], ['paid', 5000, null, 100000]);
    assert.equal((await tagihan(so.id)).refund.refunded_at, null);
    assert.equal((await kirimFile(`/sales-orders/${so.id}/transfer/refund`, [])).body.errors[0].field, 'proof');
    const kembali = (await kirimFile(`/sales-orders/${so.id}/transfer/refund`, ['proof'])).body.data;
    assert.ok(kembali.refunded_at && kembali.refund_proof_url && kembali.refunded_by);
    assert.equal((await kirimFile(`/sales-orders/${so.id}/transfer/refund`, ['proof'])).status, 409);
    assert.equal((await kirimDo(so, 10)).message, 'DO dibuat');

    // dibatalkan sesudah transfer sebagian: uangnya wajib kembali dengan bukti, dan bukti yang belum dicek menahan pembatalan
    const batal = await pesan(rose, 10);
    assert.equal((await transfer(batal.id, 30000)).status, 200);
    assert.equal((await owner('POST', `/sales-orders/${batal.id}/cancel`, { reason: 'Tidak jadi' })).body.errors[0].field, 'proof');
    await bukti(batal.id);
    assert.match((await kirimFile(`/sales-orders/${batal.id}/cancel`, ['proof'], { reason: 'Tidak jadi' })).body.message, /belum dicek/);
    assert.equal((await owner('POST', `/sales-orders/${batal.id}/transfer/reject`, { reason: 'Tidak masuk' })).status, 200);
    const selesai = (await kirimFile(`/sales-orders/${batal.id}/cancel`, ['proof'], { reason: 'Tidak jadi' })).body.data;
    assert.deepEqual([selesai.status, Number(selesai.refund_due), Boolean(selesai.refunded_at)], ['cancelled', 30000, true]);
    assert.equal(await penjualan(), 100000);

    // jenis usaha tidak bisa menghilangkan menunya selama masih ada yang berjalan
    const jenis = (await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.map((row: any) => [row.value_param, row.id]);
    const ganti = (nama: string) => owner('PUT', `/cabangs/${pusat}`, { business_type_id: new Map<string, string>(jenis).get(nama) });
    const [salahJenis] = (await ganti('Layanan & Penjualan')).body.errors;
    assert.equal(salahJenis.field, 'business_type_id');
    assert.match(salahJenis.message, /SO\/.* masih berjalan/);
    assert.equal((await ganti('Supply Chain')).status, 200);
    // produk di SO berjalan hanya bisa dinonaktifkan
    assert.match((await owner('DELETE', `/products/${rose}`)).body.message, /belum selesai/);
    assert.equal((await owner('PUT', `/products/${rose}`, { active: false })).status, 200);
  });

  /** Sales Order dengan DP atau Tempo, dan jawaban customer dari link-nya */
  const setupTempo = async (name: string) => {
    const usaha = await setupPartai(name);
    const { owner, pusat, kirimFile, partai, tagihan } = usaha;
    const PHONE = '081234567890';
    const rose = await partai('Rose', 1000);
    const tempo = { payment_term: 'tempo', tempo_days: 14 };
    const dp = (lain: object = {}) => ({ payment_term: 'deposit', deposit_amount: 30000, balance_due: 'after_delivery', tempo_days: 7, deposit_refundable: false, ...lain });
    const buat = (syarat: object, quantity = 10) =>
      owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko Harum', customer_phone: PHONE, items: [{ product_id: rose, quantity }], total: quantity * 10000, ...syarat });
    const batas = (credit_limit: number, tempo_days = 14) => owner('PUT', `/debts/customers/${PHONE}/credit`, { customer_name: 'Toko Harum', credit_limit, tempo_days });
    const jawab = async (id: string, langkah: string, isi: object) => {
      const res = await fetch(`${URL}/api/sales-invoices/${id}/${langkah}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(isi) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const setuju = async (id: string) => {
      const res = await jawab(id, 'approve', { name: 'Rina', terms_key: (await tagihan(id)).terms.key });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.data;
    };
    const baca = async (id: string) => (await owner('GET', `/sales-orders/${id}`)).body.data;
    const terimaDo = async (so: any, quantity: number) => {
      const { delivery_id } = (await usaha.kirimDo(so, quantity)).data;
      return (await kirimFile(`/sales-orders/${so.id}/deliveries/${delivery_id}/receipt`, ['photo'])).body.data;
    };
    const penjualan = async () => (await owner('GET', '/transactions')).body.total_sales;
    const piutang = async (query = '') => (await owner('GET', `/debts/receivables${query}`)).body.data;
    return { ...usaha, PHONE, rose, tempo, dp, buat, batas, jawab, setuju, baca, terimaDo, penjualan, piutang };
  };
  const majukan = (hari: number) => new Date(Date.now() + hari * 24 * 60 * 60 * 1000);

  it('SO DP: disetujui customer, dikerjakan sesudah DP masuk, dan baru menjadi penjualan saat lunas', async () => {
    const { owner, buat, dp, batas, jawab, setuju, baca, transfer, terimaDo, kirimDo, tagihan, penjualan, piutang, cek, pusat } = await setupTempo('BayarDp');
    const salah = async (lain: object) => (await buat(dp(lain))).body.errors[0].field;
    assert.equal(await salah({ payment_term: 'cicil' }), 'payment_term');
    assert.deepEqual([await salah({ deposit_amount: 0 }), await salah({ deposit_amount: 100000 })], ['deposit_amount', 'deposit_amount']);
    assert.deepEqual([await salah({ balance_due: 'nanti' }), await salah({ tempo_days: 0 }), await salah({ deposit_refundable: undefined })], ['balance_due', 'tempo_days', 'deposit_refundable']);
    // sisanya menjadi hutang, jadi perlu batas dari Owner
    assert.match((await buat(dp())).body.message, /belum boleh berhutang/);
    assert.equal((await batas(-1)).body.errors[0].field, 'credit_limit');
    assert.equal((await batas(70000)).body.data.available, 70000);
    const so = (await buat(dp())).body.data;
    assert.deepEqual([so.status, so.payment_term, so.bill.due_now, so.bill.remaining], ['confirmed', 'deposit', 30000, 100000]);
    assert.match((await buat(dp())).body.message, /Melebihi batas hutang/);

    // belum setuju: belum bisa bayar, dan yang disetujui harus syarat yang terakhir
    const lihat = await tagihan(so.id);
    assert.deepEqual([lihat.terms.needs_approval, lihat.options.transfer, lihat.schedule.map((row: any) => [row.label, row.amount])], [true, null, [['DP', 30000], ['Pelunasan', 70000]]]);
    assert.equal((await jawab(so.id, 'pay', { payment_method: 'QRIS' })).status, 409);
    assert.equal((await jawab(so.id, 'change-request', { change: 'DP 20 ribu saja' })).body.data.terms.change_request, 'DP 20 ribu saja');
    const diubah = (await owner('PUT', `/sales-orders/${so.id}/payment-terms`, dp({ deposit_amount: 40000 }))).body.data;
    assert.deepEqual([diubah.bill.due_now, diubah.change_request], [40000, null]);
    assert.match((await jawab(so.id, 'approve', { name: 'Rina', terms_key: lihat.terms.key })).body.message, /baru saja diubah/);
    assert.equal((await setuju(so.id)).due_now, 40000);
    assert.equal((await jawab(so.id, 'change-request', { change: 'x' })).status, 409);

    // DP kurang: belum dikerjakan. DP lebih memotong sisanya
    assert.equal((await transfer(so.id, 25000)).body.data.status, 'confirmed');
    assert.notEqual((await kirimDo(so, 1)).message, 'DO dibuat');
    const jalan = (await transfer(so.id, 20000)).body.data;
    assert.deepEqual([jalan.status, jalan.paid_at, Boolean(jalan.started_at), jalan.bill.remaining], ['paid', null, true, 55000]);
    assert.deepEqual([await penjualan(), (await piutang()).summary], [0, { total: 55000, overdue: 0 }]);
    assert.equal((await owner('PUT', `/sales-orders/${so.id}/payment-terms`, { payment_term: 'full' })).status, 409);
    assert.equal((await cek('so', 'sales_orders', so.id)).no, so.so_no);

    // barang keluar sebelum lunas: tampil terpisah dari penjualan
    const dashboard = async () => (await owner('GET', `/dashboard?period=today&company_id=${pusat}`)).body.data;
    assert.equal((await terimaDo(so, 6)).status, 'paid');
    assert.deepEqual([(await dashboard()).unpaid_goods, (await dashboard()).totals.sales.value], [{ amount: 15000, orders: 1 }, 0]);
    const diterima = await terimaDo(so, 4);
    assert.deepEqual([diterima.status, diterima.due_date, diterima.paid_at], ['sent', wibDate(majukan(7)), null]);
    assert.deepEqual((await dashboard()).unpaid_goods, { amount: 55000, orders: 1 });
    const [baris] = (await piutang()).rows;
    assert.deepEqual([baris.doc_no, baris.remaining, baris.days_past], [so.so_no, 55000, -7]);

    // pelunasan lebih 5.000: satu penjualan penuh, DP-nya tidak terhitung dua kali
    const lunas = (await transfer(so.id, 60000)).body.data;
    assert.deepEqual([lunas.status, Boolean(lunas.paid_at), Number(lunas.refund_due), lunas.bill.remaining], ['sent', true, 5000, 0]);
    assert.deepEqual([await penjualan(), (await owner('GET', '/transactions?source=SALES%20ORDER')).body.meta.total], [100000, 1]);
    assert.deepEqual([(await piutang()).rows, (await dashboard()).unpaid_goods.amount, (await dashboard()).totals.sales.value], [[], 0, 100000]);
    assert.equal((await baca(so.id)).bill.schedule.every((row: any) => row.paid_at), true);
  });

  it('SO DP lewat Midtrans: DP dan pelunasannya tidak dihitung penjualan sampai lunas', async () => {
    const { owner, buat, dp, setuju, baca, metode, jawab, penjualan, kirimDo } = await setupTempo('DpQris');
    assert.equal((await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' })).status, 201);
    await (await metode('QRIS'))(true);
    // sisanya sebelum dikirim: bukan hutang, jadi tidak perlu batas
    const so = (await buat(dp({ balance_due: 'before_shipping', tempo_days: undefined }))).body.data;
    await setuju(so.id);
    const bayar = async () => {
      assert.equal((await jawab(so.id, 'pay', { payment_method: 'QRIS' })).status, 201);
      const menunggu = (await owner('GET', '/transactions?source=SALES%20ORDER')).body.data.find((row: any) => row.status === 'pending');
      qrisOrders.set(menunggu.transaction_no, 'settlement');
      for (let i = 0; i < 2; i++) await post(`/api/transactions/${menunggu.id}/midtrans-callback`, {});
      return Number(menunggu.total);
    };
    assert.equal(await bayar(), 30000);
    const jalan = await baca(so.id);
    assert.deepEqual([jalan.status, jalan.paid_at, jalan.bill.transferred, await penjualan()], ['paid', null, 30000, 0]);
    assert.match((await kirimDo(so, 1)).message, /harus lunas dulu/);
    assert.equal(await bayar(), 70000);
    const lunas = await baca(so.id);
    assert.deepEqual([Boolean(lunas.paid_at), lunas.bill.transferred, await penjualan()], [true, 100000, 100000]);
    assert.equal((await kirimDo(so, 1)).message, 'DO dibuat');
  });

  it('SO Tempo: dikirim sesudah disetujui, diingatkan, dan tagihan telat menahan DO berikutnya', async () => {
    const { owner, pusat, role, karyawan, PHONE, tempo, buat, batas, setuju, baca, terimaDo, kirimDo, bukti, transfer, piutang, penjualan } = await setupTempo('BayarTempo');
    await batas(300000, 30);
    const [lama, baru] = [(await buat(tempo)).body.data, (await buat(tempo)).body.data];
    assert.equal((await kirimDo(lama, 10)).message === 'DO dibuat', false);
    assert.equal((await setuju(lama.id)).status, 'paid');
    await setuju(baru.id);
    assert.equal((await terimaDo(lama, 10)).due_date, wibDate(majukan(14)));

    // pengingat: H-3, hari H, H+1, lalu tiap 7 hari; berhenti selama ada bukti yang belum dicek
    const profil = (await owner('GET', '/users/profile')).body.data;
    waDevices.set(profil.id, { is_logged_in: true, is_connected: true, jid: '628111@s.whatsapp.net' });
    const jam = (hari: number, pukul = '09:30') => `${wibDate(majukan(hari))}T${pukul}:00+07:00`;
    const milikIni = () => waMessages.filter((row) => row.device === profil.id);
    const ingatkan = (...waktu: string[]) =>
      runServices(`for (const at of ${JSON.stringify(waktu)}) await require('./dist/services/payment-terms/reminders').sendPaymentRemindersService(new Date(at));`);
    waMessages.length = 0;
    // dua kali sehari dari H-6 sampai H+17: hanya di hari yang dijanjikan, dan sekali sehari
    await ingatkan(...Array.from({ length: 24 }, (_, i) => [jam(i + 8), jam(i + 8, '15:00')]).flat());
    assert.equal(milikIni().length, 5, 'H-3, H, H+1, H+8, H+15');
    assert.match(milikIni()[0]!.caption, /jatuh tempo .*14 hari lagi/);
    const diingatkan = async (waktu: string) => {
      const sebelum = milikIni().length;
      await query('UPDATE sales_orders SET last_reminded_on = NULL WHERE id = :id', { id: lama.id });
      await ingatkan(waktu);
      return milikIni().length - sebelum;
    };
    for (const [hari, jumlah] of [[10, 0], [11, 1], [12, 0], [14, 1], [15, 1], [16, 0], [22, 1]] as const) assert.equal(await diingatkan(jam(hari)), jumlah, `H${hari - 14}`);
    assert.equal(await diingatkan(jam(14, '08:59')), 0);
    await bukti(lama.id);
    assert.equal(await diingatkan(jam(14)), 0);
    assert.equal((await owner('POST', `/sales-orders/${lama.id}/transfer/reject`, { reason: 'Uangnya tidak ada' })).status, 200);
    waDevices.delete(profil.id);

    // telat 2 hari: DO pesanan lain ditahan sampai Owner mengizinkan
    await query('UPDATE sales_orders SET due_date = CAST(:hari AS date) WHERE id = :id', { id: lama.id, hari: wibDate(majukan(-2)) });
    assert.equal((await piutang()).summary.overdue, 100000);
    assert.match((await kirimDo(baru, 5)).message, /DO ditahan karena/);
    assert.equal((await baca(baru.id)).hold.so_no, lama.so_no);
    const staf = (await karyawan(await role('Piutang', ['Sales Order', 'Hutang Piutang']), pusat)).call;
    for (const [method, route, isi] of [
      ['POST', `/sales-orders/${baru.id}/allow-shipping`, { reason: 'x' }],
      ['PUT', `/sales-orders/${lama.id}/due-date`, { due_date: wibDate(majukan(5)), reason: 'x' }],
      ['POST', `/sales-orders/${lama.id}/write-off`, { reason: 'x' }],
      ['PUT', `/debts/customers/${PHONE}/credit`, { customer_name: 'x', credit_limit: 1, tempo_days: 1 }],
    ] as const) assert.equal((await staf(method, route, isi)).status, 403, route);
    assert.equal((await staf('GET', '/debts/receivables')).body.data.summary.total, 200000);
    assert.equal((await owner('POST', `/sales-orders/${baru.id}/allow-shipping`, { reason: 'Langganan lama' })).body.data.hold, null);
    assert.equal((await kirimDo(baru, 5)).message, 'DO dibuat');

    // Beri Waktu, lalu Tidak Bisa Ditagih
    assert.equal((await owner('PUT', `/sales-orders/${lama.id}/due-date`, { due_date: wibDate(majukan(-5)), reason: 'x' })).body.errors[0].field, 'due_date');
    const mundur = (await owner('PUT', `/sales-orders/${lama.id}/due-date`, { due_date: wibDate(majukan(5)), reason: 'Janji gajian' })).body.data;
    assert.deepEqual([mundur.due_date, mundur.due_history.length], [wibDate(majukan(5)), 1]);
    const customer = (await owner('GET', `/debts/customers/${PHONE}`)).body.data;
    assert.deepEqual([customer.name, customer.credit_limit, customer.used, customer.bills.length, customer.history.late_orders], ['Toko Harum', 300000, 200000, 2, 1]);
    assert.equal((await owner('GET', '/debts/customers?search=harum')).body.meta.total, 1);
    const ditutup = (await owner('POST', `/sales-orders/${lama.id}/write-off`, { reason: 'Tokonya tutup' })).body.data;
    assert.deepEqual([Boolean(ditutup.written_off_at), ditutup.bill.remaining, await penjualan()], [true, 0, 0]);
    assert.equal((await owner('GET', `/debts/customers/${PHONE}/credit`)).body.data.credit_limit, 0);
    assert.equal((await transfer(baru.id, 100000)).body.data.paid_at !== null, true);
    assert.equal(await penjualan(), 100000);
  });

  it('SO DP dibatalkan: DP hangus hanya kalau customer yang batal, dan tidak bisa sesudah barang keluar', async () => {
    const { owner, pusat, kirimFile, buat, dp, batas, setuju, transfer, kirimDo, penjualan } = await setupTempo('BatalDp');
    await batas(1000000);
    const berjalan = async (lain: object = {}) => {
      const so = (await buat(dp(lain))).body.data;
      await setuju(so.id);
      assert.equal((await transfer(so.id, 30000)).body.data.status, 'paid');
      return so;
    };
    const batal = (id: string, cancelled_by: string, bukti = false) => kirimFile(`/sales-orders/${id}/cancel`, bukti ? ['proof'] : [], { reason: 'Tidak jadi', cancelled_by });
    const so = await berjalan();
    assert.equal((await batal(so.id, '')).body.errors[0].field, 'cancelled_by');
    const hangus = (await batal(so.id, 'customer')).body.data;
    assert.deepEqual([hangus.status, Number(hangus.deposit_forfeited), hangus.refund_due], ['cancelled', 30000, null]);
    const dariKami = await berjalan();
    assert.equal((await batal(dariKami.id, 'seller')).body.errors[0].field, 'proof');
    assert.equal(Number((await batal(dariKami.id, 'seller', true)).body.data.refund_due), 30000);
    const boleh = await berjalan({ deposit_refundable: true });
    assert.equal((await batal(boleh.id, 'customer')).body.errors[0].field, 'proof');
    assert.equal((await kirimDo(boleh, 1)).message, 'DO dibuat');
    assert.match((await batal(boleh.id, 'seller', true)).body.message, /menu Return/);
    const { forfeited_deposits } = (await owner('GET', `/dashboard?period=today&company_id=${pusat}`)).body.data;
    assert.deepEqual([forfeited_deposits, await penjualan()], [30000, 0]);
  });

  it('Return SO yang belum lunas memotong tagihannya dulu, dan penjualan berkurang saat lunas', async () => {
    const { owner, kirimFile, buat, tempo, dp, batas, setuju, baca, transfer, terimaDo } = await setupTempo('ReturnTempo');
    await batas(1000000);
    const usul = async (isian: Record<string, string>) => {
      const res = await kirimFile('/return-orders', ['photo'], { reason: 'Pecah', resolution: 'refund', ...isian });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const catat = (id: string, lain: Record<string, string> = {}) => kirimFile(`/return-orders/${id}/approval`, ['proof'], { name: 'Rina', ...lain });
    const rekening = { account: 'BCA 1234567890 a.n. Rina' };

    // 3 rusak dari 10: tidak ada uang yang ditransfer, tagihannya tinggal 70.000
    const so = (await buat(tempo)).body.data;
    await setuju(so.id);
    const [kiriman] = (await terimaDo(so, 10)).deliveries;
    const barang = (quantity: number, item = so.items[0].id) => JSON.stringify([{ item_id: item, quantity }]);
    const pilihan = (await owner('GET', '/return-orders/deliveries')).body.data[0];
    assert.equal(pilihan.remaining, 100000);
    const rusak = await usul({ delivery_order_id: kiriman.id, items: barang(3), refund_amount: '30000' });
    assert.equal(Number(rusak.offset_amount), 30000);
    const resmi = (await catat(rusak.id)).body.data;
    assert.deepEqual([resmi.status, resmi.refund_account], ['done', null]);
    assert.deepEqual([(await baca(so.id)).bill.remaining, (await owner('GET', '/transactions')).body.total_returned], [70000, 0]);
    assert.equal(Boolean((await transfer(so.id, 70000)).body.data.paid_at), true);
    const { total_sales, total_returned } = (await owner('GET', '/transactions')).body;
    assert.deepEqual([total_sales, total_returned], [100000, 30000]);

    // DP 30.000, 8 dari 10 tidak bisa dikirim: 70.000 memotong sisanya, 10.000 ditransfer
    const kurang = (await buat(dp())).body.data;
    await setuju(kurang.id);
    await transfer(kurang.id, 30000);
    const kosong = await usul({ kind: 'unfulfilled', sales_order_id: kurang.id, items: barang(8, kurang.items[0].id) });
    assert.deepEqual([Number(kosong.refund_amount), Number(kosong.offset_amount)], [80000, 70000]);
    assert.equal((await catat(kosong.id)).status, 400);
    assert.equal((await catat(kosong.id, rekening)).body.data.status, 'open');
    assert.equal(Boolean((await baca(kurang.id)).paid_at), true);
    assert.equal((await owner('POST', `/return-orders/${kosong.id}/cancel`, { reason: 'x' })).status, 409);
    assert.equal((await kirimFile(`/return-orders/${kosong.id}/refund`, ['proof'])).body.data.status, 'done');
    const kini = (await owner('GET', '/transactions')).body;
    assert.deepEqual([kini.total_sales, kini.total_returned], [200000, 110000]);
    assert.equal((await terimaDo(kurang, 2)).status, 'sent');

    // semuanya tidak bisa dikirim dan DP-nya kembali: SO batal, tidak pernah menjadi penjualan
    const habis = (await buat(dp())).body.data;
    await setuju(habis.id);
    await transfer(habis.id, 30000);
    const semua = await usul({ kind: 'unfulfilled', sales_order_id: habis.id, items: barang(10, habis.items[0].id) });
    assert.equal((await catat(semua.id, rekening)).body.data.status, 'open');
    assert.equal((await kirimFile(`/return-orders/${semua.id}/refund`, ['proof'])).body.data.status, 'done');
    assert.equal((await baca(habis.id)).status, 'cancelled');
    assert.equal((await owner('GET', '/transactions')).body.total_sales, kini.total_sales);
  });

  it('PO DP dan Tempo: dibayar bertahap, return memotong hutang, dan Owner diingatkan', async () => {
    const { owner, pusat, produk, kirimFile } = await setupPartai('HutangPo');
    const parfum = await produk('Parfum', 45000, 5);
    const pcs = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'pcs').id;
    await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' });
    const isianSupplier = { company_id: pusat, name: 'CV Kaca', contact_name: 'Rina', phone: '081234567890', address: 'Jl. Melati 1', bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'CV Kaca' };
    const supplier_id = (await owner('POST', '/suppliers', isianSupplier)).body.data.id;
    const hariIni = wibDate(new Date());
    const botol = { name: 'Botol', quantity: 100, price: 2500, unit_id: pcs, products: [{ product_id: parfum, quantity: 1, unit_id: pcs }] };
    const buat = (syarat: object) => owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: hariIni, items: [botol], ...syarat });
    const bayar = (id: string, amount?: number) => kirimFile(`/purchase-orders/${id}/payment`, ['proof'], { paid_date: hariIni, ...(amount && { amount: String(amount) }) });
    const datang = (po: any, quantity: number) => kirimFile(`/purchase-orders/${po.id}/receipts`, ['photo'], { items: JSON.stringify([{ item_id: po.items[0].id, quantity }]), received_by: 'Andi' });
    const hutang = async () => (await owner('GET', '/debts/payables')).body.data;
    const belanja = async () => (await owner('GET', '/purchases')).body.data;

    assert.equal((await buat({ payment_term: 'deposit', deposit_amount: 250000, balance_due: 'before_shipping' })).body.errors[0].field, 'deposit_amount');
    const po = (await buat({ payment_term: 'deposit', deposit_amount: 50000, balance_due: 'after_delivery', tempo_days: 10 })).body.data;
    assert.deepEqual([po.due_now, po.remaining, po.schedule.map((row: any) => row.amount)], [50000, 250000, [50000, 200000]]);
    // link PO tidak memuat catatan pembayaran
    const link = ((await (await fetch(`${URL}/api/supplier-orders/${po.id}`)).json()) as any).data;
    assert.deepEqual([link.schedule.map((row: any) => row.amount), JSON.stringify(link).includes('paid_')], [[50000, 200000], false]);
    assert.equal((await bayar(po.id, 250000)).status, 409);
    const dibayar = (await bayar(po.id, 50000)).body.data;
    assert.deepEqual([dibayar.paid_at, dibayar.paid_amount, dibayar.remaining, dibayar.payments[0].kind], [null, 50000, 200000, 'deposit']);
    assert.match((await belanja())[0].note, /^DP PO\//);
    const lengkap = (await datang(po, 100)).body.data;
    assert.deepEqual([lengkap.status, lengkap.due_date], ['received', wibDate(majukan(10))]);
    assert.deepEqual((await hutang()).summary, { total: 200000, overdue: 0 });

    // 20 retak: 50.000 memotong hutang, tanpa uang yang ditransfer supplier
    const retak = (await kirimFile('/purchase-returns', ['photo'], { purchase_order_id: po.id, items: JSON.stringify([{ item_id: po.items[0].id, quantity: 20 }]), reason: 'Retak', resolution: 'refund', refund_amount: '50000' })).body.data;
    assert.equal(Number(retak.offset_amount), 50000);
    assert.equal((await kirimFile(`/purchase-returns/${retak.id}/approval`, ['proof'], { name: 'Rina' })).body.data.status, 'done');
    assert.equal((await hutang()).rows[0].remaining, 150000);

    // Owner diingatkan di tombol lonceng 3 hari sebelum jatuh tempo, sekali saja
    await runServices(`for (const pukul of ['09:30', '16:00']) await require('./dist/services/payment-terms/reminders').sendPaymentRemindersService(new Date('${wibDate(majukan(7))}T' + pukul + ':00+07:00'));`);
    const kabar = (await owner('GET', '/notifications')).body.data.filter((row: any) => row.type === 'PAYABLE_DUE');
    assert.deepEqual([kabar.length, /Rp150\.000 ke CV Kaca/.test(kabar[0].message)], [1, true]);

    const lunas = (await bayar(po.id, 150000)).body.data;
    assert.deepEqual([Boolean(lunas.paid_at), lunas.paid_amount, lunas.remaining, lunas.payments.map((row: any) => row.kind)], [true, 200000, 0, ['deposit', 'final']]);
    assert.equal((await bayar(po.id)).status, 409);
    assert.equal((await belanja()).reduce((sum: number, row: any) => sum + Number(row.total_amount), 0), 200000);
    assert.deepEqual((await hutang()).rows, []);
    // pelunasannya dibatalkan: DP-nya tetap terhitung
    const terakhir = lunas.payments[1].id;
    const jawabSupplier = await fetch(`${URL}/api/supplier-payments/${terakhir}/not-received`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Rina', note: 'Tidak masuk' }) });
    assert.equal(jawabSupplier.status, 200, await jawabSupplier.text());
    assert.equal((await owner('POST', `/purchase-orders/${po.id}/payments/${terakhir}/cancel`, { reason: 'Salah transfer' })).status, 200);
    const kembali = (await owner('GET', `/purchase-orders/${po.id}`)).body.data;
    assert.deepEqual([kembali.paid_at, kembali.paid_amount, kembali.remaining], [null, 50000, 150000]);

    // DP lebih besar dari barang yang datang: ditutup dengan uang kembali. Tempo yang kurang datang tinggal hutang barangnya
    const tutup = (id: string, bukti = false) => kirimFile(`/purchase-orders/${id}/close`, bukti ? ['proof'] : [], { reason: 'Stok habis' });
    const besar = (await buat({ payment_term: 'deposit', deposit_amount: 100000, balance_due: 'after_delivery', tempo_days: 5 })).body.data;
    await bayar(besar.id);
    await datang(besar, 20);
    assert.equal((await tutup(besar.id)).body.errors[0].field, 'proof');
    const ditutup = (await tutup(besar.id, true)).body.data;
    assert.deepEqual([Boolean(ditutup.paid_at), ditutup.remaining], [true, 0]);
    const tempo = (await buat({ payment_term: 'tempo', tempo_days: 5 })).body.data;
    await datang(tempo, 40);
    const sebagian = (await tutup(tempo.id)).body.data;
    assert.deepEqual([sebagian.paid_at, sebagian.remaining, sebagian.due_date], [null, 100000, wibDate(majukan(5))]);
    assert.deepEqual((await hutang()).summary.total, 250000);
  });

  /** Promo partai yang ditanggung supplier, dari Surat Promo sampai klaimnya, dengan jawaban supplier dari link-nya */
  it('Dashboard Supply Chain: piutang, hutang, PO, dan yang perlu ditindak dari data yang sama dengan menunya', async () => {
    const { owner, pusat, role, karyawan, produk, partai, pesan, bukti, transfer, tempo, buat, batas, setuju, terimaDo } = await setupTempo('DashSupply');
    const hariIni = wibDate(new Date());
    const supply = async (call = owner) => {
      const res = await call('GET', `/dashboard/supply?company_id=${pusat}&period=today`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.data;
    };
    const jendela = (data: any) => Object.fromEntries(data.cash.map((row: any) => [row.key, [row.incoming, row.outgoing]]));
    const kosong = await supply();
    assert.deepEqual([kosong.tasks, kosong.payables, kosong.sales.receivables, kosong.sales.running], [[], { total: 0, late: 0, due_soon: 0 }, { total: 0, late: 0, due_soon: 0 }, { count: 0, amount: 0 }]);
    assert.deepEqual(kosong.cash.map((row: any) => row.key), ['late', 'week', 'next_week', 'later', 'none']);

    // SO Tempo: dikerjakan, lalu diterima dan menjadi piutang 14 hari lagi
    await batas(300000, 14);
    const so = (await buat(tempo)).body.data;
    await setuju(so.id);
    const jalan = await supply();
    assert.deepEqual([jalan.sales.stages.paid, jalan.sales.running], [1, { count: 1, amount: 100000 }]);
    await terimaDo(so, 10);
    const diterima = await supply();
    assert.deepEqual([diterima.sales.stages.unpaid, diterima.sales.running.count, diterima.sales.receivables.total], [1, 0, 100000]);
    assert.deepEqual(jendela(diterima).next_week, [100000, 0]);

    // telat 3 hari: paling atas di Perlu Ditindak
    await query('UPDATE sales_orders SET due_date = CAST(:hari AS date) - 3 WHERE id = :id', { id: so.id, hari: hariIni });
    const telat = await supply();
    assert.deepEqual(telat.tasks[0], { kind: 'late_receivable', count: 1, amount: 100000, detail: 'paling lama telat 3 hari' });
    assert.deepEqual([telat.sales.receivables.late, jendela(telat).late], [100000, [100000, 0]]);

    // bukti transfer menunggu dicek, dan SO lunas yang stoknya kurang
    const cek = (await buat({})).body.data;
    await bukti(cek.id);
    const melati = await partai('Melati', 2);
    const kurang = await pesan(melati, 5);
    assert.equal((await transfer(kurang.id)).status, 200);
    const kerja = await supply();
    const tugas = (kind: string) => kerja.tasks.find((row: any) => row.kind === kind);
    assert.deepEqual([tugas('check_transfer').count, tugas('stock_short').count, tugas('stock_short').detail], [1, 1, 'Melati']);
    assert.deepEqual([kerja.sales.stages.confirmed, kerja.sales.stages.paid], [1, 1]);
    // penjualan SO lunas di periode ini, sudah termasuk di tab Penjualan
    assert.deepEqual([kerja.sales.totals.sales.value, kerja.sales.totals.orders, kerja.sales.top_customers], [50000, 1, [{ name: 'Toko Harum', orders: 1, amount: 50000 }]]);
    assert.equal((await owner('GET', `/dashboard?company_id=${pusat}&period=today`)).body.data.totals.sales.value >= 50000, true);

    // PO lewat tanggal dibutuhkan, dan hutangnya jatuh tempo 2 hari lagi
    const pcs = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'pcs').id;
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' })).status, 200);
    const isianSupplier = { company_id: pusat, name: 'CV Kaca', contact_name: 'Rina', phone: '081234567891', address: 'Jl. Melati 1', bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'CV Kaca' };
    const supplier_id = (await owner('POST', '/suppliers', isianSupplier)).body.data.id;
    const parfum = await produk('Parfum', 45000, 5);
    const botol = { name: 'Botol', quantity: 10, price: 3000, unit_id: pcs, products: [{ product_id: parfum, quantity: 1, unit_id: pcs }] };
    const po = (await owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: hariIni, items: [botol] })).body.data;
    assert.deepEqual(jendela(await supply()).none, [0, 30000]);
    await query('UPDATE purchase_orders SET needed_date = CAST(:hari AS date) - 2, due_date = CAST(:hari AS date) + 2 WHERE id = :id', { id: po.id, hari: hariIni });
    const belanja = await supply();
    assert.deepEqual([belanja.purchases, belanja.payables, jendela(belanja).week], [{ open: 1, late: 1, ordered: 1, partial: 0 }, { total: 30000, late: 0, due_soon: 30000 }, [0, 30000]]);
    assert.deepEqual(belanja.tasks.map((row: any) => row.kind), ['late_receivable', 'late_purchase', 'stock_short', 'due_payable', 'check_transfer']);

    // karyawan hanya melihat pekerjaan dari menu yang dimilikinya
    const gudang = (await karyawan(await role('Gudang', ['Cabang', 'Purchase Order']), pusat)).call;
    assert.deepEqual((await supply(gudang)).tasks.map((row: any) => row.kind), ['late_purchase']);

    // cabang eceran saja: hanya belanja dan hutang
    const eceran = await setupKasir('DashEceran');
    const lihat = (await eceran.owner('GET', `/dashboard/supply?company_id=${eceran.pusat}`)).body.data;
    assert.deepEqual([lihat.sales, lihat.tasks], [null, []]);
  });

  const setupPromo = async (name: string) => {
    const usaha = await setupTempo(name);
    const { owner, pusat, rose } = usaha;
    const pcs = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'pcs').id;
    await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' });
    const isianSupplier = { company_id: pusat, name: 'Wangi Abadi', contact_name: 'Ratna', phone: '081355512345', address: 'Jl. Melati 1', bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'Wangi Abadi' };
    const supplier_id = (await owner('POST', '/suppliers', isianSupplier)).body.data.id;
    const hariIni = wibDate(new Date());
    const isian = { company_id: pusat, name: 'Promo Rose', funded_by: 'supplier', supplier_id, form: 'percent', value: 5, product_ids: [rose], min_quantity: 10, budget: 20000, starts_on: hariIni, ends_on: wibDate(majukan(30)), claim_until: wibDate(majukan(60)) };
    const promo = async (lain: object = {}) => {
      const res = await owner('POST', '/trade-promos', { ...isian, ...lain });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const link = async (rute: string, body?: object, file?: { field: string }) => {
      const form = new FormData();
      if (file) {
        Object.entries(body ?? {}).forEach(([key, value]) => form.set(key, String(value)));
        if (file.field) form.set(file.field, new Blob([new Uint8Array(Buffer.from('%PDF-1.4 surat'))], { type: 'application/pdf' }), 'surat.pdf');
      }
      const kirim = file ? { method: 'POST', body: form } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
      const res = await fetch(`${URL}/api${rute}`, body ? kirim : undefined);
      return { status: res.status, body: (await res.json()) as any };
    };
    const setujuPromo = async (id: string) => {
      const { version } = (await link(`/supplier-promos/${id}`)).body.data;
      const res = await link(`/supplier-promos/${id}/approve`, { name: 'Ratna', version });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.data;
    };
    const pesanPromo = (trade_promo_id: string, quantity: number, total: number, lain: object = {}) =>
      owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko Harum', customer_phone: usaha.PHONE, items: [{ product_id: rose, quantity }], total, trade_promo_id, ...lain });
    /** Dibayar lunas lalu semua barangnya diterima */
    const selesaikan = async (so: any) => {
      assert.equal((await usaha.transfer(so.id)).status, 200);
      const items = so.items.map(({ id, quantity }: any) => ({ item_id: id, quantity }));
      const { delivery_id } = (await owner('POST', `/sales-orders/${so.id}/deliveries`, { items, recipient_name: 'Rina', address: 'Jl. Rahasia 9' })).body.data;
      const res = await usaha.kirimFile(`/sales-orders/${so.id}/deliveries/${delivery_id}/receipt`, ['photo']);
      assert.equal(res.body.data.status, 'sent', JSON.stringify(res.body));
      return res.body.data;
    };
    const bacaPromo = async (id: string) => (await owner('GET', `/trade-promos/${id}`)).body.data;
    return { ...usaha, pcs, supplier_id, hariIni, isian, promo, link, setujuPromo, pesanPromo, selesaikan, bacaPromo };
  };

  it('promo di toko online: label, potongan otomatis di keranjang, dan pemakaiannya ikut tercatat di SO', async () => {
    const { owner, pusat, rose, PHONE, promo, link, setujuPromo, pesanPromo, bacaPromo } = await setupPromo('PromoToko');
    const surat = await promo();
    const etalase = async () => (await link(`/shops/${pusat}`)).body.data.products.find((row: any) => row.id === rose).promo;
    const keranjang = async (quantity: number) => (await link(`/shops/${pusat}/promos`, { items: [{ product_id: rose, quantity }] })).body.data;
    // belum disetujui supplier
    assert.deepEqual([await etalase(), await keranjang(20)], [null, []]);
    await setujuPromo(surat.id);
    const label = await etalase();
    assert.deepEqual([label.name, label.label, label.min_quantity, label.left], ['Promo Rose', 'Diskon 5%', 10, 'Sisa potongan Rp20.000']);
    const [kurang] = await keranjang(4);
    assert.deepEqual([kurang.missing, kurang.discount], [6, 0]);
    const [dapat] = await keranjang(20);
    assert.deepEqual([dapat.missing, dapat.discount, dapat.is_limited, dapat.company_id], [0, 10000, false, pusat]);
    assert.equal(/Wangi Abadi/.test(JSON.stringify([label, dapat])), false);

    const pembeliBaru = async () => {
      const phone = `08${crypto.randomInt(1e9, 9e9)}`;
      const res = await post('/api/users/register', { full_name: 'Rina', email: `rina-${phone}@luma.test`, phone, password: 'rahasia123', role: 'Pembeli', agree: true });
      const pembeli = api(((await res.json()) as any).data.access_token);
      return (quantity: number, total: number) =>
        pembeli('POST', '/buyer-orders', { shop_id: pusat, buyer_name: 'Toko Harum', contact_name: 'Rina', contact_phone: PHONE, address: 'Jl. Contoh 10', items: [{ product_id: rose, quantity }], total });
    };
    const [pesan, pesanLain] = [await pembeliBaru(), await pembeliBaru()];
    assert.equal((await pesan(20, 200000)).status, 409);
    const dibuat = await pesan(20, 190000);
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    const [so] = dibuat.body.data;
    assert.deepEqual([Number(so.total), so.status, /Wangi Abadi|covered/.test(JSON.stringify(so))], [190000, 'waiting', false]);

    // admin melihat promonya sebelum menerima; supplier baru melihat pesanannya sesudah diterima
    const dilihatAdmin = (await owner('GET', `/sales-orders/${so.id}`)).body.data;
    assert.deepEqual([dilihatAdmin.promo.promo_no, dilihatAdmin.promo.covered_amount], [surat.promo_no, 10000]);
    const laporan = async () => (await link(`/supplier-promos/${surat.id}`)).body.data.usages.length;
    assert.deepEqual([(await bacaPromo(surat.id)).used.rest, (await bacaPromo(surat.id)).usages[0].claim.state, await laporan()], [10000, 'waiting', 0]);
    // sisa limit 10.000, sedangkan 5% dari 400.000 adalah 20.000
    assert.equal((await etalase()).left, 'Sisa potongan Rp10.000');
    const [sebatas] = await keranjang(40);
    assert.deepEqual([sebatas.discount, sebatas.is_limited], [10000, true]);
    assert.equal((await owner('POST', `/sales-orders/${so.id}/reject`, { reason: 'Stok habis' })).status, 200);
    assert.equal((await bacaPromo(surat.id)).used.rest, 20000);
    const lagi = (await pesan(20, 190000)).body.data[0];
    assert.equal((await owner('POST', `/sales-orders/${lagi.id}/confirm`, { payment_term: 'full' })).body.data.total, '190000.00');
    assert.equal(await laporan(), 1);

    // dua pembeli bersamaan: sisa limitnya hanya cukup untuk satu
    const bersamaan = await Promise.all([pesan(20, 190000), pesanLain(20, 190000)]);
    assert.deepEqual(bersamaan.map(({ status }) => status).sort(), [201, 409]);
    assert.deepEqual([await etalase(), await keranjang(20)], [null, []]);
    assert.equal((await pesanLain(20, 200000)).status, 201);

    // satu pesanan satu promo, yang paling hemat; yang khusus customer tertentu hanya lewat admin
    const sendiri = { funded_by: 'self', supplier_id: undefined, claim_until: undefined, budget: undefined };
    await promo({ ...sendiri, name: 'Potongan Kecil', form: 'amount', value: 100 });
    const gratis = { name: 'Bonus Rose', form: 'goods', buy_quantity: 10, free_quantity: 1, free_product_id: rose, value: undefined, min_quantity: undefined };
    await promo({ ...sendiri, ...gratis });
    const khusus = await promo({ ...sendiri, name: 'Khusus', value: 50, customers: [{ name: 'Toko Harum', phone: PHONE }] });
    const [bonus] = await keranjang(20);
    assert.deepEqual([bonus.name, bonus.free.quantity, bonus.discount, bonus.has_others], ['Bonus Rose', 2, 0, true]);
    const denganBonus = (await pesanLain(20, 200000)).body.data[0];
    assert.deepEqual(denganBonus.items.map((row: any) => [row.is_bonus, row.quantity]).sort(), [[false, 20], [true, 2]]);
    assert.equal((await pesanPromo(khusus.id, 20, 100000)).status, 201);
  });

  it('promo supplier: disetujui dulu, dipotong di SO sebatas limitnya, lalu diklaim dengan memotong tagihan', async () => {
    const { owner, pusat, rose, PHONE, pcs, supplier_id, hariIni, isian, promo, link, setujuPromo, pesanPromo, selesaikan, bacaPromo, kirimFile, tagihan, cek } = await setupPromo('PromoUang');
    const salah = async (lain: object) => (await owner('POST', '/trade-promos', { ...isian, ...lain })).body.errors[0].field;
    assert.equal(await salah({ value: 100 }), 'value');
    assert.equal(await salah({ ends_on: '2020-01-01' }), 'ends_on');
    assert.equal(await salah({ claim_until: hariIni }), 'claim_until');
    assert.equal(await salah({ supplier_id: pusat }), 'supplier_id');

    const surat = await promo();
    assert.deepEqual([surat.status, surat.used.rest], ['proposed', 20000]);
    assert.equal((await pesanPromo(surat.id, 20, 190000)).status, 409);
    const lama = (await link(`/supplier-promos/${surat.id}`)).body.data;
    assert.equal((await link(`/supplier-promos/${surat.id}/change-request`, { name: 'Ratna', note: 'Cukup 5 persen', version: lama.version })).status, 200);
    assert.equal((await bacaPromo(surat.id)).change_request.text, 'Cukup 5 persen');
    assert.equal((await owner('PUT', `/trade-promos/${surat.id}`, isian)).body.data.status, 'proposed');
    assert.equal((await link(`/supplier-promos/${surat.id}/approve`, { name: 'Ratna', version: lama.version })).status, 409);
    assert.equal((await setujuPromo(surat.id)).status, 'active');
    assert.equal((await owner('PUT', `/trade-promos/${surat.id}`, isian)).status, 409);
    assert.equal((await owner('DELETE', `/suppliers/${supplier_id}`)).status, 409);
    assert.equal((await cek('pr', 'trade_promos', surat.id)).state, 'official');

    const cocok = async (quantity: number) => (await owner('POST', '/sales-orders/promos', { company_id: pusat, customer_phone: PHONE, items: [{ product_id: rose, quantity }] })).body.data[0];
    assert.match((await cocok(5)).blocked, /minimal 10/);
    assert.deepEqual([(await cocok(20)).covered, (await cocok(20)).total], [10000, 190000]);

    const pertama = (await pesanPromo(surat.id, 20, 190000)).body.data;
    assert.deepEqual([Number(pertama.total), Number(pertama.items[0].price), Number(pertama.items[0].normal_price), pertama.promo.covered_amount], [190000, 9500, 10000, 10000]);
    const dilihatCustomer = await tagihan(pertama.id);
    assert.deepEqual([Number(dilihatCustomer.items[0].normal_price), /Wangi Abadi|covered|Promo Rose/.test(JSON.stringify(dilihatCustomer))], [10000, false]);

    // sisa limit 10.000, sedangkan 5% dari 400.000 adalah 20.000
    const sebatas = (await pesanPromo(surat.id, 40, 390000)).body.data;
    assert.deepEqual([Number(sebatas.total), (await bacaPromo(surat.id)).used.rest], [390000, 0]);
    assert.equal((await pesanPromo(surat.id, 10, 95000)).status, 409);
    assert.equal((await owner('POST', `/sales-orders/${sebatas.id}/cancel`, { reason: 'Tidak jadi' })).status, 200);
    assert.equal((await bacaPromo(surat.id)).used.rest, 10000);
    const penuh = (await pesanPromo(surat.id, 40, 380000, { over_limit: 'self' })).body.data;
    assert.deepEqual([penuh.promo.given_amount, penuh.promo.covered_amount], [20000, 10000]);

    // hanya yang barangnya sudah diterima yang bisa diklaim
    const sebelum = await bacaPromo(surat.id);
    const usage = (so: any, data: any) => data.usages.find((row: any) => row.sales_order_id === so.id);
    assert.equal(usage(pertama, sebelum).claim.state, 'undelivered');
    assert.equal((await owner('POST', '/debit-notes', { trade_promo_id: surat.id, usage_ids: [usage(pertama, sebelum).id] })).status, 409);
    await selesaikan(pertama);
    await selesaikan(penuh);
    const ids = [usage(pertama, sebelum).id, usage(penuh, sebelum).id];
    const nota = await owner('POST', '/debit-notes', { trade_promo_id: surat.id, usage_ids: ids });
    assert.deepEqual([nota.status, nota.body.data.amount, nota.body.data.status], [201, 20000, 'proposed'], JSON.stringify(nota.body));
    const { id } = nota.body.data;
    assert.equal((await owner('POST', '/debit-notes', { trade_promo_id: surat.id, usage_ids: ids })).status, 409);

    const rute = `/supplier-debit-notes/${id}`;
    const klaim = (await link(rute)).body.data;
    assert.deepEqual([klaim.usages.length, klaim.options, klaim.usages[0].customer], [2, null, 'Toko Harum']);
    assert.equal(new RegExp(`${PHONE}|Rahasia|9500|380000|190000`).test(JSON.stringify(klaim)), false);
    const bukti = await fetch(`${URL}/api${rute}/proofs/${klaim.usages[0].id}`);
    assert.deepEqual([bukti.status, bukti.headers.get('content-type')], [200, 'application/pdf']);
    assert.equal((await fetch(`${URL}/api${rute}/pdf`)).status, 200);
    assert.equal((await fetch(`${URL}/api/supplier-promos/${surat.id}/report`)).status, 200);

    const siap = (await link(`${rute}/approve`, { name: 'Ratna', version: klaim.version })).body.data;
    assert.deepEqual([siap.status, siap.options.bank.account_no, siap.options.goods, siap.options.orders], ['open', '1234567890', false, []]);

    // PO yang belum selesai diterima tidak bisa dipotong, karena masih bisa batal
    const botol = { name: 'Botol', quantity: 10, price: 5000, unit_id: pcs, products: [{ product_id: rose, quantity: 1, unit_id: pcs }] };
    const po = (await owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: hariIni, items: [botol], payment_term: 'tempo', tempo_days: 10 })).body.data;
    assert.deepEqual((await link(rute)).body.data.options.orders, []);
    await kirimFile(`/purchase-orders/${po.id}/receipts`, ['photo'], { items: JSON.stringify([{ item_id: po.items[0].id, quantity: 10 }]), received_by: 'Andi' });
    const potong = { name: 'Ratna', method: 'offset', purchase_order_id: po.id, sent_on: hariIni };
    assert.equal((await link(`${rute}/payments`, potong, { field: '' })).body.errors[0].field, 'proof');
    assert.equal((await link(`${rute}/payments`, { ...potong, amount: 20001 }, { field: 'proof' })).body.errors[0].field, 'amount');
    const kiriman = (await link(`${rute}/payments`, potong, { field: 'proof' })).body.data;
    assert.deepEqual([kiriman.status, kiriman.payments[0].status], ['open', 'waiting']);
    assert.equal((await link(`${rute}/payments`, potong, { field: 'proof' })).status, 409);
    const hutang = async () => (await owner('GET', `/purchase-orders/${po.id}`)).body.data.remaining;
    assert.equal(await hutang(), 50000);
    assert.deepEqual((await owner('GET', '/debit-notes?stage=checking')).body.meta.total, 1);

    const cekKiriman = (langkah: string, body: object) => owner('POST', `/debit-notes/${id}/payments/${langkah}`, body);
    assert.equal((await cekKiriman(`${kiriman.payments[0].id}/reject`, { reason: 'Suratnya belum ditandatangani' })).body.data.payments[0].status, 'rejected');
    assert.equal(await hutang(), 50000);
    const lagi = (await link(`${rute}/payments`, potong, { field: 'proof' })).body.data.payments[1].id;
    const lunas = (await cekKiriman(`${lagi}/accept`, {})).body.data;
    assert.deepEqual([lunas.status, lunas.remaining, await hutang()], ['paid', 0, 30000]);
    assert.equal((await cekKiriman(`${lagi}/accept`, {})).status, 409);
    assert.equal((await cek('dn', 'debit_notes', id)).status, 'tercatat lunas');
    const kabar = (await owner('GET', '/notifications?limit=100')).body.data.map((row: any) => row.type);
    for (const type of ['TRADE_PROMO_APPROVED', 'TRADE_PROMO_CHANGE', 'DEBIT_NOTE_APPROVED', 'DEBIT_NOTE_PAYMENT']) assert.ok(kabar.includes(type), type);
  });

  it('promo barang gratis: bonus ikut SO dan DO, klaimnya bisa diubah, diganti barang sebagian lalu sisanya transfer', async () => {
    const { owner, rose, promo, link, setujuPromo, pesanPromo, selesaikan, bacaPromo, kirimFile, stok, hariIni } = await setupPromo('PromoBarang');
    const surat = await promo({ form: 'goods', value: 6000, buy_quantity: 10, free_quantity: 1, free_product_id: rose, budget: 100 });
    await setujuPromo(surat.id);
    const so = (await pesanPromo(surat.id, 50, 500000)).body.data;
    assert.deepEqual(so.items.map((row: any) => [row.is_bonus, row.quantity, Number(row.price)]).sort(), [[false, 50, 10000], [true, 5, 0]]);
    const kecil = (await pesanPromo(surat.id, 20, 200000)).body.data;
    await selesaikan(so);
    await selesaikan(kecil);
    assert.equal(await stok(rose), 1000 - 77);

    const { usages } = await bacaPromo(surat.id);
    const semua = usages.map((row: any) => row.id);
    const nota = (await owner('POST', '/debit-notes', { trade_promo_id: surat.id, usage_ids: semua })).body.data;
    assert.deepEqual([nota.quantity, nota.amount], [7, 42000]);
    const rute = `/supplier-debit-notes/${nota.id}`;
    const { version } = (await link(rute)).body.data;
    assert.equal((await link(`${rute}/change-request`, { name: 'Ratna', note: 'Satu SO dulu', version })).status, 200);
    const satu = usages.find((row: any) => row.sales_order_id === so.id).id;
    const diubah = (await owner('PUT', `/debit-notes/${nota.id}`, { usage_ids: [satu] })).body.data;
    assert.deepEqual([diubah.status, diubah.quantity, diubah.amount], ['proposed', 5, 30000]);
    // yang dikeluarkan bisa diklaim lagi
    assert.deepEqual((await bacaPromo(surat.id)).usages.map((row: any) => row.claim.state).sort(), ['claimed', 'ready']);

    const siap = (await link(`${rute}/approve`, { name: 'Ratna', version: (await link(rute)).body.data.version })).body.data;
    assert.equal(siap.options.goods, true);
    const kiriman = (await link(`${rute}/payments`, { name: 'Ratna', method: 'goods', sent_on: hariIni }, { field: '' })).body.data;
    assert.deepEqual([kiriman.payments[0].quantity, await stok(rose)], [5, 923]);
    const terima = (id: string, isian: Record<string, string>, foto = true) => kirimFile(`/debit-notes/${nota.id}/payments/${id}/accept`, foto ? ['photo'] : [], isian);
    assert.equal((await terima(kiriman.payments[0].id, { quantity: '3' }, false)).body.errors[0].field, 'photo');
    assert.equal((await terima(kiriman.payments[0].id, { quantity: '6' })).body.errors[0].field, 'quantity');
    const sebagian = (await terima(kiriman.payments[0].id, { quantity: '3' })).body.data;
    assert.deepEqual([sebagian.status, sebagian.remaining, sebagian.remaining_quantity, await stok(rose)], ['open', 12000, 2, 926]);

    // supplier dan pihak usaha diingatkan, masing-masing sekali sehari
    const jalankan = (hari: number) => runServices(`await require('./dist/services/debit-notes/reminders').sendClaimRemindersService(new Date('${wibDate(majukan(hari))}T10:00:00+07:00'));`);
    const transfer = (await link(`${rute}/payments`, { name: 'Ratna', method: 'transfer', sent_on: hariIni }, { field: 'proof' })).body.data.payments[1];
    await jalankan(1);
    await jalankan(1);
    const belumDicek = (await owner('GET', '/notifications?limit=100')).body.data.filter((row: any) => row.title === 'Penggantian klaim belum dicek');
    assert.equal(belumDicek.length, 1);
    await jalankan(46);
    assert.equal((await owner('GET', '/notifications?limit=100')).body.data.filter((row: any) => row.type === 'TRADE_PROMO_CLAIM_DUE').length, 1);
    // laporan mingguan ke supplier, hanya di hari Senin
    const dilaporkan = async () => (await query('SELECT last_reported_on::text AS hari FROM trade_promos WHERE id = :id', { id: surat.id }) as any)[0][0].hari;
    const hariKe = (nama: number) => [1, 2, 3, 4, 5, 6, 7].find((hari) => new Date(`${wibDate(majukan(hari))}T00:00:00Z`).getUTCDay() === nama)!;
    await jalankan(hariKe(2));
    assert.equal(await dilaporkan(), null);
    await jalankan(hariKe(1));
    assert.equal(await dilaporkan(), wibDate(majukan(hariKe(1))));

    const lunas = (await owner('POST', `/debit-notes/${nota.id}/payments/${transfer.id}/accept`, { amount: 12000 })).body.data;
    assert.deepEqual([lunas.status, lunas.paid_amount], ['paid', 30000]);
    const [masuk] = (await owner('GET', '/purchases')).body.data;
    assert.equal(Number(masuk.total_amount), -12000);
    assert.equal((await owner('DELETE', `/purchases/${masuk.id}`)).status, 409);

    // promo yang ditanggung sendiri langsung berlaku kalau Owner yang membuat, dan tidak bisa diklaim
    const sendiri = await promo({ name: 'Diskon Lama', funded_by: 'self', supplier_id: undefined, claim_until: undefined, form: 'amount', value: 500, budget: null });
    assert.equal(sendiri.status, 'active');
    const soSendiri = (await pesanPromo(sendiri.id, 10, 95000)).body.data;
    assert.equal(soSendiri.promo.funded_by, 'self');
    assert.equal((await owner('POST', '/debit-notes', { trade_promo_id: sendiri.id, usage_ids: [(await bacaPromo(sendiri.id)).usages[0].id] })).status, 409);
    // supplier boleh menghentikan promonya; yang sudah terpakai tetap bisa diklaim
    assert.equal((await link(`/supplier-promos/${surat.id}/stop`, { name: 'Ratna', note: 'Stok habis' })).body.data.status, 'stopped');
    assert.equal((await pesanPromo(surat.id, 10, 100000)).status, 409);
    assert.equal((await owner('POST', '/debit-notes', { trade_promo_id: surat.id, usage_ids: semua.filter((id: string) => id !== satu) })).status, 201);
  });

  it('barang gratis bukan produk: bahan Inventory memotong stoknya, yang tanpa stok hanya tertulis di dokumen', async () => {
    const { owner, pusat, rose, pcs, promo, link, setujuPromo, pesanPromo, selesaikan, bacaPromo, kirimFile, transfer, hariIni, isian } = await setupPromo('BonusBahan');
    const masuk = async (stock: number, unit_cost: number) => (await owner('POST', '/inventories/batches', { company_id: pusat, name: 'Botol Kosong', stock, unit_id: pcs, total_cost: stock * unit_cost, items: [{ product_id: rose, quantity: 1, unit_id: pcs }] })).status;
    assert.deepEqual([await masuk(4, 1000), await masuk(36, 2000)], [201, 201]);
    const sisa = async () => (await owner('GET', '/inventories/batches?limit=100')).body.data.reduce((sum: number, row: any) => sum + Number(row.remaining_stock), 0);
    const pilihan = (await owner('GET', `/trade-promos/materials?company_id=${pusat}&search=kosong`)).body.data;
    assert.deepEqual(pilihan, [{ name: 'Botol Kosong', unit: 'pcs', stock: 40 }]);

    const bonus = { form: 'goods', value: 2000, buy_quantity: 100, free_quantity: 5, budget: 100 };
    const salah = async (free_goods: object) => (await owner('POST', '/trade-promos', { ...isian, ...bonus, free_goods })).body.errors[0].field;
    assert.deepEqual([await salah({ source: 'material', name: 'Tutup' }), await salah({ source: 'other', name: 'Botol' })], ['free_product_id', 'free_goods.unit']);

    // dari Inventory: keluar dari stok terlama, kembali saat DO batal, dan bertambah saat supplier mengganti
    const bahan = await promo({ ...bonus, free_goods: { source: 'material', name: 'botol kosong' } });
    assert.deepEqual(bahan.free_product, { id: null, name: 'Botol Kosong', unit: 'pcs', source: 'material' });
    await setujuPromo(bahan.id);
    const so = (await pesanPromo(bahan.id, 100, 1000000)).body.data;
    const gratis = so.items.find((row: any) => row.is_bonus);
    assert.deepEqual([gratis.product_id, gratis.product_name, gratis.quantity, gratis.stock], [null, 'Botol Kosong (Bonus)', 5, 40]);
    assert.equal((await transfer(so.id)).status, 200);
    const kirim = async (items: object[]) => (await owner('POST', `/sales-orders/${so.id}/deliveries`, { items, recipient_name: 'Rina', address: 'Jl. 9' })).body.data.delivery_id;
    const semuaBarang = so.items.map(({ id, quantity }: any) => ({ item_id: id, quantity }));
    const batal = await kirim(semuaBarang);
    assert.equal(await sisa(), 35);
    const kembali = [{ item_id: gratis.id, returned: 3 }];
    assert.equal((await owner('POST', `/sales-orders/${so.id}/deliveries/${batal}/cancel`, { reason: 'Salah alamat', items: kembali })).status, 200);
    assert.equal(await sisa(), 38);
    const jadi = await kirim(semuaBarang);
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${jadi}/receipt`, ['photo'])).body.data.status, 'sent');
    assert.equal(await sisa(), 33);
    const laba = async () => (await owner('GET', `/dashboard?company_id=${pusat}&period=today`)).body.data;
    assert.ok(await laba());

    const klaim = async (promo_id: string) => {
      const usage_ids = (await bacaPromo(promo_id)).usages.map((row: any) => row.id);
      const nota = (await owner('POST', '/debit-notes', { trade_promo_id: promo_id, usage_ids })).body.data;
      const rute = `/supplier-debit-notes/${nota.id}`;
      const siap = (await link(`${rute}/approve`, { name: 'Ratna', version: (await link(rute)).body.data.version })).body.data;
      assert.deepEqual([nota.quantity, nota.amount, siap.options.goods], [5, 10000, true]);
      const kiriman = (await link(`${rute}/payments`, { name: 'Ratna', method: 'goods', sent_on: hariIni }, { field: '' })).body.data.payments[0].id;
      const res = await kirimFile(`/debit-notes/${nota.id}/payments/${kiriman}/accept`, ['photo'], { quantity: '5' });
      assert.equal(res.body.data.status, 'paid', JSON.stringify(res.body));
      assert.equal((await fetch(`${URL}/api${rute}/pdf`)).status, 200);
    };
    await klaim(bahan.id);
    assert.equal(await sisa(), 38);

    // kurang stok menahan DO, dan bahan yang dihapus tidak bisa dijanjikan lagi
    const besar = (await pesanPromo(bahan.id, 800, 8000000)).body.data;
    assert.equal((await transfer(besar.id)).status, 200);
    const items = besar.items.map(({ id, quantity }: any) => ({ item_id: id, quantity }));
    const kurang = await owner('POST', `/sales-orders/${besar.id}/deliveries`, { items, recipient_name: 'Rina', address: 'Jl. 9' });
    assert.deepEqual([kurang.status, /Botol Kosong \(Bonus\) tinggal 38 pcs/.test(kurang.body.message)], [409, true], JSON.stringify(kurang.body));

    // tanpa stok: tidak ada yang bergerak di Inventory, tetapi klaimnya sama
    const lepas = await promo({ ...bonus, name: 'Bonus Lepas', free_goods: { source: 'other', name: 'Botol tamu', unit: 'botol' } });
    await setujuPromo(lepas.id);
    // toko online memasangnya sendiri juga, satu promo per pesanan
    const keranjang = async () => (await link(`/shops/${pusat}/promos`, { items: [{ product_id: rose, quantity: 100 }] })).body.data[0];
    const { free, has_others } = await keranjang();
    assert.deepEqual([free.quantity, has_others], [5, true]);
    await owner('POST', `/trade-promos/${lepas.id}/stop`, { reason: 'Uji' });
    assert.deepEqual([(await keranjang()).free, (await keranjang()).has_others], [{ name: 'Botol Kosong', quantity: 5, unit: 'pcs' }, false]);
    const pengganti = await promo({ ...bonus, name: 'Bonus Lepas 2', free_goods: { source: 'other', name: 'Botol tamu', unit: 'botol' } });
    await setujuPromo(pengganti.id);
    const soLepas = (await pesanPromo(pengganti.id, 100, 1000000)).body.data;
    const baris = soLepas.items.find((row: any) => row.is_bonus);
    assert.deepEqual([baris.product_id, baris.material_name, baris.unit, baris.stock], [null, null, 'botol', null]);
    await selesaikan(soLepas);
    await klaim(pengganti.id);
    assert.equal(await sisa(), 38);
    assert.equal((await owner('GET', `/products/${rose}`)).status, 200);

    // barang bonus yang rusak diganti tanpa uang, dan penggantinya memotong bahan lagi
    const retak = await kirimFile('/return-orders', ['photo'], { sales_order_id: so.id, delivery_order_id: jadi, kind: 'damaged', reason: 'Retak', resolution: 'replacement', items: JSON.stringify([{ item_id: gratis.id, quantity: 2 }]) });
    assert.equal(retak.status, 201, JSON.stringify(retak.body));
    assert.equal(retak.body.data.items[0].stock, 38);
  });

  /** Kesepakatan harga dan biaya dengan supplier, dan debit note-nya dari Purchase Order */
  const setupKesepakatan = async (name: string) => {
    const usaha = await setupPromo(name);
    const { owner, pusat, rose, pcs, supplier_id, hariIni, link, kirimFile } = usaha;
    const masa = { company_id: pusat, supplier_id, starts_on: hariIni, ends_on: wibDate(majukan(60)) };
    const sepakat = async (isian: object) => {
      const res = await owner('POST', '/supplier-agreements', { ...masa, ...isian });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const setuju = async (rute: string) => {
      const { version } = (await link(rute)).body.data;
      const res = await link(`${rute}/approve`, { name: 'Ratna', version });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.data;
    };
    const pakai = [{ product_id: rose, quantity: 1, unit_id: pcs }];
    const pesanPo = async (items: object[]) => {
      const res = await owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: hariIni, items });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const datang = async (po: any, jumlah: Record<string, number>) => {
      const items = po.items.filter((row: any) => jumlah[row.name]).map((row: any) => ({ item_id: row.id, quantity: jumlah[row.name] }));
      const res = await kirimFile(`/purchase-orders/${po.id}/receipts`, ['photo'], { items: JSON.stringify(items), received_by: 'Andi' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const ganti = async (id: string, body: object) => {
      const res = await link(`/supplier-debit-notes/${id}/payments`, { name: 'Ratna', sent_on: hariIni, ...body }, { field: 'proof' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const kiriman = res.body.data.payments.at(-1).id;
      return (await owner('POST', `/debit-notes/${id}/payments/${kiriman}/accept`, {})).body.data;
    };
    return { ...usaha, masa, sepakat, setuju, pakai, pesanPo, datang, ganti };
  };

  it('Debit & Credit Note hanya untuk cabang Supply Chain dan Keduanya; yang belum selesai menahan ganti jenis usaha', async () => {
    const { owner, pusat, pcs, supplier_id, hariIni, promo, isian } = await setupPromo('HanyaSupply');
    const jenis = new Map((await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.map((row: any) => [row.value_param, row.id]));
    const ubahJenis = (nama: string) => owner('PUT', `/cabangs/${pusat}`, { business_type_id: jenis.get(nama) });
    const masa = { company_id: pusat, supplier_id, starts_on: hariIni, ends_on: wibDate(majukan(60)) };
    const harga = { ...masa, kind: 'price', prices: [{ name: 'Botol', price: 1000, unit_id: pcs }] };

    assert.equal((await ubahJenis('Layanan & Penjualan')).status, 200);
    const promoDitolak = await owner('POST', '/trade-promos', isian);
    assert.deepEqual([promoDitolak.status, /hanya untuk cabang Supply Chain atau Keduanya/.test(promoDitolak.body.message)], [409, true], JSON.stringify(promoDitolak.body));
    assert.equal((await owner('POST', '/supplier-agreements', harga)).status, 409);

    assert.equal((await ubahJenis('Supply Chain')).status, 200);
    const surat = await promo();
    assert.equal((await owner('POST', '/supplier-agreements', harga)).status, 201);
    // yang sudah dibuat tetap bisa dibaca dan diselesaikan
    assert.equal((await owner('GET', `/trade-promos/${surat.id}`)).status, 200);
  });

  it('kesepakatan harga: mengisi PO, selisihnya ditagih bertahap, lalu harga beli stok dan return ikut benar', async () => {
    const { owner, pusat, supplier_id, pcs, pakai, sepakat, setuju, pesanPo, datang, ganti, link, kirimFile, masa, cek } = await setupKesepakatan('SalahHarga');
    const salah = async (isian: object) => (await owner('POST', '/supplier-agreements', { ...masa, kind: 'price', ...isian })).body.errors[0].field;
    assert.equal(await salah({ prices: [] }), 'prices');
    assert.equal(await salah({ prices: [{ name: 'Botol', price: 0 }] }), 'prices[0].price');
    assert.equal(await salah({ prices: [{ name: 'Botol', price: 1000 }] }), 'prices[0].unit_id');
    assert.equal(await salah({ kind: 'lain' }), 'kind');

    // karton isi 100 seharga 280.000 = 2.800 per pcs
    const harga = { kind: 'price', prices: [{ name: 'Botol', price: 280000, pack_unit: 'karton', pack_size: 100, unit_id: pcs }, { name: 'Bibit', price: 1400, unit_id: pcs }] };
    const surat = await sepakat(harga);
    assert.deepEqual([surat.status, /^HRG\//.test(surat.agreement_no), surat.title], ['proposed', true, 'Botol, Bibit']);
    const berlaku = async () => (await owner('GET', `/purchase-orders/agreed-prices?company_id=${pusat}&supplier_id=${supplier_id}`)).body.data;
    assert.deepEqual(await berlaku(), []);
    const rute = `/public-supplier-agreements/${surat.id}`;
    const { version } = (await link(rute)).body.data;
    assert.equal((await link(`${rute}/change-request`, { name: 'Ratna', note: 'Bibit naik sedikit', version })).body.data.status, 'revising');
    assert.equal((await owner('PUT', `/supplier-agreements/${surat.id}`, { ...masa, ...harga })).body.data.status, 'proposed');
    assert.equal((await link(`${rute}/approve`, { name: 'Ratna', version })).status, 409);
    assert.equal((await setuju(rute)).status, 'active');
    assert.equal((await owner('PUT', `/supplier-agreements/${surat.id}`, { ...masa, ...harga })).status, 409);
    assert.equal((await fetch(`${URL}/api${rute}/pdf`)).status, 200);
    assert.equal((await cek('ks', 'supplier_agreements', surat.id)).state, 'official');
    assert.deepEqual((await berlaku()).map((row: any) => [row.name, row.price, row.pack_unit]), [['Bibit', 1400, null], ['Botol', 2800, 'karton']]);

    const po = await pesanPo([
      { name: 'Botol', quantity: 3, price: 300000, pack_unit: 'karton', pack_size: 100, unit_id: pcs, products: pakai },
      { name: 'Bibit', quantity: 100, price: 1500, unit_id: pcs, products: pakai },
      { name: 'Tutup', quantity: 50, price: 1200, unit_id: pcs, products: pakai },
    ]);
    const barang = (nama: string) => po.items.find((row: any) => row.name === nama).id;
    const pilihan = async () => (await owner('GET', `/debit-notes/price-choices?company_id=${pusat}`)).body.data;
    assert.deepEqual(await pilihan(), []);
    await datang(po, { Botol: 200, Bibit: 100, Tutup: 50 });
    const [siap] = await pilihan();
    assert.deepEqual([siap.difference, siap.items.map((row: any) => [row.name, row.quantity, row.billed_price, row.agreed_price, row.difference])], [
      50000,
      [['Bibit', 100, 1500, 1400, 10000], ['Botol', 200, 300000, 280000, 40000], ['Tutup', 50, 1200, null, 0]],
    ]);
    const daftar = async (query = '') => (await owner('GET', `/agreements?company_id=${pusat}${query}`)).body;
    assert.deepEqual((await daftar('&type=price')).data.map((row: any) => [row.name, row.claimable.amount]), [['Botol, Bibit', 50000]]);

    const tagih = (items: object[], lain: object = {}) => owner('POST', '/debit-notes', { type: 'price', purchase_order_id: po.id, items, ...lain });
    assert.equal((await tagih([{ item_id: barang('Bibit'), price: 1500 }])).body.errors[0].field, 'items[0].price');
    // tanpa kesepakatan wajib ada bukti dan penjelasannya
    assert.equal((await tagih([{ item_id: barang('Tutup'), price: 1000 }])).body.errors[0].field, 'proof');
    const sendiri = { type: 'price', purchase_order_id: po.id, items: JSON.stringify([{ item_id: barang('Tutup'), price: 1000 }]) };
    assert.equal((await kirimFile('/debit-notes', ['proof'], sendiri)).body.errors[0].field, 'description');
    const manual = (await kirimFile('/debit-notes', ['proof'], { ...sendiri, description: 'Harga di penawaran Rp1.000' })).body.data;
    assert.deepEqual([manual.type, manual.amount, manual.items[0].supplier_agreement_id, Boolean(manual.proof_url)], ['price', 10000, null, true]);
    assert.equal((await owner('POST', `/debit-notes/${manual.id}/cancel`, { reason: 'Salah pilih' })).body.data.status, 'cancelled');

    const nota = (await tagih([{ item_id: barang('Botol') }, { item_id: barang('Bibit') }])).body.data;
    assert.deepEqual([nota.type, nota.subject, nota.amount, nota.items.length], ['price', { name: 'Salah harga', ref: po.po_no }, 50000, 2]);
    assert.equal((await tagih([{ item_id: barang('Botol') }])).status, 409);
    // selama masih menunggu jawaban, return uang kembali ditahan supaya selisihnya tidak dihitung dua kali
    const retur = (quantity: number) => kirimFile('/purchase-returns', ['photo'], { purchase_order_id: po.id, items: JSON.stringify([{ item_id: barang('Bibit'), quantity }]), reason: 'Bocor', resolution: 'refund' });
    assert.equal((await retur(10)).status, 409);

    const dilihat = (await link(`/supplier-debit-notes/${nota.id}`)).body.data;
    assert.deepEqual([dilihat.items.map((row: any) => [row.billed_price, row.agreed_price]), dilihat.agreements.length, dilihat.usages], [[[1500, 1400], [300000, 280000]], 1, []]);
    await setuju(`/supplier-debit-notes/${nota.id}`);
    const modal = async () => (await owner('GET', '/inventories/batches?limit=100')).body.data.map((row: any) => [row.name, Number(row.unit_cost)]).sort();
    assert.deepEqual(await modal(), [['Bibit', 1500], ['Botol', 3000], ['Tutup', 1200]]);
    const lunas = await ganti(nota.id, { method: 'transfer' });
    assert.equal(lunas.status, 'paid', JSON.stringify(lunas));
    assert.deepEqual(await modal(), [['Bibit', 1400], ['Botol', 2800], ['Tutup', 1200]]);
    assert.equal((await fetch(`${URL}/api/supplier-debit-notes/${nota.id}/pdf`)).status, 200);
    assert.equal((await cek('dn', 'debit_notes', nota.id)).status, 'tercatat lunas');

    // yang sudah ditagih kembali dengan harga yang benar
    assert.equal(Number((await retur(10)).body.data.refund_amount), 14000);
    // sisa kiriman menyusul dan ditagih sendiri
    await datang(po, { Botol: 100 });
    assert.deepEqual((await pilihan())[0].items.map((row: any) => [row.name, row.quantity, row.difference]), [['Botol', 100, 20000], ['Tutup', 50, 0]]);
    const susulan = (await tagih([{ item_id: barang('Botol') }])).body.data;
    assert.equal(susulan.amount, 20000);
    const jenis = async (query: string) => (await owner('GET', `/debit-notes?${query}`)).body.meta.total;
    assert.deepEqual([await jenis('type=price'), await jenis('type=promo'), await jenis('type=price&stage=paid'), await jenis('stage=waiting')], [3, 0, 1, 1]);

    // dihentikan: PO sesudahnya tidak memakainya lagi, yang lama tetap
    assert.equal((await owner('POST', `/supplier-agreements/${surat.id}/stop`, { reason: 'Harga naik' })).body.data.status, 'stopped');
    assert.deepEqual(await berlaku(), []);
    assert.equal((await owner('DELETE', `/suppliers/${supplier_id}`)).status, 409);
  });

  it('kesepakatan biaya: diambil dari Pengeluaran, dibatasi per PO, dan memotong tagihan', async () => {
    const { owner, pusat, rose, pcs, pakai, sepakat, setuju, pesanPo, datang, link, hariIni, promo, setujuPromo, kirimFile, cek: pindai } = await setupKesepakatan('BiayaPengganti');
    const ongkir = await sepakat({ kind: 'cost', name: 'Ongkir ke gudang', max_amount: 200000 });
    assert.match(ongkir.agreement_no, /^BYA\//);
    const po = await pesanPo([{ name: 'Botol', quantity: 200, price: 3000, unit_id: pcs, products: pakai }]);
    await datang(po, { Botol: 200 });
    const belanja = async (total: number) =>
      (await owner('POST', '/purchases', { purchase_date: hariIni, company_id: pusat, status: 'Selesai', items: [{ item_name: 'Ongkir truk', quantity: 1, unit: 'kali', unit_price: total }] })).body.data;
    const truk = await belanja(150000);
    const isian = { type: 'cost', purchase_order_id: po.id, supplier_agreement_id: ongkir.id, expense_id: truk.id };
    const { supplier_agreement_id: _tanpa, ...bebas } = isian;
    const kirimBukti = (lain: Record<string, string> = {}, dasar: Record<string, string> = isian) => kirimFile('/debit-notes', ['proof'], { ...dasar, ...lain });
    assert.equal((await owner('POST', '/debit-notes', isian)).body.errors[0].field, 'supplier_agreement_id');
    await setuju(`/public-supplier-agreements/${ongkir.id}`);
    assert.equal((await owner('POST', '/debit-notes', isian)).body.errors[0].field, 'proof');
    const nota = (await kirimBukti()).body.data;
    assert.deepEqual([nota.type, nota.subject.name, nota.amount, nota.expense.id], ['cost', 'Ongkir ke gudang', 150000, truk.id]);
    assert.equal((await kirimBukti()).status, 409);
    assert.equal((await owner('DELETE', `/purchases/${truk.id}`)).status, 409);

    // batasnya per PO: 200.000 dikurangi 150.000 yang sudah ditagih
    const lagi = await belanja(250000);
    const pilihan = (await owner('GET', `/debit-notes/cost-choices?company_id=${pusat}&supplier_agreement_id=${ongkir.id}`)).body.data;
    assert.deepEqual([pilihan.orders.map((row: any) => row.rest), pilihan.expenses.map((row: any) => [row.name, row.total_amount])], [[50000], [['Ongkir truk', 250000]]]);
    const kedua = (await kirimBukti({ expense_id: lagi.id })).body.data;
    assert.equal(kedua.amount, 50000);
    // dibatalkan: pengeluarannya bisa ditagih lagi, juga tanpa kesepakatan
    await owner('POST', `/debit-notes/${kedua.id}/cancel`, { reason: 'Salah PO' });
    assert.equal((await kirimBukti({ expense_id: lagi.id }, bebas)).body.errors[0].field, 'description');
    assert.equal((await kirimBukti({ expense_id: lagi.id, description: 'Bongkar muat' }, bebas)).body.data.amount, 250000);

    // Hutang Piutang ikut tahu: belum dijawab, menunggu dicek, lalu memotong
    const hutang = async () => (await owner('GET', '/debts/payables')).body.data.rows.map((row: any) => [row.remaining, row.debit_note]);
    const bayarHutang = async () => (await owner('GET', `/debts/payables/${po.id}`)).body.data;
    assert.deepEqual(await hutang(), [[600000, { state: 'unanswered', count: 2, amount: 400000 }]]);
    await setuju(`/supplier-debit-notes/${nota.id}`);
    assert.equal((await link(`/supplier-debit-notes/${nota.id}/payments`, { name: 'Ratna', sent_on: hariIni, method: 'offset', purchase_order_id: po.id }, { field: 'proof' })).status, 200);
    assert.deepEqual(await hutang(), [[600000, { state: 'checking', count: 1, amount: 150000 }]]);
    const [cek, lain] = (await bayarHutang()).debit_notes;
    assert.deepEqual([cek.name, cek.amount, Boolean(cek.payment_id && cek.proof_url), lain.name, lain.state], ['Ongkir ke gudang', 150000, true, 'Bongkar muat', 'unanswered']);
    const lunas = (await owner('POST', `/debit-notes/${nota.id}/payments/${cek.payment_id}/accept`, {})).body.data;
    assert.equal(lunas.status, 'paid', JSON.stringify(lunas));
    const sisa = await bayarHutang();
    assert.deepEqual([sisa.order.remaining, sisa.deductions.map((row: any) => [row.kind, row.no, row.amount]), sisa.debit_notes.length], [450000, [['debit_note', nota.note_no, 150000]], 1]);
    // bukti bayarnya menyebut debit note yang memotong, di link supplier dan saat QR-nya dipindai
    const dibayar = (await kirimFile(`/purchase-orders/${po.id}/payment`, ['proof'], { paid_date: hariIni })).body.data.payments[0];
    assert.equal(dibayar.amount, 450000);
    const bukti = (await link(`/supplier-payments/${dibayar.id}`)).body.data;
    assert.deepEqual([bukti.bill_total, bukti.deductions], [450000, [{ kind: 'debit_note', no: nota.note_no, name: 'Ongkir ke gudang', amount: 150000 }]]);
    assert.equal((await fetch(`${URL}/api/supplier-payments/${dibayar.id}/pdf`)).status, 200);
    const dipindai = (await pindai('bb', 'purchase_payments', dibayar.id)).facts.map((row: any) => row.label);
    assert.deepEqual(dipindai.slice(-3), ['Nilai PO', 'Dipotong debit note', 'Yang harus dibayar']);

    // promo dan kesepakatan di satu daftar, bisa disaring menurut tipenya
    const bonus = await promo({ form: 'goods', value: 6000, buy_quantity: 10, free_quantity: 1, free_product_id: rose, budget: 100 });
    await setujuPromo(bonus.id);
    const daftar = async (query: string) => (await owner('GET', `/agreements?${query}`)).body.data.map((row: any) => row.type);
    assert.deepEqual([await daftar(''), await daftar('type=bonus'), await daftar('type=cost&stage=running'), await daftar('stage=waiting'), await daftar('search=ongkir')], [['bonus', 'cost'], ['bonus'], ['cost'], [], ['cost']]);
    assert.equal((await owner('GET', '/agreements?type=lain')).status, 400);
  });

  it('SO yang dibayar di Midtrans Sandbox tidak menyentuh stok, Pengeluaran, dan hitungan kekurangan', async () => {
    const { owner, kirimFile, partai, pesan, metode, stok } = await setupPartai('SoTes');
    assert.equal((await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-SANDBOX', environment: 'sandbox' })).status, 201);
    await (await metode('QRIS'))(true);
    const rose = await partai('Rose', 5);
    const so = await pesan(rose, 10);
    const bayar = await fetch(`${URL}/api/sales-invoices/${so.id}/pay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payment_method: 'QRIS' }) });
    assert.equal(bayar.status, 201, JSON.stringify(await bayar.json()));
    const menunggu = (await owner('GET', '/transactions?source=SALES%20ORDER')).body.data[0];
    qrisOrders.set(menunggu.transaction_no, 'settlement');
    await post(`/api/transactions/${menunggu.id}/midtrans-callback`, {});
    const lunas = (await owner('GET', `/sales-orders/${so.id}`)).body.data;
    assert.deepEqual([lunas.status, lunas.is_test, lunas.items[0].outstanding], ['paid', true, 0]);

    const angkut = { courier: 'Grab', sender_name: 'Budi', driver_phone: '081234567890', vehicle_no: 'B 1 A', shipping_paid_by: 'company', shipping_cost: 25000 };
    const kirim = await owner('POST', `/sales-orders/${so.id}/deliveries`, { items: [{ item_id: so.items[0].id, quantity: 10 }], recipient_name: 'Rina', address: 'Jl. Mawar 1', ...angkut });
    assert.equal(kirim.status, 201, JSON.stringify(kirim.body));
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${kirim.body.data.delivery_id}/receipt`, ['photo'])).body.data.status, 'sent');
    assert.deepEqual([await stok(rose), (await owner('GET', '/purchases')).body.meta.total], [5, 0]);
  });

  it('Terima Barang PO: yang ditolak tetap ditunggu, kelebihan jadi bonus atau dikembalikan, dan catatannya terkunci', async () => {
    const { owner, pusat, kirimFile, produk } = await setupPartai('TolakBarang');
    const parfum = await produk('Parfum', 45000, 5);
    const pcs = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'pcs').id;
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' })).status, 200);
    const isianSupplier = { company_id: pusat, name: 'CV Kaca', contact_name: 'Rina', phone: '081234567890', address: 'Jl. Melati 1', bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'CV Kaca' };
    const supplier_id = (await owner('POST', '/suppliers', isianSupplier)).body.data.id;
    const botol = { name: 'Botol', quantity: 100, price: 2500, unit_id: pcs, products: [{ product_id: parfum, quantity: 1, unit_id: pcs }] };
    const po = (await owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: wibDate(new Date()), items: [botol] })).body.data;
    const item_id = po.items[0].id;
    const datang = (isian: object, fields = ['photo']) => kirimFile(`/purchase-orders/${po.id}/receipts`, fields, { items: JSON.stringify([{ item_id, ...isian }]), received_by: 'Andi' });
    const stok = async () => (await owner('GET', '/inventories/batches')).body.data as any[];

    assert.equal((await datang({ quantity: 10, rejected: 11, reject_reason: 'Pecah' })).body.errors[0].field, 'items[0].rejected');
    assert.equal((await datang({ quantity: 10, rejected: 10 })).body.errors[0].field, 'items[0].reject_reason');
    assert.equal((await datang({ quantity: 10, rejected: 10, reject_reason: 'Pecah' })).body.errors[0].field, 'reject_photo');
    // semuanya ditolak: PO masih menunggu dan stok tidak bertambah
    const ditolak = (await datang({ quantity: 10, rejected: 10, reject_reason: 'Pecah' }, ['photo', 'reject_photo'])).body.data;
    assert.deepEqual([ditolak.status, ditolak.items[0].received, Boolean(ditolak.receipts[0].reject_photo_url), (await stok()).length], ['ordered', 0, true, 0]);

    const sebagian = (await datang({ quantity: 60, rejected: 5, reject_reason: 'Retak' }, ['photo', 'reject_photo'])).body.data;
    assert.deepEqual([sebagian.status, sebagian.items[0].received, sebagian.receipts[1].items[0].rejected_quantity], ['partial', 55, 5]);
    assert.match((await datang({ quantity: 50 })).body.message, /tinggal 45 .*bonus/);
    const lengkap = (await datang({ quantity: 50, extra: 'bonus' })).body.data;
    assert.deepEqual([lengkap.status, lengkap.items[0].received, lengkap.payable, lengkap.receipts[2].items[0].bonus_quantity], ['received', 100, 250000, 5]);
    const baris = await stok();
    // 50 datang, 45 dibayar Rp2.500 dan 5 bonus
    assert.deepEqual(baris.map((row) => row.unit_cost).sort(), [2250, 2500]);
    assert.match((await owner('PUT', `/inventories/batches/${baris[0].id}`, { total_cost: 1000 })).body.message, /mengikuti PO/);
    assert.equal(baris.reduce((sum, row) => sum + row.stock, 0), 105);
    assert.match((await datang({ quantity: 1 })).body.message, /buat PO baru/);
    // bonus tidak bisa ditagih lewat return
    assert.equal((await owner('GET', '/purchase-returns/orders')).body.data[0].items[0].rest, 100);

    // stok masuk dari PO terkunci, kecuali catatan dan takarannya
    const [batch] = baris;
    assert.equal(batch.po_no, po.po_no);
    assert.match((await owner('PUT', `/inventories/batches/${batch.id}`, { stock: 1000 })).body.message, /berasal dari PO/);
    assert.equal((await owner('DELETE', `/inventories/batches/${batch.id}`)).status, 409);
    assert.equal((await owner('PUT', `/inventories/batches/${batch.id}`, { name: batch.name, stock: batch.stock, notes: 'Rak 2' })).status, 200);
    // belanja langsung yang mirip PO diperingatkan sebelum dicatat dua kali
    const mirip = async (route: string, name: string) => (await owner('GET', `${route}/similar-orders?company_id=${pusat}&name=${name}`)).body.data;
    assert.deepEqual((await mirip('/inventories/batches', 'BOTOL'))[0], { po_no: po.po_no, supplier_name: 'CV Kaca', status: 'received', is_paid: false, items: ['Botol'] });
    assert.deepEqual([(await mirip('/purchases', 'botol')).length, await mirip('/purchases', 'kardus')], [1, []]);

    // produk yang punya bahan bertambah lewat Produksi; mengetik stoknya butuh alasan
    assert.equal((await owner('PUT', `/products/${parfum}`, { stock: 50 })).body.errors[0].field, 'stock_reason');
    assert.equal((await owner('PUT', `/products/${parfum}`, { stock: 5, name: 'Parfum Rose' })).status, 200);
    const koreksi = (await owner('PUT', `/products/${parfum}`, { stock: 8, stock_reason: 'Hitung ulang rak' })).body.data;
    assert.deepEqual([koreksi.stock, koreksi.stock_correction_reason, Boolean(koreksi.stock_corrected_at)], [8, 'Hitung ulang rak', true]);
  });

  /** Usaha dengan supplier dan bahan, siap menerbitkan PO */
  const setupBelanja = async (name: string) => {
    const usaha = await setupPartai(name);
    const { owner, pusat, produk, kirimFile } = usaha;
    const parfum = await produk('Parfum', 45000, 5);
    const pcs = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'pcs').id;
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' })).status, 200);
    const isianSupplier = { company_id: pusat, name: 'CV Kaca', contact_name: 'Rina', phone: '081234567890', address: 'Jl. Melati 1', bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'CV Kaca' };
    const supplier_id = (await owner('POST', '/suppliers', isianSupplier)).body.data.id;
    const pakai = { unit_id: pcs, products: [{ product_id: parfum, quantity: 1, unit_id: pcs }] };
    const pesanPo = (items: object[], lain: object = {}) => owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: wibDate(new Date()), items, ...lain });
    const datang = (po: any, jumlah: [number, number][]) =>
      kirimFile(`/purchase-orders/${po.id}/receipts`, ['photo'], { items: JSON.stringify(jumlah.map(([i, quantity]) => ({ item_id: po.items[i].id, quantity }))), received_by: 'Andi' });
    return { ...usaha, parfum, pcs, pakai, pesanPo, datang, supplier_id };
  };

  it('PO dengan bonus dan potongan supplier: tagihan, stok, harga modal, dan return ikut benar', async () => {
    const { owner, pusat, kirimFile, pakai, pesanPo, datang, cek } = await setupBelanja('BonusPo');
    const hariIni = wibDate(new Date());
    const botol = { name: 'Botol', quantity: 400, price: 3000, ...pakai };
    const bonus = { name: 'botol', quantity: 20, is_bonus: true };
    const salah = async (items: object[], lain: object = {}) => (await pesanPo(items, lain)).body.errors[0].field;
    assert.equal(await salah([bonus]), 'items');
    assert.equal(await salah([botol, bonus, bonus]), 'items[2].name');
    assert.equal(await salah([botol, { ...bonus, name: 'Pipet' }]), 'items[1].unit_id');
    assert.equal(await salah([botol], { discount_amount: 1200000 }), 'discount_amount');
    assert.equal(await salah([botol], { discount_amount: 0.5 }), 'discount_amount');

    const po = (await pesanPo([botol, bonus], { discount_amount: 100000 })).body.data;
    const urut = po.items.findIndex((row: any) => !row.is_bonus);
    assert.deepEqual([po.total, po.payable, Number(po.discount_amount), po.items[1 - urut].price, po.items[1 - urut].quantity], [1100000, 1100000, 100000, 0, 20]);
    const untukSupplier = ((await (await fetch(`${URL}/api/supplier-orders/${po.id}`)).json()) as any).data;
    assert.deepEqual([untukSupplier.total, Number(untukSupplier.discount_amount), untukSupplier.items.filter((row: any) => row.is_bonus).length], [1100000, 100000, 1]);
    const dicek = await cek('po', 'purchase_orders', po.id);
    assert.ok(dicek.items.some((row: any) => row.name === 'botol (bonus, gratis)' || row.name === 'Botol (bonus, gratis)'));
    // harga terakhir bahannya tetap harga belinya, bukan 0 dari bonusnya
    assert.equal((await owner('GET', `/purchase-orders/materials?company_id=${pusat}&search=botol`)).body.data[0].last_price, 3000);

    // bonusnya kurang: PO masih menunggu, dan modalnya dibagi semua botol yang datang
    const kurang = (await datang(po, [[urut, 400], [1 - urut, 12]])).body.data;
    assert.deepEqual([kurang.status, kurang.items[1 - urut].received, kurang.received_value], ['partial', 12, 1100000]);
    const stok = (await owner('GET', '/inventories/batches')).body.data as any[];
    assert.deepEqual([stok.reduce((sum, row) => sum + row.stock, 0), Math.round(stok[0].unit_cost * 412), stok[0].unit_cost], [412, 1200000, stok[1].unit_cost]);
    // sisa bonusnya direlakan: tagihannya tetap
    const tutup = (await kirimFile(`/purchase-orders/${po.id}/close`, [], { reason: 'Bonus habis' })).body.data;
    assert.deepEqual([tutup.status, tutup.payable, tutup.remaining], ['received', 1100000, 1100000]);
    assert.equal((await owner('GET', '/debts/payables')).body.data.summary.total, 1100000);
    const dibayar = (await kirimFile(`/purchase-orders/${po.id}/payment`, ['proof'], { paid_date: hariIni, amount: '1100000' })).body.data;
    assert.deepEqual([dibayar.remaining, Boolean(dibayar.paid_at)], [0, true]);

    // yang dikembalikan dinilai sesudah potongan: 40 x 3.000 x 1,1 juta / 1,2 juta
    const retur = async (i: number, quantity: number) =>
      (await kirimFile('/purchase-returns', ['photo'], { purchase_order_id: po.id, items: JSON.stringify([{ item_id: po.items[i].id, quantity }]), reason: 'Retak', resolution: 'refund' })).body.data;
    assert.deepEqual([(await retur(urut, 40)).refund_amount, (await retur(1 - urut, 2)).refund_amount], ['110000.00', '0.00']);
    // tanpa potongan dan bonus, isinya sama seperti sebelumnya
    const biasa = (await pesanPo([{ name: 'Botol', quantity: 10, price: 3000 }])).body.data;
    assert.deepEqual([biasa.total, biasa.items[0].is_bonus, Number(biasa.discount_amount)], [30000, false, 0]);
  });

  const setupBonusSo = async (name: string) => {
    const usaha = await setupBelanja(name);
    const akses = async (menus: string[]) => (await usaha.karyawan(await usaha.role(menus.join(' '), menus), usaha.pusat)).call;
    return { ...usaha, akses };
  };

  it('bonus PO dibagikan ke SO dan customer: invoice, stok saat DO, ditarik lagi, dan SO batal mengembalikan jatahnya', async () => {
    const { owner, token, pusat, kirimFile, partai, pesan, transfer, tagihan, pakai, pesanPo, datang, akses } = await setupBonusSo('BagiBonus');
    const rose = await partai('Rose', 500);
    const po = (await pesanPo([{ name: 'Botol', quantity: 400, price: 3000, ...pakai }, { name: 'Botol', quantity: 20, is_bonus: true }], { discount_amount: 100000 })).body.data;
    const bonus = po.items.findIndex((row: any) => row.is_bonus);
    const item_id = po.items[bonus].id;
    const bagi = (body: object) => owner('POST', `/purchase-orders/${po.id}/shares`, body);
    const tarik = (id: string) => owner('POST', `/purchase-orders/${po.id}/shares/${id}/cancel`);
    const baca = async (id: string) => (await owner('GET', `/sales-orders/${id}`)).body.data;
    const sisa = async () => {
      const { items, discount } = (await owner('GET', `/purchase-orders/${po.id}`)).body.data.bonus;
      return [items[0].rest, discount.rest];
    };
    // belum ada yang datang, jadi belum ada yang bisa dibagikan
    assert.deepEqual(await sisa(), [0, 0]);
    assert.equal((await datang(po, [[1 - bonus, 400], [bonus, 20]])).status, 201);
    assert.deepEqual(await sisa(), [20, 100000]);

    const so = await pesan(rose, 10);
    assert.equal((await bagi({ sales_order_id: so.id })).body.errors[0].field, 'items');
    assert.equal((await bagi({ sales_order_id: so.id, items: [{ item_id, quantity: 1.5 }] })).body.errors[0].field, 'items[0].quantity');
    assert.match((await bagi({ sales_order_id: so.id, items: [{ item_id, quantity: 21 }] })).body.message, /tinggal 20 pcs/);
    assert.match((await bagi({ sales_order_id: so.id, amount: 100001 })).body.message, /tinggal Rp/);
    assert.match((await bagi({ sales_order_id: so.id, amount: 100000 })).body.message, /lebih kecil dari sisa tagihan/);
    assert.match((await bagi({ sales_order_id: so.id, items: [{ item_id: po.items[1 - bonus].id, quantity: 1 }] })).body.message, /bukan bonus/);
    const dibagi = await bagi({ sales_order_id: so.id, items: [{ item_id, quantity: 10 }], amount: 50000 });
    assert.equal(dibagi.status, 201, JSON.stringify(dibagi.body));
    assert.deepEqual([await sisa(), dibagi.body.data.bonus.shares.map((row: any) => row.sales_order.so_no)], [[10, 50000], [so.so_no, so.so_no]]);

    // customer melihat bonus dan potongannya, tanpa nomor PO
    const invoice = await tagihan(so.id);
    assert.deepEqual([invoice.total, Number(invoice.discount_amount), invoice.remaining], ['50000.00', 50000, 50000]);
    assert.ok(invoice.items.some((row: any) => row.product_name === 'Botol (Bonus)' && row.quantity === 10 && Number(row.price) === 0));
    assert.ok(!JSON.stringify(invoice).includes(po.po_no));
    assert.equal((await baca(so.id)).bonus_shares[0].po_no, po.po_no);

    // salah pilih: ditarik, lalu total dan jatahnya kembali
    const [barang, potongan] = ['quantity', 'amount'].map((key) => dibagi.body.data.bonus.shares.find((row: any) => row[key] !== null).id);
    assert.equal((await tarik(potongan)).status, 200);
    assert.equal((await tarik(barang)).status, 200);
    assert.match((await tarik(barang)).body.message, /sudah ditarik/);
    const semula = await baca(so.id);
    assert.deepEqual([semula.total, semula.items.length, await sisa()], ['100000.00', 1, [20, 100000]]);

    // lunas sesudah dipotong: penjualan sebesar uang yang diterima, dan bonus menyusul masih boleh
    await bagi({ sales_order_id: so.id, amount: 20000 });
    assert.equal((await transfer(so.id)).status, 200);
    const riwayat = (await owner('GET', '/transactions')).body;
    assert.equal(riwayat.total_sales, 80000);
    assert.match((await bagi({ sales_order_id: so.id, amount: 1000 })).body.message, /sudah lunas/);
    const susulan = (await bagi({ sales_order_id: so.id, items: [{ item_id, quantity: 5 }] })).body.data.bonus.shares.find((row: any) => row.quantity === 5);
    const lunas = await baca(so.id);
    const [barisRose, barisBonus] = [false, true].map((is_bonus) => lunas.items.find((row: any) => row.is_bonus === is_bonus));
    const stokBotol = async () => ((await owner('GET', '/inventories/batches')).body.data as any[]).reduce((sum, row) => sum + row.remaining_stock, 0);
    const kirim = (items: object[]) => owner('POST', `/sales-orders/${so.id}/deliveries`, { items, recipient_name: 'Rina', address: 'Jl. Mawar 1' });
    assert.equal(await stokBotol(), 420);
    const surat = await kirim([{ item_id: barisRose.id, quantity: 10 }, { item_id: barisBonus.id, quantity: 5 }]);
    assert.equal(surat.status, 201, JSON.stringify(surat.body));
    assert.equal(await stokBotol(), 415);
    assert.match((await tarik(susulan.id)).body.message, /sudah masuk surat jalan/);
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${surat.body.data.delivery_id}/receipt`, ['photo'], { items: JSON.stringify([{ item_id: barisRose.id, received: 10 }, { item_id: barisBonus.id, received: 5 }]) })).body.data.status, 'sent');
    assert.match((await bagi({ sales_order_id: so.id, items: [{ item_id, quantity: 1 }] })).body.message, /sudah dikirim.*SO berikutnya/);
    // uang kembali dinilai sesudah potongan: 5 x 10.000 x 80%
    const retur = await kirimFile('/return-orders', ['photo'], { delivery_order_id: surat.body.data.delivery_id, items: JSON.stringify([{ item_id: barisRose.id, quantity: 5 }]), reason: 'Bocor', resolution: 'refund' });
    assert.equal(retur.body.data.refund_amount, '40000.00', JSON.stringify(retur.body));

    // disimpan untuk customer tanpa SO, lalu ikut saat SO-nya dibuat
    const customer = { customer_name: 'Toko Melati', customer_phone: '081299998888' };
    assert.equal((await bagi({ ...customer, items: [{ item_id, quantity: 4 }], amount: 30000 })).status, 201);
    const jatah = async (phone: string) => (await owner('GET', `/sales-orders/bonus-shares?company_id=${pusat}&customer_phone=${phone}`)).body.data as any[];
    assert.deepEqual((await jatah('081299998888')).map(({ name, quantity, amount }) => [name, quantity, amount]), [['Botol', 4, null], [null, null, 30000]]);
    assert.deepEqual(await jatah('081234567890'), []);
    const bonus_share_ids = (await jatah('081299998888')).map(({ id }) => id);
    const buatSo = (lain: object) => owner('POST', '/sales-orders', { company_id: pusat, ...customer, items: [{ product_id: rose, quantity: 10 }], total: 100000, bonus_share_ids, ...lain });
    assert.equal((await buatSo({ customer_phone: '081234567890' })).status, 409);
    assert.equal((await buatSo({ items: [{ product_id: rose, quantity: 3 }], total: 30000 })).status, 409);
    const kedua = (await buatSo({})).body.data;
    assert.deepEqual([kedua.total, kedua.items.length, kedua.bonus_shares.length, await jatah('081299998888')], ['70000.00', 2, 2, []]);
    assert.equal((await buatSo({})).status, 409);

    // SO batal: jatahnya kembali ke PO
    const sebelum = await sisa();
    assert.equal((await kirimFile(`/sales-orders/${kedua.id}/cancel`, [], { reason: 'Batal pesan' })).status, 200);
    assert.deepEqual([sebelum, await sisa()], [[11, 50000], [15, 80000]]);

    // pesanan dari toko online: jatahnya dipasang saat diterima, dan total itu yang ditagih
    await bagi({ ...customer, items: [{ item_id, quantity: 4 }], amount: 30000 });
    const daftarJatah = (await jatah('081299998888')).map(({ id }) => id);
    const pesananQr = (await buatSo({ bonus_share_ids: undefined })).body.data;
    await query("UPDATE sales_orders SET status = 'waiting', confirmed_at = NULL WHERE id = :id", { id: pesananQr.id });
    const diterima = (await owner('POST', `/sales-orders/${pesananQr.id}/confirm`, { payment_term: 'full', bonus_share_ids: daftarJatah })).body.data;
    assert.deepEqual([diterima.status, diterima.total, diterima.bonus_shares.length, await jatah('081299998888')], ['confirmed', '70000.00', 2, []]);

    // supplier melihat SO, customer, dan jumlahnya saja; yang disimpan atau batal tidak ikut
    await bagi({ customer_name: 'Toko Kenanga', customer_phone: '081277776666', items: [{ item_id, quantity: 1 }] });
    const link = `${URL}/api/supplier-orders/${po.id}`;
    const dilihatSupplier = ((await (await fetch(link)).json()) as any).data;
    assert.deepEqual(dilihatSupplier.bonus_report.map((row: any) => [row.so_no, row.customer, row.name, row.quantity ?? row.amount]).sort(), [
      [so.so_no, so.buyer_name, null, 20000], [so.so_no, so.buyer_name, 'Botol', 5], [pesananQr.so_no, 'Toko Melati', null, 30000], [pesananQr.so_no, 'Toko Melati', 'Botol', 4],
    ].sort());
    assert.ok(!/0812|Kenanga|100000\.00|Mawar/.test(JSON.stringify(dilihatSupplier.bonus_report)));
    assert.equal((await fetch(`${link}/bonus-report`)).headers.get('content-type'), 'application/pdf');
    assert.equal((await fetch(`${URL}/api/purchase-orders/${po.id}/bonus-report`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    // ringkasannya dikirim tiap Senin, hanya kalau ada pembagian baru
    const profil = (await owner('GET', '/users/profile')).body.data;
    waDevices.set(profil.id, { is_logged_in: true, is_connected: true, jid: '628111@s.whatsapp.net' });
    const kabari = async (tanggal: string) => {
      await runServices(`await require('./dist/services/debit-notes/reminders').sendClaimRemindersService(new Date('${tanggal}T10:00:00+07:00'));`);
      return waMessages.filter(({ device, key }) => device === profil.id && key.startsWith('bonus-report')).length;
    };
    assert.deepEqual([await kabari('2027-03-02'), await kabari('2027-03-01'), await kabari('2027-03-08')], [0, 1, 1]);
    waDevices.delete(profil.id);

    // karyawan yang hanya punya menu Purchase Order tidak bisa mengubah Sales Order
    const staf = await akses(['Purchase Order']);
    assert.equal((await staf('POST', `/purchase-orders/${po.id}/shares`, { ...customer, amount: 1000 })).status, 403);
  });

  it('credit note untuk customer: tagihan turun, saldo dipakai SO berikutnya, transfer, izin Owner, dan return tidak kembali dua kali', async () => {
    const { owner, pusat, kirimFile, partai, pesan, transfer, kirimDo, tagihan, cek, akses, supplier_id } = await setupBonusSo('CreditNote');
    const rose = await partai('Rose', 1000);
    const baca = async (id: string) => (await owner('GET', `/sales-orders/${id}`)).body.data;
    const publik = (id: string, path = '', body?: object) =>
      fetch(`${URL}/api/customer-credit-notes/${id}${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined).then(async (res) => ({ status: res.status, body: (await res.json()) as any }));
    const buat = (body: object) => owner('POST', '/credit-notes', body);

    // 1. harga kemahalan, tagihan belum lunas: 300 botol 10.000 seharusnya 9.000
    const so = await pesan(rose, 300);
    const pilihan = (await owner('GET', `/credit-notes/order-choices?company_id=${pusat}&search=${so.so_no}`)).body.data;
    assert.deepEqual([pilihan.length, pilihan[0].remaining, pilihan[0].room], [1, 3000000, 3000000]);
    const item_id = so.items[0].id;
    const salah = async (body: object) => (await buat({ type: 'price', sales_order_id: so.id, description: 'Harga sepakat 9.000', ...body })).body.errors?.[0]?.field;
    assert.equal(await salah({ items: [{ item_id, price: 10000 }] }), 'items[0].price');
    assert.equal(await salah({ items: [] }), 'items');
    assert.equal(await salah({ items: [{ item_id, price: 9000 }], description: '' }), 'description');
    assert.equal((await buat({ type: 'cost', sales_order_id: so.id, amount: 3000001, description: 'x' })).body.errors[0].field, 'amount');
    const dibuat = await buat({ type: 'price', sales_order_id: so.id, items: [{ item_id, price: 9000 }], description: 'Harga sepakat 9.000' });
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    const cn = dibuat.body.data;
    assert.deepEqual([cn.status, cn.amount, cn.note_no.startsWith('CN/')], ['proposed', 300000, true]);
    // belum memotong apa pun sampai customer setuju
    assert.equal((await tagihan(so.id)).remaining, 3000000);
    const dilihat = (await publik(cn.id)).body.data;
    assert.deepEqual([dilihat.bill.before, dilihat.bill.after, dilihat.needs_account, dilihat.items[0].correct_price], [3000000, 2700000, false, 9000]);
    assert.ok(!JSON.stringify(dilihat).includes('owner_id'));

    // customer minta diubah, lalu disetujui versi terbarunya
    assert.equal((await publik(cn.id, '/change-request', { name: 'Rina', note: 'Harganya 9.500', version: dilihat.version })).status, 200);
    const diubah = (await owner('PUT', `/credit-notes/${cn.id}`, { items: [{ item_id, price: 9500 }], description: 'Harga sepakat 9.500' })).body.data;
    assert.deepEqual([diubah.status, diubah.amount], ['proposed', 150000]);
    assert.equal((await publik(cn.id, '/approve', { name: 'Rina', version: dilihat.version })).status, 409);
    const setuju = await publik(cn.id, '/approve', { name: 'Rina', version: diubah.version });
    assert.equal(setuju.status, 200, JSON.stringify(setuju.body));
    assert.deepEqual([setuju.body.data.status, setuju.body.data.bill_amount], ['done', 150000]);
    const invoice = await tagihan(so.id);
    assert.deepEqual([invoice.remaining, invoice.credit_notes.map((row: any) => row.note_no)], [2850000, [cn.note_no]]);
    assert.equal((await baca(so.id)).credit_notes[0].bill_amount, 150000);
    assert.match((await owner('POST', `/credit-notes/${cn.id}/cancel`, { reason: 'Salah' })).body.message, /selesai/);
    assert.equal((await cek('cn', 'credit_notes', cn.id)).title, 'Credit note');
    assert.equal((await fetch(`${URL}/api/customer-credit-notes/${cn.id}/pdf`)).headers.get('content-type'), 'application/pdf');
    // nilai SO 3 juta dikurangi credit note 150.000
    assert.equal((await owner('GET', `/credit-notes/order-choices?company_id=${pusat}&search=${so.so_no}`)).body.data[0].room, 2850000);

    // return sesudah credit note: uang kembali memakai harga sesudah dipotong, 10 x 10.000 x 2,85 juta / 3 juta
    assert.equal((await transfer(so.id)).status, 200);
    assert.ok((await baca(so.id)).paid_at);
    const { delivery_id } = (await kirimDo(so, 10)).data;
    assert.equal((await kirimFile(`/sales-orders/${so.id}/deliveries/${delivery_id}/receipt`, ['photo'], { items: JSON.stringify([{ item_id, received: 10 }]) })).status, 200);
    const retur = await kirimFile('/return-orders', ['photo'], { delivery_order_id: delivery_id, items: JSON.stringify([{ item_id, quantity: 10 }]), reason: 'Bocor', resolution: 'refund' });
    assert.equal(retur.body.data.refund_amount, '95000.00', JSON.stringify(retur.body));

    // 2. SO sudah lunas: potongan menyusul jadi saldo, dipakai di SO berikutnya sesudah promo dan potongan
    const lunas = await pesan(rose, 50);
    assert.equal((await transfer(lunas.id)).status, 200);
    const potongan = { type: 'discount', sales_order_id: lunas.id, amount: 200000, description: 'Potongan langganan' };
    assert.equal((await buat(potongan)).body.errors[0].field, 'excess_use');
    const saldo = (await buat({ ...potongan, excess_use: 'balance' })).body.data;
    const versi = (await publik(saldo.id)).body.data;
    assert.deepEqual([versi.bill.after, versi.balance_amount], [0, 200000]);
    assert.equal((await publik(saldo.id, '/approve', { name: 'Rina', version: versi.version })).body.data.status, 'balance');
    const saldoCustomer = async () => (await owner('GET', `/credit-notes/balances?company_id=${pusat}&customer_phone=081234567890`)).body.data as any[];
    assert.deepEqual((await saldoCustomer()).map(({ note_no, rest }) => [note_no, rest]), [[saldo.note_no, 200000]]);
    const pakaiSaldo = (quantity: number) =>
      owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko Harum', customer_phone: '081234567890', items: [{ product_id: rose, quantity }], total: quantity * 10000, credit_note_ids: [saldo.id] });
    // saldo lebih besar dari tagihan: customer bayar Rp 0 dan pesanannya langsung lunas
    const gratis = await pakaiSaldo(5);
    assert.equal(gratis.status, 201, JSON.stringify(gratis.body));
    assert.deepEqual([gratis.body.data.total, Number(gratis.body.data.balance_amount), gratis.body.data.status, Boolean(gratis.body.data.paid_at)], ['0.00', 50000, 'paid', true]);
    assert.deepEqual((await saldoCustomer()).map(({ rest }) => rest), [150000]);
    const sebagian = (await pakaiSaldo(30)).body.data;
    assert.deepEqual([sebagian.total, (await tagihan(sebagian.id)).remaining, await saldoCustomer()], ['150000.00', 150000, []]);
    assert.equal((await pakaiSaldo(1)).status, 409);
    // SO batal mengembalikan saldonya
    assert.equal((await kirimFile(`/sales-orders/${sebagian.id}/cancel`, [], { reason: 'Batal pesan' })).status, 200);
    assert.deepEqual((await saldoCustomer()).map(({ rest }) => rest), [150000]);
    // pesanan QR: customer memesan seperti biasa, saldonya dipasang admin saat menekan Terima Pesanan, sesudah promo
    const qr = await pesan(rose, 20);
    await query("UPDATE sales_orders SET status = 'waiting', confirmed_at = NULL WHERE id = :id", { id: qr.id });
    const diterima = (await owner('POST', `/sales-orders/${qr.id}/confirm`, { payment_term: 'full', credit_note_ids: [saldo.id] })).body.data;
    assert.deepEqual([diterima.status, diterima.total, diterima.balance_uses.map((row: any) => row.amount), await saldoCustomer()], ['confirmed', '50000.00', [150000], []]);

    // 3. biaya yang ditalangi customer, ditransfer ke rekening yang diisi customer
    const biaya = (await buat({ type: 'cost', sales_order_id: lunas.id, amount: 75000, description: 'Ongkir ditalangi customer', excess_use: 'transfer' })).body.data;
    const isiBiaya = (await publik(biaya.id)).body.data;
    assert.equal(isiBiaya.needs_account, true);
    assert.equal((await publik(biaya.id, '/approve', { name: 'Rina', version: isiBiaya.version })).body.errors[0].field, 'account');
    const ditransfer = (await publik(biaya.id, '/approve', { name: 'Rina', version: isiBiaya.version, account: 'BCA 6123456789 a.n. Rina Hartati' })).body.data;
    assert.deepEqual([ditransfer.status, ditransfer.transfer_amount, ditransfer.refund_account], ['transfer', 75000, 'BCA 6123456789 a.n. Rina Hartati']);
    const selesai = (await kirimFile(`/credit-notes/${biaya.id}/transfer`, ['proof'])).body.data;
    assert.deepEqual([selesai.status, Boolean(selesai.transfer_proof_url)], ['done', true]);
    assert.equal((await owner('GET', '/credit-notes?stage=done')).body.data.length, 2);

    // 4. karyawan membuat, Owner mengizinkan dulu baru terkirim
    const staf = await akses(['Debit & Credit Note', 'Sales Order']);
    const usulan = (await staf('POST', '/credit-notes', { type: 'cost', sales_order_id: lunas.id, amount: 10000, description: 'Parkir', excess_use: 'balance' })).body.data;
    assert.equal(usulan.status, 'review');
    assert.equal((await publik(usulan.id)).status, 404);
    assert.equal((await staf('POST', `/credit-notes/${usulan.id}/allow`)).status, 403);
    assert.equal((await owner('POST', `/credit-notes/${usulan.id}/allow`)).body.data.status, 'proposed');
    assert.equal((await owner('POST', `/credit-notes/${usulan.id}/cancel`, { reason: 'Tidak jadi' })).body.data.status, 'cancelled');
    const tanpaMenu = await akses(['Purchase Order']);
    assert.equal((await tanpaMenu('GET', '/credit-notes')).status, 403);

    // peringatan harga sepakat: supplier tanpa kesepakatan tidak memunculkan apa pun
    assert.deepEqual((await owner('GET', `/supplier-agreements/price-overlap?company_id=${pusat}&supplier_id=${supplier_id}&names=Rose`)).body.data, []);
    assert.equal((await owner('GET', `/supplier-agreements/price-overlap?company_id=${pusat}&supplier_id=${supplier_id}`)).status, 400);
  });

  it('transaksi dibatalkan karena barangnya rusak tidak menambah stok', async () => {
    const { owner, kasir, produk, metode, stok } = await setupKasir('BatalRusak');
    await (await metode('TUNAI'))(true);
    const nasi = await produk('Nasi', 10000, 5);
    const jual = async () => (await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 22000, items: [{ product_id: nasi, quantity: 2 }] })).body.data.transaction.id;
    const batal = async (is_sellable: unknown) => owner('POST', `/transactions/${await jual()}/refund`, { reason: 'Tumpah', is_sellable });
    assert.equal((await batal('ya')).status, 400);
    const rusak = await batal(false);
    assert.deepEqual([rusak.status, rusak.body.data.refund_restocked, await stok(nasi)], [200, false, 1]);
  });

  it('Bukti bayar PO: supplier mengecek uangnya, bisa dibatalkan, dan ditutup otomatis sesudah 3 hari', async () => {
    const { token, owner, pusat, produk } = await setupKasir('BuktiBayar');
    const profil = (await owner('GET', '/users/profile')).body.data;
    const parfum = await produk('Parfum Rose', 45000, 5);
    const pcs = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'pcs').id;
    await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' });
    const isianSupplier = {
      company_id: pusat, name: 'CV Kaca', contact_name: 'Rina', phone: '081234567890', address: 'Jl. Melati 1',
      bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'CV Kaca',
    };
    const supplier_id = (await owner('POST', '/suppliers', isianSupplier)).body.data.id;
    const foto = await sharp({ create: { width: 300, height: 600, channels: 3, background: '#149042' } }).webp().toBuffer();
    const kirim = async (route: string, isian: Record<string, string> = {}, isi: Buffer | null = foto) => {
      const form = new FormData();
      Object.entries(isian).forEach(([key, value]) => form.set(key, value));
      if (isi) form.set('proof', new Blob([new Uint8Array(isi)]), 'foto.webp');
      const res = await fetch(`${URL}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, body: (await res.json()) as any };
    };
    const supplier = async (id: string, langkah = '', isi?: object) => {
      const res = await fetch(`${URL}/api/supplier-payments/${id}${langkah}`, isi && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(isi) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const hariIni = wibDate(new Date());
    const items = [{ name: 'Botol 30ml', quantity: 10, price: 2500, unit_id: pcs, products: [{ product_id: parfum, quantity: 1, unit_id: pcs }] }];
    const poBaru = async () => (await owner('POST', '/purchase-orders', { company_id: pusat, supplier_id, needed_date: hariIni, items })).body.data;
    const bayar = async (id: string) => {
      const { status, body } = await kirim(`/purchase-orders/${id}/payment`, { paid_date: hariIni });
      assert.equal(status, 200, JSON.stringify(body));
      return body.data;
    };
    const bacaPo = async (id: string) => (await owner('GET', `/purchase-orders/${id}`)).body.data;

    // tanpa WhatsApp pembayarannya tetap tercatat, dan hitungan 3 harinya belum mulai
    const po = await poBaru();
    const [belumTerkirim] = (await bayar(po.id)).payments;
    assert.deepEqual([belumTerkirim.state, belumTerkirim.amount, belumTerkirim.sent_at, belumTerkirim.auto_confirm_at], ['waiting', 25000, null, null]);
    for (const rahasia of ['check_code', 'owner_id']) assert.ok(!(rahasia in belumTerkirim), rahasia);
    const id = belumTerkirim.id;
    const buktiPo = `/purchase-orders/${po.id}/payments/${id}`;
    assert.equal((await kirim(`${buktiPo}/send`, {}, null)).status, 409);
    waDevices.set(profil.id, { is_logged_in: true, is_connected: true, jid: '628111@s.whatsapp.net' });
    waMessages.length = 0;
    const terkirim = (await kirim(`${buktiPo}/send`, {}, null)).body.data.payments[0];
    assert.equal(new Date(terkirim.auto_confirm_at).getTime() - new Date(terkirim.sent_at).getTime(), 3 * 86_400_000);
    assert.match(waMessages[0]!.caption, new RegExp(`Rp25\\.000.*https://app\\.luma\\.test/bukti-bayar/${id}`, 's'));
    assert.match(waMessages[0]!.file.name, /^Bukti-Bayar-PO-.*-LUNAS\.pdf$/);
    assert.match(waMessages[0]!.caption, /batas menjawab 3 hari, sampai .* WIB/);
    // kirim ulang tidak mengulang hitungannya
    assert.equal((await kirim(`${buktiPo}/send`, {}, null)).body.data.payments[0].auto_confirm_at, terkirim.auto_confirm_at);

    const dilihat = (await supplier(id)).body.data;
    assert.deepEqual([dilihat.amount, dilihat.remaining, dilihat.bank.account_no, dilihat.state, dilihat.proof.is_pdf], [25000, 0, '1234567890', 'waiting', false]);
    for (const rahasia of ['owner_id', 'check_code', 'recorded_by', po.id]) assert.ok(!JSON.stringify(dilihat).includes(rahasia), rahasia);
    assert.equal((await supplier(po.id)).status, 404);
    assert.equal((await owner('POST', `${buktiPo}/cancel`, { reason: 'x' })).status, 409);

    // belum diterima: hitungan berhenti, pembeli mengirim bukti yang lebih jelas atau membatalkan pembayarannya
    // barang yang sudah lengkap pun belum selesai selama uangnya belum dipastikan supplier
    const barang = [{ item_id: po.items[0].id, quantity: 10 }];
    const datang = new FormData();
    datang.set('items', JSON.stringify(barang));
    datang.set('received_by', 'Andi');
    datang.set('photo', new Blob([new Uint8Array(foto)]), 'foto.webp');
    assert.equal((await fetch(`${URL}/api/purchase-orders/${po.id}/receipts`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: datang })).status, 201);
    const riwayat = async () => (await owner('GET', '/purchase-orders?stage=history')).body.data.map((row: any) => row.id);
    assert.deepEqual(await riwayat(), []);

    assert.equal((await supplier(id, '/not-received', { name: 'Rina' })).body.errors[0].field, 'note');
    assert.equal((await supplier(id, '/not-received', { name: 'Rina', note: 'Mutasi kosong' })).body.data.state, 'denied');
    const dibantah = (await bacaPo(po.id)).payments[0];
    assert.deepEqual([dibantah.denied_note, dibantah.auto_confirm_at], ['Mutasi kosong', null]);
    const diulang = (await kirim(`${buktiPo}/send`)).body.data;
    assert.deepEqual([diulang.payments[0].state, diulang.payments[0].auto_confirm_at], ['waiting', null]);
    assert.notEqual(diulang.payments[0].proof_url, dibantah.proof_url);
    assert.equal(diulang.expenses[0].attachment_url, diulang.payments[0].proof_url);
    await supplier(id, '/not-received', { name: 'Rina', note: 'Masih kosong' });
    assert.equal((await owner('POST', `${buktiPo}/cancel`, { reason: ' ' })).status, 400);
    const batal = (await owner('POST', `${buktiPo}/cancel`, { reason: 'Salah rekening' })).body.data;
    assert.deepEqual([batal.paid_at, batal.paid_amount, batal.payments[0].state], [null, null, 'cancelled']);
    assert.deepEqual(batal.expenses.map((row: any) => row.total_amount), ['25000.00', '-25000.00']);
    assert.equal((await supplier(id, '/received', { name: 'Rina' })).status, 409);

    // dibayar lagi, lalu supplier memastikan uangnya masuk: resmi, tidak bisa dibatalkan
    const kedua = (await bayar(po.id)).payments[1];
    waMessages.length = 0;
    const jawab = await Promise.all([supplier(kedua.id, '/received', { name: 'Rina' }), supplier(kedua.id, '/received', { name: 'Rina' })]);
    assert.deepEqual(jawab.map(({ status }) => status).sort(), [200, 409]);
    assert.deepEqual(await riwayat(), [po.id]);
    assert.match(waMessages[0]!.file.name, /-DITERIMA\.pdf$/);
    assert.equal((await owner('POST', `/purchase-orders/${po.id}/payments/${kedua.id}/cancel`, { reason: 'x' })).status, 409);
    const cek = async (payment_id: string) => {
      const [[row]] = (await query('SELECT check_code FROM purchase_payments WHERE id = :id', { id: payment_id })) as any;
      return ((await (await fetch(`${URL}/api/document-checks/bb/${row.check_code}`)).json()) as any).data;
    };
    const resmi = await cek(kedua.id);
    assert.deepEqual([resmi.state, resmi.total.amount, resmi.facts[2].value], ['official', 25000, 'BCA ******7890']);
    assert.equal((await cek(id)).state, 'cancelled');
    const pdf = await fetch(`${URL}/api/purchase-orders/${po.id}/payments/${kedua.id}/document`, { headers: { Authorization: `Bearer ${token}` } });
    assert.deepEqual([pdf.status, pdf.headers.get('content-type')], [200, 'application/pdf']);
    const isiPdf = Buffer.from(await pdf.arrayBuffer());
    assert.ok(isiPdf.byteLength > 10_000);
    // kedua pihak, foto, dan QR-nya muat di satu halaman
    assert.ok(isiPdf.includes('/Count 1\n'));

    // tanpa jawaban: diingatkan sekali di hari ke-2, lalu ditutup di hari ke-3. Yang pernah dibantah tetap menunggu
    const [diam, bantah] = [await poBaru(), await poBaru()];
    const bayarDiam = (await bayar(diam.id)).payments[0];
    const bayarBantah = (await bayar(bantah.id)).payments[0];
    await supplier(bayarBantah.id, '/not-received', { name: 'Rina', note: 'Belum' });
    await kirim(`/purchase-orders/${bantah.id}/payments/${bayarBantah.id}/send`, {}, null);
    const jalankanWorker = () => runServices(`await require('./dist/worker/purchase-payments/worker').purchasePaymentWorker.run();`);
    const majukan = (jam: number) =>
      query(`UPDATE purchase_payments SET sent_at = sent_at - make_interval(hours => :jam), auto_confirm_at = auto_confirm_at - make_interval(hours => :jam) WHERE id IN (:ids)`, { jam, ids: [bayarDiam.id, bayarBantah.id] });
    waMessages.length = 0;
    await majukan(47);
    await jalankanWorker();
    assert.equal(waMessages.length, 0);
    await majukan(2);
    await jalankanWorker();
    await jalankanWorker();
    assert.equal(waMessages.length, 1);
    assert.match(waMessages[0]!.caption, /mengingatkan/);
    await majukan(24);
    await jalankanWorker();
    const tertutup = (await bacaPo(diam.id)).payments[0];
    assert.deepEqual([tertutup.state, tertutup.is_auto_confirmed, tertutup.received_by], ['received', true, null]);
    assert.equal((await bacaPo(bantah.id)).payments[0].state, 'waiting');
    assert.equal((await cek(bayarDiam.id)).status, 'dikonfirmasi otomatis');
    assert.equal((await supplier(bayarDiam.id, '/not-received', { name: 'Rina', note: 'Telat' })).status, 409);
    const kabar = (await owner('GET', '/notifications?limit=100')).body.data.filter((row: any) => row.type.startsWith('PURCHASE_PAYMENT'));
    assert.deepEqual([kabar.length, kabar.filter((row: any) => /otomatis/.test(row.message)).length], [5, 1]);
    // supplier belum pernah memastikannya, jadi transfer yang ternyata gagal masih bisa dibatalkan
    const dibatalkan = (await owner('POST', `/purchase-orders/${diam.id}/payments/${bayarDiam.id}/cancel`, { reason: 'Transfer gagal' })).body.data;
    assert.deepEqual([dibatalkan.payments[0].state, dibatalkan.paid_at], ['cancelled', null]);
    waDevices.delete(profil.id);
    waMessages.length = 0;
  });

  it('Purchase Order: terbit terkunci, barang datang bertahap menambah stok, dibayar sekali, lalu return ke supplier', async () => {
    const { token, owner, pusat, cabang, role, karyawan, produk } = await setupKasir('BeliBahan');
    const profil = (await owner('GET', '/users/profile')).body.data;
    const parfum = await produk('Parfum Rose', 45000, 5);
    const satuan = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data;
    const unit = (name: string): string => satuan.find((row: any) => row.value_param === name).id;
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { address: 'Jl. Pusat 1' })).status, 200);
    const isianSupplier = {
      company_id: pusat, name: 'CV Kaca', contact_name: 'Rina', phone: '081234567890', address: 'Jl. Melati 1',
      bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'CV Kaca',
    };
    const supplier = (await owner('POST', '/suppliers', isianSupplier)).body.data.id;
    const FOTO = Buffer.from('89504e470d0a1a0a00000000', 'hex');
    const kirimFile = async (route: string, field: string, isian: Record<string, string> = {}, isi: Buffer | null = FOTO) => {
      const form = new FormData();
      Object.entries(isian).forEach(([key, value]) => form.set(key, value));
      if (isi) form.set(field, new Blob([new Uint8Array(isi)], { type: 'image/png' }), 'foto.png');
      const res = await fetch(`${URL}/api${route}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, body: (await res.json()) as any };
    };

    const hariIni = wibDate(new Date());
    const botol = { name: 'Botol 30ml', quantity: 100, price: 2500, unit_id: unit('pcs'), products: [{ product_id: parfum, quantity: 1, unit_id: unit('pcs') }] };
    const etanol = { name: 'Etanol', quantity: 1.5, price: 40001, unit_id: unit('liter'), products: [{ product_id: parfum, quantity: 10, unit_id: unit('ml') }] };
    const isian = { company_id: pusat, supplier_id: supplier, needed_date: hariIni, note: 'Kemas rapi', items: [botol, etanol] };
    const buat = (lain: object = {}) => owner('POST', '/purchase-orders', { ...isian, ...lain });

    const salah = async (lain: object) => (await buat(lain)).body.errors[0].field;
    assert.equal(await salah({ items: [] }), 'items');
    assert.equal(await salah({ needed_date: '2020-01-01' }), 'needed_date');
    assert.equal(await salah({ needed_date: '2030-02-31' }), 'needed_date');
    assert.equal(await salah({ items: [{ ...botol, quantity: 0 }] }), 'items[0].quantity');
    assert.equal(await salah({ items: [{ ...botol, quantity: 1.234 }] }), 'items[0].quantity');
    assert.equal(await salah({ items: [{ ...botol, price: 0 }] }), 'items[0].price');
    assert.equal(await salah({ items: [botol, { ...botol, name: 'botol 30ML' }] }), 'items[1].name');
    assert.equal(await salah({ items: [{ ...botol, unit_id: undefined }] }), 'items[0].unit_id');
    assert.equal(await salah({ items: [{ ...botol, products: [] }] }), 'items[0].products');
    assert.equal(await salah({ items: [{ ...botol, products: [{ product_id: parfum, quantity: 1, unit_id: unit('kg') }] }] }), 'items[0].products[0].unit_id');

    // terbit walau WhatsApp belum terhubung; PDF-nya bisa dikirim ulang nanti
    const terbit = await buat();
    assert.equal(terbit.status, 201, JSON.stringify(terbit.body));
    const po = terbit.body.data;
    assert.match(po.po_no, /^PO\/\d{4}\/\w+\/0000001$/);
    assert.deepEqual([po.status, po.total, po.payable, po.supplier_name, po.delivery_address, po.sent_at], ['ordered', 310002, 310002, 'CV Kaca', 'Jl. Pusat 1', null]);
    assert.equal((await owner('POST', `/purchase-orders/${po.id}/note/send`)).status, 409);
    waDevices.set(profil.id, { is_logged_in: true, is_connected: true, jid: '628111@s.whatsapp.net' });
    waMessages.length = 0;
    assert.ok((await owner('POST', `/purchase-orders/${po.id}/note/send`)).body.data.sent_at);
    assert.equal(waMessages.length, 1);
    waDevices.delete(profil.id);
    waMessages.length = 0;
    const pdf = await fetch(`${URL}/api/purchase-orders/${po.id}/note`, { headers: { Authorization: `Bearer ${token}` } });
    assert.deepEqual([pdf.status, pdf.headers.get('content-type')], [200, 'application/pdf']);

    // supplier menjawab lewat link tanpa login: minta diubah, lalu setuju satu kali, dan baru saat itu PO-nya resmi
    const supplierJawab = async (langkah: string, isi: object) => {
      const res = await fetch(`${URL}/api/supplier-orders/${po.id}/${langkah}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(isi) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const dilihat = ((await (await fetch(`${URL}/api/supplier-orders/${po.id}`)).json()) as any).data;
    assert.deepEqual([dilihat.po_no, dilihat.total, dilihat.approved_at, dilihat.bank.account_no], [po.po_no, 310002, null, '1234567890']);
    for (const rahasia of ['owner_id', 'paid_', 'expenses', 'check_code', 'issued_by']) assert.ok(!JSON.stringify(dilihat).includes(rahasia), rahasia);
    assert.ok(!('check_code' in po));
    const [[{ check_code }]] = (await query('SELECT check_code FROM purchase_orders WHERE id = :id', { id: po.id })) as any;
    const cekPo = async () => ((await (await fetch(`${URL}/api/document-checks/po/${check_code}`)).json()) as any).data;
    assert.deepEqual([(await cekPo()).state, (await cekPo()).status], ['pending', 'menunggu supplier']);
    assert.equal((await supplierJawab('approve', { name: ' ' })).body.errors[0].field, 'name');
    assert.equal((await supplierJawab('change-request', { name: 'Rina' })).body.errors[0].field, 'change');
    assert.equal((await supplierJawab('change-request', { name: 'Rina', change: 'Botol tinggal 80' })).body.data.change_request, 'Botol tinggal 80');
    waDevices.set(profil.id, { is_logged_in: true, is_connected: true, jid: '628111@s.whatsapp.net' });
    const setuju = await Promise.all([supplierJawab('approve', { name: 'Rina' }), supplierJawab('approve', { name: 'Rina' })]);
    assert.deepEqual(setuju.map(({ status }) => status).sort(), [200, 409]);
    assert.match(waMessages[0]!.caption, /sudah Anda setujui/);
    assert.equal(waMessages.length, 1);
    waDevices.delete(profil.id);
    waMessages.length = 0;
    const resmi = await cekPo();
    assert.deepEqual([resmi.state, resmi.total.amount, resmi.facts[2].value], ['official', 310002, 'BCA ******7890']);
    for (const rahasia of [po.id, '1234567890', 'Jl. ']) assert.ok(!JSON.stringify(resmi).includes(rahasia), rahasia);
    assert.equal((await fetch(`${URL}/api/supplier-orders/${po.id}/pdf`)).headers.get('content-type'), 'application/pdf');
    assert.equal((await fetch(`${URL}/api/supplier-orders/${check_code}`)).status, 404);
    const kabar = (await owner('GET', '/notifications?limit=100')).body.data.filter((row: any) => row.menu === 'Purchase Order').map((row: any) => row.type);
    assert.deepEqual(kabar.sort(), ['PURCHASE_ORDER_APPROVED', 'PURCHASE_ORDER_CHANGE']);

    // bahan yang pernah dipesan tinggal dipilih, dengan satuan yang sama
    const bahan = (await owner('GET', `/purchase-orders/materials?company_id=${pusat}&search=BOTOL`)).body.data;
    assert.deepEqual(bahan, [{ name: 'Botol 30ml', unit_id: unit('pcs'), unit: 'pcs', last_price: 2500, pack_unit: null, pack_size: null }]);
    assert.equal(await salah({ items: [{ ...botol, unit_id: unit('kg') }] }), 'items[0].name');
    const lagi = (await buat({ items: [{ name: 'botol 30ml', quantity: 10, price: 3000 }] })).body.data;
    assert.equal(lagi.items[0].name, 'Botol 30ml');

    // supplier yang diubah tidak mengubah PO yang terbit; yang punya PO tidak bisa dihapus, yang nonaktif tidak bisa dipesan
    assert.equal((await owner('PUT', `/suppliers/${supplier}`, { name: 'CV Kaca Baru', active: false })).status, 200);
    assert.equal((await owner('GET', `/purchase-orders/${po.id}`)).body.data.supplier_name, 'CV Kaca');
    assert.equal((await owner('DELETE', `/suppliers/${supplier}`)).status, 409);
    assert.equal(await salah({}), 'supplier_id');
    assert.equal((await owner('PUT', `/suppliers/${supplier}`, { active: true })).status, 200);

    // datang bertahap, tidak melebihi pesanan walau dicatat dua orang bersamaan
    const itemBotol = po.items.find((row: any) => row.name === 'Botol 30ml').id;
    const itemEtanol = po.items.find((row: any) => row.name === 'Etanol').id;
    const datang = (items: object[], id = po.id, lain: Record<string, string> = {}, isi: Buffer | null = FOTO) =>
      kirimFile(`/purchase-orders/${id}/receipts`, 'photo', { items: JSON.stringify(items), received_by: 'Andi', ...lain }, isi);
    const stok = async (name: string) =>
      (await owner('GET', `/inventories/batches?search=${name}`)).body.data.reduce((sum: number, row: any) => sum + row.remaining_stock, 0);
    assert.equal((await datang([{ item_id: itemBotol, quantity: 60 }], po.id, {}, null)).body.errors[0].field, 'photo');
    assert.equal((await datang([{ item_id: itemBotol, quantity: 60 }], po.id, { received_by: ' ' })).body.errors[0].field, 'received_by');
    assert.equal((await datang([{ item_id: supplier, quantity: 1 }])).status, 400);
    const rebutan = await Promise.all([datang([{ item_id: itemBotol, quantity: 60 }]), datang([{ item_id: itemBotol, quantity: 60 }])]);
    assert.deepEqual(rebutan.map(({ status }) => status).sort(), [201, 409]);
    const sebagian = (await owner('GET', `/purchase-orders/${po.id}`)).body.data;
    assert.deepEqual([sebagian.status, sebagian.items.map((row: any) => row.received), sebagian.receipts[0].received_by], ['partial', [60, 0], 'Andi']);
    assert.equal(await stok('Botol'), 60);
    assert.equal((await kirimFile(`/purchase-orders/${po.id}/cancel`, 'proof', { reason: 'x' })).status, 409);

    // dibayar penuh sekali dan masuk Pengeluaran, yang tidak bisa dihapus dari sana
    const pengeluaran = async () => (await owner('GET', '/purchases')).body;
    const bayar = (id: string, lain: Record<string, string> = {}, isi: Buffer | null = FOTO) => kirimFile(`/purchase-orders/${id}/payment`, 'proof', { paid_date: hariIni, ...lain }, isi);
    assert.equal((await bayar(po.id, { paid_date: '2999-01-01' })).status, 400);
    assert.equal((await bayar(po.id, {}, null)).status, 400);
    const lunas = await Promise.all([bayar(po.id), bayar(po.id)]);
    assert.deepEqual(lunas.map(({ status }) => status).sort(), [200, 409]);
    const [catatan] = (await pengeluaran()).data;
    assert.deepEqual([catatan.total_amount, catatan.status, catatan.supplier_name, catatan.purchase_order.po_no, catatan.items.length], ['310002.00', 'Selesai', 'CV Kaca', po.po_no, 2]);
    assert.equal((await owner('DELETE', `/purchases/${catatan.id}`)).status, 409);
    assert.equal((await owner('PUT', `/purchases/${catatan.id}`, { note: 'x' })).status, 400);

    // sisanya tidak dikirim: karena sudah lunas, uangnya harus kembali lebih dulu
    const tutup = (id: string, isi: Buffer | null = FOTO, reason = 'Stok supplier habis') => kirimFile(`/purchase-orders/${id}/close`, 'proof', { reason }, isi);
    assert.equal((await tutup(po.id, FOTO, ' ')).status, 400);
    assert.equal((await tutup(po.id, null)).body.errors[0].field, 'proof');
    const ditutup = (await tutup(po.id)).body.data;
    assert.deepEqual([ditutup.status, ditutup.close_reason, ditutup.received_value], ['received', 'Stok supplier habis', 150000]);
    assert.deepEqual(ditutup.expenses.map((row: any) => row.total_amount), ['310002.00', '-160002.00']);
    assert.equal((await pengeluaran()).total_belanja, '150000');
    assert.equal((await datang([{ item_id: itemBotol, quantity: 1 }])).status, 409);

    // yang belum dibayar: ditutup dulu, lalu hanya barang yang datang yang dibayar
    const itemLagi = lagi.items[0].id;
    assert.equal((await tutup(lagi.id)).status, 409);
    assert.equal((await datang([{ item_id: itemLagi, quantity: 4 }], lagi.id)).status, 201);
    assert.equal((await tutup(lagi.id, null)).body.data.payable, 12000);
    const daftar = async (query: string) => (await owner('GET', `/purchase-orders?${query}`)).body.data.map((row: any) => row.id);
    assert.deepEqual([await daftar('stage=running'), await daftar('stage=history')], [[lagi.id], [po.id]]);
    const batal = (await buat({ items: [botol] })).body.data;
    assert.equal((await owner('POST', `/purchase-orders/${batal.id}/cancel`)).status, 400);
    assert.equal((await owner('POST', `/purchase-orders/${batal.id}/cancel`, { reason: 'Salah harga' })).body.data.status, 'cancelled');
    assert.deepEqual([await daftar('status=cancelled'), await daftar('search=etanol'), await daftar('search=xyz')], [[batal.id], [po.id], []]);

    // return ke supplier: hanya barang yang datang; uang kembali hanya kalau PO-nya sudah dibayar
    const kembali = (id: string, item_id: string, quantity: number, lain: Record<string, string> = {}, isi: Buffer | null = FOTO) =>
      kirimFile('/purchase-returns', 'photo', { purchase_order_id: id, items: JSON.stringify([{ item_id, quantity }]), reason: 'Retak', resolution: 'replacement', ...lain }, isi);
    const disetujui = async (id: string) => {
      const { status, body } = await kirimFile(`/purchase-returns/${id}/approval`, 'proof', { name: 'Rina' });
      assert.deepEqual([status, body.data?.status], [200, 'open'], JSON.stringify(body));
    };
    // belum dibayar: uangnya memotong hutang, jadi tidak ada yang ditransfer supplier
    const potong = (await kembali(lagi.id, itemLagi, 1, { resolution: 'refund' })).body.data;
    assert.deepEqual([potong.refund_amount, potong.offset_amount], ['3000.00', '3000.00']);
    assert.equal((await owner('POST', `/purchase-returns/${potong.id}/cancel`, { reason: 'Tidak jadi' })).status, 200);
    assert.equal((await bayar(lagi.id)).body.data.paid_amount, 12000);
    const pilihan = (await owner('GET', '/purchase-returns/orders?search=kaca')).body.data;
    assert.deepEqual(pilihan.map((row: any) => [row.id, row.is_paid, row.items.map((item: any) => item.rest)]), [[lagi.id, true, [4]], [po.id, true, [60, 0]]]);
    assert.equal((await kembali(po.id, itemBotol, 5, {}, null)).body.errors[0].field, 'photo');
    assert.equal((await kembali(po.id, itemBotol, 61)).status, 409);
    assert.equal((await kembali(po.id, itemEtanol, 1)).status, 409);
    const dobel = await Promise.all([kembali(po.id, itemBotol, 40), kembali(po.id, itemBotol, 40)]);
    assert.deepEqual(dobel.map(({ status }) => status).sort(), [201, 409]);
    const keliru = dobel.find(({ status }) => status === 201)!.body.data;
    // barangnya masih di sini sampai supplier setuju
    assert.deepEqual([keliru.status, await stok('Botol')], ['proposed', 64]);
    await disetujui(keliru.id);
    assert.equal(await stok('Botol'), 24);
    assert.equal((await owner('POST', `/purchase-returns/${keliru.id}/cancel`, { reason: 'Salah jumlah' })).body.data.status, 'cancelled');
    assert.equal(await stok('Botol'), 64);

    // pengganti datang bertahap: stok kembali tanpa tagihan
    const ganti = (await kembali(po.id, itemBotol, 10)).body.data;
    const pengganti = (quantity: number) => kirimFile(`/purchase-returns/${ganti.id}/replacement`, 'photo', { items: JSON.stringify([{ item_id: itemBotol, quantity }]), received_by: 'Andi' });
    assert.equal((await pengganti(4)).status, 409);
    await disetujui(ganti.id);
    assert.equal((await kirimFile(`/purchase-returns/${ganti.id}/refund`, 'proof')).status, 409);
    assert.equal((await pengganti(11)).status, 409);
    assert.equal((await pengganti(4)).body.data.status, 'open');
    assert.equal((await owner('POST', `/purchase-returns/${ganti.id}/cancel`, { reason: 'x' })).status, 409);
    const selesai = (await pengganti(6)).body.data;
    assert.deepEqual([selesai.status, selesai.receipts.length, await stok('Botol')], ['done', 2, 64]);
    assert.equal((await owner('GET', `/purchase-orders/${po.id}`)).body.data.items[0].received, 60);

    // uang kembali mengurangi Pengeluaran, bukan penjualan
    const uangKembali = (refund_amount: string) => kembali(po.id, itemBotol, 60, { resolution: 'refund', refund_amount });
    for (const amount of ['0', '150001']) assert.equal((await uangKembali(amount)).status, 400, amount);
    const uang = (await uangKembali('100000')).body.data;
    // supplier minta diubah dari link-nya, lalu menyetujui usulan yang baru
    const jawabReturn = async (aksi: string, isi: object) => {
      const res = await fetch(`${URL}/api/return-documents/${uang.id}/${aksi}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(isi) });
      return { status: res.status, body: (await res.json()) as any };
    };
    assert.equal((await jawabReturn('change-request', { name: 'Rina', note: '55 saja', version: 1 })).body.data.status, 'revising');
    // sebagian stoknya telanjur terpakai: supplier tidak melihat isi gudang, penjual yang dikabari
    assert.equal((await owner('PUT', `/purchase-returns/${uang.id}`, { items: [{ item_id: itemBotol, quantity: 60 }], refund_amount: 100000 })).status, 200);
    const [[penuh]] = (await query('SELECT i.id FROM inventories i JOIN purchase_receipt_items r ON r.inventory_id = i.id WHERE r.purchase_order_item_id = :itemBotol ORDER BY i.remaining_stock DESC LIMIT 1', { itemBotol })) as any;
    const pakai = (sisa: number) => query('UPDATE inventories SET remaining_stock = remaining_stock + :sisa WHERE id = :id', { sisa, id: penuh.id });
    await pakai(-5);
    const gagal = await jawabReturn('approve', { name: 'Rina', version: 3 });
    assert.deepEqual([gagal.status, /Stok|Botol/.test(gagal.body.message)], [409, false]);
    assert.ok((await owner('GET', '/notifications')).body.data.some((row: any) => row.reference_id === uang.id && /Stok Botol/.test(row.message)));
    await pakai(5);
    assert.equal((await jawabReturn('approve', { name: 'Rina', version: 3 })).body.data.status, 'open');
    const terima = (isi: Buffer | null = FOTO) => kirimFile(`/purchase-returns/${uang.id}/refund`, 'proof', {}, isi);
    assert.equal((await terima(null)).status, 400);
    assert.deepEqual([(await terima()).body.data.status, (await terima()).status], ['done', 409]);
    assert.equal((await pengeluaran()).total_belanja, '62000');
    assert.equal((await owner('GET', '/transactions')).body.total_returned, 0);
    assert.equal((await owner('GET', `/dashboard?period=today&company_id=${pusat}`)).body.data.totals.sales.value, 0);
    assert.equal((await owner('GET', '/return-orders')).body.meta.total, 0);
    assert.equal((await owner('GET', `/return-orders/${uang.id}`)).status, 404);
    assert.deepEqual([(await owner('GET', '/purchase-returns?status=done')).body.meta.total, (await owner('GET', '/purchase-returns?search=xyz')).body.meta.total], [2, 0]);

    // menu dan cabang karyawan; supplier bisa dipilih tanpa menu Supplier, tetapi tidak bisa diubah
    const staf = (await karyawan(await role('Pembelian PO', ['Purchase Order']), pusat)).call;
    assert.deepEqual([(await staf('GET', '/purchase-orders')).body.meta.total, (await staf('GET', '/suppliers?active=true')).status], [3, 200]);
    assert.deepEqual([(await staf('PUT', `/suppliers/${supplier}`, {})).status, (await staf('GET', '/purchase-returns')).status], [403, 403]);
    const lain = (await karyawan(await role('Pembelian B', ['Purchase Order', 'Return']), await cabang('B'))).call;
    assert.deepEqual([(await lain('GET', '/purchase-orders')).body.meta.total, (await lain('GET', `/purchase-orders/${po.id}`)).status], [0, 404]);
    assert.deepEqual([(await lain('GET', `/purchase-returns/${uang.id}`)).status, (await lain('POST', '/purchase-orders', isian)).status], [404, 404]);
  });

  /** Botol 1 pcs dan etanol 10 ml per produk, seperti yang dicatat di Inventory */
  const setupBahan = async (name: string) => {
    const usaha = await setupKasir(name);
    const { owner, pusat } = usaha;
    const satuan = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data;
    const unit = (value: string): string => satuan.find((row: any) => row.value_param === value).id;
    const belanja = async (bahan: string, stock: number, satuanStok: string, items: { product_id: string; quantity: number; unit: string }[], total_cost?: number): Promise<string> => {
      const res = await owner('POST', '/inventories/batches', {
        company_id: pusat, name: bahan, unit_id: unit(satuanStok), stock, total_cost, items: items.map(({ unit: value, ...item }) => ({ ...item, unit_id: unit(value) })),
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.id;
    };
    const sisa = async (id: string): Promise<number> => (await owner('GET', `/inventories/batches/${id}`)).body.data.remaining_stock;
    return { ...usaha, belanja, sisa };
  };

  it('Produksi: bahan terpotong saat mulai, hasil yang jadi masuk stok, dan yang batal mengembalikan bahannya', async () => {
    const { owner, pusat, cabang, role, karyawan, produk, stok, belanja, sisa } = await setupBahan('Produksi');
    const parfum = await produk('Parfum Rose', 45000, 0);
    const mulai = (quantity: unknown, lain: object = {}) => owner('POST', '/productions', { product_id: parfum, quantity, worker_name: 'Sari', ...lain });
    assert.match((await mulai(1)).body.message, /belum punya bahan/);

    // dua belanja botol: yang lama habis dulu. 1,5 liter etanol cukup untuk 150
    const botolLama = await belanja('Botol', 60, 'pcs', [{ product_id: parfum, quantity: 1, unit: 'pcs' }]);
    const botolBaru = await belanja('botol', 60, 'pcs', [{ product_id: parfum, quantity: 1, unit: 'pcs' }]);
    const etanol = await belanja('Etanol', 1.5, 'liter', [{ product_id: parfum, quantity: 10, unit: 'ml' }]);

    const hitungan = (await owner('GET', `/productions/materials?product_id=${parfum}&quantity=130`)).body.data;
    assert.equal(hitungan.max, 120);
    assert.deepEqual(hitungan.materials.map((row: any) => [row.name, row.unit, row.needed, row.stock, row.short]), [['botol', 'pcs', 130, 120, 10], ['Etanol', 'liter', 1.3, 1.5, 0]]);
    assert.deepEqual([(await mulai(0)).body.errors[0].field, (await mulai(1.5)).status, (await mulai(5, { worker_name: ' ' })).body.errors[0].field], ['quantity', 400, 'worker_name']);
    assert.match((await mulai(130)).body.message, /botol kurang 10 pcs.*120 porsi/);
    assert.deepEqual([await sisa(botolLama), await sisa(etanol)], [60, 1.5]);

    // dua orang memulai bersamaan: sisa bahannya hanya cukup untuk satu
    const rebutan = await Promise.all([mulai(100), mulai(100)]);
    assert.deepEqual(rebutan.map(({ status }) => status).sort(), [201, 409]);
    const satu = rebutan.find(({ status }) => status === 201)!.body.data;
    assert.match(satu.production_no, /^PRD\/\d{4}\/\w+\/0000001$/);
    assert.deepEqual([satu.status, satu.quantity, satu.product_stock, satu.materials], ['running', 100, 0, [{ name: 'Etanol', unit: 'liter', quantity: 1, cost: null }, { name: 'botol', unit: 'pcs', quantity: 100, cost: null }]]);
    assert.deepEqual([await sisa(botolLama), await sisa(botolBaru), await sisa(etanol), await stok(parfum)], [0, 20, 0.5, 0]);
    assert.match((await owner('DELETE', `/inventories/batches/${botolLama}`)).body.message, /sedang dipakai PRD/);

    const selesaikan = (body: object) => owner('POST', `/productions/${satu.id}/finish`, body);
    assert.equal((await selesaikan({ result_quantity: 101 })).body.errors[0].field, 'result_quantity');
    assert.equal((await selesaikan({ result_quantity: 97 })).body.errors[0].field, 'failure_note');
    const hasil = await Promise.all([1, 2].map(() => selesaikan({ result_quantity: 97, failure_note: '3 botol pecah' })));
    assert.deepEqual(hasil.map(({ status }) => status).sort(), [200, 409]);
    const selesai = (await owner('GET', `/productions/${satu.id}`)).body.data;
    assert.deepEqual([selesai.status, selesai.result_quantity, selesai.failure_note, selesai.product_stock, Boolean(selesai.finished_by)], ['done', 97, '3 botol pecah', 97, true]);
    assert.equal((await owner('POST', `/productions/${satu.id}/cancel`, { reason: 'x' })).status, 409);

    const dua = (await mulai(20)).body.data;
    assert.deepEqual([await sisa(botolBaru), await sisa(etanol)], [0, 0.3]);
    assert.equal((await owner('POST', `/productions/${dua.id}/cancel`)).status, 400);
    assert.match((await owner('PUT', `/products/${parfum}`, { made_to_order: true })).body.message, /masih diproduksi/);
    const batal = await Promise.all([1, 2].map(() => owner('POST', `/productions/${dua.id}/cancel`, { reason: 'Salah jumlah' })));
    assert.deepEqual(batal.map(({ status }) => status).sort(), [200, 409]);
    assert.deepEqual([await sisa(botolBaru), await sisa(etanol), await stok(parfum)], [20, 0.5, 97]);

    const daftar = async (query: string) => (await owner('GET', `/productions?${query}`)).body.data.map((row: any) => row.id);
    assert.deepEqual([await daftar('status=done'), await daftar('search=rose'), await daftar('status=running')], [[satu.id], [dua.id, satu.id], []]);
    assert.equal((await owner('GET', '/productions?status=salah')).status, 400);

    const staf = (await karyawan(await role('Produksi', ['Produksi']), pusat)).call;
    assert.equal((await staf('GET', '/productions')).body.meta.total, 2);
    const cabangLain = (await karyawan(await role('Produksi B', ['Produksi']), await cabang('B'))).call;
    assert.deepEqual([(await cabangLain('GET', '/productions')).body.meta.total, (await cabangLain('GET', `/productions/${satu.id}`)).status], [0, 404]);
    const kasir = (await karyawan(await role('Kasir saja', ['Kasir']), pusat)).call;
    assert.equal((await kasir('POST', '/productions', { product_id: parfum, quantity: 1, worker_name: 'x' })).status, 403);
    const { owner: lain } = await setup('ProduksiLain');
    assert.equal((await lain('GET', `/productions/${satu.id}`)).status, 404);
  });

  it('Dibuat saat dipesan: bahan terpotong saat terjual, dan kembali hanya kalau pesanannya belum dibuat', async () => {
    const { owner, pusat, kasir, produk, metode, stok, belanja, sisa } = await setupBahan('BuatPesan');
    await (await metode('Tunai'))(true);
    const [kopi, roti] = [await produk('Kopi Susu', 10000, 7), await produk('Roti', 10000, 5)];
    // stok yang masih ada tidak boleh hilang dari catatan
    assert.match((await owner('PUT', `/products/${kopi}`, { made_to_order: true })).body.message, /masih punya stok 7/);
    assert.equal((await owner('PUT', `/products/${kopi}`, { stock: 0 })).status, 200);
    assert.equal((await owner('PUT', `/products/${kopi}`, { made_to_order: true })).status, 200);
    const jual = (items: object[], total: number) => kasir('POST', '/transactions', { payment_method: 'TUNAI', total, items });
    const pesanKopi = (quantity: number) => jual([{ product_id: kopi, quantity }], quantity * 11000);
    assert.match((await pesanKopi(1)).body.message, /Bahan Kopi Susu belum diisi/);

    // susu dipakai bersama teh tarik
    const teh = await produk('Teh Tarik', 10000, 0);
    assert.equal((await owner('PUT', `/products/${teh}`, { made_to_order: true, stock: 50 })).status, 200);
    const biji = await belanja('Biji Kopi', 1, 'kg', [{ product_id: kopi, quantity: 20, unit: 'gram' }]);
    const susu = await belanja('Susu', 2, 'liter', [{ product_id: kopi, quantity: 100, unit: 'ml' }, { product_id: teh, quantity: 100, unit: 'ml' }]);
    assert.deepEqual([await stok(kopi), await stok(teh)], [20, 20]);
    const menu = async () => ((await (await fetch(`${URL}/api/customer-menus/${pusat}`)).json()) as any).data.products.find((row: any) => row.name === 'Kopi Susu').is_available;
    assert.equal(await menu(), true);
    assert.match((await owner('POST', '/productions', { product_id: kopi, quantity: 1, worker_name: 'Sari' })).body.message, /dibuat saat dipesan/);

    // masing-masing cukup, tetapi susunya tidak cukup untuk keduanya
    assert.match((await jual([{ product_id: kopi, quantity: 11 }, { product_id: teh, quantity: 10 }], 231000)).body.message, /hanya cukup untuk/);
    assert.deepEqual([await sisa(biji), await sisa(susu)], [1, 2]);
    const resep = await owner('GET', `/products/${kopi}/materials`);
    assert.deepEqual(resep.body.data, {
      max: 20, material_cost: null, next_material_cost: null, rising_materials: [], is_produced: false,
      materials: [{ name: 'Biji Kopi', unit: 'kg', needed: 0.02, stock: 1, cost: null }, { name: 'Susu', unit: 'liter', needed: 0.1, stock: 2, cost: null }],
    });
    assert.equal((await kasir('GET', `/products/${kopi}/materials`)).status, 403);

    const campur = (await jual([{ product_id: kopi, quantity: 5 }, { product_id: teh, quantity: 5 }, { product_id: roti, quantity: 2 }], 132000)).body.data.transaction;
    assert.deepEqual([await sisa(biji), await sisa(susu), await stok(roti), await stok(kopi)], [0.9, 1, 3, 10]);
    const terpakai = await owner('GET', `/transactions/${campur.id}/materials`);
    assert.deepEqual(terpakai.body.data, [{ name: 'Biji Kopi', unit: 'kg', quantity: 0.1, remaining: 0.9 }, { name: 'Susu', unit: 'liter', quantity: 1, remaining: 1 }]);
    assert.equal((await kasir('GET', `/transactions/${campur.id}/materials`)).status, 403);
    const refund = (id: string, lain: object) => owner('POST', `/transactions/${id}/refund`, { reason: 'Salah pesan', ...lain });
    assert.equal((await refund(campur.id, {})).body.errors[0].field, 'is_made');
    assert.equal((await refund(campur.id, { is_made: false })).status, 200);
    assert.deepEqual([await sisa(biji), await sisa(susu), await stok(roti)], [1, 2, 5]);

    // sudah telanjur dibuat: bahannya tetap terpakai. Pilihan produknya diganti di tengah pun tidak mengubah hitungannya
    const dibuat = (await pesanKopi(5)).body.data.transaction;
    assert.equal((await owner('PUT', `/products/${kopi}`, { made_to_order: false })).status, 200);
    assert.equal((await refund(dibuat.id, { is_made: true })).status, 200);
    assert.deepEqual([await sisa(susu), await stok(kopi)], [1.5, 0]);
    assert.equal((await owner('PUT', `/products/${kopi}`, { made_to_order: true })).status, 200);

    // dua kasir berebut bahan terakhir, lalu Owner dikabari bahannya habis
    const berebut = await Promise.all([pesanKopi(15), pesanKopi(15)]);
    assert.deepEqual(berebut.map(({ status }) => status).sort(), [201, 409]);
    assert.deepEqual([await sisa(susu), await stok(kopi), await menu()], [0, 0, false]);
    const habis = (await kasir('GET', '/products')).body.data.find((row: any) => row.id === kopi);
    assert.deepEqual([habis.stock, habis.missing_materials], [0, ['Susu']]);
    assert.ok((await owner('GET', '/notifications')).body.data.some((row: any) => row.type === 'STOCK_EMPTY' && /Bahan Kopi Susu habis/.test(row.message)));
    const ringkas = (await owner('GET', '/products?filter=' + encodeURIComponent(JSON.stringify([{ key: 'made_to_order', operator: 'equal', value: false }])))).body.data;
    assert.deepEqual(ringkas.map((row: any) => row.name), ['Roti']);
  });

  it('modal otomatis: dari harga bahan yang dipakai, ditawarkan ke produk lama, dan tidak mengubah penjualan lama', async () => {
    const { owner, kasir, pusat, produk, metode, belanja, sisa } = await setupBahan('ModalOtomatis');
    await (await metode('Tunai'))(true);
    const [kopi, teh] = [await produk('Kopi Susu', 20000, 0), await produk('Teh', 10000, 0)];
    for (const id of [kopi, teh]) assert.equal((await owner('PUT', `/products/${id}`, { made_to_order: true, cost_price: 8000 })).status, 200);
    const baca = async (id: string) => (await owner('GET', `/products/${id}`)).body.data;
    const modal = async (id: string) => Number((await baca(id)).cost_price);
    const jual = async (quantity: number, total: number) => {
      const res = await kasir('POST', '/transactions', { payment_method: 'TUNAI', total, items: [{ product_id: kopi, quantity }] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const [[item]] = await query('SELECT cost_price FROM transaction_items WHERE transaction_id = :id', { id: res.body.data.transaction.id });
      return Number((item as any).cost_price);
    };

    const biji = await belanja('Biji Kopi', 0.1, 'kg', [{ product_id: kopi, quantity: 20, unit: 'gram' }], 12000);
    const susu = await belanja('Susu', 5, 'liter', [{ product_id: kopi, quantity: 100, unit: 'ml' }, { product_id: teh, quantity: 50, unit: 'ml' }]);
    const saran = async () => (await owner('GET', `/products/auto-costs?company_id=${pusat}`)).body.data;
    assert.deepEqual(await saran(), [], 'harga susu belum diisi');
    assert.equal((await owner('PUT', `/inventories/batches/${susu}`, { total_cost: -1 })).body.errors[0].field, 'total_cost');
    assert.equal((await owner('PUT', `/inventories/batches/${susu}`, { total_cost: 100000 })).body.data.unit_cost, 20000);
    // kopi: 20 gram x 120.000/kg + 100 ml x 20.000/liter; teh: 50 ml
    assert.deepEqual((await saran()).map((row: any) => [row.name, row.cost_price, row.new_cost]), [['Kopi Susu', 8000, 4400], ['Teh', 8000, 1000]]);
    assert.equal(await modal(kopi), 8000, 'belum berubah sebelum dipilih');
    assert.equal(await jual(1, 22000), 8000);

    assert.equal((await kasir('POST', '/products/auto-costs', { company_id: pusat, product_ids: [kopi] })).status, 403);
    assert.equal((await owner('POST', '/products/auto-costs', { company_id: pusat, product_ids: [] })).status, 400);
    assert.equal((await owner('POST', '/products/auto-costs', { company_id: pusat, product_ids: [kopi] })).body.data.updated, 1);
    assert.deepEqual([await modal(kopi), await modal(teh), (await saran()).length], [4400, 8000, 1]);
    assert.equal((await owner('PUT', `/products/${kopi}`, { extra_cost: 1.5 })).body.errors[0].field, 'extra_cost');
    const diubah = (await owner('PUT', `/products/${kopi}`, { extra_cost: 600, cost_price: 1 })).body.data;
    assert.deepEqual([Number(diubah.cost_price), diubah.unpriced_materials], [5000, []], 'modal yang diketik diabaikan');

    // belanja berikutnya lebih mahal: modal baru naik sesudah yang lama habis, dan yang terjual lintas belanja dirata-rata
    const baru = await belanja('biji kopi', 1, 'kg', [{ product_id: kopi, quantity: 20, unit: 'gram' }], 170000);
    const resep = (await owner('GET', `/products/${kopi}/materials`)).body.data;
    assert.deepEqual([resep.material_cost, resep.next_material_cost, resep.rising_materials, resep.is_produced], [4400, 5400, ['biji kopi'], false]);
    assert.equal(await modal(kopi), 5000);
    // sisa 4 dari belanja lama, 4 dari yang baru
    assert.equal(await jual(8, 176000), 5500);
    assert.deepEqual([await sisa(biji), await modal(kopi)], [0, 6000]);

    // harga yang dikosongkan: modal terakhir tetap dipakai dan bahannya disebut
    assert.equal((await owner('PUT', `/inventories/batches/${baru}`, { total_cost: null })).status, 200);
    const kosong = await baca(kopi);
    assert.deepEqual([Number(kosong.cost_price), kosong.unpriced_materials], [6000, ['biji kopi']]);
    assert.equal(await jual(1, 22000), 6000);
    assert.equal((await owner('PUT', `/inventories/batches/${baru}`, { total_cost: 120000 })).status, 200);
    assert.equal(await modal(kopi), 5000);

    // dua produk yang berbagi susu dijual berbarengan tidak saling mengunci
    assert.equal((await owner('POST', '/products/auto-costs', { company_id: pusat, product_ids: [teh] })).status, 200);
    const barengan = await Promise.all([kopi, teh, kopi, teh].map((id) => kasir('POST', '/transactions', { payment_method: 'TUNAI', total: id === kopi ? 22000 : 11000, items: [{ product_id: id, quantity: 1 }] })));
    assert.deepEqual(barengan.map(({ status }) => status), [201, 201, 201, 201]);

    // kembali diketik sendiri, dan tidak ditawarkan lagi
    const sendiri = (await owner('PUT', `/products/${kopi}`, { auto_cost: false, cost_price: 7000 })).body.data;
    assert.deepEqual([Number(sendiri.cost_price), sendiri.unpriced_materials, (await saran()).length], [7000, undefined, 0]);
  });

  it('modal produksi: yang gagal ditanggung yang jadi, lalu dirata-rata dengan stok lama', async () => {
    const { owner, produk, belanja } = await setupBahan('ModalProduksi');
    const parfum = await produk('Parfum Rose', 45000, 24);
    assert.equal((await owner('PUT', `/products/${parfum}`, { cost_price: 11500 })).status, 200);
    await belanja('Bibit', 1000, 'ml', [{ product_id: parfum, quantity: 5, unit: 'ml' }], 1200000);
    const botol = await belanja('Botol', 200, 'pcs', [{ product_id: parfum, quantity: 1, unit: 'pcs' }]);
    const buat = async (quantity: number, result_quantity: number) => {
      const { id } = (await owner('POST', '/productions', { product_id: parfum, quantity, worker_name: 'Sari' })).body.data;
      return (await owner('POST', `/productions/${id}/finish`, { result_quantity, failure_note: 'Pecah' })).body.data;
    };
    // harga botol belum ada: tidak dihitung, dan modal yang diketik tidak berubah
    const tanpaHarga = await buat(1, 1);
    assert.deepEqual([tanpaHarga.unit_cost, tanpaHarga.material_cost], [null, null]);

    assert.equal((await owner('PUT', `/products/${parfum}`, { stock: 24, stock_reason: 'Hitung ulang' })).status, 200);
    const mulai = (await owner('POST', '/productions', { product_id: parfum, quantity: 100, worker_name: 'Sari' })).body.data;
    // harganya baru diisi selagi produksi berjalan
    assert.equal((await owner('PUT', `/inventories/batches/${botol}`, { total_cost: 1000000 })).status, 200);
    assert.equal((await owner('PUT', `/products/${parfum}`, { auto_cost: true })).status, 200);
    await query('UPDATE products SET cost_price = 11500 WHERE id = :id', { id: parfum });
    const hasil = (await owner('POST', `/productions/${mulai.id}/finish`, { result_quantity: 96, failure_note: '4 pecah' })).body.data;
    assert.deepEqual([hasil.material_cost, hasil.unit_cost, hasil.stock_before, hasil.cost_before], [1100000, 11458.33, 24, 11500]);
    const rata = async () => Number((await owner('GET', `/products/${parfum}`)).body.data.cost_price);
    assert.equal(await rata(), 11466.66);

    // harga bahan berubah: stok yang sudah jadi tetap memakai modalnya
    assert.equal((await owner('PUT', `/inventories/batches/${botol}`, { total_cost: 2000000 })).status, 200);
    assert.equal(await rata(), 11466.66);
    assert.equal((await owner('GET', `/products/${parfum}/materials`)).body.data.is_produced, true);
    // semuanya gagal: tidak ada hasil yang menanggung biayanya
    const gagal = await buat(1, 0);
    assert.deepEqual([gagal.unit_cost, gagal.material_cost, await rata()], [null, 16000, 11466.66]);
  });

  it('DO produk yang dibuat saat dipesan memotong bahannya', async () => {
    const { owner, pusat, produk, stok, belanja, sisa } = await setupBahan('KirimBahan');
    const jenis = (await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.find((row: any) => row.value_param === 'Keduanya').id;
    const rekening = { bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'PT Wangi' };
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { business_type_id: jenis, ...rekening })).status, 200);
    const ambil = async (path: string) => ((await (await fetch(`${URL}/api${path}`)).json()) as any).data;
    const kopi = await produk('Kopi Botol', 20000, 0);
    assert.equal((await owner('PUT', `/products/${kopi}`, { made_to_order: true, bulk_price: 10000, min_order: 1, lead_time_days: 1 })).status, 200);
    const botol = await belanja('Botol', 30, 'pcs', [{ product_id: kopi, quantity: 1, unit: 'pcs' }]);
    const so = (await owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko', customer_phone: '081234567890', items: [{ product_id: kopi, quantity: 40 }], total: 400000 })).body.data;
    const form = new FormData();
    form.set('proof', new Blob([new Uint8Array(Buffer.from('89504e470d0a1a0a00000000', 'hex'))], { type: 'image/png' }), 'bukti.png');
    assert.equal((await fetch(`${URL}/api/sales-invoices/${so.id}/transfer-proof`, { method: 'POST', body: form })).status, 201);
    assert.equal((await owner('POST', `/sales-orders/${so.id}/transfer/accept`)).status, 200);
    assert.equal(await sisa(botol), 30, 'SO lunas belum memakai bahan');
    const modalJual = async () => Number(((await query('SELECT i.cost_price FROM transaction_items i JOIN transactions t ON t.id = i.transaction_id WHERE t.sales_order_id = :id', { id: so.id }))[0] as any)[0].cost_price);
    const modalAwal = await modalJual();
    assert.equal((await owner('PUT', `/inventories/batches/${botol}`, { total_cost: 60000 })).status, 200);
    assert.equal((await owner('PUT', `/products/${kopi}`, { auto_cost: true, extra_cost: 500 })).status, 200);
    assert.equal(await modalJual(), modalAwal, 'baru disesuaikan saat barang dikirim');

    // produk nonaktif tidak dijual lagi di mana pun, tetapi SO yang telanjur dipesan tetap harus dikirim
    assert.equal((await owner('PUT', `/products/${kopi}`, { active: false })).status, 200);
    const pesanLagi = await owner('POST', '/sales-orders', { company_id: pusat, customer_name: 'Toko', customer_phone: '081234567890', items: [{ product_id: kopi, quantity: 1 }], total: 10000 });
    assert.equal(pesanLagi.status, 409);
    const { menu, toko } = { menu: await ambil(`/customer-menus/${pusat}`), toko: await ambil(`/shops/${pusat}`) };
    assert.deepEqual([menu.products, toko.products], [[], []]);

    const kirim = (quantity: number) =>
      owner('POST', `/sales-orders/${so.id}/deliveries`, { items: [{ item_id: so.items[0].id, quantity }], recipient_name: 'Rina', address: 'Jl. Mawar 1' });
    assert.match((await kirim(40)).body.message, /bahan Kopi Botol cukup untuk 30/);
    const { delivery_id, order } = (await kirim(20)).body.data;
    assert.deepEqual([await sisa(botol), await stok(kopi), order.items[0].stock, order.items[0].made_to_order], [10, 10, 10, true]);
    assert.equal(await modalJual(), 2500);
    assert.deepEqual([order.deliveries[0].items[0].stock_before, order.deliveries[0].items[0].made_to_order], [null, true]);
    const batal = (body: object) => owner('POST', `/sales-orders/${so.id}/deliveries/${delivery_id}/cancel`, { reason: 'Salah alamat', ...body });
    assert.equal((await batal({})).body.errors[0].field, 'is_made');
    assert.equal((await batal({ is_made: false })).status, 200);
    assert.equal(await sisa(botol), 30);
  });

  it('kekurangan stok dihitung dari semua SO lunas yang belum dikirim, dan Kasir tetap boleh menjual', async () => {
    const { owner, pusat, kasir, produk, metode, belanja } = await setupBahan('StokBersama');
    await (await metode('Tunai'))(true);
    const jenis = (await owner('GET', '/flex-params/type/BUSINESS_TYPE')).body.data.find((row: any) => row.value_param === 'Keduanya').id;
    const rekening = { bank_name: 'BCA', bank_account_no: '1234567890', bank_account_name: 'PT Wangi' };
    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { business_type_id: jenis, ...rekening })).status, 200);
    const oud = await produk('Parfum Oud', 20000, 80);
    assert.equal((await owner('PUT', `/products/${oud}`, { bulk_price: 10000, min_order: 1, lead_time_days: 1 })).status, 200);
    await belanja('Botol', 30, 'pcs', [{ product_id: oud, quantity: 1, unit: 'pcs' }]);
    const pesan = async (quantity: number, lunas = true) => {
      const isian = { company_id: pusat, customer_name: 'Toko', customer_phone: '081234567890', items: [{ product_id: oud, quantity }], total: quantity * 10000 };
      const so = (await owner('POST', '/sales-orders', isian)).body.data;
      if (!lunas) return so;
      const form = new FormData();
      form.set('proof', new Blob([new Uint8Array(Buffer.from('89504e470d0a1a0a00000000', 'hex'))], { type: 'image/png' }), 'bukti.png');
      assert.equal((await fetch(`${URL}/api/sales-invoices/${so.id}/transfer-proof`, { method: 'POST', body: form })).status, 201);
      return (await owner('POST', `/sales-orders/${so.id}/transfer/accept`)).body.data;
    };
    const kondisi = async () =>
      (await owner('GET', '/sales-orders?status=paid')).body.data.map(({ items: [item] }: any) => [item.quantity, item.stock, item.outstanding, item.in_production]).sort();

    // masing-masing cukup dengan stok 80, tetapi tidak untuk keduanya. Yang belum dibayar tidak dihitung
    const satu = await pesan(60);
    await pesan(50);
    await pesan(500, false);
    assert.deepEqual(await kondisi(), [[50, 80, 110, 0], [60, 80, 110, 0]]);

    assert.equal((await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 220000, items: [{ product_id: oud, quantity: 10 }] })).status, 201);
    assert.equal((await owner('POST', '/productions', { product_id: oud, quantity: 30, worker_name: 'Sari' })).status, 201);
    assert.deepEqual(await kondisi(), [[50, 70, 110, 30], [60, 70, 110, 30]]);

    const kirim = await owner('POST', `/sales-orders/${satu.id}/deliveries`, { items: [{ item_id: satu.items[0].id, quantity: 40 }], recipient_name: 'Rina', address: 'Jl. Mawar 1' });
    assert.equal(kirim.status, 201, JSON.stringify(kirim.body));
    assert.deepEqual(await kondisi(), [[50, 30, 70, 30], [60, 30, 70, 30]]);
    assert.equal((await owner('POST', `/sales-orders/${satu.id}/deliveries/${kirim.body.data.delivery_id}/cancel`, { reason: 'Salah alamat' })).status, 200);
    assert.deepEqual(await kondisi(), [[50, 70, 110, 30], [60, 70, 110, 30]]);
  });

  it('uang tunai yang diterima dicatat, dan ditolak kalau kurang', async () => {
    const { kasir, produk, metode, stok } = await setupKasir('Kembalian');
    await (await metode('TUNAI'))(true);
    const nasi = await produk('Nasi', 10000, 5);
    const jual = (cash_received?: unknown) =>
      kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 11000, cash_received, items: [{ product_id: nasi, quantity: 1 }] });

    assert.equal((await jual(20000)).body.data.transaction.cash_received, '20000.00');
    assert.equal((await jual()).body.data.transaction.cash_received, null);
    const kurang = await jual(10000);
    assert.deepEqual([kurang.status, kurang.body.errors[0].message], [400, 'Uang diterima kurang Rp1.000']);
    for (const salah of ['20000', -1, 11000.5]) assert.equal((await jual(salah)).status, 400, String(salah));
    assert.equal(await stok(nasi), 3);
  });

  it('transaksi lunas dibatalkan sekali saja, stok kembali, dan tercatat siapa yang membatalkan', async () => {
    const { owner, pusat, cabang, role, karyawan, kasir, produk, metode, stok } = await setupKasir('Batal');
    await (await metode('TUNAI'))(true);
    const nasi = await produk('Nasi', 10000, 5);
    const { id, transaction_no } = (
      await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 22000, items: [{ product_id: nasi, quantity: 2 }] })
    ).body.data.transaction;
    assert.equal(await stok(nasi), 3);

    const riwayat = await role('Riwayat', ['Riwayat Transaksi']);
    const admin = (await karyawan(riwayat, pusat)).call;
    const adminLain = (await karyawan(riwayat, await cabang('B'))).call;
    const batal = (call: typeof owner, reason?: unknown) => call('POST', `/transactions/${id}/refund`, { reason });

    assert.equal((await batal(kasir, 'Salah input')).status, 403);
    assert.equal((await batal(adminLain, 'Salah input')).status, 404);
    for (const salah of [undefined, ' ', 'x'.repeat(201)]) assert.equal((await batal(admin, salah)).status, 400);
    assert.equal((await owner('GET', '/transactions')).body.total_sales, 22000);

    // ditekan dua kali bersamaan
    const hasil = await Promise.all([batal(admin, 'Salah input'), batal(admin, 'Salah input')]);
    assert.deepEqual(hasil.map((res) => res.status).sort(), [200, 409]);
    const { data } = hasil.find((res) => res.status === 200)!.body;
    assert.deepEqual([data.status, data.status_note, data.refunder.full_name], ['refunded', 'Salah input', 'Karyawan']);
    assert.ok(data.refunded_at);
    assert.equal(await stok(nasi), 5);

    const daftar = (await owner('GET', '/transactions')).body;
    assert.deepEqual([daftar.total_sales, daftar.count_paid, daftar.count_refunded], [0, 0, 1]);
    const kabar = (await owner('GET', '/notifications')).body.data.find((row: any) => row.type === 'TRANSACTION_REFUNDED');
    assert.equal(kabar.message, `Karyawan membatalkan ${transaction_no} senilai Rp22.000. Alasan: Salah input`);
  });

  it('tutup kasir mencocokkan uang di laci, termasuk transaksi yang dibatalkan', async () => {
    const { owner, pusat, cabang, role, karyawan, kasir, produk, metode } = await setupKasir('Shift');
    await (await metode('TUNAI'))(true);
    const nasi = await produk('Nasi', 10000, 50);
    const buka = (call: typeof owner, opening_cash: unknown) => call('POST', '/cashier-shifts', { company_id: pusat, opening_cash });
    const jual = async (shift_id: unknown, quantity: number, status = 201) => {
      const res = await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 11000 * quantity, shift_id, items: [{ product_id: nasi, quantity }] });
      assert.equal(res.status, status, JSON.stringify(res.body));
      return res.body.data?.transaction?.id as string;
    };

    assert.equal((await kasir('GET', '/cashier-shifts/current')).body.data, null);
    for (const salah of [undefined, -1, '5000', 1.5]) assert.equal((await buka(kasir, salah)).status, 400, String(salah));
    // ditekan dua kali bersamaan
    const pembukaan = await Promise.all([buka(kasir, 100000), buka(kasir, 100000)]);
    assert.deepEqual(pembukaan.map((res) => res.status).sort(), [201, 409]);
    const shift = pembukaan.find((res) => res.status === 201)!.body.data;
    const current = (await kasir('GET', `/cashier-shifts/current?company_id=${pusat}`)).body.data;
    assert.deepEqual([current.id, 'expected_cash' in current], [shift.id, false]);

    // penjualan di luar layar Kasir tidak masuk hitungan laci
    await jual(undefined, 5);
    await jual(shift.id, 3);
    const salahInput = await jual(shift.id, 2);
    assert.equal((await owner('POST', `/transactions/${salahInput}/refund`, { reason: 'Salah input' })).status, 200);

    // shift orang lain tidak bisa dipakai atau ditutup sesama kasir
    const lain = (await karyawan(await role('Kasir', ['Kasir']), pusat)).call;
    const shiftLain = (await buka(lain, 0)).body.data.id;
    await jual(shiftLain, 1, 404);
    assert.equal((await kasir('POST', `/cashier-shifts/${shiftLain}/close`, { closing_cash: 0 })).status, 404);
    assert.equal((await kasir('GET', '/cashier-shifts')).status, 403);

    const tutup = await kasir('POST', `/cashier-shifts/${shift.id}/close`, { closing_cash: 130000, note: 'Beli es' });
    assert.equal(tutup.status, 200, JSON.stringify(tutup.body));
    const { cash_sales, cash_refunds, non_cash_sales, transaction_count, expected_cash, difference } = tutup.body.data;
    assert.deepEqual([cash_sales, cash_refunds, non_cash_sales, transaction_count, expected_cash, difference], [55000, 22000, 0, 1, 133000, -3000]);
    assert.equal((await kasir('POST', `/cashier-shifts/${shift.id}/close`, { closing_cash: 0 })).status, 409);
    await jual(shift.id, 1, 409);
    assert.equal((await kasir('GET', '/cashier-shifts/current')).body.data, null);

    // kasir berikutnya mengembalikan uang transaksi shift yang sudah ditutup; laporan lama tidak berubah
    const lama = (await owner('GET', '/transactions')).body.data.find((row: any) => row.shift_id === shift.id && row.status === 'paid').id;
    assert.equal((await owner('POST', `/transactions/${lama}/refund`, { reason: 'Komplain' })).status, 200);
    // Owner menutup shift yang lupa ditutup
    const ditutupOwner = (await owner('POST', `/cashier-shifts/${shiftLain}/close`, { closing_cash: 0 })).body.data;
    assert.deepEqual([ditutupOwner.expected_cash, ditutupOwner.difference], [-33000, 33000]);

    const daftar = (await owner('GET', `/cashier-shifts?company_id=${pusat}`)).body;
    assert.deepEqual(daftar.data.map((row: any) => [row.id, row.difference]), [[shiftLain, 33000], [shift.id, -3000]]);
    const admin = (await karyawan(await role('Riwayat', ['Riwayat Transaksi']), await cabang('B'))).call;
    assert.equal((await admin('GET', '/cashier-shifts')).body.meta.total, 0);

    // dibuka dari notifikasi
    const detail = (await owner('GET', `/cashier-shifts/${shift.id}`)).body.data;
    assert.deepEqual([detail.id, detail.expected_cash, detail.difference], [shift.id, 133000, -3000]);
    assert.deepEqual([(await admin('GET', `/cashier-shifts/${shift.id}`)).status, (await kasir('GET', `/cashier-shifts/${shift.id}`)).status], [404, 403]);
    const asing = await setupKasir('ShiftAsing');
    assert.equal((await asing.owner('GET', `/cashier-shifts/${shift.id}`)).status, 404);

    const kabar = (await owner('GET', '/notifications')).body.data.filter((row: any) => row.type === 'SHIFT_DIFFERENCE').map((row: any) => row.message);
    assert.ok(kabar.includes('Kasir Karyawan ditutup dengan uang kurang Rp3.000. Catatan: Beli es'), JSON.stringify(kabar));
  });

  it('dua Kasir yang berebut stok terakhir: hanya satu yang berhasil', async () => {
    const { kasir, produk, metode, stok } = await setupKasir('Rebutan');
    await (await metode('TUNAI'))(true);
    const nasi = await produk('Nasi', 10000, 1);
    const beli = () => kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 11000, items: [{ product_id: nasi, quantity: 1 }] });
    const hasil = await Promise.all([beli(), beli(), beli()]);
    assert.deepEqual(hasil.map((res) => res.status).sort(), [201, 409, 409]);
    assert.equal(await stok(nasi), 0);
  });

  it('analitik produk membandingkan 30 hari terakhir dengan 30 hari sebelumnya', async () => {
    const { owner, cabang, role, karyawan, kasir, produk, metode } = await setupKasir('Analitik');
    await (await metode('TUNAI'))(true);
    const [nasi, teh, roti] = [await produk('Nasi', 10000, 99), await produk('Teh', 5000, 99), await produk('Roti', 5000, 9)];
    const db = openDatabase();
    const jual = async (product_id: string, quantity: number, total: number, daysAgo: number, status = 'paid') => {
      const res = await kasir('POST', '/transactions', { payment_method: 'TUNAI', total, items: [{ product_id, quantity }] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      await db.query(
        `UPDATE transactions SET status = :status, created_at = now() - :daysAgo * INTERVAL '1 day', paid_at = now() - :daysAgo * INTERVAL '1 day' WHERE id = :id`,
        { replacements: { status, daysAgo, id: res.body.data.transaction.id } },
      );
    };
    await jual(nasi, 3, 33000, 0);
    await jual(nasi, 3, 33000, 29);
    await jual(nasi, 4, 44000, 30);
    await jual(nasi, 5, 55000, 60); // sebelum kedua periode
    await jual(nasi, 7, 77000, 1, 'cancelled');
    await jual(teh, 8, 44000, 2);
    await db.close();

    const analitik = async (id: string, call = owner) => call('GET', `/products/${id}/sales-analytics`);
    const { status, body } = await analitik(nasi);
    assert.equal(status, 200, JSON.stringify(body));
    const { average_per_weekday, ...angka } = body.data;
    assert.deepEqual(angka, {
      days: 30, sold: 6, sold_growth_percent: 50, revenue: 60000, revenue_growth_percent: 50, category: 'Makanan', category_rank: 2,
    });
    assert.equal(average_per_weekday.length, 7);
    const hariIni = (new Date(`${wibDate(new Date())}T00:00:00Z`).getUTCDay() + 6) % 7;
    assert.ok(average_per_weekday[hariIni] > 0);
    assert.equal(average_per_weekday.filter((rata: number) => rata > 0).length, 2, 'hari ini dan 29 hari lalu');

    assert.deepEqual([(await analitik(teh)).body.data.category_rank, (await analitik(teh)).body.data.sold_growth_percent], [1, null]);
    const kosong = (await analitik(roti)).body.data;
    assert.deepEqual([kosong.sold, kosong.revenue, kosong.category_rank], [0, 0, null]);

    // angka penjualan butuh menu Produk dan akses ke cabangnya
    assert.equal((await analitik(nasi, kasir)).status, 403);
    const cabangLain = await karyawan(await role('Produk', ['Produk']), await cabang('B'));
    assert.equal((await analitik(nasi, cabangLain.call)).status, 404);
  });

  it('ringkasan cabang menghitung penjualan, pengeluaran, stok menipis, dan aktivitas cabangnya', async () => {
    const { owner, pusat, cabang, role, karyawan, belanja, kasir, produk, metode } = await setupKasir('Ringkasan');
    await (await metode('TUNAI'))(true);
    const cabangLain = await cabang('B');
    const [nasi, teh] = [await produk('Nasi', 10000, 99), await produk('Teh', 5000, 3)];
    const db = openDatabase();
    const jual = async (paid_at: string, status = 'paid') => {
      const res = await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 11000, items: [{ product_id: nasi, quantity: 1 }] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const { id } = res.body.data.transaction;
      // dibuat sesaat sebelum lunas, seperti QRIS yang dibayar lewat tengah malam
      await db.query(
        `UPDATE transactions SET status = :status, paid_at = :paid_at, created_at = CAST(:paid_at AS timestamptz) - INTERVAL '5 minutes' WHERE id = :id`,
        { replacements: { status, paid_at, id } },
      );
    };
    const today = wibDate(new Date());
    const kemarin = wibDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
    await jual(`${today}T00:00:00+07:00`);
    await jual(`${today}T23:59:59+07:00`);
    await jual(`${today}T12:00:00+07:00`, 'cancelled');
    await jual(`${kemarin}T23:59:59+07:00`);
    await db.close();
    const beli = async (company_id: string, purchase_date: string, status: string) => {
      const res = await owner('POST', '/purchases', { ...belanja(company_id), purchase_date, status });
      assert.equal(res.status, 201, JSON.stringify(res.body));
    };
    await beli(pusat, today, 'Selesai');
    await beli(pusat, today, 'Draft');
    await beli(pusat, kemarin, 'Selesai');
    await beli(cabangLain, today, 'Selesai');

    const { status, body } = await owner('GET', `/cabangs/${pusat}/summary`);
    assert.equal(status, 200, JSON.stringify(body));
    const { today: hariIni, month, low_stock, activities } = body.data;
    assert.deepEqual(hariIni, { company_id: pusat, sales_total: 22000, transaction_count: 2, expense_total: 1000, expense_count: 1 });
    // di tanggal 1, kemarin sudah termasuk bulan lalu
    const kali = kemarin.slice(0, 7) === today.slice(0, 7) ? 1 : 0;
    assert.deepEqual([month.sales_total, month.expense_total], [22000 + 11000 * kali, 1000 + 1000 * kali]);
    assert.deepEqual([low_stock.count, low_stock.items], [1, [{ id: teh, name: 'Teh', category: 'Makanan', stock: 3, unit: 'porsi' }]]);
    assert.deepEqual(activities.map((aktivitas: any) => aktivitas.type).sort(), ['expense', 'expense', 'sale', 'sale', 'sale']);
    assert.ok(activities.every((aktivitas: any) => aktivitas.user_name && aktivitas.amount > 0));
    const waktu = activities.map((aktivitas: any) => aktivitas.created_at);
    assert.deepEqual(waktu, [...waktu].sort().reverse());

    const semua = (await owner('GET', '/cabangs/today-totals')).body.data;
    assert.deepEqual(semua.find((row: any) => row.company_id === pusat), hariIni);
    assert.deepEqual(semua.find((row: any) => row.company_id === cabangLain), {
      company_id: cabangLain, sales_total: 0, transaction_count: 0, expense_total: 1000, expense_count: 1,
    });

    // butuh menu Cabang, dan hanya cabang yang boleh dibuka
    assert.equal((await kasir('GET', `/cabangs/${pusat}/summary`)).status, 403);
    assert.equal((await kasir('GET', '/cabangs/today-totals')).status, 403);
    const pengelola = (await karyawan(await role('Pengelola', ['Cabang']), cabangLain)).call;
    assert.equal((await pengelola('GET', `/cabangs/${pusat}/summary`)).status, 404);
    assert.deepEqual((await pengelola('GET', '/cabangs/today-totals')).body.data.map((row: any) => row.company_id), [cabangLain]);
  });

  it('Dashboard menghitung penjualan, laba, produk, dan aktivitas dari data asli', async () => {
    const { owner, pusat, cabang, role, karyawan, belanja, kasir, produk, metode } = await setupKasir('Dashboard');
    await (await metode('TUNAI'))(true);
    const cabangLain = await cabang('B');
    // harga modal setiap produk 4.000
    const [nasi, teh, roti] = [await produk('Nasi 100%', 10000, 99), await produk('Teh', 5000, 99), await produk('Roti', 5000, 40)];
    const db = openDatabase();
    const today = wibDate(new Date());
    const hari = (daysAgo: number) => wibDate(new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000));
    const jual = async (items: [string, number][], total: number, paid_at: string, status = 'paid') => {
      const res = await kasir('POST', '/transactions', { payment_method: 'TUNAI', total, items: items.map(([product_id, quantity]) => ({ product_id, quantity })) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      await db.query('UPDATE transactions SET status = :status, paid_at = :paid_at, created_at = :paid_at WHERE id = :id', {
        replacements: { status, paid_at, id: res.body.data.transaction.id },
      });
    };
    for (let i = 0; i < 3; i += 1) await jual([[nasi, 2], [teh, 1]], 27500, `${hari(1)}T12:15:00+07:00`);
    await jual([[teh, 1]], 5500, `${hari(1)}T08:00:00+07:00`);
    await jual([[teh, 1]], 5500, `${hari(1)}T23:30:00+07:00`);
    await jual([[nasi, 9]], 99000, `${hari(2)}T12:00:00+07:00`, 'cancelled');
    // 7 hari sebelumnya
    await jual([[roti, 6]], 33000, `${hari(9)}T10:00:00+07:00`);
    await jual([[teh, 2]], 11000, `${hari(9)}T10:00:00+07:00`);
    await db.close();
    await owner('PUT', `/products/${roti}`, { stock: 4 });
    assert.equal((await owner('POST', '/purchases', { ...belanja(pusat), supplier_name: 'Pasar', status: 'Selesai' })).status, 201);

    const dashboard = async (query: string, call = owner) => call('GET', `/dashboard?${query}`);
    const { status, body } = await dashboard(`company_id=${pusat}`);
    assert.equal(status, 200, JSON.stringify(body));
    const { period, totals, series, hours, top_products, growing_product, dropping_product, product_pair, low_stock, activities } = body.data;
    assert.deepEqual(period, { from: hari(6), to: today, unit: 'day' });
    // laba: 6 x 6.000 + 5 x 1.000
    assert.deepEqual(totals, {
      sales: { value: 93500, growth_percent: 112.5 },
      profit: { value: 41000, growth_percent: 412.5 },
      transactions: { value: 5, growth_percent: 150 },
      average_transaction: { value: 18700, growth_percent: -15 },
    });
    assert.equal(series.length, 7);
    assert.deepEqual(series.at(-2), { date: hari(1), revenue: 93500, count: 5 });
    assert.deepEqual([hours[0].hour, hours.at(-1).hour, hours.find((jam: any) => jam.hour === 12).count], [8, 23, 3]);
    assert.deepEqual(top_products.map((item: any) => [item.rank, item.id, item.sold, item.revenue, item.growth_percent]), [
      [1, nasi, 6, 60000, null], [2, teh, 5, 25000, 150],
    ]);
    assert.equal(growing_product, null, 'pembanding di bawah 5 terjual belum disebut tren');
    assert.deepEqual([dropping_product.id, dropping_product.sold, dropping_product.growth_percent], [roti, 0, -100]);
    assert.deepEqual(product_pair, { product: 'Nasi 100%', other_product: 'Teh', together: 3, product_transactions: 3, normal_price: 15000 });
    assert.deepEqual([low_stock.count, low_stock.items[0].id], [1, roti]);
    assert.equal(activities.length, 5);

    for (const [query, unit, points] of [['period=today', 'hour', 0], ['period=30d', 'day', 30], ['period=3m', 'week', 13], ['period=6m', 'month', 6]] as const) {
      const { data } = (await dashboard(query)).body;
      assert.deepEqual([data.period.unit, data.series.length], [unit, points], query);
    }
    assert.equal((await dashboard('period=year')).status, 200);
    const kemarin = (await dashboard(`period=custom&start_date=${hari(1)}&end_date=${hari(1)}`)).body.data;
    assert.deepEqual([kemarin.totals.sales, kemarin.period.unit], [{ value: 93500, growth_percent: null }, 'hour']);
    for (const query of ['period=besok', 'period=custom', `period=custom&start_date=${today}&end_date=2099-01-01`, 'period=custom&start_date=2026-02-31&end_date=2026-03-01', 'company_id=x']) {
      assert.equal((await dashboard(query)).status, 400, query);
    }

    // daftar lengkapnya: peringkat tetap sama saat dicari atau diurutkan
    const daftar = async (query: string) => {
      const res = await owner('GET', `/dashboard/products?company_id=${pusat}&${query}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return [res.body.meta.total, res.body.data.map((item: any) => item.rank), res.body.categories];
    };
    assert.deepEqual(await daftar('limit=1&page=2'), [2, [2], ['Makanan']]);
    assert.deepEqual(await daftar('search=TEH'), [1, [2], ['Makanan']]);
    assert.deepEqual(await daftar(`search=${encodeURIComponent('0%')}`), [1, [1], ['Makanan']]);
    assert.deepEqual(await daftar('sort=growth&order=desc'), [2, [2, 1], ['Makanan']]);
    assert.deepEqual(await daftar('category=Minuman'), [0, [], ['Makanan']]);
    assert.equal((await owner('GET', '/dashboard/products?sort=id')).status, 400);
    const detail = (await owner('GET', `/dashboard/products/${roti}?period=30d`)).body.data;
    assert.deepEqual([detail.sold, detail.series.length, detail.hours], [6, 30, [{ hour: 10, revenue: 30000, count: 6 }]]);

    const aktivitas = async (query: string) => (await owner('GET', `/dashboard/activities?${query}`)).body;
    const semua = await aktivitas('limit=2&page=2');
    assert.deepEqual([semua.meta.total, semua.data.length], [8, 2]);
    const pengeluaran = await aktivitas('type=expense');
    assert.deepEqual([pengeluaran.meta.total, pengeluaran.data[0].detail, pengeluaran.data[0].amount], [1, 'Pasar', 1000]);
    const penjualan = await aktivitas('type=sale&search=TRX');
    assert.equal(penjualan.meta.total, 7);
    assert.ok(penjualan.data.some((item: any) => item.detail === 'Nasi 100% × 2, Teh × 1'));

    // butuh menu Cabang, dan hanya cabang yang boleh dibuka
    for (const route of ['', '/insight', '/products', `/products/${nasi}`, '/activities']) {
      assert.equal((await kasir('GET', `/dashboard${route}`)).status, 403, route);
    }
    const pengelola = (await karyawan(await role('Pengelola', ['Cabang']), cabangLain)).call;
    assert.equal((await dashboard(`company_id=${pusat}`, pengelola)).status, 404);
    assert.equal((await dashboard('', pengelola)).body.data.totals.sales.value, 0);
    assert.equal((await pengelola('GET', `/dashboard/products/${nasi}`)).status, 404);
    const lain = await setup('DashboardLain');
    assert.equal((await dashboard(`company_id=${pusat}`, lain.owner)).status, 404);
  });

  it('insight Dashboard ditulis AI sekali dari angka yang tampil, dan kegagalannya bisa diulang', async () => {
    const { owner, pusat, kasir, produk, metode } = await setupKasir('Insight');
    const insight = async (query = '') => {
      for (let i = 0; i < 50; i += 1) {
        const { status, body } = await owner('GET', `/dashboard/insight?company_id=${pusat}${query}`);
        assert.equal(status, 200, JSON.stringify(body));
        if (body.data.status !== 'processing') return body.data;
        query = query.replace('&retry=true', '');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('insight tidak selesai');
    };
    const ditulis = () => chats.filter((chat) => /^Kamu menulis kartu/.test(chat.messages[0].content)).length;
    const sebelum = ditulis();
    assert.deepEqual(await insight(), { status: 'empty' });
    assert.equal(ditulis(), sebelum, 'tanpa penjualan AI tidak dipanggil');

    await (await metode('TUNAI'))(true);
    const nasi = await produk('Nasi', 10000, 50);
    assert.equal((await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 22000, items: [{ product_id: nasi, quantity: 2 }] })).status, 201);
    const jawabanBiasa = aiAnswer;
    try {
      aiFailure = { status: 429, message: 'Too many requests' };
      const limit = { status: 'failed', message: 'Batas pemakaian AI sedang habis. Silakan coba beberapa saat lagi.', code: 'ai_limit' };
      assert.deepEqual(await insight(), limit);
      assert.deepEqual(await insight(), limit);
      assert.equal(ditulis(), sebelum + 1, 'kegagalan tidak memanggil AI terus');
      aiFailure = null;

      aiAnswer = '```json\n{"headline":"Penjualan **mulai** jalan","summary":"Nasi terjual **2**.","recommendations":[{"topic":"aneh","title":"Jaga stok","body":"Sisa 48."},{"title":""}]}\n```';
      const hasil = await insight('&retry=true');
      assert.deepEqual([hasil.status, hasil.headline, hasil.summary, hasil.recommendations], [
        'done', 'Penjualan mulai jalan', 'Nasi terjual **2**.', [{ topic: 'penjualan', title: 'Jaga stok', body: 'Sisa 48.' }],
      ]);
      assert.deepEqual(hasil.opportunities, [], 'belum ada peluang yang bisa dibahas');
      await insight('&retry=true');
      assert.equal(ditulis(), sebelum + 2, 'yang sudah jadi dipakai lagi');
      const kiriman = chats.filter((chat) => /^Kamu menulis kartu/.test(chat.messages[0].content)).pop();
      assert.deepEqual([kiriman.tool_choice, kiriman.source], ['none', 'account-first']);
      assert.match(kiriman.messages[1].content, /"penjualan_rupiah":\{"value":22000,"growth_percent":null\}/);

      // Peluang Bisnis: saran AI hanya untuk peluang yang ada di data, dan yang tidak lengkap dilewati
      const teh = await produk('Teh', 5000, 50);
      for (let i = 0; i < 3; i += 1) {
        const items = [{ product_id: nasi, quantity: 1 }, { product_id: teh, quantity: 1 }];
        assert.equal((await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 16500, items })).status, 201);
      }
      const saran = { suggestion: 'Jual sebagai paket sarapan', reason: 'Sering dibeli bersama.', steps: ['Hitung modalnya', '', 'Buat promonya'] };
      aiAnswer = JSON.stringify({
        headline: 'Nasi dan Teh laku', summary: 'Sering dibeli bersama.', recommendations: [{ topic: 'bundling', title: 'Buat paket', body: 'Nasi dan Teh.' }],
        opportunities: { bundling: saran, quiet_hours: saran, growing_product: { suggestion: 'Tambah stok' } },
      });
      assert.deepEqual((await insight('&period=30d')).opportunities, [
        { id: 'bundling', subject: 'Nasi|Teh', suggestion: saran.suggestion, reason: saran.reason, steps: ['Hitung modalnya', 'Buat promonya'] },
      ]);
    } finally {
      aiFailure = null;
      aiAnswer = jawabanBiasa;
    }
  });

  it('riwayat bisa dicari dan disaring, dan mengikuti cabang serta usahanya', async () => {
    const { owner, pusat, cabang, role, karyawan, kasir, produk, metode } = await setupKasir('Riwayat');
    await (await metode('TUNAI'))(true);
    const [nasi, teh] = [await produk('Nasi 100%', 10000, 9), await produk('Teh', 10000, 9)];
    for (const product_id of [nasi, teh]) {
      const res = await kasir('POST', '/transactions', { payment_method: 'TUNAI', total: 11000, items: [{ product_id, quantity: 1 }] });
      assert.equal(res.status, 201);
    }
    const jumlah = async (query: string, call = owner) => {
      const { status, body } = await call('GET', `/transactions?${query}`);
      assert.equal(status, 200, JSON.stringify(body));
      return [body.meta.total, body.data.length, body.total_sales, body.count_paid];
    };
    assert.deepEqual(await jumlah('limit=1'), [2, 1, 22000, 2]);
    assert.deepEqual(await jumlah(`search=${encodeURIComponent('100%')}`), [1, 1, 11000, 1]);
    assert.deepEqual(await jumlah(`search=${encodeURIComponent("' OR 1=1 --")}`), [0, 0, 0, 0]);
    assert.deepEqual(await jumlah('search=karyawan'), [2, 2, 22000, 2]);
    assert.deepEqual(await jumlah('payment_method=tunai&source=LUMA'), [2, 2, 22000, 2]);
    assert.deepEqual(await jumlah('payment_method=QRIS'), [0, 0, 0, 0]);
    assert.deepEqual(await jumlah('start_date=2020-01-01&end_date=2020-01-31'), [0, 0, 0, 0]);
    // ringkasan mengabaikan filter status
    const batal = encodeURIComponent(JSON.stringify([{ key: 'status', operator: 'equal', value: 'cancelled' }]));
    assert.deepEqual(await jumlah(`filter=${batal}`), [0, 0, 22000, 2]);

    const kasirB = (await karyawan(await role('KasirB', ['Kasir']), await cabang('B'))).call;
    assert.deepEqual(await jumlah('', kasirB), [0, 0, 0, 0]);
    const { id } = (await owner('GET', `/transactions?filter=${encodeURIComponent(JSON.stringify([{ key: 'company_id', operator: 'equal', value: pusat }]))}`)).body.data[0];
    assert.equal((await kasirB('GET', `/transactions/${id}`)).status, 404);
    const lain = await setup('RiwayatLain');
    assert.equal((await lain.owner('GET', `/transactions/${id}`)).status, 404);
    assert.equal((await lain.owner('POST', '/flex-params', { type_param: 'TRANSACTION_SOURCE', value_param: 'x' })).status, 403);
  });

  it('QRIS tersimpan sejak QR dibuat, dan lunas dengan bukti dari Midtrans', async () => {
    const { owner, kasir, produk, metode, stok } = await setupKasir('Qris');
    const aktif = await metode('QRIS');
    const nasi = await produk('Nasi', 10000, 5);
    const buat = (quantity = 1) =>
      kasir('POST', '/transactions', { payment_method: 'QRIS', total: 11000 * quantity, items: [{ product_id: nasi, quantity }] });
    assert.equal((await aktif(true)).status, 400, 'QRIS butuh Midtrans');

    const kunci = { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' };
    assert.equal((await owner('POST', '/payment-gateway', { ...kunci, server_key: 'salah' })).status, 400);
    assert.equal((await owner('POST', '/payment-gateway', kunci)).status, 201);
    assert.match((await buat()).body.message, /nonaktif/);
    assert.equal((await aktif(true)).status, 200);

    const satu = await buat();
    assert.equal(satu.status, 201, JSON.stringify(satu.body));
    const { transaction, qris } = satu.body.data;
    assert.deepEqual([transaction.status, transaction.paid_at, qris.qr_url, qris.expires_at],
      ['pending', null, `http://qr.test/${transaction.transaction_no}`, '2030-01-01T03:15:00.000Z']);
    assert.ok(!JSON.stringify(satu.body).includes('SERVER-KEY'));

    const cek = async (id: string, action = 'check') => (await kasir('POST', `/transactions/${id}/${action}-payment`)).body.data;
    assert.equal((await cek(transaction.id)).status, 'pending');
    assert.equal(await stok(nasi), 5, 'stok belum berkurang sebelum lunas');

    qrisOrders.set(transaction.transaction_no, 'settlement');
    // dicek bersamaan pun stoknya hanya berkurang sekali; sudah dibayar tidak bisa dibatalkan
    const hasil = await Promise.all([cek(transaction.id), cek(transaction.id), cek(transaction.id, 'cancel')]);
    assert.deepEqual(hasil.map((row) => row.status), ['paid', 'paid', 'paid']);
    assert.equal(await stok(nasi), 4);
    assert.equal(hasil[0].paid_at, '2026-12-24T03:15:00.000Z');
    assert.deepEqual(hasil[0].payment_proof, {
      provider: 'MIDTRANS', transaction_id: `mid-${transaction.transaction_no}`, reference_id: 'REF-1', transaction_status: 'settlement',
      gross_amount: '11000.00', issuer: 'gopay', acquirer: 'gopay', settlement_time: '2026-12-24 10:15:00',
    });

    const dua = (await buat()).body.data.transaction;
    const dibatalkan = await cek(dua.id, 'cancel');
    assert.deepEqual([dibatalkan.status, dibatalkan.status_note], ['cancelled', 'Dibatalkan di Kasir']);
    assert.equal(await stok(nasi), 4);

    // stoknya terjual habis selama menunggu: uangnya sudah masuk, jadi tetap lunas dengan catatan
    const tiga = (await buat(4)).body.data.transaction;
    await owner('PUT', `/products/${nasi}`, { stock: 1 });
    qrisOrders.set(tiga.transaction_no, 'settlement');
    const kurang = await cek(tiga.id);
    assert.deepEqual([kurang.status, kurang.status_note, await stok(nasi)], ['paid', 'Stok kurang saat dibayar: Nasi', 0]);

    // di atas batas QRIS ditolak sebelum sampai ke Midtrans, dan tidak meninggalkan transaksi
    const mahal = await produk('Emas', 20_000_000, 1);
    const ditolak = await kasir('POST', '/transactions', { payment_method: 'QRIS', total: 22_000_000, items: [{ product_id: mahal, quantity: 1 }] });
    assert.match(ditolak.body.message, /QRIS maksimal Rp10\.000\.000/);
    assert.equal((await owner('GET', '/transactions')).body.meta.total, 3);

    const lain = await setup('QrisLain');
    assert.equal((await lain.owner('POST', `/transactions/${transaction.id}/check-payment`)).status, 404);
  });

  it('Midtrans Sandbox dan Production berdampingan, dan pembayaran tes tidak dihitung', async () => {
    const { owner, pusat, kasir, produk, metode, stok } = await setupKasir('Sandbox');
    const aktif = await metode('QRIS');
    const nasi = await produk('Nasi', 10000, 5);
    const sandbox = { environment: 'sandbox', merchant_id: 'M-TES', client_key: 'C-TES', server_key: 'SERVER-KEY-SANDBOX' };
    const production = { environment: 'production', merchant_id: 'M-ASLI', client_key: 'C-ASLI', server_key: 'SERVER-KEY-TES' };
    const buat = async () => {
      const res = await kasir('POST', '/transactions', { payment_method: 'QRIS', total: 11000, items: [{ product_id: nasi, quantity: 1 }] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.transaction;
    };
    const cek = async (id: string) => (await kasir('POST', `/transactions/${id}/check-payment`)).body.data;
    const dipakai = async () => (await kasir('GET', '/payment-methods')).body.data[0].payment_gateway.environment;

    // key dari mode lain ditolak, dan pesannya menyebut mode yang diminta
    const tertukar = await owner('POST', '/payment-gateway', { ...sandbox, server_key: production.server_key });
    assert.deepEqual([tertukar.status, /Sandbox/.test(tertukar.body.errors[0].message)], [400, true]);
    assert.equal((await owner('POST', '/payment-gateway', { ...sandbox, environment: 'staging' })).status, 400);

    assert.equal((await owner('POST', '/payment-gateway', sandbox)).body.data.is_active, true);
    assert.equal((await owner('POST', '/payment-gateway', sandbox)).status, 409);
    await aktif(true);
    assert.equal(await dipakai(), 'sandbox');
    const tes = await buat();
    assert.equal(tes.is_test, true);

    // menghubungkan Production tidak langsung menggantikan yang sedang dipakai
    assert.equal((await owner('POST', '/payment-gateway', production)).body.data.is_active, false);
    assert.equal(await dipakai(), 'sandbox');
    assert.equal((await kasir('PUT', '/payment-gateway/active', { environment: 'production' })).status, 403);
    assert.equal((await owner('PUT', '/payment-gateway/active', {})).status, 400);
    assert.equal((await owner('PUT', '/payment-gateway/active', { environment: 'production' })).status, 200);
    assert.equal(await dipakai(), 'production');
    const status = (await owner('GET', '/payment-gateway')).body.data;
    assert.deepEqual([status.merchant_id, status.gateways.length], ['M-ASLI', 2]);
    assert.ok(!JSON.stringify(status).includes('SERVER-KEY'));

    // QR tes yang masih menunggu tetap dicek ke Sandbox; lunasnya tidak menyentuh stok dan penjualan
    qrisOrders.set(tes.transaction_no, 'settlement');
    assert.deepEqual([(await cek(tes.id)).status, await stok(nasi)], ['paid', 5]);
    const asli = await buat();
    qrisOrders.set(asli.transaction_no, 'settlement');
    assert.deepEqual([asli.is_test, (await cek(asli.id)).status, await stok(nasi)], [false, 'paid', 4]);

    const riwayat = (await owner('GET', '/transactions')).body;
    assert.deepEqual([riwayat.meta.total, riwayat.count_paid, riwayat.total_sales], [2, 1, 11000]);
    const cabang = (await owner('GET', `/cabangs/${pusat}/summary`)).body.data;
    assert.ok(!JSON.stringify(cabang).includes(tes.transaction_no));
    assert.deepEqual((await owner('GET', '/notifications')).body.data.filter((row: any) => row.reference_id === tes.id), []);

    // mode yang disebut saja yang diperbarui
    assert.equal((await owner('PUT', '/payment-gateway', { environment: 'sandbox', merchant_id: 'M-BARU' })).body.data.merchant_id, 'M-BARU');
    assert.equal((await owner('GET', '/payment-gateway')).body.data.merchant_id, 'M-ASLI');
    assert.equal((await owner('DELETE', '/payment-gateway?environment=sandbox')).status, 200);
    assert.equal((await owner('DELETE', '/payment-gateway?environment=sandbox')).status, 404);
    assert.equal((await owner('GET', '/payment-gateway')).body.data.gateways.length, 1);
  });

  it('callback Midtrans menyelesaikan QRIS, dan callback palsu tidak', async () => {
    const { owner, kasir, produk, metode, stok } = await setupKasir('Callback');
    const aktif = await metode('QRIS');
    await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' });
    await aktif(true);
    const nasi = await produk('Nasi', 10000, 5);
    const buat = async () =>
      (await kasir('POST', '/transactions', { payment_method: 'QRIS', total: 11000, items: [{ product_id: nasi, quantity: 1 }] })).body.data.transaction;
    const callback = async (transaction_no: string) => {
      const url = qrisCallbacks.get(transaction_no) ?? '';
      assert.ok(url.startsWith('https://api.luma.test/api/transactions/'), url);
      return (await post(new globalThis.URL(url).pathname, { order_id: transaction_no, transaction_status: 'settlement' })).status;
    };
    const status = async ({ id }: { id: string }) => (await owner('GET', `/transactions/${id}`)).body.data.status;

    const satu = await buat();
    assert.equal(await callback(satu.transaction_no), 200);
    assert.deepEqual([await status(satu), await stok(nasi)], ['pending', 5], 'mengaku lunas padahal belum dibayar');

    qrisOrders.set(satu.transaction_no, 'settlement');
    // Midtrans bisa mengirim callback yang sama lebih dari sekali
    assert.deepEqual(await Promise.all([callback(satu.transaction_no), callback(satu.transaction_no)]), [200, 200]);
    assert.equal(await callback(satu.transaction_no), 200);
    assert.deepEqual([await status(satu), await stok(nasi)], ['paid', 4]);

    const dua = await buat();
    qrisOrders.set(dua.transaction_no, 'expire');
    await callback(dua.transaction_no);
    // dibatalkan Kasir: catatannya tetap benar walaupun callback Midtrans tiba lebih dulu
    const tiga = await buat();
    callbackOnExpire = () => callback(tiga.transaction_no);
    const batal = (await kasir('POST', `/transactions/${tiga.id}/cancel-payment`)).body.data;
    callbackOnExpire = null;
    assert.deepEqual([batal.status, batal.status_note], ['cancelled', 'Dibatalkan di Kasir']);
    assert.deepEqual([await status(dua), await stok(nasi)], ['cancelled', 4]);

    assert.equal((await post('/api/transactions/bukan-uuid/midtrans-callback', {})).status, 400);
    assert.equal((await post('/api/transactions/00000000-0000-4000-8000-000000000000/midtrans-callback', {})).status, 200);
  });

  it('VA: nomor tiap bank diminta ke Midtrans, dan lunas lewat callback', async () => {
    const { owner, kasir, produk, metode, stok } = await setupKasir('Va');
    const aktif = await metode('Virtual Account');
    await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' });
    const [nasi, teh] = [await produk('Nasi', 10000, 9), await produk('Teh', 5000, 9)];
    const buat = (bank?: string, product_id = nasi, total = 11000) =>
      kasir('POST', '/transactions', { payment_method: 'VA', bank, total, items: [{ product_id, quantity: 1 }] });
    assert.match((await buat('bca')).body.message, /nonaktif/);
    assert.equal((await aktif(true)).status, 200);

    assert.equal((await buat()).status, 400);
    assert.equal((await buat('toString')).status, 400);
    assert.match((await buat('bca', teh, 5500)).body.message, /VA BCA minimal Rp10.000/);
    assert.match((await buat('cimb')).body.message, /VA CIMB Niaga belum aktif/);

    const nomor = { bca: ['81277003', null], bni: ['81277003', null], bri: ['81277003', null], permata: ['850003072869607', null], mandiri: ['778347787706', '70012'] };
    for (const [bank, [va_number, biller_code]] of Object.entries(nomor)) {
      const res = await buat(bank);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.deepEqual(res.body.data.va, { bank, va_number, biller_code, expires_at: '2030-01-01T04:00:00.000Z' });
      const { status, payment_proof } = res.body.data.transaction;
      assert.deepEqual([status, payment_proof.bank, payment_proof.va_number], ['pending', bank, va_number]);
    }
    assert.equal(await stok(nasi), 9);

    const { transaction } = (await buat('mandiri')).body.data;
    qrisOrders.set(transaction.transaction_no, 'settlement');
    const url = new globalThis.URL(qrisCallbacks.get(transaction.transaction_no) ?? '');
    assert.equal((await post(url.pathname, {})).status, 200);
    const lunas = (await owner('GET', `/transactions/${transaction.id}`)).body.data;
    assert.deepEqual([lunas.status, lunas.payment_proof.transaction_status, lunas.payment_proof.va_number, lunas.payment_proof.biller_code, await stok(nasi)],
      ['paid', 'settlement', '778347787706', '70012', 8]);

    const batal = (await buat('bni')).body.data.transaction;
    assert.equal((await kasir('POST', `/transactions/${batal.id}/cancel-payment`)).body.data.status, 'cancelled');
    assert.equal((await owner('GET', '/transactions?payment_method=VA')).body.meta.total, 7);
    assert.equal((await owner('GET', '/transactions?payment_method=QRIS')).body.meta.total, 0);
  });

  it('E-Wallet: GoPay, ShopeePay, dan OVO ditagih lewat Midtrans, dan lunas lewat callback', async () => {
    const { owner, kasir, produk, stok } = await setupKasir('Ewallet');
    await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' });
    const nasi = await produk('Nasi', 10000, 9);
    const buat = (ewallet?: string, phone?: string) =>
      kasir('POST', '/transactions', { payment_method: 'E-WALLET', ewallet, phone, total: 11000, items: [{ product_id: nasi, quantity: 1 }] });
    assert.match((await buat('gopay')).body.message, /nonaktif/);
    // metodenya sudah ada di master tanpa dibuat usaha
    const params = (await owner('GET', '/flex-params/type/PAYMENT_METHODS')).body.data as { id: string; value_param: string; owner_id: string | null }[];
    const jenis = params.find((param) => param.value_param === 'E-Wallet' && param.owner_id === null);
    assert.ok(jenis);
    assert.equal((await owner('POST', '/payment-methods', { key_payment_param_id: jenis.id, active: true })).status, 201);

    assert.equal((await buat()).status, 400);
    assert.equal((await buat('dana')).status, 400);
    assert.equal((await buat('ovo')).status, 400);
    assert.match((await buat('ovo', '089999999999')).body.message, /tidak bisa membuat OVO/);

    const expected = {
      gopay: { pay_url: 'https://gopay.test/bayar', qr_url: 'https://gopay.test/qr', expires_at: '2030-01-01T03:15:00.000Z' },
      shopeepay: { pay_url: 'https://shopeepay.test/bayar', qr_url: null, expires_at: '2030-01-01T03:15:00.000Z' },
      ovo: { pay_url: null, qr_url: null, expires_at: '2030-01-01T03:01:05.000Z' },
    };
    for (const [provider, payment] of Object.entries(expected)) {
      const res = await buat(provider, '+62 812-3456-7890');
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.deepEqual(res.body.data.ewallet, { provider, ...payment });
      const { id, transaction_no, status, payment_proof } = res.body.data.transaction;
      assert.deepEqual([status, payment_proof.issuer], ['pending', provider]);

      qrisOrders.set(transaction_no, 'settlement');
      const url = new globalThis.URL(qrisCallbacks.get(transaction_no) ?? '');
      assert.equal((await post(url.pathname, {})).status, 200);
      const lunas = (await owner('GET', `/transactions/${id}`)).body.data;
      assert.deepEqual([lunas.status, lunas.payment_proof.issuer], ['paid', provider]);
    }
    assert.equal(await stok(nasi), 6);
    const batal = (await buat('gopay')).body.data.transaction;
    assert.equal((await kasir('POST', `/transactions/${batal.id}/cancel-payment`)).body.data.status, 'cancelled');
    assert.equal((await owner('GET', '/transactions?payment_method=E-WALLET')).body.meta.total, 4);
  });

  it('master bank VA dan e-wallet dari Midtrans punya logo, dan tidak bisa diubah usaha', async () => {
    const { owner } = await setup('BankVa');
    const master = {
      VA_BANK: ['BCA', 'BNI', 'BRI', 'BSI', 'CIMB', 'DANAMON', 'MANDIRI', 'PERMATA', 'SAQU', 'SEABANK'],
      EWALLET: ['DANA', 'GOPAY', 'OVO', 'SHOPEEPAY'],
    };
    for (const [type_param, codes] of Object.entries(master)) {
      const rows = (await owner('GET', `/flex-params/type/${type_param}`)).body.data as { id: string; value_param: string; photo_url: string }[];
      assert.deepEqual(rows.map((row) => row.value_param).sort(), codes);
      for (const { photo_url } of rows) {
        const res = await fetch(`${URL}${new globalThis.URL(photo_url).pathname}`);
        assert.deepEqual([res.status, res.headers.get('content-type')], [200, 'image/png'], photo_url);
      }
      assert.equal((await owner('POST', '/flex-params', { type_param, value_param: 'x' })).status, 403);
      assert.equal((await owner('DELETE', `/flex-params/${rows[0]!.id}`)).status, 403);
    }
  });

  it('QRIS yang dibayar setelah layar Kasir ditutup diselesaikan worker', async () => {
    const { owner, kasir, produk, metode, stok } = await setupKasir('Worker');
    const aktif = await metode('QRIS');
    await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' });
    await aktif(true);
    const nasi = await produk('Nasi', 10000, 5);
    const buat = async () =>
      (await kasir('POST', '/transactions', { payment_method: 'QRIS', total: 11000, items: [{ product_id: nasi, quantity: 1 }] })).body.data.transaction;
    const [dibayar, kedaluwarsa, hilang] = [await buat(), await buat(), await buat()];
    qrisOrders.set(dibayar.transaction_no, 'settlement');
    qrisOrders.set(kedaluwarsa.transaction_no, 'expire');
    qrisOrders.delete(hilang.transaction_no);

    // worker berjalan tiap menit di server; di sini servicenya dipanggil langsung setelah waktunya dimundurkan
    const { default: db } = await import('../src/databases');
    await db.query(`UPDATE transactions SET created_at = now() - interval '5 minutes' WHERE status = 'pending'`);
    process.env.MIDTRANS_SANDBOX_URL = aiEnv.MIDTRANS_SANDBOX_URL;
    process.env.MIDTRANS_PRODUCTION_URL = aiEnv.MIDTRANS_PRODUCTION_URL;
    process.env.ENCRYPTION_KEY = aiEnv.ENCRYPTION_KEY;
    const { syncPendingPaymentsService } = await import('../src/services/transactions/service');
    await syncPendingPaymentsService();
    await db.close();

    const status = async ({ id }: { id: string }) => (await owner('GET', `/transactions/${id}`)).body.data.status;
    assert.deepEqual([await status(dibayar), await status(kedaluwarsa), await status(hilang)], ['paid', 'cancelled', 'pending']);
    assert.equal(await stok(nasi), 4);
  });

  it('notifikasi: pembayaran dan stok, terlihat sesuai menu dan cabang, dibaca per orang', async () => {
    const { owner, pusat, cabang, role, karyawan, kasir, produk, metode } = await setupKasir('Notif');
    const [qris, tunai] = [await metode('QRIS'), await metode('TUNAI')];
    await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' });
    await qris(true);
    await tunai(true);
    const nasi = await produk('Nasi', 10000, 12);
    const jual = async (payment_method: string, quantity: number) => {
      const res = await kasir('POST', '/transactions', { payment_method, total: 11000 * quantity, items: [{ product_id: nasi, quantity }] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.transaction;
    };
    const lunas = async ({ id, transaction_no }: { id: string; transaction_no: string }) => {
      qrisOrders.set(transaction_no, 'settlement');
      await Promise.all([kasir('POST', `/transactions/${id}/check-payment`), kasir('POST', `/transactions/${id}/check-payment`)]);
    };
    const lihat = async (call = owner) => (await call('GET', '/notifications')).body;
    const jenis = async (call = owner) => (await lihat(call)).data.map((row: any) => row.type).sort();

    await jual('TUNAI', 1);
    assert.deepEqual(await jenis(), [], 'Tunai dan stok yang masih cukup tidak dikabarkan');
    await jual('TUNAI', 1);
    await jual('TUNAI', 1);
    assert.deepEqual(await jenis(), ['STOCK_LOW'], 'hanya saat baru melewati batas');

    const bayar = await jual('QRIS', 2);
    await lunas(bayar);
    const { data, count_unread } = await lihat();
    assert.deepEqual([data.length, count_unread], [2, 2]);
    const { id, created_at, ...pembayaran } = data.find((row: any) => row.type === 'PAYMENT_SUCCESS');
    assert.deepEqual(pembayaran, {
      type: 'PAYMENT_SUCCESS', title: 'Pembayaran berhasil', message: `Rp22.000 untuk ${bayar.transaction_no} sudah masuk.`,
      menu: 'Riwayat Transaksi', reference_id: bayar.id, company_id: pusat, company: pembayaran.company, is_read: false, details: null,
    });
    assert.equal(pembayaran.company.id, pusat);

    const kurang = await jual('QRIS', 5);
    await owner('PUT', `/products/${nasi}`, { stock: 1 });
    await lunas(kurang);
    assert.deepEqual(await jenis(), ['PAYMENT_STOCK_SHORT', 'PAYMENT_SUCCESS', 'STOCK_EMPTY', 'STOCK_LOW']);

    const gudang = await karyawan(await role('Gudang', ['Produk']), pusat);
    const cabangLain = await karyawan(await role('Gudang B', ['Produk', 'Riwayat Transaksi']), await cabang('B'));
    assert.deepEqual(await jenis(gudang.call), ['STOCK_EMPTY', 'STOCK_LOW']);
    assert.deepEqual([await jenis(kasir), await jenis(cabangLain.call)], [[], []]);
    assert.equal((await lihat((await setup('NotifLain')).owner)).meta.total, 0);

    // yang dibaca satu orang tetap baru untuk orang lain, dan yang tidak terlihat tidak bisa ditandai
    assert.equal((await gudang.call('POST', '/notifications/read', { ids: [id] })).status, 200);
    assert.equal((await lihat()).count_unread, 4);
    await owner('POST', '/notifications/read', { ids: [id] });
    await owner('POST', '/notifications/read', { ids: [id] });
    assert.deepEqual([(await lihat()).count_unread, (await lihat()).data.find((row: any) => row.id === id).is_read], [3, true]);
    await owner('POST', '/notifications/read');
    assert.deepEqual([(await lihat()).count_unread, (await lihat(gudang.call)).count_unread], [0, 2]);
    for (const ids of [[], ['bukan-uuid'], 'x']) assert.equal((await owner('POST', '/notifications/read', { ids })).status, 400);
  });

  it('menu pelanggan terbuka tanpa login: harga promo, stok habis, tanpa data rahasia', async () => {
    const { owner, pusat, cabang, produk } = await setupKasir('MenuPelanggan');
    const [nasi, teh, lama] = [await produk('Nasi Goreng', 20000, 5), await produk('Es Teh', 5000, 0), await produk('Menu Lama', 9000, 5)];
    assert.equal((await owner('PUT', `/products/${lama}`, { active: false })).status, 200);
    const promo = await owner('POST', '/promos', {
      name: 'Hemat', discount_type: 'percentage', discount_value: 20, start_date: wibDate(new Date()), end_date: '2099-01-01', status: 'Aktif',
      company_id: pusat, products: [{ id: nasi }],
    });
    assert.equal(promo.status, 201, JSON.stringify(promo.body));

    const buka = async (id: string) => {
      const res = await fetch(`${URL}/api/customer-menus/${id}`);
      return { status: res.status, body: (await res.json()) as any };
    };
    const { status, body } = await buka(pusat);
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual(Object.keys(body.data.branch).sort(), ['address', 'close_time', 'name', 'open_time', 'tax_rate']);
    assert.equal(body.data.branch.tax_rate, 10);
    const base = { category: 'Makanan', description: null, photo_url: null };
    assert.deepEqual(body.data.products, [
      { ...base, id: teh, name: 'Es Teh', normal_price: 5000, price: 5000, promo: null, is_available: false },
      { ...base, id: nasi, name: 'Nasi Goreng', normal_price: 20000, price: 16000, promo: { name: 'Hemat', discount_type: 'percentage', discount_value: 20, end_date: '2099-01-01', start_time: null, end_time: null }, is_available: true },
    ]);

    assert.deepEqual((await buka(await cabang('Kosong'))).body.data.products, []);
    for (const id of [crypto.randomUUID(), 'bukan-uuid']) assert.equal((await buka(id)).status, 404);
  });

  it('pesanan pelanggan dari menu QR: dibayar lewat Midtrans tanpa login, dan invoice-nya bisa dibuka dari link', async () => {
    const { owner, pusat, produk, metode, stok } = await setupKasir('PesanQR');
    const nasi = await produk('Nasi', 10000, 5);
    const publik = async (method: string, path: string, body?: object) => {
      const res = await fetch(`${URL}/api${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const metodeMenu = async () => (await publik('GET', `/customer-menus/${pusat}`)).body.data.payment_methods;
    const [tunai, qris, va, ewallet] = [await metode('TUNAI'), await metode('QRIS'), await metode('Virtual Account'), await metode('E-Wallet')];
    await tunai(true);
    assert.deepEqual(await metodeMenu(), [], 'tanpa Midtrans pelanggan hanya melihat menu');
    assert.equal((await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' })).status, 201);
    for (const aktif of [qris, va, ewallet]) assert.equal((await aktif(true)).status, 200);
    assert.deepEqual(await metodeMenu(), ['QRIS', 'E-WALLET', 'VA'], 'tunai lewat Kasir');

    let nomor = 0;
    const pesan = (isian: object) =>
      publik('POST', '/customer-orders', {
        company_id: pusat, customer_name: ' Budi  Santoso ', customer_phone: `+62 812-0000-${String(1000 + nomor++)}`,
        payment_method: 'QRIS', total: 22000, items: [{ product_id: nasi, quantity: 2 }], ...isian,
      });

    for (const [isian, status, pola] of [
      [{ customer_name: ' ' }, 400, /Nama wajib diisi/],
      [{ customer_phone: '123' }, 400, /Nomor WhatsApp wajib diisi/],
      [{ payment_method: 'TUNAI' }, 400, /langsung di kasir/],
      [{ total: 1 }, 409, /baru saja berubah/],
      [{ items: [{ product_id: nasi, quantity: 6 }], total: 66000 }, 409, /tersisa 5/],
      [{ company_id: crypto.randomUUID() }, 404, /tidak ditemukan/],
    ] as [object, number, RegExp][]) {
      const res = await pesan(isian);
      assert.equal(res.status, status, JSON.stringify(res.body));
      assert.match(JSON.stringify(res.body), pola);
    }
    assert.equal((await owner('GET', '/transactions')).body.meta.total, 0);

    nomor = 0;
    const dibuat = await pesan({});
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    const order = dibuat.body.data;
    assert.deepEqual([order.status, order.total, order.customer, order.payment.method, order.payment.qr_url, order.payment.expires_at],
      ['pending', 22000, { name: 'Budi Santoso', phone: '0812****1000' }, 'QRIS', `http://qr.test/${order.invoice_no}`, '2030-01-01T03:15:00.000Z']);

    // link-nya bisa dibuka lagi dengan cara membayar yang sama, tanpa data internal usaha
    const buka = async (id: string) => publik('GET', `/customer-orders/${id}`);
    const { body } = await buka(order.id);
    assert.deepEqual(body.data, order);
    for (const rahasia of ['SERVER-KEY', 'cost_price', 'owner_id', '081200001000']) assert.ok(!JSON.stringify(body).includes(rahasia), rahasia);

    qrisOrders.set(order.invoice_no, 'settlement');
    assert.equal((await publik('POST', `/transactions/${order.id}/midtrans-callback`, {})).status, 200);
    const lunas = (await buka(order.id)).body.data;
    assert.deepEqual([lunas.status, lunas.paid_at, lunas.payment.qr_url, await stok(nasi)], ['paid', '2026-12-24T03:15:00.000Z', null, 3]);

    const { data } = (await owner('GET', '/transactions?search=081200001000')).body;
    assert.deepEqual([data.length, data[0].customer_name, data[0].customer_phone, data[0].source.value_param], [1, 'Budi Santoso', '081200001000', 'QR MENU']);

    const lewatVa = (await pesan({ payment_method: 'VA', bank: 'mandiri' })).body.data.payment;
    assert.deepEqual([lewatVa.bank, lewatVa.va_number, lewatVa.biller_code], ['mandiri', '778347787706', '70012']);
    const lewatGopay = (await pesan({ payment_method: 'E-WALLET', ewallet: 'gopay' })).body.data.payment;
    assert.deepEqual([lewatGopay.pay_url, lewatGopay.qr_url], ['https://gopay.test/bayar', 'https://gopay.test/qr']);
    // OVO menagih nomor WhatsApp-nya kalau nomor OVO tidak diisi
    assert.equal((await pesan({ payment_method: 'E-WALLET', ewallet: 'ovo', customer_phone: '081234567890' })).status, 201);

    // transaksi Kasir tidak bisa dibuka lewat link pelanggan
    const kasirTx = await owner('POST', '/transactions', { payment_method: 'TUNAI', total: 11000, items: [{ product_id: nasi, quantity: 1 }] });
    assert.equal((await buka(kasirTx.body.data.transaction.id)).status, 404);
    assert.equal((await buka('bukan-uuid')).status, 404);

    const banjir = await Promise.all(Array.from({ length: 7 }, () => pesan({ customer_phone: '081299999999', total: 1 })));
    assert.equal(banjir.filter((res) => res.status === 429).length, 2);
  });

  it('Order Customer: antrean menurut jam lunas, yang belum dibayar tidak ikut, dan yang sudah dikirim pindah ke history', async () => {
    const { owner, pusat, cabang, role, karyawan, kasir, produk, metode } = await setupKasir('OrderCustomer');
    const nasi = await produk('Nasi', 10000, 50);
    const staf = (await karyawan(await role('Dapur', ['Order Customer']), pusat)).call;
    const cabangLain = (await karyawan(await role('Dapur B', ['Order Customer']), await cabang('B'))).call;
    assert.equal((await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' })).status, 201);
    await (await metode('QRIS'))(true);
    await (await metode('TUNAI'))(true);

    const pesan = async (customer_name: string, nomor: number) => {
      const res = await post('/api/customer-orders', {
        company_id: pusat, customer_name, customer_phone: `08140000000${nomor}`, payment_method: 'QRIS', total: 11000, items: [{ product_id: nasi, quantity: 1 }],
      });
      const { data } = (await res.json()) as any;
      assert.equal(res.status, 201, JSON.stringify(data));
      return data as { id: string; invoice_no: string };
    };
    const lunas = async ({ id, invoice_no }: { id: string; invoice_no: string }, jam: string) => {
      settlementTimes.set(invoice_no, `2026-12-24 ${jam}`);
      qrisOrders.set(invoice_no, 'settlement');
      assert.equal((await post(`/api/transactions/${id}/midtrans-callback`, {})).status, 200);
    };
    const daftar = async (order_state: string, isian = '', call = staf) => {
      const { status, body } = await call('GET', `/transactions/customer-orders?order_state=${order_state}${isian}`);
      assert.equal(status, 200, JSON.stringify(body));
      return body.data.map((row: any) => row.customer_name);
    };
    const kirim = (id: string, delivered: unknown = true, call = staf) => call('POST', `/transactions/${id}/delivery`, { delivered });

    // dipesan Ani, Budi, Citra, Dedi, Eka; lunasnya acak, Eka tidak membayar, dan kabar lunas Budi baru tiba terakhir
    const [ani, budi, citra, dedi, eka] = [await pesan('Ani', 1), await pesan('Budi', 2), await pesan('Citra', 3), await pesan('Dedi', 4), await pesan('Eka', 5)];
    await lunas(citra!, '10:01:00');
    await lunas(ani!, '10:09:00');
    await lunas(dedi!, '10:05:00');
    await lunas(budi!, '10:03:00');
    assert.equal((await owner('POST', '/transactions', { payment_method: 'TUNAI', total: 11000, items: [{ product_id: nasi, quantity: 1 }] })).status, 201);

    assert.deepEqual(await daftar('open'), ['Citra', 'Budi', 'Dedi', 'Ani']);
    assert.deepEqual([...(await daftar('open', '&limit=2&page=1')), ...(await daftar('open', '&limit=2&page=2'))], ['Citra', 'Budi', 'Dedi', 'Ani']);
    assert.deepEqual([await daftar('open', '&search=dedi'), await daftar('open', `&company_id=${pusat}`), await daftar('done')], [['Dedi'], ['Citra', 'Budi', 'Dedi', 'Ani'], []]);

    // history: yang terakhir selesai di atas; ditekan dua kali jamnya tidak berubah
    const pertama = (await kirim(budi!.id)).body.data.delivered_at;
    assert.ok(pertama);
    assert.equal((await kirim(budi!.id)).body.data.delivered_at, pertama);
    assert.equal((await kirim(citra!.id)).status, 200);
    assert.deepEqual([await daftar('open'), await daftar('done')], [['Dedi', 'Ani'], ['Citra', 'Budi']]);
    assert.equal((await owner('POST', `/transactions/${dedi!.id}/refund`, { reason: 'Bahannya habis' })).status, 200);
    assert.deepEqual([await daftar('open'), await daftar('done')], [['Ani'], ['Dedi', 'Citra', 'Budi']]);

    // salah tekan: kembali ke tempatnya semula di antrean
    assert.equal((await kirim(budi!.id, false)).body.data.delivered_at, null);
    assert.deepEqual([await daftar('open'), await daftar('done')], [['Budi', 'Ani'], ['Dedi', 'Citra']]);

    const tunai = (await owner('GET', '/transactions?payment_method=TUNAI')).body.data[0].id;
    for (const [id, delivered, status] of [[eka!.id, true, 409], [dedi!.id, true, 409], [tunai, true, 404], [ani!.id, 'ya', 400], [crypto.randomUUID(), true, 404]] as [string, unknown, number][]) {
      assert.equal((await kirim(id, delivered)).status, status);
    }
    assert.equal((await staf('GET', '/transactions/customer-orders?order_state=x')).status, 400);
    assert.deepEqual(await daftar('open', '', cabangLain), []);
    assert.equal((await kirim(ani!.id, true, cabangLain)).status, 404);
    assert.equal((await kasir('GET', '/transactions/customer-orders?order_state=open')).status, 403);
    assert.equal((await kirim(ani!.id, true, kasir)).status, 403);
    assert.equal((await staf('GET', '/transactions')).status, 403);
  });

  it('invoice WhatsApp otomatis: nomor Owner ditautkan dengan kode, lalu struk PDF terkirim sekali saat pesanan lunas', async () => {
    const { owner, account, pusat, role, karyawan, produk, metode } = await setupKasir('WaInvoice');
    const nasi = await produk('Nasi', 10000, 50);
    const staf = (await karyawan(await role('Staf', ['Metode Pembayaran']), pusat)).call;
    assert.equal((await owner('POST', '/payment-gateway', { merchant_id: 'M1', client_key: 'C1', server_key: 'SERVER-KEY-TES' })).status, 201);
    await (await metode('QRIS'))(true);
    await (await metode('TUNAI'))(true);

    const bayar = async (customer_phone: string) => {
      const res = await post('/api/customer-orders', {
        company_id: pusat, customer_name: 'Budi', customer_phone, payment_method: 'QRIS', total: 11000, items: [{ product_id: nasi, quantity: 1 }],
      });
      const { data } = (await res.json()) as any;
      assert.equal(res.status, 201, JSON.stringify(data));
      qrisOrders.set(data.invoice_no, 'settlement');
      await Promise.all([1, 2].map(() => post(`/api/transactions/${data.id}/midtrans-callback`, {})));
      return (await owner('GET', `/transactions/${data.id}`)).body.data;
    };

    const status = async () => (await owner('GET', '/whatsapp')).body.data;
    assert.equal((await staf('GET', '/whatsapp')).status, 403);
    assert.equal((await staf('POST', '/whatsapp/link')).status, 403);
    assert.deepEqual(await status(), { is_linked: false, is_online: false, sender: null, phone: account.phone });
    const belum = await bayar('081311110001');
    assert.deepEqual([belum.status, belum.invoice_sent_at, belum.invoice_error], ['paid', null, null], 'belum dihubungkan bukan kegagalan');

    const internasional = account.phone.replace(/^0/, '62');
    const { body } = await owner('POST', '/whatsapp/link');
    assert.deepEqual(body.data, { phone: account.phone, code: `KODE-${internasional}` });
    const [[id, device]] = [...waDevices];
    Object.assign(device!, { is_logged_in: true, is_connected: true, jid: `${internasional}:12@s.whatsapp.net` });
    assert.deepEqual(await status(), { is_linked: true, is_online: true, sender: account.phone, phone: account.phone });
    assert.equal((await owner('POST', '/whatsapp/link')).status, 409);

    const terkirim = await bayar('081311110002');
    assert.ok(terkirim.invoice_sent_at);
    assert.equal(waMessages.length, 1);
    const [pesan] = waMessages;
    assert.deepEqual([pesan!.device, pesan!.phone, pesan!.key], [id, '6281311110002', `invoice-${terkirim.id}`]);
    for (const isi of ['Halo Budi', 'Toko WaInvoice', terkirim.transaction_no.slice(-4), `https://app.luma.test/pesanan/${terkirim.id}`]) {
      assert.ok(pesan!.caption.includes(isi), `${isi} tidak ada di: ${pesan!.caption}`);
    }
    assert.deepEqual([pesan!.file.name, pesan!.file.type], [`Struk-${terkirim.transaction_no}.pdf`, 'application/pdf']);
    assert.match(Buffer.from(await pesan!.file.arrayBuffer()).toString('latin1'), /^%PDF-/);

    // struk Kasir dikirim ke nomor yang disebutkan pembeli; ketukan ganda memakai kunci yang sama
    const jual = await owner('POST', '/transactions', { company_id: pusat, payment_method: 'TUNAI', total: 11000, cash_received: 20000, items: [{ product_id: nasi, quantity: 1 }] });
    assert.equal(jual.status, 201, JSON.stringify(jual.body));
    const struk = (phone: string) => owner('POST', `/transactions/${jual.body.data.transaction.id}/receipt`, { phone });
    assert.equal((await struk('123')).status, 400);
    assert.equal((await struk('+62 813-1111-0009')).status, 200);
    const kasir = waMessages[waMessages.length - 1]!;
    assert.deepEqual([kasir.phone, kasir.file.name], ['6281311110009', `Struk-${jual.body.data.transaction.transaction_no}.pdf`]);
    assert.match(kasir.caption, /Toko WaInvoice/);

    // dikeluarkan dari HP Owner: pesanannya tetap lunas dan alasannya terlihat
    device!.is_logged_in = false;
    const putus = await bayar('081311110003');
    assert.deepEqual([putus.status, putus.invoice_sent_at], ['paid', null]);
    assert.match(putus.invoice_error, /terputus/);

    assert.equal((await owner('DELETE', '/whatsapp')).status, 200);
    assert.equal((await owner('DELETE', '/whatsapp')).status, 404);
    assert.equal((await struk('081311110009')).status, 409, 'WhatsApp usaha belum terhubung');
  });

  it('notifikasi dari worker: promo berakhir besok, status laporan, tayang, dan pembersihan', async () => {
    const { owner, account, pusat, cabang, role, karyawan, produk } = await setupKasir('NotifWorker');
    const nasi = await produk('Nasi', 10000, 50);
    const staf = await karyawan(await role('Staf', ['Event Promo', 'Bantuan & Feedback', 'Jadwal Tayang']), pusat);
    const besok = wibDate(new Date(Date.now() + 864e5));
    const promo = await owner('POST', '/promos', {
      name: 'Hemat', discount_type: 'fixed', discount_value: 1000, start_date: wibDate(new Date()), end_date: besok,
      company_id: pusat, products: [{ id: nasi, promo_discount: 1000 }],
    });
    assert.equal(promo.status, 201, JSON.stringify(promo.body));

    const db = openDatabase();
    const [[pemilik]] = (await db.query('SELECT id FROM users WHERE email = :email', { replacements: { email: account.email } })) as any;
    const laporan = crypto.randomUUID();
    await db.query(
      `INSERT INTO feedbacks (id, feedback_number, type, title, module, details, status, reporter_name, user_id, owner_id, created_by, updated_by, created_at, updated_at)
       VALUES (:laporan, :laporan, 'bug', 'Kasir lambat', 'Kasir', 'x', 'resolved', 'x', :owner, :owner, 'x', 'x', now(), now());
       INSERT INTO feedback_status_histories (id, feedback_id, status, note, owner_id, created_by, updated_by, created_at, updated_at)
       VALUES (gen_random_uuid(), :laporan, 'submitted', NULL, :owner, 'x', 'x', now(), now()),
              (gen_random_uuid(), :laporan, 'reviewing', NULL, :owner, 'x', 'x', now() - interval '2 days', now()),
              (gen_random_uuid(), :laporan, 'resolved', 'Sudah diperbaiki.', :owner, 'x', 'x', now(), now());
       INSERT INTO notifications (id, type, title, message, menu, owner_id, created_at)
       VALUES (gen_random_uuid(), 'STOCK_LOW', 'Lama', 'Lama', 'Produk', :owner, now() - interval '91 days');
       INSERT INTO marketing_publications (id, social_account_id, scheduled_at, status, user_id, owner_id, company_id, created_by, updated_by, created_at, updated_at)
       VALUES (gen_random_uuid(), gen_random_uuid(), now(), 'publishing', :owner, :owner, :pusat, 'x', 'x', now(), now() - interval '1 hour');`,
      { replacements: { laporan, owner: pemilik.id, pusat } }
    );
    await db.close();

    // worker berjalan sendiri di server; di sini servicenya dipanggil langsung lewat proses terpisah
    await runServices(`
      const { syncNotificationsService } = require('./dist/services/notifications/service');
      const { failInterruptedPublications } = require('./dist/services/marketing-publications/publisher');
      await syncNotificationsService();
      await syncNotificationsService();
      await failInterruptedPublications(new Date(Date.now() - 600000));
    `);

    const isi = async (call: typeof owner) =>
      (await call('GET', '/notifications')).body.data.map((row: any) => [row.type, row.message]).sort();
    const promoBesok = ['PROMO_ENDING', 'Promo "Hemat" berakhir besok. Perpanjang kalau masih ingin dijalankan.'];
    const tayang = ['CONTENT_FAILED', 'Konten tidak jadi tayang: Proses posting terputus. Cek akun sosial media sebelum mencoba ulang.'];
    assert.deepEqual(await isi(owner), [tayang, ['FEEDBACK_STATUS', '"Kasir lambat" sudah selesai. Sudah diperbaiki.'], promoBesok]);
    const status = (await owner('GET', '/notifications')).body.data.find((row: any) => row.type === 'FEEDBACK_STATUS');
    assert.deepEqual(status.details, { feedback_id: laporan });
    assert.deepEqual(await isi(staf.call), [tayang, promoBesok], 'status laporan hanya untuk pelapornya');
    const lain = await karyawan(await role('Lain', ['Event Promo']), await cabang('B'));
    assert.deepEqual(await isi(lain.call), []);
  });

  it('produk, kategori, dan promo milik satu cabang', async () => {
    const { owner, pusat, cabang, role, karyawan } = await setup('Katalog');
    const b = await cabang('B');
    const kategori = (company_id?: string) =>
      owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan', company_id });
    const produk = (category_id: string, company_id?: string, call = owner) =>
      call('POST', '/products', {
        name: 'Nasi', category: 'Makanan', category_id, company_id, unit: 'porsi', cost_price: 1, sell_price: 10000, stock: 5,
      });
    const promo = (product_id: string, company_id: string) =>
      owner('POST', '/promos', {
        name: 'Hemat', discount_type: 'fixed', discount_value: 1000, start_date: '2099-01-01', end_date: '2099-01-02',
        company_id, products: [{ id: product_id, promo_discount: 1000 }],
      });

    // nama yang sama boleh dipakai di cabang lain, tidak di cabang yang sama; tanpa cabang masuk Pusat
    const katPusat = await kategori();
    const katB = await kategori(b);
    assert.deepEqual([katPusat.body.data.company_id, katB.body.data.company_id], [pusat, b]);
    assert.equal((await kategori(b)).status, 409);
    const nasiPusat = await produk(katPusat.body.data.id);
    const nasiB = await produk(katB.body.data.id, b);
    assert.deepEqual([nasiPusat.body.data.company_id, nasiB.body.data.company_id], [pusat, b]);
    assert.equal((await produk(katB.body.data.id, b)).status, 409);
    assert.equal((await produk(katPusat.body.data.id, b)).status, 404);

    // promo hanya untuk produk cabangnya
    const [idPusat, idB] = [nasiPusat.body.data.id, nasiB.body.data.id];
    assert.equal((await promo(idPusat, b)).status, 404);
    const promoB = await promo(idB, b);
    assert.equal(promoB.status, 201, JSON.stringify(promoB.body));
    assert.equal((await promo(idPusat, pusat)).status, 201);

    // stok masuk juga hanya untuk produk cabangnya
    const kg = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'kg').id;
    const beras = (product_id: string) =>
      owner('POST', '/inventories/batches', {
        company_id: b, name: 'Beras', unit_id: kg, stock: 10, items: [{ product_id, quantity: 1, unit_id: kg }],
      });
    assert.equal((await beras(idPusat)).status, 400);
    assert.equal((await beras(idB)).status, 201);

    // cabang tidak bisa dipindah
    assert.equal((await owner('PUT', `/products/${idB}`, { company_id: pusat })).status, 400);
    assert.equal((await owner('PUT', `/flex-params/${katB.body.data.id}`, { company_id: pusat })).status, 400);

    const filter = encodeURIComponent(JSON.stringify([{ key: 'company_id', operator: 'equal', value: b }]));
    for (const route of ['/products', '/promos', '/flex-params/type/CATEGORY_OWNER']) {
      const { data } = (await owner('GET', `${route}?filter=${filter}`)).body;
      assert.deepEqual(data.map((row: any) => row.company_id), [b], route);
    }

    // karyawan cabang B hanya melihat dan mengubah data cabang B
    const staf = await karyawan(await role('Staf', ['Produk', 'Kategori', 'Event Promo']), b);
    for (const [route, id] of [['/products', idB], ['/promos', promoB.body.data.id]]) {
      assert.deepEqual((await staf.call('GET', route!)).body.data.map((row: any) => row.id), [id], route);
    }
    assert.equal((await staf.call('GET', `/products/${idPusat}`)).status, 404);
    assert.equal((await staf.call('PUT', `/products/${idPusat}`, { stock: 1 })).status, 404);
    assert.equal((await staf.call('PUT', `/flex-params/${katPusat.body.data.id}`, { value_param: 'x' })).status, 404);
    assert.equal((await produk(katPusat.body.data.id, pusat, staf.call)).status, 404);
    const kopi = await staf.call('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Kopi' });
    assert.equal(kopi.body.data.company_id, b);
  });

  it('salin produk ke cabang lain beserta foto dan kategorinya', async () => {
    const { token, owner, pusat, cabang, role, karyawan } = await setup('Salin');
    const [b, c] = [await cabang('B'), await cabang('C')];
    const kategori = async (value_param: string, company_id: string): Promise<string> =>
      (await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param, company_id, icon: 'soup' })).body.data.id;
    const produk = async (name: string, category_id: string, company_id: string): Promise<string> =>
      (await owner('POST', '/products', { name, category: 'Makanan', category_id, company_id, unit: 'porsi', cost_price: 6000, sell_price: 10000, stock: 7 })).body.data.id;
    const isi = async (company_id: string): Promise<any[]> => {
      const filter = encodeURIComponent(JSON.stringify([{ key: 'company_id', operator: 'equal', value: company_id }]));
      return (await owner('GET', `/products?limit=100&sort=name&order=asc&filter=${filter}`)).body.data;
    };
    const salin = (body: Record<string, unknown>, call: Call = owner) => salinDitunggu(call, '/products/copy', { from_company_id: pusat, ...body });

    const makanan = await kategori('Makanan', pusat);
    const makananB = await kategori('makanan', b);
    const nasi = await produk('Nasi', makanan, pusat);
    const mie = await produk('Mie', makanan, pusat);
    await produk('NASI', makananB, b);
    const form = new FormData();
    form.append('photo', new Blob(['gambar mie'], { type: 'image/png' }), 'mie.png');
    const foto = await fetch(`${URL}/api/products/${mie}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: form });
    assert.equal(foto.status, 200, await foto.text());

    // cabang yang belum punya kategorinya dilewati: tidak ada produk maupun kategori yang dibuat di sana
    const kosong = await cabang('Kosong');
    const tanpaKategori = (await salin({ company_ids: [kosong], update_existing: true })).body.data[0];
    assert.deepEqual([tanpaKategori.copied, tanpaKategori.skipped, tanpaKategori.without_category, tanpaKategori.missing_categories], [0, 2, 2, [{ name: 'Makanan', products: 2 }]]);
    assert.equal((await isi(kosong)).length, 0);
    const laporan = async () => (await owner('GET', '/notifications')).body.data.filter((row: any) => row.type === 'PRODUCT_COPY_SKIPPED');
    const [kabar] = await laporan();
    assert.deepEqual([kabar.title, kabar.menu, kabar.company_id], ['2 produk dilewati saat disalin', 'Produk', pusat]);
    assert.equal(tanpaKategori.without_category, kabar.details.results[0].without_category);
    assert.match(kabar.message, /ke 1 cabang: 0 produk baru, 0 diperbarui, 2 dilewati\. 2 di antaranya karena kategorinya belum ada/);
    const salinan = (await owner('GET', `/copy-jobs/${kabar.id}`)).body.data;
    assert.deepEqual([salinan.kind, salinan.status, salinan.results], ['PRODUCT', 'skipped', kabar.details.results]);
    assert.equal(kabar.is_read, false, 'hasilnya ditandai baru, walau kabar sedang berjalannya tidak');
    const salinKategori = (company_ids: string[]) => salinDitunggu(owner, '/flex-params/categories/copy', { from_company_id: pusat, company_ids });
    assert.equal((await salinKategori([c])).body.data[0].copied, 1, 'kategorinya memang belum ada');

    // semua produk ke dua cabang: yang namanya sudah ada dilewati, harga dan stok ikut
    const res = await salin({ company_ids: [b, c] });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(res.kabar.type, 'PRODUCT_COPY_DONE');
    assert.deepEqual(res.body.data.map((row: any) => [row.without_category, row.missing_categories]), [[0, []], [0, []]]);
    assert.equal((await laporan()).length, 1, 'tanpa produk yang dilewati tidak ada laporan');
    const hasil = new Map(res.body.data.map((row: any) => [row.company_id, [row.copied, row.skipped]]));
    assert.deepEqual([hasil.get(b), hasil.get(c)], [[1, 1], [2, 0]]);
    const [[mieB, nasiB], isiC] = [await isi(b), await isi(c)];
    assert.deepEqual([mieB.name, nasiB.stock, isiC.map((row) => row.name)], ['Mie', 7, ['Mie', 'Nasi']]);
    assert.deepEqual([mieB.stock, Number(mieB.sell_price), Number(mieB.cost_price), mieB.category_id], [7, 10000, 6000, makananB]);
    const kategoriC = (await owner('GET', `/flex-params/${isiC[0].category_id}`)).body.data;
    assert.deepEqual([kategoriC.company_id, kategoriC.value_param, kategoriC.icon], [c, 'Makanan', 'soup']);
    assert.equal(isiC[1].category_id, isiC[0].category_id, 'memakai kategori yang sudah ada');
    assert.equal(new Set([...isiC, mieB, ...(await isi(pusat))].map((row) => row.sku)).size, 5);

    // foto punya file sendiri, jadi menghapus produk asal tidak menghilangkan foto salinannya
    const gambar = async (row: any) => (await fetch(`${URL}${new globalThis.URL(row.photo_url).pathname}`)).text();
    assert.equal((await owner('DELETE', `/products/${mie}`)).status, 200);
    assert.deepEqual([await gambar(mieB), await gambar(isiC[0])], ['gambar mie', 'gambar mie']);

    // hanya yang dipilih; menyalin ulang tidak menggandakan
    const d = await cabang('D');
    await salinKategori([d]);
    assert.equal((await salin({ company_ids: [d], product_ids: [nasi] })).status, 202);
    assert.deepEqual((await isi(d)).map((row) => [row.name, row.stock]), [['Nasi', 7]]);
    assert.deepEqual((await salin({ company_ids: [d] })).body.data.map((row: any) => [row.copied, row.skipped]), [[0, 1]]);

    // dikenali dari produk asalnya: nama yang diganti dan salinan dari salinan tidak menggandakan
    const [nasiD] = await isi(d);
    assert.equal(nasiD.source_product_id, nasi);
    await owner('PUT', `/products/${nasiD.id}`, { name: 'Nasi Pulen' });
    const nasiC = (await isi(c)).find((row) => row.name === 'Nasi');
    await owner('PUT', `/products/${nasiC.id}`, { name: 'Nasi Hangat' });
    assert.deepEqual((await salin({ company_ids: [d] })).body.data.map((row: any) => [row.copied, row.skipped]), [[0, 1]]);
    const dariC = (await salin({ from_company_id: c, company_ids: [d, pusat] })).body.data;
    assert.deepEqual(dariC.map((row: any) => [row.copied, row.skipped]), [[1, 1], [1, 1]], 'hanya Mie yang belum ada');
    assert.equal((await isi(d)).find((row) => row.name === 'Mie').source_product_id, mie);

    // update_existing: yang sudah ada disamakan dengan asalnya, harganya hanya bila diminta, stok dan statusnya selalu tetap
    await owner('PUT', `/products/${nasi}`, { name: 'Nasi Uduk', sell_price: 12000 });
    await owner('PUT', `/products/${nasiD.id}`, { stock: 3, active: false });
    await produk('Teh', makanan, pusat);
    const fotoBaru = new FormData();
    fotoBaru.append('photo', new Blob(['gambar nasi'], { type: 'image/png' }), 'nasi.png');
    await fetch(`${URL}/api/products/${nasi}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: fotoBaru });
    const samakan = async (isian = {}) => (await salin({ company_ids: [d], update_existing: true, ...isian })).body.data.map((row: any) => [row.copied, row.updated, row.skipped]);
    assert.deepEqual(await samakan(), [[1, 2, 0]]);
    const uduk = (await isi(d)).find((row) => row.id === nasiD.id);
    assert.deepEqual([uduk.name, Number(uduk.sell_price), uduk.stock, uduk.active, uduk.sku], ['Nasi Uduk', 10000, 3, false, nasiD.sku]);
    assert.equal(await gambar(uduk), 'gambar nasi');
    assert.deepEqual(await samakan({ update_price: true }), [[0, 3, 0]]);
    const seharga = (await isi(d)).find((row) => row.id === uduk.id);
    assert.deepEqual([Number(seharga.sell_price), seharga.stock], [12000, 3]);
    assert.equal(seharga.photo_url, uduk.photo_url, 'foto yang sama tidak digandakan lagi');

    // disalin balik: produk paling awal ikut diperbarui, bukan digandakan
    await owner('PUT', `/products/${uduk.id}`, { name: 'Nasi Kuning' });
    await salin({ from_company_id: d, company_ids: [pusat], product_ids: [uduk.id], update_existing: true });
    const awal = (await owner('GET', `/products/${nasi}`)).body.data;
    assert.deepEqual([awal.name, awal.source_product_id], ['Nasi Kuning', null]);

    // yang sudah ada pun tidak diperbarui selama kategorinya belum ada di cabang tujuan
    const minuman = await kategori('Minuman', pusat);
    await owner('PUT', `/products/${nasi}`, { name: 'Nasi Botol', category_id: minuman, category: 'Minuman' });
    const lewat = (await salin({ company_ids: [d], update_existing: true })).body.data[0];
    assert.deepEqual([lewat.without_category, lewat.missing_categories], [1, [{ name: 'Minuman', products: 1 }]]);
    assert.equal((await isi(d)).find((row) => row.id === uduk.id).name, 'Nasi Kuning');
    await owner('PUT', `/products/${nasi}`, { name: 'Nasi Kuning', category_id: makanan, category: 'Makanan' });

    // produk buatan sendiri yang namanya sama ikut dihubungkan; nama yang dipakai produk lain tidak ditimpa
    await produk('Kopi', makanan, pusat);
    const kopiB = await produk('kopi', makananB, b);
    await salin({ company_ids: [b], update_existing: true });
    const linked = (await isi(b)).find((row) => row.id === kopiB);
    assert.ok(linked.source_product_id);
    await owner('PUT', `/products/${kopiB}`, { name: 'Kopi Tubruk' });
    const lainKopi = await produk('Kopi', makananB, b);
    await salin({ company_ids: [b], update_existing: true });
    const names = new Map((await isi(b)).map((row) => [row.id, row.name]));
    assert.deepEqual([names.get(kopiB), names.get(lainKopi)], ['Kopi Tubruk', 'Kopi']);

    // satu produk gagal di tengah jalan membatalkan semuanya, termasuk cabang dan produk yang sudah lebih dulu tersimpan
    const [e, f] = [await cabang('E'), await cabang('F')];
    await salinKategori([e, f]);
    const db = openDatabase();
    try {
      await db.query(`ALTER TABLE products ADD CONSTRAINT tes_gagal CHECK (company_id <> '${f}' OR name <> 'Teh') NOT VALID`);
      const jumlahLaporan = (await laporan()).length;
      const { kabar: gagal } = await salin({ company_ids: [e, f], update_existing: true });
      assert.deepEqual([gagal.type, gagal.message], ['PRODUCT_COPY_FAILED', 'Ada gangguan di server. Coba salin lagi. Tidak ada produk yang berubah.']);
      assert.deepEqual([(await isi(e)).length, (await isi(f)).length, (await laporan()).length], [0, 0, jumlahLaporan]);
      await db.query('ALTER TABLE products DROP CONSTRAINT tes_gagal');
      assert.equal((await salin({ company_ids: [e, f] })).status, 202);
      assert.equal((await isi(e)).length, (await isi(f)).length);
    } finally {
      await db.query('ALTER TABLE products DROP CONSTRAINT IF EXISTS tes_gagal');
      await db.close();
    }

    // isian salah, dan cabang yang tidak dikelola peminta
    const lain = await setup('SalinLain');
    const staf = await karyawan(await role('Staf', ['Produk']), b);
    assert.equal((await salin({ company_ids: [] })).body.errors[0].field, 'company_ids');
    assert.equal((await salin({ company_ids: [pusat] })).status, 400);
    assert.equal((await salin({ company_ids: [b], product_ids: [] })).body.errors[0].field, 'product_ids');
    assert.equal((await salin({ company_ids: [b], product_ids: [mieB.id] })).status, 404);
    assert.equal((await salin({ company_ids: [lain.pusat] })).status, 404);
    assert.equal((await salin({ company_ids: [b] }, lain.owner)).status, 404);
    assert.equal((await salin({ company_ids: [b] }, staf.call)).status, 404);
    assert.equal((await staf.call('POST', '/products/copy', { from_company_id: b, company_ids: [c] })).status, 404);
  
    // satu usaha satu salinan produk, tetapi salin kategori tidak ikut menunggu; yang terputus karena server dimulai ulang ditandai gagal
    const [[pemilik]] = (await query('SELECT owner_id FROM companies WHERE id = :pusat', { pusat })) as any;
    await query(
      `INSERT INTO notifications (id, type, title, message, menu, owner_id, details, created_at)
       VALUES (gen_random_uuid(), 'PRODUCT_COPY_RUNNING', 'x', 'x', 'Produk', :owner_id, '{"source_name":"Pusat","progress":40}', now() - interval '2 hours')`,
      pemilik
    );
    const berjalan = (await owner('GET', '/copy-jobs/running')).body.data;
    assert.deepEqual(berjalan, [{ id: berjalan[0].id, kind: 'PRODUCT', source_name: 'Pusat', progress: 40 }]);
    assert.equal((await lain.owner('GET', `/copy-jobs/${kabar.id}`)).status, 404);
    assert.equal((await lain.owner('GET', '/copy-jobs/running')).body.data.length, 0);
    const bentrok = await salin({ company_ids: [b] });
    assert.deepEqual([bentrok.status, bentrok.body.message], [409, 'Salin produk sebelumnya masih berjalan. Tunggu sampai selesai, lalu coba lagi.']);
    assert.equal((await salinKategori([b])).status, 202);
    await runServices("await require('./dist/services/copy-jobs/service').failInterruptedCopies();");
    assert.equal((await owner('GET', '/copy-jobs/running')).body.data.length, 0);
    const bersamaan = await Promise.all([1, 2, 3].map(() => owner('POST', '/products/copy', { from_company_id: pusat, company_ids: [b] })));
    assert.deepEqual(bersamaan.map(({ status }) => status).sort(), [202, 409, 409]);
    await tungguSalinan(owner, bersamaan.find(({ status }) => status === 202)!.body.data.id);
  });

  it('salin kategori ke cabang lain, dikenali dari kategori asalnya', async () => {
    const { owner, pusat, cabang, role, karyawan } = await setup('SalinKategori');
    const [b, c] = [await cabang('B'), await cabang('C')];
    const kategori = async (value_param: string, company_id: string, isian = {}): Promise<string> =>
      (await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param, company_id, icon: 'soup', ...isian })).body.data.id;
    const isi = async (company_id: string): Promise<any[]> => {
      const filter = encodeURIComponent(JSON.stringify([{ key: 'company_id', operator: 'equal', value: company_id }]));
      return (await owner('GET', `/flex-params/type/CATEGORY_OWNER?limit=100&sort=value_param&order=asc&filter=${filter}`)).body.data;
    };
    const salin = (body: Record<string, unknown>, call: Call = owner) => salinDitunggu(call, '/flex-params/categories/copy', { from_company_id: pusat, ...body });
    const jumlah = (res: any) => new Map(res.body.data.map((row: any) => [row.company_id, [row.copied, row.updated, row.skipped]]));

    const makanan = await kategori('Makanan', pusat, { description: 'Menu berat', color_icon: '#111111' });
    const minuman = await kategori('Minuman', pusat, { active: false });
    const makananB = await kategori('makanan', b);
    const res = await salin({ company_ids: [b, c] });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.deepEqual([res.kabar.type, res.kabar.menu], ['CATEGORY_COPY_DONE', 'Kategori']);
    assert.match(res.kabar.message, /ke 2 cabang: 3 kategori baru, 0 diperbarui, 1 dilewati\.$/);
    assert.deepEqual([jumlah(res).get(b), jumlah(res).get(c)], [[1, 0, 1], [2, 0, 0]]);
    const [makananC, minumanC] = await isi(c);
    assert.deepEqual([makananC.description, makananC.color_icon, makananC.icon, makananC.source_param_id], ['Menu berat', '#111111', 'soup', makanan]);
    assert.deepEqual([minumanC.active, minumanC.source_param_id], [false, minuman]);

    // produk menyimpan nama kategorinya, jadi ikut berganti saat kategorinya berganti nama
    const produk = async (category_id: string, company_id: string): Promise<string> =>
      (await owner('POST', '/products', { name: 'Nasi', category: 'Makanan', category_id, company_id, unit: 'porsi', cost_price: 6000, sell_price: 10000, stock: 7 })).body.data.id;
    const kategoriProduk = async (id: string) => (await owner('GET', `/products/${id}`)).body.data.category;
    const [nasi, nasiC] = [await produk(makanan, pusat), await produk(makananC.id, c)];
    await owner('PUT', `/flex-params/${makanan}`, { value_param: 'Menu Utama', source_param_id: minuman });
    assert.equal(await kategoriProduk(nasi), 'Menu Utama');
    assert.equal((await isi(pusat)).find((row) => row.id === makanan).source_param_id, null, 'asal tidak bisa diisi dari luar');

    // yang sudah ada dilewati tanpa bekas, dan nama yang masih dipakai di sana tidak menjadi dobel
    const makananBaru = await kategori('Makanan', pusat);
    assert.deepEqual(jumlah(await salin({ company_ids: [c] })).get(c), [0, 0, 3]);
    assert.deepEqual((await isi(c)).map((row) => row.value_param), ['Makanan', 'Minuman']);

    // update_existing: dikenali walau namanya sudah beda, dan status aktifnya tetap
    await owner('PUT', `/flex-params/${minuman}`, { active: true });
    assert.deepEqual(jumlah(await salin({ company_ids: [c], update_existing: true })).get(c), [1, 2, 0]);
    const isiC = new Map((await isi(c)).map((row) => [row.id, row]));
    assert.deepEqual([isiC.size, isiC.get(makananC.id).value_param, isiC.get(minumanC.id).active], [3, 'Menu Utama', false]);
    assert.equal(await kategoriProduk(nasiC), 'Menu Utama');
    assert.ok([...isiC.values()].some((row) => row.source_param_id === makananBaru && row.value_param === 'Makanan'));

    // salin produk memakai kategori yang sama walau namanya sudah diganti di cabang tujuan
    await owner('PUT', `/flex-params/${makananC.id}`, { value_param: 'Hidangan' });
    await owner('DELETE', `/products/${nasiC}`);
    const salinProduk = await salinDitunggu(owner, '/products/copy', { from_company_id: pusat, company_ids: [c] });
    assert.equal(salinProduk.kabar.type, 'PRODUCT_COPY_DONE');
    const filter = encodeURIComponent(JSON.stringify([{ key: 'company_id', operator: 'equal', value: c }]));
    const [nasiBaru] = (await owner('GET', `/products?filter=${filter}`)).body.data;
    assert.deepEqual([nasiBaru.category_id, nasiBaru.category], [makananC.id, 'Hidangan']);
    assert.equal((await isi(c)).length, 3);

    // disalin balik dan ke cabang lain: tetap menunjuk kategori paling awal
    await salin({ from_company_id: c, company_ids: [pusat], category_ids: [makananC.id], update_existing: true });
    const awal = (await isi(pusat)).find((row) => row.id === makanan);
    assert.deepEqual([awal.value_param, awal.source_param_id], ['Hidangan', null]);

    const lain = await setup('SalinKategoriLain');
    const staf = await karyawan(await role('Staf', ['Kategori']), b);
    const stafProduk = await karyawan(await role('StafProduk', ['Produk']), b);
    assert.equal((await salin({ company_ids: [] })).body.errors[0].field, 'company_ids');
    assert.equal((await salin({ company_ids: [pusat] })).status, 400);
    assert.equal((await salin({ company_ids: [b], category_ids: [makananB] })).status, 404);
    assert.equal((await salin({ company_ids: [lain.pusat] })).status, 404);
    assert.equal((await salin({ company_ids: [b] }, lain.owner)).status, 404);
    assert.equal((await salin({ company_ids: [b] }, staf.call)).status, 404);
    assert.equal((await salin({ company_ids: [b] }, stafProduk.call)).status, 403);
    assert.equal((await salin({ from_company_id: await cabang('Kosong'), company_ids: [b] })).body.errors[0].message, 'Cabang asal belum punya kategori');
  });

  it('promo: isian diperiksa, yang tidak dikirim tetap, dan produknya tidak bentrok', async () => {
    const { owner } = await setup('PromoIsi');
    const kategori = (await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan' })).body.data.id;
    const produk = async (name: string): Promise<string> =>
      (await owner('POST', '/products', { name, category: 'Makanan', category_id: kategori, unit: 'pcs', sell_price: 10000 })).body.data.id;
    const [nasi, mie] = [await produk('Nasi'), await produk('Mie')];
    const besok = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
    const promo = {
      name: 'Hemat', description: 'Akhir tahun', discount_type: 'percentage', discount_value: 20,
      start_date: besok, end_date: besok, start_time: '08:00', end_time: '12:00', products: [{ id: nasi }],
    };
    const salah: [Record<string, unknown>, string][] = [
      [{ name: '' }, 'name'], [{ start_date: '2020-01-01' }, 'start_date'], [{ end_date: '2020-01-01' }, 'end_date'],
      [{ products: [] }, 'products'], [{ discount_type: undefined }, 'discount_type'], [{ discount_value: 101 }, 'discount_value'],
      [{ discount_value: -1 }, 'discount_value'], [{ discount_type: 'fixed', discount_value: null }, 'discount_value'], [{ start_time: 'pagi' }, 'time'],
    ];
    for (const [isian, field] of salah) {
      const res = await owner('POST', '/promos', { ...promo, ...isian });
      assert.deepEqual([res.status, res.body.errors[0].field], [400, field], JSON.stringify(res.body));
    }

    const { id } = (await owner('POST', '/promos', promo)).body.data;
    assert.equal((await owner('POST', '/promos', promo)).status, 409);
    const bentrok = await owner('POST', '/promos', { ...promo, name: 'Lain' });
    assert.equal(bentrok.status, 409);
    assert.match(bentrok.body.errors[0].message, /Nasi sedang dipakai promo "Hemat" \(Terjadwal\)/);

    const ubah = await owner('PUT', `/promos/${id}`, { discount_value: 30, end_time: null, products: [{ id: mie }] });
    assert.equal(ubah.status, 200, JSON.stringify(ubah.body));
    const { name, description, discount_type, discount_value, start_time, end_time, products } = ubah.body.data;
    assert.deepEqual(
      [name, description, discount_type, Number(discount_value), start_time, end_time, products.map((row: any) => row.id)],
      ['Hemat', 'Akhir tahun', 'percentage', 30, '08:00:00', null, [mie]],
    );
    assert.equal((await owner('PUT', `/promos/${id}`, { discount_type: 'percentage', discount_value: 101, products: [{ id: mie }] })).status, 400);
  });

  it('karyawan dan belanja: ubah sebagian tidak menghapus isian lain, dan bukti belanja bisa diganti', async () => {
    const { owner, account, pusat, role, karyawan, payload, belanja } = await setup('Sebagian');
    const kasir = await role('Kasir', ['Kasir']);
    const gudang = await role('Gudang', ['Inventory']);
    const { id, data } = await karyawan(kasir, pusat);
    const ubah = await owner('PUT', `/karyawan/${id}`, { namaLengkap: 'Baru', flexParamsRoleId: gudang });
    assert.equal(ubah.status, 200, JSON.stringify(ubah.body));
    assert.deepEqual(
      ['namaLengkap', 'role', 'email', 'nomorHp', 'idKaryawan', 'cabangId', 'active'].map((key) => ubah.body.data[key]),
      ['Baru', 'Gudang', data.email, data.nomorHp, data.idKaryawan, pusat, true],
    );
    for (const [isian, field] of [[{ email: 'x' }, 'email'], [{ nomorHp: '1' }, 'nomorHp'], [{ username: '' }, 'username'], [{ password: 'pendek' }, 'password']] as const) {
      const res = await owner('PUT', `/karyawan/${id}`, isian);
      assert.deepEqual([res.status, res.body.errors[0].field], [400, field]);
    }

    // akun login baru dibuat saat akses login diaktifkan
    const tanpaAkun = await owner('POST', '/karyawan', { ...payload(kasir, pusat), loginAccess: false, username: undefined, password: undefined });
    assert.equal(tanpaAkun.body.data.userId, null);
    assert.equal((await owner('PUT', `/karyawan/${tanpaAkun.body.data.id}`, { loginAccess: true })).status, 400);
    const aktif = await owner('PUT', `/karyawan/${tanpaAkun.body.data.id}`, { loginAccess: true, username: `u${Date.now()}`, password: 'Rahasia123!' });
    assert.ok(aktif.body.data.userId, JSON.stringify(aktif.body));

    const beli = (await owner('POST', '/purchases', { ...belanja(pusat), note: 'pasar' })).body.data;
    const login = (await (await post('/api/users/login', { email: account.email, password: account.password })).json()) as any;
    const kirimBukti = async (isi: string) => {
      const form = new FormData();
      form.append('attachment', new Blob([isi], { type: 'image/png' }), 'struk.png');
      const res = await fetch(`${URL}/api/purchases/${beli.id}`, { method: 'PUT', headers: { Authorization: `Bearer ${login.data.access_token}` }, body: form });
      return ((await res.json()) as any).data;
    };
    const pertama = await kirimBukti('satu');
    const kedua = await kirimBukti('dua');
    assert.ok(pertama.attachment_id && kedua.attachment_id === pertama.attachment_id);
    assert.notEqual(kedua.attachment_url, pertama.attachment_url);
    const items = [{ item_name: 'Gula', quantity: 2, unit: 'kg', unit_price: 5000 }];
    const akhir = (await owner('PUT', `/purchases/${beli.id}`, { items, status: 'Selesai' })).body.data;
    assert.deepEqual([Number(akhir.total_amount), akhir.items.length, akhir.note, akhir.attachment_id], [10000, 1, 'pasar', kedua.attachment_id]);
    assert.equal((await owner('PUT', `/purchases/${beli.id}`, { note: 'x' })).status, 400);
  });

  it('jadwal mingguan menyiapkan stok sampai Minggu depan: kategori bergantian, Story, dan satu gambar di Facebook', async () => {
    const { owner } = await setup('Mingguan');
    const created = async (route: string, body: object) => {
      const res = await owner('POST', route, body);
      assert.equal(res.status, 201, `${route}: ${JSON.stringify(res.body)}`);
      return res.body.data;
    };
    for (const format of ['1080x1350', '1080x1920']) await createMaster('CONTENT_FORMATS', format);
    const brief = await created('/marketing-briefs', { brand_name: 'Luma', brand_colors: ['#4e5bd6'] });
    const akun = async (platform: string) =>
      (await created('/marketing-social-accounts', { platform_id: await createMaster('SOCIAL_PLATFORMS', platform), publish_mode: 'manual', account_name: platform })).id;
    const isi = {
      name: 'Mingguan', brief_id: brief.id, categories: [{ category_name: 'Promo M' }, { category_name: 'Edukasi M' }],
      account_ids: [await akun('Instagram'), await akun('Facebook')], media_type: 'carousel', slide_count: 3,
      prepare_weekly: true, with_story: true, facebook_single_image: true,
      repeat_type: 'daily', publish_times: ['19:00'], start_date: new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10),
    };
    const bentrok = await owner('POST', '/marketing-schedules', { ...isi, publish_times: ['19:00', '19:30'] });
    assert.equal(bentrok.status, 400);
    const jadwal = await created('/marketing-schedules', isi);
    assert.deepEqual(jadwal.categories.map((row: any) => row.value_param), ['Promo M', 'Edukasi M']);

    const plan = "await require('./dist/services/marketing-schedules/planner').planSchedules();";
    const konten = () =>
      query(
        `SELECT c.id, c.scheduled_at, c.media_type, c.slide_count, c.category_id, k.value_param AS platform
           FROM marketing_contents c JOIN flex_params k ON k.id = c.platform_id
          WHERE c.schedule_id = :id AND c.deleted_at IS NULL ORDER BY c.scheduled_at, platform`,
        { id: jadwal.id }
      ).then(([rows]) => rows as any[]);
    await runServices(plan);
    const stok = await konten();
    // paling sedikit Sabtu-Minggu, dan tidak menjadi dobel saat perencana berjalan lagi
    assert.ok(stok.length >= 4, String(stok.length));
    await runServices(plan);
    assert.equal((await konten()).length, stok.length);

    const jenis = (rows: any[], platform: string) => [...new Set(rows.filter((row) => row.platform === platform).map((row) => row.media_type))].sort();
    assert.deepEqual(jenis(stok, 'Instagram'), ['carousel', 'story']);
    assert.deepEqual(jenis(stok, 'Facebook'), ['image', 'story']);
    // semua konten di hari yang sama sekategori, dan hari berikutnya berganti
    const perHari = new Map<string, Set<string>>();
    for (const row of stok) {
      const hari = new Date(row.scheduled_at).toISOString().slice(0, 10);
      perHari.set(hari, (perHari.get(hari) ?? new Set()).add(row.category_id));
    }
    const urutan = [...perHari.values()].map((ids) => [...ids]);
    assert.ok(urutan.every((ids) => ids.length === 1));
    assert.ok(urutan.every((ids, i) => i === 0 || ids[0] !== urutan[i - 1]![0]));

    // giliran warna latar: sama untuk semua konten sehari (platform lain dan Story), berurutan antar hari
    await runServices(
      `const { countPostsBefore } = require('./dist/services/marketing-contents/repository');
       const Content = require('./dist/services/marketing-contents/model').default;
       const giliran = {};
       for (const row of await Content.findAll({ where: { schedule_id: '${jadwal.id}' }, order: [['scheduled_at', 'ASC']] })) {
         const hari = new Date(row.scheduled_at).toISOString().slice(0, 10);
         (giliran[hari] ??= new Set()).add(await countPostsBefore(row));
       }
       const hasil = JSON.stringify(Object.values(giliran).map((urutan) => [...urutan]));
       if (hasil !== JSON.stringify(Object.keys(giliran).map((_, i) => [i]))) throw new Error('giliran salah: ' + hasil);`
    );

    // stok yang sudah jadi diganti bila jenisnya diubah; yang gagal dicoba lagi setelah sejam
    await query("UPDATE marketing_contents SET status = 'draft' WHERE schedule_id = :id", { id: jadwal.id });
    assert.equal((await owner('PUT', `/marketing-schedules/${jadwal.id}`, { ...isi, media_type: 'image', with_story: false })).status, 200);
    await runServices(plan);
    const dipakai = (await query(
      `SELECT DISTINCT c.media_type FROM marketing_publications p JOIN marketing_contents c ON c.id = p.content_id
        WHERE p.schedule_id = :id AND p.deleted_at IS NULL AND c.deleted_at IS NULL`,
      { id: jadwal.id }
    ))[0] as any[];
    assert.deepEqual(dipakai.map((row) => row.media_type), ['image']);
    await query("UPDATE marketing_contents SET status = 'failed', finished_at = now() - interval '2 hours' WHERE schedule_id = :id", { id: jadwal.id });
    await runServices(
      "await require('./dist/services/marketing-contents/repository').requeueFailedScheduleContents(new Date(Date.now() - 36e5), new Date(Date.now() - 864e5));"
    );
    // worker server tes bisa lebih dulu mencobanya lagi, jadi yang diperiksa keadaannya, bukan jumlah yang diubah panggilan di atas
    const [tertinggal] = await query(
      `SELECT c.id FROM marketing_contents c JOIN marketing_publications p ON p.content_id = c.id AND p.status = 'pending' AND p.deleted_at IS NULL
        WHERE c.schedule_id = :id AND c.deleted_at IS NULL AND c.scheduled_at > now() AND c.status = 'failed' AND c.finished_at < now() - interval '1 hour'`,
      { id: jadwal.id }
    );
    assert.deepEqual(tertinggal, []);
  });

  it('data Pemasaran milik satu cabang', async () => {
    const { owner, pusat, cabang, role, karyawan } = await setup('Pemasaran');
    const b = await cabang('B');
    const created = async (route: string, body: object, call = owner) => {
      const res = await call('POST', route, body);
      assert.equal(res.status, 201, `${route}: ${JSON.stringify(res.body)}`);
      return res.body.data;
    };
    const platform = await createMaster('SOCIAL_PLATFORMS', 'Platform Tes');
    // ukuran konten adalah master global, tidak bisa dibuat lewat API
    await createMaster('CONTENT_FORMATS', '1080x1350');

    const brief = (company_id?: string) => ({ brand_name: 'Luma', brand_colors: ['#4e5bd6'], company_id });
    const folder = (company_id?: string) => ({ name: 'Foto', company_id });
    const akun = (company_id?: string) => ({ platform_id: platform, publish_mode: 'manual', account_name: 'Toko', company_id });
    const kategori = (company_id?: string) => ({ name: 'Promo Khusus', company_id });

    // nama yang sama boleh dipakai di cabang lain, tidak di cabang yang sama; tanpa cabang masuk Pusat
    const isi = async (company_id?: string) => ({
      brief: await created('/marketing-briefs', brief(company_id)),
      folder: await created('/marketing-asset-folders', folder(company_id)),
      akun: await created('/marketing-social-accounts', akun(company_id)),
      kategori: await created('/marketing-content-categories', kategori(company_id)),
    });
    const [P, B] = [await isi(), await isi(b)];
    for (const [data, company_id] of [[P, pusat], [B, b]] as const) {
      for (const row of Object.values(data)) assert.equal(row.company_id, company_id);
    }
    assert.equal((await owner('POST', '/marketing-briefs', brief(b))).status, 409);
    assert.equal((await owner('POST', '/marketing-asset-folders', folder(b))).status, 409);
    assert.equal((await owner('POST', '/marketing-content-categories', kategori(b))).status, 409);

    // jadwal dan konten mengikuti cabang brief; akun dan kategorinya harus dari cabang yang sama
    const jadwal = (brief_id: string, account_id: string, category_id: string) => ({
      name: 'Harian', brief_id, category_id, account_ids: [account_id], repeat_type: 'daily',
      publish_times: ['19:00'], start_date: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10),
    });
    const jadwalB = await created('/marketing-schedules', jadwal(B.brief.id, B.akun.id, B.kategori.id));
    const jadwalP = await created('/marketing-schedules', jadwal(P.brief.id, P.akun.id, P.kategori.id));
    assert.deepEqual([jadwalB.company_id, jadwalP.company_id], [b, pusat]);
    assert.equal((await owner('POST', '/marketing-schedules', jadwal(B.brief.id, P.akun.id, B.kategori.id))).status, 400);
    assert.equal((await owner('POST', '/marketing-schedules', jadwal(B.brief.id, B.akun.id, P.kategori.id))).status, 400);
    assert.equal((await owner('PUT', `/marketing-schedules/${jadwalB.id}`, jadwal(P.brief.id, P.akun.id, P.kategori.id))).status, 400);
    const konten = (await created('/marketing-contents/generate', {
      brief_id: B.brief.id, account_ids: [B.akun.id], category_name: 'Kategori Baru', publish_at: new Date(Date.now() + 864e5).toISOString(),
    }))[0];
    assert.equal(konten.company_id, b);

    // cabang tidak bisa dipindah
    for (const [route, id] of [
      ['marketing-briefs', B.brief.id], ['marketing-asset-folders', B.folder.id],
      ['marketing-social-accounts', B.akun.id], ['marketing-content-categories', B.kategori.id],
    ]) {
      assert.equal((await owner('PUT', `/${route}/${id}`, { company_id: pusat })).status, 400, route);
    }

    const staf = await karyawan(await role('Staf', ['Brief & Aset', 'Pustaka Aset', 'Konten', 'Kategori Konten', 'Jadwal Tayang', 'Akun Sosial Media']), b);
    const routes = [
      '/marketing-briefs', '/marketing-asset-folders', '/marketing-social-accounts', '/marketing-schedules',
      '/marketing-contents', '/marketing-publications', '/marketing-content-categories',
    ];
    for (const route of routes) {
      const branches = async (call: typeof owner, query = '') =>
        [...new Set((await call('GET', route + query)).body.data.map((row: any) => row.company_id).filter(Boolean))];
      assert.deepEqual(await branches(owner, `?company_id=${b}`), [b], route);
      assert.deepEqual(await branches(staf.call), [b], route);
      assert.equal((await staf.call('GET', `${route}?company_id=${pusat}`)).status, 404, route);
    }
    assert.equal((await owner('GET', `/marketing-briefs?company_id=${b}`)).body.count_total, 1);

    // karyawan cabang B tidak bisa membuka atau memakai data Pusat
    assert.equal((await staf.call('GET', `/marketing-briefs/${P.brief.id}`)).status, 404);
    assert.equal((await staf.call('PUT', `/marketing-schedules/${jadwalP.id}`, jadwal(B.brief.id, B.akun.id, B.kategori.id))).status, 404);
    assert.equal((await staf.call('POST', '/marketing-schedules', jadwal(P.brief.id, P.akun.id, P.kategori.id))).status, 404);
    assert.equal((await staf.call('DELETE', `/marketing-content-categories/${P.kategori.id}`)).status, 404);
    assert.equal((await created('/marketing-briefs', { brand_name: 'Staf' }, staf.call)).company_id, b);
  });

  it('konten manual: brief disalin, gambar diunggah kembali, dan diambil alih AI Luma bila terlambat', async () => {
    const { owner, token } = await setup('Manual');
    const platform_id = await createMaster('SOCIAL_PLATFORMS', 'Platform Manual');
    for (const format of ['1080x1080', '1080x1350', '1080x1920']) await createMaster('CONTENT_FORMATS', format);
    const akun = (await owner('POST', '/marketing-social-accounts', { platform_id, publish_mode: 'manual', account_name: 'Toko' })).body.data;
    const brief = (await owner('POST', '/marketing-briefs', { brand_name: 'Kopi', brand_colors: ['#4e5bd6', '#061530'], hashtags: ['#kopi'], notes: 'Bahasa santai' })).body.data;
    const buat = async (body: object) => {
      const res = await owner('POST', '/marketing-contents/generate', { brief_id: brief.id, account_ids: [akun.id], category_name: 'Edukasi M', is_manual: true, ...body });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data[0];
    };
    const kerja = () => runServices("await require('./dist/worker/marketing-contents/maker-worker').marketingContentMakerWorker.run();");
    const slide = await buat({ media_type: 'carousel', slide_count: 3 });
    assert.equal((await owner('POST', '/marketing-contents/generate', { brief_id: brief.id, account_ids: [akun.id], category_name: 'Edukasi M', is_manual: true, media_type: 'video' })).status, 400);

    const { prompt } = (await owner('GET', `/marketing-contents/${slide.id}/brief`)).body.data;
    for (const isi of [/3 gambar slide/, /Bahasa santai/, /#4e5bd6/, /#kopi/, /giliran postingan ini: #4e5bd6/, /Topik: pilih sendiri/]) assert.match(prompt, isi);

    const gambar = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#4752e3' } }).png().toBuffer();
    const unggah = async (id: string, jumlah: number, caption: string) => {
      const form = new FormData();
      form.append('caption', caption);
      for (let index = 0; index < jumlah; index += 1) form.append('images', new Blob([new Uint8Array(gambar)], { type: 'image/png' }), `${index}.png`);
      const res = await fetch(`${URL}/api/marketing-contents/${id}/result`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, body: (await res.json()) as any };
    };
    assert.equal((await unggah(slide.id, 2, 'Halo')).status, 400);
    assert.equal((await unggah(slide.id, 3, '')).status, 400);
    const jadi = await unggah(slide.id, 3, 'Halo');
    assert.equal(jadi.status, 200, JSON.stringify(jadi.body));
    assert.deepEqual([jadi.body.data.status, jadi.body.data.slides.length, jadi.body.data.caption], ['draft', 3, 'Halo']);
    assert.equal((await unggah(slide.id, 3, 'Lagi')).status, 409);

    // AI Luma mengambil alih menjelang tayang; yang "segera setelah jadi" tetap menunggu
    const segera = await buat({});
    const dekat = await buat({ publish_at: new Date(Date.now() + 30 * 60e3).toISOString() });
    await query("UPDATE marketing_contents SET updated_at = now() - interval '2 hours' WHERE id IN (:ids)", { ids: [segera.id, dekat.id] });
    await kerja();
    const manual = async (id: string) => (await owner('GET', `/marketing-contents/${id}`)).body.data.is_manual;
    assert.deepEqual([await manual(segera.id), await manual(dekat.id)], [true, false]);
  });

  it('gambar sendiri diunggah sebagai slide atau Story, tanpa brief dan tanpa AI', async () => {
    const { owner, pusat, token } = await setup('Unggah');
    const platform = await createMaster('SOCIAL_PLATFORMS', 'Platform Unggah');
    await createMaster('CONTENT_FORMATS', '1080x1920');
    const akun = (await owner('POST', '/marketing-social-accounts', { platform_id: platform, publish_mode: 'manual', account_name: 'Toko' })).body.data;
    const publish_at = new Date(Date.now() + 864e5).toISOString();
    const upload = async (images: Buffer[], fields: Record<string, string>) => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ 'account_ids[]': akun.id, publish_at, ...fields })) form.append(key, value);
      images.forEach((image, index) => form.append('images', new Blob([new Uint8Array(image)], { type: 'image/png' }), `${index}.png`));
      const res = await fetch(`${URL}/api/marketing-contents/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      return { status: res.status, body: (await res.json()) as any };
    };
    const sizeOf = async (url: string) => {
      const { format, width, height } = await sharp(Buffer.from(await (await fetch(URL + new globalThis.URL(url).pathname)).arrayBuffer())).metadata();
      return [format, width, height];
    };

    // semua slide memakai rasio slide pertama, karena Instagram memotong sisanya
    const slide = await upload([await paint(1080, 1350), await paint(900, 600)], { placement: 'feed', caption: ' Halo ' });
    assert.equal(slide.status, 201, JSON.stringify(slide.body));
    assert.equal(slide.body.data.length, 1);
    const konten = slide.body.data[0];
    assert.deepEqual(
      [konten.media_type, konten.slide_count, konten.status, konten.caption, konten.company_id, konten.brief_id],
      ['carousel', 2, 'approved', 'Halo', pusat, null]
    );
    for (const { url } of konten.slides) assert.deepEqual(await sizeOf(url), ['jpeg', 1080, 1350]);
    assert.equal(konten.publications.length, 1);

    // satu gambar = postingan biasa; Story = satu konten per gambar, urut, tanpa caption
    assert.equal((await upload([await paint(800, 800)], { placement: 'feed' })).body.data[0].media_type, 'image');
    const story = (await upload([await paint(1080, 1920), await paint(800, 800)], { placement: 'story', caption: 'Halo' })).body.data;
    assert.deepEqual(story.map((row: any) => [row.media_type, row.caption]), [['story', null], ['story', null]]);
    assert.ok(story[0].publications[0].scheduled_at < story[1].publications[0].scheduled_at);
    assert.deepEqual(await sizeOf(story[1].result_url), ['jpeg', 1080, 1920]);

    assert.equal((await upload([], { placement: 'feed' })).status, 400);
    assert.equal((await upload([await paint(9, 9)], { placement: 'reels' })).status, 400);
    assert.equal((await upload([Buffer.from('bukan gambar')], { placement: 'feed' })).body.errors[0].message, 'Gambar ke-1 tidak bisa dibaca, pilih file lain');
    const kecil = await paint(9, 9);
    assert.equal((await upload(Array(11).fill(kecil), { placement: 'feed' })).body.errors[0].message, 'Maksimal 10 gambar sekali unggah');

    // tidak ada yang bisa dibuat ulang AI, dan menghapusnya ikut menghapus file slide
    assert.equal((await owner('POST', `/marketing-contents/${konten.id}/regenerate`)).status, 400);
    assert.equal((await owner('DELETE', `/marketing-contents/${konten.id}`)).status, 200);
    assert.equal((await fetch(URL + new globalThis.URL(konten.slides[1].url).pathname)).status, 404);
  });

  it('konten AI memakai pelajaran dari hasil postingan sebelumnya di platform yang sama', async () => {
    const { owner } = await setup('Evaluasi');
    const platform = await createMaster('SOCIAL_PLATFORMS', 'Platform Evaluasi');
    const brief = (await owner('POST', '/marketing-briefs', { brand_name: 'Luma Evaluasi', brand_colors: ['#4e5bd6'] })).body.data;
    const akun = (await owner('POST', '/marketing-social-accounts', { platform_id: platform, publish_mode: 'manual', account_name: 'Toko' })).body.data;
    const buat = async () => {
      const dibuat = await owner('POST', '/marketing-contents/generate', { brief_id: brief.id, account_ids: [akun.id], category_name: 'Tips' });
      assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const row = (await owner('GET', `/marketing-contents/${dibuat.body.data[0].id}`)).body.data;
        if (!['queued', 'generating'].includes(row.status)) return row;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error('konten tidak selesai dibuat');
    };
    const pertama = await buat();
    assert.equal(pertama.evaluation, null, 'belum ada hasil postingan');

    const db = openDatabase();
    await db.query(
      `INSERT INTO marketing_publications (id, social_account_id, content_id, status, scheduled_at, published_at, insights, user_id, owner_id, company_id, created_by, updated_by, created_at, updated_at)
       SELECT gen_random_uuid(), :akun, id, 'published', now(), now() - interval '2 days', jsonb_build_object('reach', 10 * n, 'interactions', n), user_id, owner_id, company_id, 'tes', 'tes', now(), now()
         FROM marketing_contents, generate_series(1, 6) n WHERE id = :id`,
      { replacements: { akun: akun.id, id: pertama.id } }
    );
    await db.close();
    const kedua = await buat();
    assert.equal(kedua.status, 'draft', kedua.error);
    assert.equal(kedua.evaluation, '- Edukasi paling ramai, interaksi 9');
    const milikKedua = chats.map((chat) => String(chat.messages[0].content)).filter((text) => text.includes(kedua.evaluation));
    assert.deepEqual(
      ['Kamu perencana', 'You are an art director', 'Kamu copywriter'].map((awal) => milikKedua.some((text) => text.startsWith(awal))),
      [true, true, true]
    );
  });

  it('slide buatan AI yang berhenti di tengah dilanjutkan tanpa mengulang slide yang sudah jadi', async () => {
    const { owner } = await setup('SlideAI');
    const platform = await createMaster('SOCIAL_PLATFORMS', 'Platform Slide');
    const brief = (await owner('POST', '/marketing-briefs', { brand_name: 'Luma', brand_colors: [SLIDE_COLOR] })).body.data;
    const akun = (await owner('POST', '/marketing-social-accounts', { platform_id: platform, publish_mode: 'manual', account_name: 'Toko' })).body.data;
    const input = { brief_id: brief.id, account_ids: [akun.id], category_name: 'Tips', prompt: 'Tips kasir', media_type: 'carousel' };
    assert.equal((await owner('POST', '/marketing-contents/generate', { ...input, slide_count: 9 })).status, 400);

    failImagePrompt = 'Rancangan 2';
    const dibuat = await owner('POST', '/marketing-contents/generate', { ...input, slide_count: 3 });
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    const { id } = dibuat.body.data[0];
    const finished = async () => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const row = (await owner('GET', `/marketing-contents/${id}`)).body.data;
        if (!['queued', 'generating'].includes(row.status)) return row;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error('konten tidak selesai dibuat');
    };
    const gagal = await finished();
    assert.equal(gagal.status, 'failed');
    assert.match(gagal.error, /^Slide 2 gagal dibuat: .*klik Lanjutkan/);
    assert.deepEqual(gagal.slides.map((row: any) => Boolean(row.url)), [true, false, false]);

    assert.equal((await owner('POST', `/marketing-contents/${id}/resume`)).status, 200);
    const jadi = await finished();
    assert.equal(jadi.status, 'draft', jadi.error);
    assert.equal(jadi.slides[0].url, gagal.slides[0].url);
    assert.ok(jadi.slides.every((row: any) => row.url) && jadi.result_url && jadi.caption);
    // slide berikutnya dibuat dengan melihat slide pertama, supaya tampilannya satu set
    const slideRequests = imageRequests.filter(isSlideTest);
    // slide 3 datang kotak, jadi dibuat ulang tanpa gambar contoh
    assert.deepEqual(
      slideRequests.map(({ url }) => url),
      ['/v1/images/generations', ...Array(3).fill('/v1/images/edits'), '/v1/images/generations']
    );
  });

  it('Audiens: dibaca dari platform, disimpan per hari, dan dibatasi per cabang', async () => {
    const { owner, cabang, role, karyawan } = await setup('Audiens');
    const [a, b] = [await cabang('A'), await cabang('B')];
    const [instagram, tiktok] = [await createMaster('SOCIAL_PLATFORMS', 'Instagram'), await createMaster('SOCIAL_PLATFORMS', 'TikTok')];
    const akun = async (platform_id: string, account_name: string) =>
      (await owner('POST', '/marketing-social-accounts', { platform_id, publish_mode: 'manual', account_name, company_id: a })).body.data.id;
    const [ig, tt] = [await akun(instagram, 'Toko IG'), await akun(tiktok, 'Toko TT')];

    const audiens = async (call = owner, query = '') => (await call('GET', `/marketing-audience${query}`)).body.data as any[];
    assert.deepEqual((await audiens()).map((row) => row.status), ['disconnected', 'unsupported']);
    assert.equal((await owner('POST', `/marketing-audience/${ig}/refresh`)).status, 400);
    assert.equal((await owner('POST', `/marketing-audience/${tt}/refresh`)).status, 400);

    // akun yang sudah login resmi, dengan snapshot minggu lalu dan dua konten yang sudah tayang
    process.env.ENCRYPTION_KEY = aiEnv.ENCRYPTION_KEY;
    const db = openDatabase();
    const run = (sql: string, replacements: object) => db.query(sql, { replacements: replacements as any });
    await run(`UPDATE marketing_social_accounts SET publish_mode = 'api', status = 'connected', external_id = 'ig-1', access_token = :token WHERE id = :ig`, {
      ig, token: encrypt('token'),
    });
    const [[{ owner_id }]] = (await run('SELECT owner_id FROM marketing_social_accounts WHERE id = :ig', { ig })) as any;
    await run(
      `INSERT INTO marketing_audience_snapshots (id, social_account_id, snapshot_date, status, followers, owner_id, company_id, updated_at)
       VALUES (gen_random_uuid(), :ig, :date, 'ready', 180, :owner_id, :a, now() - interval '7 days')`,
      { ig, a, owner_id, date: wibDate(new Date(Date.now() - 7 * 86400000)) }
    );
    const tayang = (external: string, age: string) =>
      run(
        `INSERT INTO marketing_publications (id, social_account_id, status, external_post_id, published_at, scheduled_at, user_id, owner_id, company_id, created_by, updated_by, created_at, updated_at)
         VALUES (gen_random_uuid(), :ig, 'published', :external, now() - CAST(:age AS interval), now(), :owner_id, :owner_id, :a, 'tes', 'tes', now(), now())`,
        { ig, a, owner_id, external, age }
      );
    await tayang('post-baru', '1 day');
    await tayang('post-lama', '60 days');
    // satu konten AI berkategori promo, satu unggahan sendiri tanpa kategori
    const kategori = (await owner('POST', '/marketing-content-categories', { name: 'Promo Audiens', company_id: a })).body.data.id;
    const konten = async (external: string, media_type: string, caption: string, category_id: string | null) => {
      const [[row]] = (await run(
        `INSERT INTO marketing_contents (id, platform_id, format_id, category_id, prompt, media_type, caption, status, user_id, owner_id, company_id, created_by, updated_by, created_at, updated_at)
         VALUES (gen_random_uuid(), :instagram, :instagram, :category_id, '', :media_type, :caption, 'approved', :owner_id, :owner_id, :a, 'tes', 'tes', now(), now())
         RETURNING id`,
        { instagram, category_id, media_type, caption, owner_id, a }
      )) as any;
      await run('UPDATE marketing_publications SET content_id = :id WHERE external_post_id = :external', { id: row.id, external });
    };
    await konten('post-baru', 'image', 'Diskon 20% akhir tahun', kategori);
    await konten('post-lama', 'carousel', 'Cara menghitung untung', null);

    const segar = await owner('POST', `/marketing-audience/${ig}/refresh`);
    assert.equal(segar.status, 200, JSON.stringify(segar.body));
    const { status, followers, followers_change, reach, demographics } = segar.body.data;
    assert.deepEqual([status, followers, followers_change, reach], ['ready', 200, 20, 30]);
    assert.deepEqual(demographics.followers.gender, [{ label: 'F', value: 150, percent: 75 }, { label: 'M', value: 50, percent: 25 }]);
    assert.equal((await owner('POST', `/marketing-audience/${ig}/refresh`)).status, 429);

    const posts = (await owner('GET', `/marketing-audience/posts?social_account_id=${ig}`)).body;
    assert.equal(posts.meta.total, 2);
    assert.equal(posts.data[0].insights.reach, 30);
    assert.equal(posts.data[1].insights, null);
    assert.ok(!metaRequests.some((route) => route.includes('post-lama')), 'postingan di atas 30 hari tidak dibaca lagi');

    const captions = async (query: string) =>
      (await owner('GET', `/marketing-audience/posts?${query}`)).body.data.map((row: any) => row.content.caption);
    assert.equal(posts.data[0].content.category.value_param, 'Promo Audiens');
    assert.deepEqual(await captions('search=UNTUNG'), ['Cara menghitung untung']);
    assert.deepEqual(await captions(`search=${encodeURIComponent('20%')}`), ['Diskon 20% akhir tahun']);
    assert.deepEqual(await captions(`category_id=${kategori}`), ['Diskon 20% akhir tahun']);
    assert.deepEqual(await captions('category_id=none'), ['Cara menghitung untung']);
    assert.deepEqual(await captions('media_type=carousel'), ['Cara menghitung untung']);
    assert.deepEqual(await captions(`media_type=carousel&category_id=${kategori}`), []);
    assert.equal((await owner('GET', '/marketing-audience/posts?category_id=salah')).status, 400);

    // dibaca lagi di hari yang sama memperbarui baris yang sama
    await run(`UPDATE marketing_audience_snapshots SET updated_at = now() - interval '1 hour' WHERE social_account_id = :ig`, { ig });
    assert.equal((await owner('POST', `/marketing-audience/${ig}/refresh`)).status, 200);
    const [[{ total }]] = (await run('SELECT count(*)::int AS total FROM marketing_audience_snapshots WHERE social_account_id = :ig', { ig })) as any;
    assert.equal(total, 2);
    await db.close();

    // izin yang tercatat waktu login tidak mencakup insight
    const izin = openDatabase();
    await izin.query(`UPDATE marketing_social_accounts SET scopes = 'instagram_basic' WHERE id = :ig`, { replacements: { ig } });
    await izin.query(`UPDATE marketing_audience_snapshots SET updated_at = now() - interval '1 hour' WHERE social_account_id = :ig`, { replacements: { ig } });
    await izin.close();
    assert.equal((await owner('POST', `/marketing-audience/${ig}/refresh`)).body.data.status, 'need_permission');

    const stafB = await karyawan(await role('Staf Audiens', ['Audiens']), b);
    assert.deepEqual(await audiens(stafB.call), []);
    assert.equal((await stafB.call('GET', '/marketing-audience/posts')).body.meta.total, 0);
    assert.equal((await stafB.call('POST', `/marketing-audience/${ig}/refresh`)).status, 404);
    const tanpaMenu = await karyawan(await role('Staf Lain', ['Konten']), a);
    assert.equal((await tanpaMenu.call('GET', '/marketing-audience')).status, 403);

    // akun yang diputus tidak menyisakan token di database
    assert.equal((await owner('DELETE', `/marketing-social-accounts/${ig}`)).status, 200);
    const putus = openDatabase();
    const [[sisa]] = (await putus.query('SELECT access_token, refresh_token, deleted_at FROM marketing_social_accounts WHERE id = :ig', { replacements: { ig } })) as any;
    await putus.close();
    assert.ok(sisa.deleted_at);
    assert.deepEqual([sisa.access_token, sisa.refresh_token], [null, null]);
  });

  it('supplier tersimpan di companies tanpa ikut terbaca sebagai cabang', async () => {
    const { owner, pusat, cabang, role, karyawan } = await setup('Pemasok');
    const b = await cabang('B');
    const isian = {
      company_id: b, name: ' Sumber Wangi ', contact_name: 'Rina', phone: '+62 812-3456-7890', email: 'sales@sumberwangi.co.id', address: 'Jl. Melati 1',
      bank_name: 'bca', bank_account_no: '123 456 7890', bank_account_name: 'Budi',
    };
    const dibuat = await owner('POST', '/suppliers', isian);
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    const { id, created_at, updated_at, ...supplier } = dibuat.body.data;
    assert.deepEqual(supplier, { ...isian, name: 'Sumber Wangi', phone: '081234567890', bank_name: 'BCA', bank_account_no: '1234567890', active: true });

    // tidak muncul dan tidak bisa dipakai sebagai cabang di mana pun
    const cabangs = (await owner('GET', '/cabangs?limit=100')).body;
    assert.deepEqual([cabangs.meta.total, cabangs.data.some((row: any) => row.id === id)], [2, false]);
    assert.ok(!(await owner('GET', '/companies')).body.data.some((row: any) => row.id === id));
    for (const route of [`/cabangs/${id}`, `/cabangs/${id}/summary`, `/companies/${id}`, `/suppliers/${b}`]) {
      assert.equal((await owner('GET', route)).status, 404, route);
    }
    assert.equal((await owner('PUT', `/cabangs/${id}`, { company_name: 'x' })).status, 404);
    assert.equal((await owner('DELETE', `/cabangs/${id}`)).status, 404);
    assert.equal((await owner('DELETE', `/suppliers/${b}`)).status, 404);
    assert.equal((await owner('POST', '/suppliers', { ...isian, name: 'X', company_id: id })).status, 404);
    assert.equal((await owner('GET', '/dashboard')).status, 200);

    const salah = async (body: object) => (await owner('POST', '/suppliers', { ...isian, name: 'Lain', ...body })).body.errors[0].field;
    assert.equal(await salah({ name: ' ' }), 'name');
    assert.equal(await salah({ name: 'sumber wangi' }), 'name');
    assert.equal(await salah({ phone: '123' }), 'phone');
    for (const wajib of ['contact_name', 'phone', 'address', 'bank_name', 'bank_account_no', 'bank_account_name']) {
      assert.equal(await salah({ [wajib]: ' ' }), wajib);
    }
    assert.equal(await salah({ bank_name: '', bank_account_no: '', bank_account_name: '' }), 'bank_name');
    assert.equal(await salah({ email: 'bukan email' }), 'email');
    assert.equal(await salah({ active: 'tidak' }), 'active');
    // nama yang sama boleh di cabang lain, dan email boleh kosong
    assert.equal((await owner('POST', '/suppliers', { ...isian, company_id: pusat, email: '', address: 'Jl. Mawar 2' })).status, 201);

    const cari = async (query: string) => (await owner('GET', `/suppliers?${query}`)).body.meta.total;
    assert.deepEqual([await cari(''), await cari(`company_id=${b}`), await cari('search=melati'), await cari('search=xyz')], [2, 1, 1, 0]);
    assert.equal(await cari('search=sumberwangi.co'), 1);
    assert.equal(await cari('search=rina'), 2);

    // dinonaktifkan tanpa mengubah isian lain, lalu bisa disaring
    const nonaktif = (await owner('PUT', `/suppliers/${id}`, { active: false })).body.data;
    assert.deepEqual([nonaktif.active, nonaktif.email, nonaktif.name], [false, isian.email, 'Sumber Wangi']);
    assert.deepEqual([await cari('active=true'), await cari('active=false')], [1, 1]);
    assert.equal((await owner('PUT', `/suppliers/${id}`, { active: true })).body.data.active, true);

    // isian yang tidak dikirim tetap; yang wajib tidak bisa dikosongkan
    const diubah = (await owner('PUT', `/suppliers/${id}`, { name: 'Sumber Wangi', email: '', address: 'Jl. Kenanga 3', company_id: pusat })).body.data;
    assert.deepEqual([diubah.address, diubah.email, diubah.phone, diubah.bank_name, diubah.company_id], ['Jl. Kenanga 3', null, '081234567890', 'BCA', b]);
    const kosong = await owner('PUT', `/suppliers/${id}`, { bank_name: '', bank_account_no: '', bank_account_name: '' });
    assert.deepEqual([kosong.status, kosong.body.errors[0].field], [400, 'bank_name']);

    const staf = await karyawan(await role('Pembelian', ['Supplier']), pusat);
    assert.equal((await staf.call('GET', '/suppliers')).body.meta.total, 1);
    assert.equal((await staf.call('GET', `/suppliers/${id}`)).status, 404);
    assert.equal((await staf.call('POST', '/suppliers', { ...isian, name: 'Y' })).status, 404);
    const kasir = await karyawan(await role('Kasir', ['Kasir']), b);
    assert.equal((await kasir.call('GET', '/suppliers')).status, 403);
    const lain = await setup('UsahaLain');
    assert.equal((await lain.owner('GET', `/suppliers/${id}`)).status, 404);

    assert.equal((await owner('DELETE', `/suppliers/${id}`)).status, 200);
    assert.equal((await owner('GET', `/suppliers/${id}`)).status, 404);
    // nama supplier yang sudah dihapus bisa dipakai lagi
    assert.equal((await owner('POST', '/suppliers', isian)).status, 201);
  });

  it('hanya cabang yang diizinkan owner yang terlihat dan bisa diisi', async () => {
    const { owner, cabang, role, karyawan, belanja } = await setup('Cabang');
    const [a, b, c] = [await cabang('A'), await cabang('B'), await cabang('C')];
    const milikA = (await owner('POST', '/purchases', belanja(a))).body.data.id;
    const milikC = (await owner('POST', '/purchases', belanja(c))).body.data.id;
    const staf = await karyawan(await role('Staf', ['Pengeluaran']), a, [b]);
    assert.deepEqual(staf.data.aksesCabang.map((row: any) => row.name).sort(), ['A', 'B']);

    const cabangs = await staf.call('GET', '/cabangs?limit=100');
    assert.deepEqual(cabangs.body.data.map((row: any) => row.company_name).sort(), ['A', 'B']);
    const ids = async () => (await staf.call('GET', '/purchases')).body.data.map((row: any) => row.id);
    assert.deepEqual(await ids(), [milikA]);
    // filter dari client tidak bisa membuka cabang lain
    const filter = encodeURIComponent(JSON.stringify([{ key: 'company_id', operator: 'equal', value: c }]));
    assert.equal((await staf.call('GET', `/purchases?filter=${filter}`)).body.meta.total, 0);

    assert.equal((await staf.call('GET', `/purchases/${milikC}`)).status, 404);
    assert.equal((await staf.call('DELETE', `/purchases/${milikC}`)).status, 404);
    assert.equal((await staf.call('PUT', `/purchases/${milikA}`, { company_id: c })).status, 404);
    assert.equal((await staf.call('POST', '/purchases', belanja(c))).status, 404);
    assert.equal((await staf.call('POST', '/purchases', belanja(b))).status, 201);

    // karyawan muncul di setiap cabang yang dipegangnya, bukan hanya cabang utamanya
    const hrd = await karyawan(await role('HRD', ['Karyawan']), b);
    const daftar = async (query = '') =>
      (await hrd.call('GET', `/karyawan?limit=100${query}`)).body.data.map((row: any) => row.id).sort();
    assert.deepEqual(await daftar(), [staf.id, hrd.id].sort());
    assert.deepEqual(await daftar(`&cabangId=${a}`), [staf.id]);
    assert.equal((await hrd.call('GET', `/karyawan/${staf.id}`)).status, 200);
    const diC = await karyawan(await role('Lain', ['Pengeluaran']), c);
    assert.equal((await hrd.call('GET', `/karyawan/${diC.id}`)).status, 404);

    // owner mengganti izinnya: langsung berlaku tanpa login ulang, tempat kerja selalu ikut
    const diubah = await owner('PUT', `/karyawan/${staf.id}`, { cabangIds: [c] });
    assert.deepEqual(diubah.body.data.aksesCabang.map((row: any) => row.name).sort(), ['A', 'C']);
    assert.deepEqual((await ids()).sort(), [milikA, milikC].sort());
    // satu cabang yang tidak dikenal membatalkan semuanya
    assert.equal((await owner('PUT', `/karyawan/${staf.id}`, { cabangIds: [b, crypto.randomUUID()] })).status, 404);
    // tidak dikirim berarti tidak berubah
    await owner('PUT', `/karyawan/${staf.id}`, { namaLengkap: 'Staf Baru' });
    assert.equal((await ids()).length, 2);
  });

  it('karyawan tidak bisa menaikkan aksesnya sendiri atau orang lain', async () => {
    const { owner, pusat, cabang, role, payload, karyawan } = await setup('Naik');
    const a = await cabang('A');
    const hrd = await role('HRD', ['Karyawan', 'Data Master']);
    const gudang = await role('Gudang', ['Inventory']);
    const staf = await karyawan(hrd, a);
    const diPusat = await karyawan(hrd, pusat);
    const orangGudang = await karyawan(gudang, a);

    assert.equal((await staf.call('POST', '/karyawan', payload(hrd, a))).status, 201);
    assert.equal((await staf.call('POST', '/karyawan', payload(hrd, a, [pusat]))).status, 403);
    assert.equal((await staf.call('POST', '/karyawan', payload(gudang, a))).status, 403);
    assert.equal((await staf.call('PUT', `/karyawan/${staf.id}`, { cabangIds: [pusat] })).status, 403);
    assert.equal((await staf.call('PATCH', `/karyawan/${orangGudang.id}/reset-password`, { password: 'Rahasia999!' })).status, 403);
    assert.equal((await staf.call('GET', `/karyawan/${diPusat.id}`)).status, 404);

    const menuId = (await owner('GET', '/flex-params/type/MENU_APP_LUMA?limit=100')).body.data[0].id;
    assert.equal((await staf.call('PUT', `/role-menu-permissions/${hrd}`, { flex_param_menu_id: [menuId] })).status, 403);
    assert.equal((await staf.call('PUT', `/flex-params/${hrd}`, { value_param: 'Bos' })).status, 403);
    assert.equal((await staf.call('DELETE', `/companies/${a}`)).status, 403);
    assert.equal((await staf.call('DELETE', `/cabangs/${a}`)).status, 403);

    const profil = await staf.call('PUT', '/users/profile', { full_name: 'Baru', role: 'Owner', company_id: pusat });
    assert.deepEqual([profil.status, profil.body.data.full_name, profil.body.data.role], [200, 'Baru', 'HRD']);
    // menu Karyawan ikut memakai nama barunya
    assert.equal((await owner('GET', `/karyawan/${staf.id}`)).body.data.namaLengkap, 'Baru');
    assert.equal((await owner('POST', '/flex-params', { type_param: 'ROLE_OWNER', value_param: 'owner' })).status, 400);
  });

  it('akun hanya terhubung ke usaha owner yang membuatnya', async () => {
    const { owner, pusat, role } = await setup('Terhubung');
    const lain = await setup('Lain');
    await role('Kasir', ['Kasir']);
    const { id: lainId } = (await lain.owner('GET', '/users/profile')).body.data;
    const { id: ownerId } = (await owner('GET', '/users/profile')).body.data;
    const akun = (name: string) => {
      const unique = `${name}${Date.now()}`;
      return { full_name: name, username: unique, email: `${unique}@example.com`, phone: randomPhone(), password: 'Rahasia123!', role: 'Kasir', agree: true };
    };

    const dibuat = await owner('POST', '/users', { ...akun('kasir'), company_id: pusat, header_id: lainId });
    assert.equal(dibuat.status, 201, JSON.stringify(dibuat.body));
    assert.equal(dibuat.body.data.header_id, ownerId);
    assert.equal((await owner('GET', `/users/${dibuat.body.data.id}`)).status, 200);
    assert.equal((await lain.owner('GET', `/users/${dibuat.body.data.id}`)).status, 403);

    const lepas = (await (await post('/api/users/register', akun('lepas'))).json()) as any;
    assert.equal((await api(lepas.data.access_token)('GET', '/payment-methods')).status, 403);
  });

  it('pengelola cabang hanya memegang cabangnya', async () => {
    const { owner, cabang, role, belanja } = await setup('Kelola');
    await role('Pengelola', ['Pengeluaran']);
    const lain = await cabang('Lain');
    const unique = `m${Date.now()}`;
    const manager = { username: unique, full_name: 'Mira', email: `${unique}@example.com`, password: 'Rahasia123!', role: 'Pengelola', phone: `08${Date.now()}` };
    const res = await owner('POST', '/cabangs', { company_name: 'Sendiri', address: 'x', phone: '081', open_time: '08:00', close_time: '20:00', manager });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const login = await post('/api/users/login', { email: manager.email, password: manager.password });
    const call = api(((await login.json()) as any).data.access_token);

    assert.equal((await call('POST', '/purchases', belanja(res.body.data.id))).status, 201);
    assert.equal((await call('POST', '/purchases', belanja(lain))).status, 404);
  });
});

describe('Chat AI', () => {
  const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
  const ask = async (token: string, input: Record<string, unknown>, files: [name: string, content: Buffer][] = []) => {
    const form = new FormData();
    Object.entries(input).forEach(([key, value]) => form.append(key, typeof value === 'string' ? value : JSON.stringify(value)));
    files.forEach(([name, content]) => form.append('files', new Blob([new Uint8Array(content)]), name));
    const res = await fetch(`${URL}/api/ai-analyst/chat`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const body = (await res.json()) as any;
    return res.status === 202 ? answerOf(token, body.data.answer_id) : { status: res.status, body };
  };
  /** Menanyakan jawabannya berkala seperti layar */
  const answerOf = async (token: string, id: string): Promise<{ status: number; body: any }> => {
    for (;;) {
      const answer = await api(token)('GET', `/ai-analyst/answers/${id}`);
      if (answer.body.data?.status !== 'processing') return answer;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  it('jawaban diambil terpisah, hanya oleh user yang bertanya', async () => {
    const { token } = await register('ChatTunggu');
    const call = api(token);
    const asked = await call('POST', '/ai-analyst/chat', { content: 'Omzet?' });
    assert.equal(asked.status, 202, JSON.stringify(asked.body));
    const { answer_id } = asked.body.data;
    assert.equal((await api((await register('ChatIntip')).token)('GET', `/ai-analyst/answers/${answer_id}`)).status, 404);
    const done = await answerOf(token, answer_id);
    assert.deepEqual([done.status, done.body.data.status, done.body.data.message.answer], [200, 'done', 'Jawaban AI']);
    assert.equal((await call('POST', '/ai-analyst/chat', { content: '' })).status, 400);

    aiAnswer = '';
    const failed = await ask(token, { content: 'Lagi' }).finally(() => (aiAnswer = 'Jawaban AI'));
    assert.deepEqual([failed.status, failed.body.message], [503, 'AI tidak mengembalikan jawaban']);
  });

  it('AI yang limit atau gangguan dijelaskan tanpa pesan teknis penyedianya', async () => {
    const { token } = await register('ChatLimit');
    const cases = [
      { status: 400, message: '[429]: You exceeded your current quota', expected: [429, 'ai_limit', 'Batas pemakaian AI sedang habis. Silakan coba beberapa saat lagi.'] },
      { status: 503, message: 'overloaded', expected: [503, 'ai_unavailable', 'AI sedang tidak bisa dipakai. Silakan coba beberapa saat lagi.'] },
      { status: 400, message: 'maximum context length', expected: [400, undefined, 'AI: maximum context length'] },
    ];
    try {
      for (const { expected, ...failure } of cases) {
        aiFailure = failure;
        const { status, body } = await ask(token, { content: 'Omzet?' });
        assert.deepEqual([status, body.code, body.message], expected);
      }
    } finally {
      aiFailure = null;
    }
    assert.equal((await api(token)('GET', '/ai-analyst/chats')).body.meta.total, 0, 'yang gagal tidak masuk riwayat');
  });

  it('9Router bawaan hanya menjawab selama jatah coba, akun AI milik usaha tidak dihitung', async () => {
    const { token } = await register('ChatJatah');
    const tanya = () => ask(token, { content: 'Omzet?' });
    try {
      hasAIAccount = true;
      assert.equal((await tanya()).status, 200);
      hasAIAccount = false;
      aiFailure = { status: 503, message: 'overloaded' };
      assert.equal((await tanya()).status, 503);
      aiFailure = null;
      // jawaban akun sendiri dan yang gagal tidak mengurangi jatah
      for (let i = 0; i < 20; i += 1) assert.equal((await tanya()).status, 200, `jatah ke-${i + 1}`);
      assert.equal(lastChat.source, 'account-first');

      const habis = await tanya();
      assert.deepEqual([habis.status, habis.body.code, lastChat.source], [402, 'ai_trial_used', 'account-only']);
      assert.match(habis.body.message, /Jatah coba AI gratis sudah habis/);

      hasAIAccount = true;
      assert.equal((await tanya()).status, 200, 'akun sendiri tetap bisa dipakai');
    } finally {
      aiFailure = null;
      hasAIAccount = false;
    }
  });

  it('melanjutkan obrolan dari server, dengan lampiran lama yang dikirim ulang', async () => {
    const { token } = await register('Chat');
    const files: [string, Buffer][] = [['nota.png', PNG], ['Daftar harga é.md', Buffer.from('# Kopi')]];
    const first = await ask(token, { content: 'Baca ini' }, files);
    assert.deepEqual([first.status, first.body.data?.message.answer], [200, 'Jawaban AI'], JSON.stringify(first.body));
    assert.deepEqual(first.body.data.message.attachments, ['nota.png', 'Daftar harga é.md']);
    const sent = [
      { type: 'text', text: 'Baca ini' },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } },
      { type: 'file', file: { filename: 'Daftar harga é.md', file_data: `data:text/markdown;base64,${Buffer.from('# Kopi').toString('base64')}` } },
    ];
    assert.deepEqual(lastChat.messages[1].content, sent);

    const { chat_id, message } = first.body.data;
    const next = await ask(token, { chat_id, content: '', file_message_ids: [message.id, message.id, ''] }, [...files, ['stok.csv', Buffer.from('a,b')]]);
    assert.equal(next.body.data.chat_id, chat_id);
    const [, question, answer, last] = lastChat.messages;
    assert.deepEqual([question.content, answer.content], [sent, 'Jawaban AI']);
    assert.deepEqual([last.content[0].type, last.content[1].file.filename], ['text', 'stok.csv']);

    // dibuka lagi nanti: isi lampirannya sudah tidak ada, AI hanya tahu namanya
    await ask(token, { chat_id, content: 'Lanjut' });
    assert.match(lastChat.messages[1].content, /^Baca ini\n\(Lampiran: nota.png, Daftar harga é.md\. Isinya/);
    assert.equal(lastChat.messages.at(-1).content, 'Lanjut');
  });

  it('menyimpan riwayat milik user sendiri: daftar, cari, buka, hapus', async () => {
    const { token } = await register('ChatRiwayat');
    const call = api(token);
    const orangLain = api((await register('ChatLain')).token);
    const res = await fetch(`${URL}/api/ai-analyst/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ content: 'Halo' }),
    });
    const { chat_id } = (await answerOf(token, ((await res.json()) as any).data.answer_id)).body.data;
    assert.equal(lastChat.messages[1].content, 'Halo');
    await ask(token, { content: `Laporan 100% ${'panjang '.repeat(20)}` });
    await ask(token, { chat_id, content: 'Lagi' });

    const list = await call('GET', '/ai-analyst/chats');
    assert.deepEqual([list.body.meta.total, list.body.data[0].title, list.body.data[1].title.length], [2, 'Halo', 60]);
    assert.equal((await call('GET', `/ai-analyst/chats?search=${encodeURIComponent('100%')}`)).body.meta.total, 1);

    const detail = (await call('GET', `/ai-analyst/chats/${chat_id}`)).body.data;
    assert.deepEqual([detail.messages.map((m: any) => m.question), detail.has_more], [['Halo', 'Lagi'], false]);
    const older = await call('GET', `/ai-analyst/chats/${chat_id}?before=${detail.messages[1].created_at}`);
    assert.deepEqual(older.body.data.messages.map((m: any) => m.question), ['Halo']);

    assert.equal((await orangLain('GET', '/ai-analyst/chats')).body.meta.total, 0);
    assert.equal((await orangLain('GET', `/ai-analyst/chats/${chat_id}`)).status, 404);
    assert.equal((await orangLain('DELETE', `/ai-analyst/chats/${chat_id}`)).status, 404);

    assert.equal((await call('DELETE', `/ai-analyst/chats/${chat_id}`)).status, 200);
    assert.equal((await call('GET', `/ai-analyst/chats/${chat_id}`)).status, 404);
    assert.equal((await ask(token, { chat_id, content: 'Lagi' })).status, 404);
    assert.equal((await call('GET', '/ai-analyst/chats')).body.meta.total, 1);
  });

  it('meringkas bagian lama obrolan panjang dan mengirimnya sebagai ingatan', async () => {
    const { token } = await register('ChatPanjang');
    aiAnswer = 'x'.repeat(14000);
    let chat_id: string | undefined;
    try {
      for (const content of ['satu', 'dua', 'tiga']) {
        chat_id = (await ask(token, { ...(chat_id && { chat_id }), content })).body.data.chat_id;
      }
    } finally {
      aiAnswer = 'Jawaban AI';
    }
    for (let i = 0; i < 50 && !chats.some(isSummary); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    const summary = chats.find(isSummary);
    assert.equal(summary.tool_choice, 'none');
    assert.match(summary.messages[1].content, /User: satu[\s\S]*User: dua/);
    assert.doesNotMatch(summary.messages[1].content, /User: tiga/);

    await new Promise((resolve) => setTimeout(resolve, 200));
    await ask(token, { chat_id: chat_id!, content: 'empat' });
    const [system, ...rest] = lastChat.messages;
    assert.match(system.content, /RINGKASAN$/);
    assert.deepEqual(rest.filter((m: any) => m.role === 'user').map((m: any) => m.content), ['tiga', 'empat']);
    assert.equal((await api(token)('GET', `/ai-analyst/chats/${chat_id}`)).body.data.messages.length, 4);
  });

  it('memisahkan file yang ditulis AI dari jawabannya dan mengubahnya menjadi file asli', async () => {
    const { token } = await register('ChatFile');
    const content = '# Pengeluaran\n\n| Supplier | Total |\n|---|---|\n| Sumber | Rp 1.250.000 |';
    aiAnswer = `Ini laporannya.\n<file name="laporan.xlsx">\n${content}\n</file>`;
    const res = await ask(token, { content: 'Buatkan laporan excel' }).finally(() => (aiAnswer = 'Jawaban AI'));
    const { answer, files } = res.body.data.message;
    assert.deepEqual({ answer, files }, { answer: 'Ini laporannya.', files: [{ name: 'laporan.xlsx', content }] });

    const download = (name: string, text: string, auth = token) =>
      fetch(`${URL}/api/ai-analyst/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth}` },
        body: JSON.stringify({ name, content: text }),
      });
    // byte pertama tiap format: PDF, lalu zip untuk Word dan Excel
    for (const [name, type, start] of [
      ['laporan.pdf', 'application/pdf', '%PDF'],
      ['laporan.docx', 'wordprocessingml', 'PK'],
      ['laporan.xlsx', 'spreadsheetml', 'PK'],
      ['laporan.csv', 'text/csv', '\uFEFF"Supplier","Total"\r\n"Sumber","1250000"'],
      ['laporan.md', 'text/markdown', '# Pengeluaran'],
    ]) {
      const file = await download(name, content);
      assert.equal(file.status, 200, name);
      assert.ok(file.headers.get('content-type')!.includes(type), name);
      assert.ok(file.headers.get('content-disposition')!.includes(name), name);
      assert.ok(Buffer.from(await file.arrayBuffer()).subarray(0, Buffer.byteLength(start)).equals(Buffer.from(start)), name);
    }
    assert.equal((await download('laporan.pdf', ' ')).status, 400);
    assert.equal((await download('laporan.pdf', content, 'salah')).status, 401);
  });

  it('menolak file yang tidak didukung, foto palsu, file terlalu besar, dan jumlah yang tidak cocok', async () => {
    const { token } = await register('ChatTolak');
    const one = { content: 'Baca' };
    const rejected: [Record<string, unknown>, [string, Buffer][], RegExp][] = [
      [one, [['program.exe', PNG]], /tidak didukung/],
      [one, [['lama.xls', PNG]], /xlsx/],
      [one, [['foto.png', Buffer.from('bukan foto')]], /bukan foto/],
      [one, [['besar.pdf', Buffer.alloc(10 * 1024 * 1024 + 1)]], /maksimal 10 MB/],
      [{ ...one, file_message_ids: [''] }, [], /tidak lengkap/],
      [{ content: ' ' }, [], /kosong/],
      [{ content: 'x'.repeat(12001) }, [], /Maksimal 12000/],
    ];
    for (const [input, files, message] of rejected) {
      const res = await ask(token, input, files);
      assert.equal(res.status, 400);
      assert.match(res.body.errors[0].message, message);
    }
  });
});

describe('AI Connect', () => {
  it('menyimpan dan mengganti API key ChatGPT lewat middleware, tanpa mengirimnya balik', async () => {
    const { token } = await register('KunciAI');
    const save = (body: object) => api(token)('PUT', '/ai-connector/api-key', body);
    const provider_id = 'chatgpt';

    for (const [body, field] of [[{ api_key: 'sk-a' }, 'provider_id'], [{ provider_id }, 'api_key'], [{ provider_id, api_key: 'x'.repeat(1001) }, 'api_key']] as const) {
      const res = await save(body);
      assert.deepEqual([res.status, res.body.errors[0].field], [400, field]);
    }
    const rejected = await save({ provider_id, api_key: 'sk-salah' });
    assert.deepEqual([rejected.status, rejected.body.message], [400, 'API key ditolak ChatGPT']);

    aiAccountCalls.length = 0;
    const saved = await save({ provider_id, api_key: ' sk-satu ' });
    assert.equal(saved.status, 200);
    assert.doesNotMatch(JSON.stringify(saved.body), /sk-satu/);
    await save({ provider_id, api_key: 'sk-dua' });
    assert.deepEqual(aiAccountCalls, [
      { method: 'POST', url: '/api/ai/accounts', body: { provider_id, name: 'API key', api_key: 'sk-satu' } },
      { method: 'PATCH', url: '/api/ai/accounts/akun-1', body: { api_key: 'sk-dua', enabled: true } },
    ]);
  });
});

describe('Luma MCP', () => {
  const MCP_URL = 'https://api.luma.test/mcp';
  const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
  const toolsList = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

  const callMcp = (headers: Record<string, string>) =>
    fetch(`${URL}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(toolsList) });
  const withKeyHeader = (key: string) => fetch(`${URL}/api/products`, { headers: { 'X-Api-Key': key } });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const userIdOf = (token: string): string => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).user_id;
  const contextOf = () => JSON.parse(Buffer.from((lastMcpRequest!.headers['x-luma-context'] as string).split('.')[1]!, 'base64url').toString());

  const registerClient = async (redirect_uris: string[], client_name = 'Claude') => {
    const res = await post('/oauth/register', { client_name, redirect_uris });
    return { status: res.status, body: (await res.json()) as any };
  };
  const token = async (params: Record<string, string>) => {
    const res = await fetch(`${URL}/oauth/token`, { method: 'POST', body: new URLSearchParams(params) });
    return { status: res.status, body: (await res.json()) as any };
  };
  // dari klik Connect di aplikasi AI sampai halaman Izinkan terbuka
  const askPermission = async (client_id: string, redirect_uri: string, extra: Record<string, string> = {}) => {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const query = new URLSearchParams({
      client_id, redirect_uri, response_type: 'code', state: 'st&1', resource: MCP_URL,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...extra,
    });
    const res = await fetch(`${URL}/oauth/authorize?${query}`, { redirect: 'manual' });
    const location = res.headers.get('location');
    return { status: res.status, location, request: location ? new globalThis.URL(location).searchParams.get('request')! : '', verifier };
  };

  it('key mengenali Owner tanpa membocorkan key backend, dan langsung mati saat diputuskan', async () => {
    const { token: jwt, account } = await register('McpKey');
    const call = api(jwt);
    assert.equal((await call('POST', '/mcp-connections', { name: ' ' })).status, 400);
    const created = (await call('POST', '/mcp-connections', { name: 'Laptop' })).body.data;
    assert.match(created.key, /^luma_[\w-]{43}$/);

    const list = await call('GET', '/mcp-connections');
    assert.equal(list.body.data.url, MCP_URL);
    assert.equal(list.body.data.connections[0].key_prefix, created.key.slice(0, 12));
    assert.ok(!JSON.stringify(list.body).includes(created.key));
    assert.ok(!JSON.stringify(list.body).includes('secret_hash'));

    // header yang mengaku usaha lain tidak ikut diteruskan
    const res = await callMcp({ 'X-Api-Key': created.key, 'X-Luma-Context': 'palsu', 'X-Owner-Id': 'orang-lain', 'Mcp-Protocol-Version': '2025-11-25' });
    assert.equal(res.status, 200);
    // tool backend menyusul tool luma-mcp
    assert.deepEqual(((await res.json()) as any).result.tools.map(({ name }: any) => name), ['luma_api_endpoints', 'luma_api_read', 'luma_content_evaluation']);
    assert.deepEqual(lastMcpRequest!.body, toolsList);
    assert.equal(lastMcpRequest!.headers['x-api-key'], aiEnv.LUMA_MCP_API_KEY);
    assert.equal(lastMcpRequest!.headers['x-owner-id'], undefined);
    assert.equal(lastMcpRequest!.headers['mcp-protocol-version'], '2025-11-25');
    const { owner_id, env, email } = contextOf();
    assert.deepEqual({ owner_id, env, email }, { owner_id: userIdOf(jwt), env: 'dev', email: account.email });
    assert.ok((await call('GET', '/mcp-connections')).body.data.connections[0].last_used_at);
    assert.equal((await callMcp(bearer(created.key))).status, 200);

    // key backend yang salah bukan salah user
    lumaMcpStatus = 401;
    assert.equal((await callMcp({ 'X-Api-Key': created.key }).finally(() => (lumaMcpStatus = 200))).status, 502);

    const lain = api((await register('McpLain')).token);
    assert.equal((await lain('GET', '/mcp-connections')).body.data.connections.length, 0);
    assert.equal((await lain('DELETE', `/mcp-connections/${created.id}`)).status, 404);
    assert.equal((await call('DELETE', `/mcp-connections/${created.id}`)).status, 200);
    assert.equal((await callMcp({ 'X-Api-Key': created.key })).status, 401);
  });

  it('tanpa login memberi petunjuk halaman login, dan token Luma biasa tidak laku', async () => {
    const { token: jwt } = await register('McpTanpa');
    for (const headers of [{}, bearer(jwt), { 'X-Api-Key': 'luma_salah' }]) {
      const res = await callMcp(headers as Record<string, string>);
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('www-authenticate'), 'Bearer resource_metadata="https://api.luma.test/.well-known/oauth-protected-resource/mcp"');
    }
    const resource = (await (await fetch(`${URL}/.well-known/oauth-protected-resource/mcp`)).json()) as any;
    assert.equal(resource.resource, MCP_URL);
    const server = (await (await fetch(`${URL}/.well-known/oauth-authorization-server`)).json()) as any;
    assert.equal(resource.authorization_servers[0], server.issuer);
    assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  });

  it('login Luma: Izinkan, tukar kode sekali pakai, perbarui token, lalu putuskan', async () => {
    const { token: jwt, account } = await register('McpLogin');
    const call = api(jwt);
    const { client_id } = (await registerClient([CALLBACK])).body;
    const { status, location, request, verifier } = await askPermission(client_id, CALLBACK);
    assert.equal(status, 302);
    assert.ok(location!.startsWith('https://app.luma.test/hubungkan-ai?request='));
    const asked = await call('GET', `/mcp-connections/authorization?request=${request}`);
    const { modules, ...app } = asked.body.data;
    assert.ok(modules.some((row: any) => row.key === 'marketing' && row.writable));
    assert.deepEqual(app, { client_name: 'Claude', redirect_host: 'claude.ai', is_local: false, account_email: account.email });

    const denied = new globalThis.URL((await call('POST', '/mcp-connections/authorization', { request, allow: false })).body.data.redirect_url);
    assert.equal(denied.searchParams.get('error'), 'access_denied');
    assert.equal((await call('GET', '/mcp-connections')).body.data.connections.length, 0);

    const back = new globalThis.URL((await call('POST', '/mcp-connections/authorization', { request, allow: true, modules: { promos: 'write' } })).body.data.redirect_url);
    assert.equal(`${back.origin}${back.pathname}`, CALLBACK);
    assert.equal(back.searchParams.get('state'), 'st&1');
    const code = back.searchParams.get('code')!;
    assert.equal((await callMcp(bearer(code))).status, 401);

    const exchange = { grant_type: 'authorization_code', code, client_id, redirect_uri: CALLBACK, code_verifier: verifier };
    assert.equal((await token({ ...exchange, code_verifier: 'salah' })).body.error, 'invalid_grant');
    const both = await Promise.all([token(exchange), token(exchange)]);
    assert.deepEqual(both.map((res) => res.status).sort(), [200, 400]);
    const first = both.find((res) => res.status === 200)!.body;
    assert.equal((await callMcp(bearer(first.access_token))).status, 200);
    assert.equal(contextOf().owner_id, userIdOf(jwt));
    assert.equal((await callMcp(bearer(first.refresh_token))).status, 401);
    // token untuk AI hanya laku di /mcp
    assert.equal((await api(first.access_token)('GET', '/products')).status, 401);

    const refreshWith = (refresh_token: string, id = client_id) => token({ grant_type: 'refresh_token', refresh_token, client_id: id });
    assert.equal((await refreshWith(first.refresh_token, (await registerClient([CALLBACK])).body.client_id)).body.error, 'invalid_grant');
    const second = await refreshWith(first.refresh_token);
    assert.equal(second.status, 200);
    assert.equal((await refreshWith(first.refresh_token)).body.error, 'invalid_grant');

    const [connection] = (await call('GET', '/mcp-connections')).body.data.connections;
    assert.deepEqual([connection.name, connection.type, connection.modules.promos, connection.modules.products], ['Claude', 'login', 'write', 'read']);
    await call('DELETE', `/mcp-connections/${connection.id}`);
    assert.equal((await callMcp(bearer(second.body.access_token))).status, 401);
    assert.equal((await refreshWith(second.body.refresh_token)).body.error, 'invalid_grant');
  });

  describe('AI memakai API Luma', () => {
    const rpc = async (key: string, method: string, params?: object) => {
      const res = await fetch(`${URL}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': key },
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
      });
      return ((await res.json()) as any).result;
    };
    const tool = async (key: string, name: string, args: object = {}) => {
      const result = await rpc(key, 'tools/call', { name, arguments: args });
      const [first] = result.content;
      return { isError: Boolean(result.isError), content: result.content, data: first.type === 'text' ? JSON.parse(first.text.startsWith('[') || first.text.startsWith('{') ? first.text : JSON.stringify(first.text)) : null };
    };
    const toolNames = async (key: string) => (await rpc(key, 'tools/list')).tools.map(({ name }: any) => name);
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1350"><rect width="1080" height="1350" fill="#4752e3"/><text x="90" y="300" font-family="Inter" font-weight="800" font-size="90" fill="#fff">Halo</text></svg>';

    it('bawaannya hanya membaca; izin ubah berlaku per data dan langsung', async () => {
      const call = api((await register('McpIzin')).token);
      const { id, key, modules } = (await call('POST', '/mcp-connections', { name: 'Claude' })).body.data;
      assert.deepEqual([modules.products, modules.marketing], ['read', 'read']);
      assert.deepEqual(await toolNames(key), ['luma_api_endpoints', 'luma_api_read', 'luma_content_evaluation']);

      const kategori = { method: 'POST', path: '/flex-params', body: { type_param: 'CATEGORY_OWNER', value_param: 'Minuman' } };
      assert.equal((await tool(key, 'luma_api_write', kategori)).isError, true);
      assert.equal((await call('PUT', `/mcp-connections/${id}/access`, { modules: { employees: 'write' } })).status, 400);
      assert.equal((await call('PUT', `/mcp-connections/${id}/access`, { modules: { master: 'write' } })).status, 200);
      assert.ok((await toolNames(key)).includes('luma_api_write'));
      assert.ok(!(await toolNames(key)).includes('luma_post_images'));

      const dibuat = await tool(key, 'luma_api_write', kategori);
      assert.equal(dibuat.isError, false, JSON.stringify(dibuat.data));
      assert.equal(dibuat.data.data.created_by, 'AI: Claude');
      const dibaca = await tool(key, 'luma_api_read', { path: '/flex-params/type/CATEGORY_OWNER', query: { limit: 5 } });
      assert.deepEqual(dibaca.data.data.map((row: any) => row.value_param), ['Minuman']);
      const produk = await tool(key, 'luma_api_write', { method: 'POST', path: '/products', body: {} });
      assert.match(produk.data.message, /hanya boleh membaca Produk/);
      const izin = (await tool(key, 'luma_api_endpoints')).data;
      assert.equal(izin.find((row: any) => row.module === 'master').access, 'write');
      assert.ok(izin.find((row: any) => row.module === 'products').endpoints.every((line: string) => line.startsWith('GET ')));

      const lain = api((await register('McpIzinLain')).token);
      assert.equal((await lain('PUT', `/mcp-connections/${id}/access`, { modules: { master: 'write' } })).status, 404);
      // key MCP sendiri tetap tidak laku di /api
      assert.equal((await withKeyHeader(key)).status, 401);
    });

    it('tidak bisa membuka alamat di luar daftar', async () => {
      const call = api((await register('McpTutup')).token);
      const { key } = (await call('POST', '/mcp-connections', { name: 'Claude', modules: { products: 'write' } })).body.data;
      for (const path of ['/users/profile', '/api-keys', '/products/../payment-gateway', 'http://jahat.test/', '//jahat.test/products', '']) {
        assert.equal((await tool(key, 'luma_api_read', { path })).isError, true, path);
      }
      assert.equal((await tool(key, 'luma_api_read', { path: '/api/products?limit=1' })).isError, false);
    });

    it('menggambar SVG dan menjadwalkannya sebagai slide', async () => {
      const { token: jwt } = await register('McpGambar');
      const call = api(jwt);
      const { key } = (await call('POST', '/mcp-connections', { name: 'Claude', modules: { marketing: 'write' } })).body.data;
      const platform_id = await createMaster('SOCIAL_PLATFORMS', 'Instagram');
      const akun = (await call('POST', '/marketing-social-accounts', { platform_id, publish_mode: 'manual', account_name: 'Toko' })).body.data;

      const preview = await tool(key, 'luma_preview_images', { svgs: [SVG], placement: 'feed' });
      assert.deepEqual([preview.content[0].type, preview.content[0].mimeType], ['image', 'image/jpeg']);
      const luar = SVG.replace('</svg>', '<image href="https://jahat.test/a.png" width="10" height="10"/></svg>');
      assert.match(JSON.stringify((await tool(key, 'luma_preview_images', { svgs: [luar], placement: 'feed' })).data), /bukan file di Luma/);

      const post = { svgs: [SVG, SVG], placement: 'feed', account_ids: [akun.id], caption: 'Halo' };
      assert.match(JSON.stringify((await tool(key, 'luma_post_images', post)).data), /Waktu tayang wajib/);
      const publish_at = new Date(Date.now() + 864e5).toISOString();
      const hasil = await tool(key, 'luma_post_images', { ...post, publish_at });
      assert.equal(hasil.isError, false, JSON.stringify(hasil.data));
      const [konten] = hasil.data.data;
      assert.deepEqual([konten.media_type, konten.slides.length, konten.caption, konten.created_by], ['carousel', 2, 'Halo', 'AI: Claude']);
    });

    it('membuat konten yang diminta Luma: dipanggil, mengirim hasil, dan diambil alih bila gagal', async () => {
      const call = api((await register('McpPembuat')).token);
      const { id, key } = (await call('POST', '/mcp-connections', { name: 'Claude' })).body.data;
      const callback = { url: 'https://api.anthropic.com/v1/claude_code/routines/trig_01Tes/fire', token: 'token-rahasia' };
      assert.equal((await call('PUT', `/mcp-connections/${id}/callback`, { ...callback, url: 'https://jahat.test/trig_01Tes/fire' })).status, 400);
      assert.equal((await call('PUT', `/mcp-connections/${id}/callback`, callback)).status, 200);
      assert.deepEqual((await call('GET', '/marketing-contents/makers')).body.data, []);
      await call('PUT', `/mcp-connections/${id}/access`, { modules: { marketing: 'write' } });
      assert.deepEqual((await call('GET', '/marketing-contents/makers')).body.data, [{ id, name: 'Claude', has_callback: true }]);
      const list = await call('GET', '/mcp-connections');
      assert.equal(list.body.data.connections[0].has_callback, true);
      assert.ok(!JSON.stringify(list.body).includes('callback_token'));

      for (const format of ['1080x1350', '1080x1920']) await createMaster('CONTENT_FORMATS', format);
      const brief = (await call('POST', '/marketing-briefs', { brand_name: 'Luma', brand_colors: ['#4e5bd6'], notes: 'Bahasa santai' })).body.data;
      const platform_id = await createMaster('SOCIAL_PLATFORMS', 'Instagram');
      const akun = (await call('POST', '/marketing-social-accounts', { platform_id, publish_mode: 'manual', account_name: 'Toko' })).body.data;
      const isi = { brief_id: brief.id, account_ids: [akun.id], category_name: 'Edukasi P', mcp_connection_id: id, publish_at: new Date(Date.now() + 864e5).toISOString() };
      const buat = async (body: object) => {
        const res = await call('POST', '/marketing-contents/generate', { ...isi, ...body });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        return res.body.data[0];
      };
      const konten = async (contentId: string) => (await call('GET', `/marketing-contents/${contentId}`)).body.data;
      const kerja = async () => {
        await query("UPDATE marketing_contents SET updated_at = now() - interval '1 minute' WHERE status = 'queued' AND mcp_connection_id = :id", { id });
        await runServices("await require('./dist/worker/marketing-contents/maker-worker').marketingContentMakerWorker.run();");
      };
      assert.equal((await call('POST', '/marketing-contents/generate', { ...isi, media_type: 'video' })).status, 400);

      const slide = await buat({ media_type: 'carousel', slide_count: 3 });
      const cerita = await buat({ media_type: 'story', prompt: 'Buka lebih pagi' });
      assert.deepEqual([slide.status, slide.maker.name], ['queued', 'Claude']);
      await kerja();
      const calls = () => claudeCalls.filter(({ url }) => url === '/v1/claude_code/routines/trig_01Tes/fire');
      assert.equal(calls().length, 1, JSON.stringify(calls()));
      assert.equal(calls()[0]!.authorization, 'Bearer token-rahasia');
      assert.match(calls()[0]!.text, /2 konten/);
      await kerja();
      assert.equal(calls().length, 1, JSON.stringify(calls()));

      const [permintaan] = (await tool(key, 'luma_content_requests')).data;
      assert.deepEqual([permintaan.brief.brand_name, permintaan.brief.notes], ['Luma', 'Bahasa santai']);
      assert.deepEqual(permintaan.contents.map((row: any) => [row.media_type, row.images, row.topic]).sort(), [['carousel', 3, null], ['story', 1, 'Buka lebih pagi']]);

      const kirim = (args: object) => tool(key, 'luma_submit_content', { content_id: slide.id, svgs: [SVG, SVG, SVG], caption: 'Halo #luma', topic: 'Catat stok', ...args });
      assert.match(JSON.stringify((await kirim({ svgs: [SVG] })).data), /butuh 3 gambar/);
      assert.match(JSON.stringify((await kirim({ caption: '' })).data), /Caption wajib/);
      assert.match(JSON.stringify((await kirim({ topic: '' })).data), /topik/);
      const lain = (await api((await register('McpPembuatLain')).token)('POST', '/mcp-connections', { name: 'X', modules: { marketing: 'write' } })).body.data;
      assert.equal((await tool(lain.key, 'luma_submit_content', { content_id: slide.id, svgs: [SVG, SVG, SVG], caption: 'x', topic: 'x' })).isError, true);
      assert.equal((await kirim({})).isError, false);
      assert.equal((await kirim({})).isError, true);
      const jadi = await konten(slide.id);
      assert.deepEqual([jadi.status, jadi.slides.length, jadi.caption, jadi.prompt, jadi.image_model], ['draft', 3, 'Halo #luma', 'Catat stok', 'AI: Claude']);
      assert.ok(jadi.result_url && jadi.slides.every((row: any) => row.url));

      // dipanggil tetapi diam: AI Luma mengambil alih, dan sebabnya terlihat Owner
      await query("UPDATE marketing_contents SET mcp_called_at = now() - interval '3 hours' WHERE id = :id", { id: cerita.id });
      await kerja();
      const alih = await konten(cerita.id);
      assert.equal(alih.mcp_connection_id, null);
      assert.match((await call('GET', '/mcp-connections')).body.data.connections[0].callback_error, /tidak mengirim hasil/);

      claudeStatus = 401;
      const ditolak = await buat({ prompt: 'Token salah' });
      await kerja();
      claudeStatus = 200;
      assert.equal((await konten(ditolak.id)).mcp_connection_id, null);
      assert.match((await call('GET', '/mcp-connections')).body.data.connections[0].callback_error, /Token panggilan ditolak/);

      // tanpa alamat panggilan: menunggu disuruh Owner lewat chat
      assert.equal((await call('PUT', `/mcp-connections/${id}/callback`, { url: null })).status, 200);
      const tunggu = await buat({ prompt: 'Dikerjakan manual' });
      const sebelum = claudeCalls.length;
      await kerja();
      await query("UPDATE marketing_contents SET mcp_called_at = now() - interval '3 hours' WHERE id = :id", { id: tunggu.id });
      await kerja();
      assert.equal(claudeCalls.length, sebelum);
      assert.equal((await konten(tunggu.id)).mcp_connection_id, id);
    });

    it('evaluasi konten memakai data dan perintah yang sama dengan AI Luma', async () => {
      const call = api((await register('McpEvaluasi')).token);
      const { id, key } = (await call('POST', '/mcp-connections', { name: 'Claude', modules: { marketing: 'write' } })).body.data;
      assert.equal((await tool(key, 'luma_content_evaluation')).data, 'Belum ada postingan yang sudah tayang dan punya hasil (jangkauan atau interaksi) dalam 90 hari terakhir.');

      const platform_id = await createMaster('SOCIAL_PLATFORMS', 'Instagram Evaluasi');
      const akun = (await call('POST', '/marketing-social-accounts', { platform_id, publish_mode: 'manual', account_name: 'Toko' })).body.data;
      const publish_at = new Date(Date.now() + 864e5).toISOString();
      const posted = await tool(key, 'luma_post_images', { svgs: [SVG], placement: 'feed', account_ids: [akun.id], caption: 'Tips kasir pagi', publish_at });
      const [konten] = posted.data.data;
      const tayang = (rows: number) =>
        query(
          `INSERT INTO marketing_publications (id, social_account_id, content_id, status, scheduled_at, published_at, insights, user_id, owner_id, company_id, created_by, updated_by, created_at, updated_at)
           SELECT gen_random_uuid(), :akun, id, 'published', now(), now() - interval '2 days', jsonb_build_object('reach', 10 * n, 'interactions', n, 'saves', n), user_id, owner_id, company_id, 'tes', 'tes', now(), now()
             FROM marketing_contents, generate_series(1, :rows) n WHERE id = :id`,
          { akun: akun.id, id: konten.id, rows }
        );
      await tayang(4);
      const sedikit = (await tool(key, 'luma_content_evaluation')).data;
      const [grup] = sedikit.groups;
      assert.deepEqual([grup.platform, grup.placement, grup.measured_posts, grup.luma_prompt], ['Instagram Evaluasi', 'feed', 4, null]);
      assert.match(grup.not_enough_data, /minimal 5/);

      await tayang(2);
      await query("UPDATE marketing_contents SET evaluation = '- Tips paling ramai, interaksi 6' WHERE id = :id", { id: konten.id });
      const hasil = (await tool(key, 'luma_content_evaluation', { platform: 'instagram evaluasi' })).data;
      assert.deepEqual(hasil.rules, { look_back: '90 days', min_age: '24 hours', max_posts: 40, min_posts: 5, max_compared: 5 });
      const [cukup] = hasil.groups;
      assert.equal(cukup.measured_posts, 6);
      // urutannya sama dengan perbandingan AI Luma: interaksi terbanyak dulu
      assert.deepEqual(cukup.posts.map((row: any) => row.insights.interactions), [4, 3, 2, 2, 1, 1]);
      assert.deepEqual([cukup.posts[0].rank, cukup.posts[0].insights, cukup.posts[0].topic], [1, { reach: 40, interactions: 4, saves: 4 }, 'Tips kasir pagi']);
      assert.match(cukup.luma_prompt.system, /^Kamu analis media sosial\. Bandingkan hasil postingan Instagram Evaluasi/);
      assert.match(cukup.luma_prompt.system, /Paling berhasil:\n- Tanpa kategori, gambar, .*: jangkauan 40, interaksi 4, disimpan 4\. Isi: Tips kasir pagi\n/);
      assert.equal(cukup.luma_prompt.user, 'Evaluasi hasil postingan Instagram Evaluasi sebelum membuat konten baru');
      assert.equal(cukup.latest_luma_evaluation.text, '- Tips paling ramai, interaksi 6');
      assert.ok(!JSON.stringify(hasil).includes('access_token'));

      assert.deepEqual((await tool(key, 'luma_content_evaluation', { platform: 'Facebook' })).data, 'Belum ada postingan yang sudah tayang dan punya hasil (jangkauan atau interaksi) dalam 90 hari terakhir.');
      assert.equal((await tool(key, 'luma_content_evaluation', { company_id: 'bukan-uuid' })).isError, true);
      // hanya membaca: sambungan tanpa izin ubah tetap bisa, usaha lain tidak melihat apa pun
      await call('PUT', `/mcp-connections/${id}/access`, { modules: {} });
      assert.equal((await tool(key, 'luma_content_evaluation')).data.groups.length, 1);
      const lain = (await api((await register('McpEvaluasiLain')).token)('POST', '/mcp-connections', { name: 'X' })).body.data;
      assert.equal(typeof (await tool(lain.key, 'luma_content_evaluation')).data, 'string');
    });

    it('menawarkan perintah /agent-luma-konten hanya kepada AI yang boleh membuat konten', async () => {
      const call = api((await register('McpPerintah')).token);
      const connect = async (modules?: object) => (await call('POST', '/mcp-connections', { name: 'Claude', modules })).body.data.key as string;
      const baca = await connect();
      assert.deepEqual((await rpc(baca, 'prompts/list')).prompts, []);
      const key = await connect({ marketing: 'write' });
      assert.deepEqual((await rpc(key, 'prompts/list')).prompts.map(({ name }: any) => name), ['agent-luma-konten']);
      assert.match((await rpc(key, 'prompts/get', { name: 'agent-luma-konten' })).messages[0].content.text, /luma_content_requests/);
    });
  });

  it('menolak alamat kembali yang berbahaya, dan membolehkan port lokal yang berubah', async () => {
    for (const uri of ['http://jahat.test/cb', 'javascript:alert(1)', 'https://a.test/#x', 'bukan alamat']) {
      assert.equal((await registerClient([uri])).body.error, 'invalid_redirect_uri', uri);
    }
    const { client_id } = (await registerClient(['http://localhost:1234/callback', CALLBACK], 'Claude Code')).body;
    assert.equal((await askPermission(client_id, 'http://localhost:5678/callback')).status, 302);
    for (const uri of ['http://localhost:5678/lain', 'https://claude.ai/lain', 'https://jahat.test/cb']) {
      assert.equal((await askPermission(client_id, uri)).status, 400, uri);
    }
    assert.equal((await askPermission(client_id, CALLBACK, { code_challenge_method: 'plain' })).status, 400);
    assert.equal((await askPermission(client_id, CALLBACK, { resource: 'https://lain.test/mcp' })).status, 400);
    assert.equal((await askPermission('palsu', CALLBACK)).status, 400);
  });
});

describe('data tiap usaha terpisah', () => {
  it('master bersama hanya dibaca, data usaha lain tidak terlihat dan tidak bisa diubah', async () => {
    const a = api((await register('PisahA')).token);
    const b = api((await register('PisahB')).token);
    for (const route of ['/api/companies', '/api/flex-params', '/api/flex-params/type/UNIT']) {
      assert.equal((await fetch(`${URL}${route}`)).status, 401, route);
    }

    const company = (await a('GET', '/companies')).body.data;
    assert.equal(company.length, 1);
    assert.equal((await b('GET', `/companies/${company[0].id}`)).status, 404);
    assert.equal((await b('GET', `/companies?filter=${encodeURIComponent(JSON.stringify([{ key: 'id', operator: 'equal', value: company[0].id }]))}`)).body.data.length, 0);

    const kategori = (await a('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Rahasia' })).body.data;
    const filter = encodeURIComponent(JSON.stringify([{ key: 'owner_id', operator: 'equal', value: kategori.owner_id }]));
    assert.equal((await a('GET', `/flex-params?filter=${filter}`)).body.data.length, 1);
    assert.equal((await b('GET', `/flex-params?filter=${filter}`)).body.data.length, 0);
    assert.equal((await b('GET', '/flex-params/type/CATEGORY_OWNER')).body.data.length, 0);
    for (const [method, body] of [['GET'], ['PUT', { value_param: 'x' }], ['DELETE']] as const) {
      assert.equal((await b(method, `/flex-params/${kategori.id}`, body)).status, 404, method);
    }
    const konten = await a('POST', '/marketing-content-categories', { name: 'Gaya A', value_param: 'Gaya A', description: 'Santai' });
    assert.equal(konten.status, 201, JSON.stringify(konten.body));
    const jumlahMilikA = async (call: typeof a) =>
      (await call('GET', '/flex-params/type/CONTENT_CATEGORIES?limit=100')).body.data.filter((row: any) => row.owner_id === kategori.owner_id).length;
    assert.deepEqual([await jumlahMilikA(a), await jumlahMilikA(b)], [1, 0]);
    assert.ok((await b('GET', '/flex-params/type/UNIT')).body.data.length > 0);
    assert.equal((await a('POST', '/flex-params', { type_param: 'MENU_APP_LUMA', value_param: 'x' })).status, 403);
    assert.equal((await a('PUT', `/flex-params/${kategori.id}`, { type_param: 'MENU_APP_LUMA' })).status, 403);
  });

  it('dokumen hanya bisa dibuka usaha yang mengunggahnya', async () => {
    const { token } = await register('DokA');
    const form = new FormData();
    form.append('file', new Blob(['isi'], { type: 'image/png' }), 'nota.png');
    const uploaded = await fetch(`${URL}/api/documents/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const { id } = ((await uploaded.json()) as any).data;

    const lain = api((await register('DokB')).token);
    assert.equal((await lain('GET', `/documents/${id}`)).status, 404);
    assert.equal((await lain('PUT', `/documents/${id}`, { ref_type: 'x' })).status, 404);
    assert.equal((await lain('PUT', '/documents/bulk-update', { ids: [id], ref_type: 'x' })).status, 404);
    assert.equal((await lain('DELETE', `/documents/${id}`)).status, 404);
    const company_id = (await lain('GET', '/cabangs')).body.data[0].id;
    const belanja = { company_id, purchase_date: '2026-12-23', attachment_id: id, items: [{ item_name: 'Beras', quantity: 1, unit: 'kg', unit_price: 1000 }] };
    assert.equal((await lain('POST', '/purchases', belanja)).status, 404);
    assert.equal((await api(token)('GET', `/documents/${id}`)).status, 200);
  });
});

describe('API integrasi', () => {
  const withKey = (key: string) => async (method: string, route: string, body?: unknown) => {
    const res = await fetch(`${URL}/api${route}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': key },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  };
  const setup = async (name: string) => {
    const { token } = await register(name);
    const owner = api(token);
    const createKey = async (modules: object, extra: object = {}) => {
      const res = await owner('POST', '/api-keys', { name: 'Toko Online', modules, ...extra });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data as { id: string; key: string; key_prefix: string; expires_at: string | null };
    };
    return { owner, createKey };
  };
  const ALL = {
    products: 'write', master: 'write', promos: 'write', transactions: 'write', payment_methods: 'read',
    inventory: 'write', purchases: 'write', branches: 'read', employees: 'read', marketing: 'write',
  };

  it('key membuka data sesuai izinnya, dan langsung mati saat dicabut', async () => {
    const { owner, createKey } = await setup('ApiIzin');
    const created = await createKey({ products: 'read', master: 'write' });
    assert.match(created.key, /^luma_api_[\w-]{43}$/);
    assert.equal(created.expires_at, null);
    const luar = withKey(created.key);

    const kategori = await luar('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Minuman' });
    assert.equal(kategori.status, 201, JSON.stringify(kategori.body));
    assert.equal(kategori.body.data.created_by, 'API: Toko Online');
    assert.equal((await luar('POST', '/flex-params', { type_param: 'ROLE_OWNER', value_param: 'Bos' })).status, 403);

    const produk = { name: 'Es Teh', category: 'Minuman', category_id: kategori.body.data.id, unit: 'gelas', cost_price: 1, sell_price: 5000, stock: 9 };
    assert.equal((await owner('POST', '/products', produk)).status, 201);
    assert.deepEqual((await luar('GET', '/products')).body.data.map((row: any) => row.name), ['Es Teh']);
    assert.match((await luar('POST', '/products', produk)).body.message, /hanya boleh membaca Produk/);
    assert.match((await luar('GET', '/transactions')).body.message, /tidak punya izin membuka Transaksi/);

    const list = await owner('GET', '/api-keys');
    assert.ok(list.body.data.keys[0].last_used_at);
    assert.ok(!JSON.stringify(list.body).includes(created.key));
    assert.ok(!JSON.stringify(list.body).includes('secret_hash'));

    const lain = await setup('ApiLain');
    assert.equal((await lain.owner('GET', '/api-keys')).body.data.keys.length, 0);
    assert.equal((await lain.owner('DELETE', `/api-keys/${created.id}`)).status, 404);
    assert.equal((await withKey((await lain.createKey(ALL)).key)('GET', '/products')).body.data.length, 0);

    assert.equal((await owner('DELETE', `/api-keys/${created.id}`)).status, 200);
    assert.equal((await luar('GET', '/products')).status, 401);
  });

  it('key dengan semua izin tetap tidak bisa membuka akun, role, kunci, dan pengaturan', async () => {
    const { createKey } = await setup('ApiTutup');
    const luar = withKey((await createKey(ALL)).key);
    for (const route of [
      '/products', '/flex-params/type/UNIT', '/promos', '/transactions', '/payment-methods', '/inventories/batches', '/purchases',
      '/cabangs', '/cabangs/today-totals', '/dashboard', '/karyawan', '/marketing-briefs', '/marketing-contents', '/marketing-schedules',
      '/marketing-social-accounts',
    ]) {
      const res = await luar('GET', route);
      assert.equal(res.status, 200, `${route}: ${JSON.stringify(res.body)}`);
    }
    assert.equal((await luar('GET', '/cabangs')).body.data.length, 1);
    for (const route of [
      '/users/profile', '/api-keys', '/mcp-connections', '/payment-gateway', '/role-menu-permissions', '/ai-connector', '/ai-analyst/chats',
      '/companies', '/notifications', '/feedbacks', '/documents/00000000-0000-4000-8000-000000000000', `/marketing-social-accounts/oauth/x/start`,
    ]) {
      assert.equal((await luar('GET', route)).status, 403, route);
    }
    for (const route of ['/karyawan', '/cabangs', '/payment-methods', '/marketing-social-accounts', '/api-keys', '/documents/upload']) {
      assert.equal((await luar('POST', route, {})).status, 403, route);
    }
  });

  it('key hanya membuka cabang yang dipilih', async () => {
    const { owner, createKey } = await setup('ApiCabang');
    const pusat = (await owner('GET', '/cabangs')).body.data[0].id;
    const b = (await owner('POST', '/cabangs', { company_name: 'B', address: 'Jl. B', phone: '081', open_time: '08:00', close_time: '20:00' })).body.data.id;
    const produk = async (company_id: string) => {
      const category_id = (await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan', company_id })).body.data.id;
      const res = await owner('POST', '/products', { name: 'Nasi', category: 'Makanan', category_id, unit: 'porsi', cost_price: 1, sell_price: 2, stock: 1, company_id });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.id as string;
    };
    const [diPusat, diB] = [await produk(pusat), await produk(b)];

    const luar = withKey((await createKey(ALL, { branch_ids: [b] })).key);
    assert.deepEqual((await luar('GET', '/cabangs')).body.data.map((row: any) => row.id), [b]);
    assert.deepEqual((await luar('GET', '/products')).body.data.map((row: any) => row.id), [diB]);
    assert.equal((await luar('GET', '/flex-params/type/CATEGORY_OWNER')).body.data.length, 1);
    assert.equal((await luar('GET', `/products/${diPusat}`)).status, 404);
    assert.equal((await luar('DELETE', `/products/${diPusat}`)).status, 404);
  });

  it('key MCP dan key API tidak bisa ditukar, dan daftarnya terpisah', async () => {
    const { owner, createKey } = await setup('ApiTukar');
    const mcp = (await owner('POST', '/mcp-connections', { name: 'Laptop' })).body.data;
    const integrasi = await createKey({ products: 'read' });
    assert.equal((await withKey(mcp.key)('GET', '/products')).status, 401);
    const asMcp = await fetch(`${URL}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': integrasi.key }, body: '{}' });
    assert.equal(asMcp.status, 401);
    assert.deepEqual((await owner('GET', '/mcp-connections')).body.data.connections.map((row: any) => row.id), [mcp.id]);
    assert.deepEqual((await owner('GET', '/api-keys')).body.data.keys.map((row: any) => row.id), [integrasi.id]);
    assert.equal((await owner('DELETE', `/mcp-connections/${integrasi.id}`)).status, 404);
    assert.equal((await owner('DELETE', `/api-keys/${mcp.id}`)).status, 404);
  });

  it('isian yang salah ditolak, key kedaluwarsa tidak berlaku, dan permintaan dibatasi', async () => {
    const { owner, createKey } = await setup('ApiBatas');
    const lain = (await api((await register('ApiBatasLain')).token)('GET', '/cabangs')).body.data[0].id;
    for (const input of [
      { modules: {} }, { modules: { users: 'read' } }, { modules: { toString: 'read' } }, { modules: { products: 'admin' } }, { modules: { employees: 'write' } },
      { modules: { products: 'read' }, branch_ids: [] }, { modules: { products: 'read' }, branch_ids: [lain] },
      { modules: { products: 'read' }, expires_in_days: 0 }, { modules: { products: 'read' }, name: ' ' },
    ]) {
      assert.equal((await owner('POST', '/api-keys', { name: 'x', ...input })).status, 400, JSON.stringify(input));
    }

    const lama = await createKey({ products: 'read' }, { expires_in_days: 30 });
    const db = openDatabase();
    await db.query(`UPDATE mcp_connections SET expires_at = now() - interval '1 minute' WHERE id = :id`, { replacements: { id: lama.id } });
    await db.close();
    assert.equal((await withKey(lama.key)('GET', '/products')).status, 401);
    // tetap terlihat, supaya Owner tahu kenapa aplikasinya berhenti
    assert.equal((await owner('GET', '/api-keys')).body.data.keys.length, 1);

    const luar = withKey((await createKey({ products: 'read' })).key);
    const statuses = (await Promise.all(Array.from({ length: 121 }, () => luar('GET', '/products')))).map((res) => res.status);
    assert.deepEqual([statuses.filter((status) => status === 200).length, statuses.filter((status) => status === 429).length], [120, 1]);
    assert.ok(Number((await luar('GET', '/products')).headers.get('retry-after')) > 0);
  });

  it('key uji coba hanya membuka usaha contoh, pembayarannya simulasi, dan datanya bisa disalin ulang', async () => {
    const { owner, createKey } = await setup('ApiSandbox');
    // master ini bisa sudah dibuat tes lain; yang belum ada tidak membuat usaha contoh gagal
    for (const name of ['TUNAI', 'QRIS', 'VA', 'E-WALLET']) await createMaster('PAYMENT_METHODS', name);

    // usaha ini belum punya produk, jadi isinya data karangan
    const [created, kedua] = await Promise.all([createKey(ALL, { test: true }), createKey(ALL, { test: true })]);
    assert.match(created.key, /^luma_test_[\w-]{43}$/);
    assert.equal((await owner('GET', '/api-keys')).body.data.keys[0].access.test, true);
    const uji = withKey(created.key);

    // satu usaha contoh untuk dua key yang dibuat bersamaan
    const cabang = (await uji('GET', '/cabangs')).body.data;
    assert.equal(cabang.length, 2);
    assert.deepEqual((await withKey(kedua.key)('GET', '/cabangs')).body.data.map((row: any) => row.id), cabang.map((row: any) => row.id));
    for (const route of ['/products', '/flex-params/type/CATEGORY_OWNER', '/promos', '/transactions', '/payment-methods', '/inventories/batches', '/purchases', '/karyawan']) {
      const res = await uji('GET', route);
      assert.equal(res.status, 200, `${route}: ${JSON.stringify(res.body)}`);
      assert.ok(res.body.data.length > 0, route);
    }
    const produk = (await uji('GET', '/products?limit=100')).body.data;
    assert.equal((await owner('GET', '/products')).body.data.length, 0);
    assert.equal((await owner('GET', '/transactions')).body.data.length, 0);
    assert.ok((await uji('GET', '/dashboard')).body.data.totals.sales.value > 0);

    const teh = produk.find((row: any) => row.name === 'Es Teh Lemon');
    const pesan = (extra: object) =>
      uji('POST', '/transactions', { company_id: teh.company_id, total: 24000, items: [{ product_id: teh.id, quantity: 2 }], ...extra });
    for (const extra of [
      { payment_method: 'QRIS' }, { payment_method: 'VA', bank: 'bca' }, { payment_method: 'VA', bank: 'mandiri' }, { payment_method: 'VA', bank: 'permata' },
      { payment_method: 'E-WALLET', ewallet: 'gopay' }, { payment_method: 'E-WALLET', ewallet: 'ovo', phone: '081234567890' },
    ]) {
      const res = await pesan(extra);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const { id, transaction_no } = res.body.data.transaction;
      assert.equal(res.body.data.transaction.status, 'pending');
      assert.equal(qrisOrders.has(transaction_no), false, 'tidak boleh sampai ke Midtrans');
      const cek = await uji('POST', `/transactions/${id}/check-payment`);
      assert.equal(cek.body.data.status, 'paid', JSON.stringify(cek.body));
    }
    const batal = (await pesan({ payment_method: 'QRIS' })).body.data.transaction.id;
    assert.equal((await uji('POST', `/transactions/${batal}/cancel-payment`)).body.data.status, 'cancelled');
    assert.equal((await pesan({ payment_method: 'TUNAI' })).body.data.transaction.status, 'paid');
    assert.equal((await uji('GET', `/products/${teh.id}`)).body.data.stock, teh.stock - 14);

    // AI dan posting sosmed tidak punya sambungan di usaha contoh
    assert.equal((await uji('GET', '/dashboard/insight')).body.data.status, 'processing');
    assert.equal((await uji('GET', '/dashboard/insight')).body.data.status, 'failed');
    assert.equal((await uji('GET', '/marketing-social-accounts')).body.data.length, 0);

    assert.equal((await uji('POST', '/api-keys/sandbox/reset')).status, 403);
    const reset = await owner('POST', '/api-keys/sandbox/reset');
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal((await uji('GET', '/transactions')).body.meta.total, 60);
    assert.equal((await uji('GET', '/products?limit=100')).body.data.find((row: any) => row.name === 'Es Teh Lemon').stock, teh.stock);
    assert.equal((await owner('GET', '/products')).body.data.length, 0);

    assert.equal((await owner('POST', '/api-keys', { name: 'x', modules: ALL, test: 'ya' })).status, 400);
    assert.equal((await owner('POST', '/api-keys', { name: 'x', modules: ALL, test: true, branch_ids: [cabang[0].id] })).status, 400);
    assert.equal((await withKey(kedua.key)('GET', '/companies')).status, 403);
  });

  it('usaha contoh menyalin sebagian usaha asli tanpa data rahasianya', async () => {
    const { owner, createKey } = await setup('ApiSalinan');
    const pusat = (await owner('GET', '/cabangs')).body.data[0].id;
    const kategori = async (value_param: string) => (await owner('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param })).body.data.id;
    const [makanan, minuman, kosong] = [await kategori('Makanan'), await kategori('Minuman'), await kategori('Tidak Dipakai')];
    const produk = async (name: string, category_id: string, extra: object = {}): Promise<any> => {
      const res = await owner('POST', '/products', { name, category: 'x', category_id, unit: 'porsi', cost_price: 7777, sell_price: 20000, stock: 50, ...extra });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data;
    };
    const menu: any[] = [];
    for (let nomor = 1; nomor <= 25; nomor++) menu.push(await produk(`Menu ${nomor}`, makanan));
    await produk('Es Jeruk', minuman);
    await produk('Hampir Habis', makanan, { stock: 2 });
    const berbahan = await produk('Nasi Rahasia', makanan);

    const promo = await owner('POST', '/promos', {
      name: 'Promo Akhir Tahun', discount_type: 'percentage', discount_value: 10, start_date: wibDate(new Date()), end_date: '2099-12-31', status: 'Aktif', company_id: pusat, products: [{ id: berbahan.id }],
    });
    assert.equal(promo.status, 201, JSON.stringify(promo.body));
    const gram = (await owner('GET', '/flex-params/type/UNIT?limit=100')).body.data.find((row: any) => row.value_param === 'gram').id;
    const stok = await owner('POST', '/inventories/batches', { company_id: pusat, name: 'Beras', unit_id: gram, stock: 900, notes: 'dari Bu Sari', items: [{ product_id: berbahan.id, quantity: 150, unit_id: gram }] });
    assert.equal(stok.status, 201, JSON.stringify(stok.body));
    for (const kunci of [
      { environment: 'production', merchant_id: 'M-ASLI', client_key: 'C-ASLI', server_key: 'SERVER-KEY-TES' },
      { environment: 'sandbox', merchant_id: 'M-TES', client_key: 'C-TES', server_key: 'SERVER-KEY-SANDBOX' },
    ]) assert.equal((await owner('POST', '/payment-gateway', kunci)).status, 201);
    const db = openDatabase();
    const fotoId = crypto.randomUUID();
    await db.query(`UPDATE products SET photo_id = :fotoId, photo_url = 'https://contoh.test/nasi.png' WHERE id = :id`, { replacements: { fotoId, id: berbahan.id } });
    await db.query(
      `INSERT INTO karyawans (id, owner_id, name, email, phone, employee_id, role, active, branch_id, created_by, updated_by, created_at, updated_at)
       SELECT gen_random_uuid(), owner_id, 'Sari Asli', 'sari.asli@example.com', '081299998888', 'EMP-ASLI', 'Barista', true, id, 'tes', 'tes', now(), now() FROM companies WHERE id = :pusat`,
      { replacements: { pusat } }
    );

    // Menu 25 paling banyak terjual, tetapi hanya lewat pembayaran tes
    const tunai = await owner('POST', '/payment-methods', { key_payment_param_id: await createMaster('PAYMENT_METHODS', 'TUNAI'), active: true });
    assert.equal(tunai.status, 201, JSON.stringify(tunai.body));
    const jual = async (items: { product_id: string; quantity: number }[]): Promise<string> => {
      const total = items.reduce((sum, item) => sum + item.quantity * 20000, 0);
      const res = await owner('POST', '/transactions', { company_id: pusat, payment_method: 'TUNAI', total, items });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.transaction.id;
    };
    await jual(menu.slice(0, 24).map(({ id }) => ({ product_id: id, quantity: 1 })));
    const tes = await jual([{ product_id: menu[24].id, quantity: 9 }]);
    await db.query('UPDATE transactions SET is_test = true WHERE id = :tes', { replacements: { tes } });

    assert.equal((await owner('PUT', `/cabangs/${pusat}`, { tax_rate: 11 })).status, 200);

    const { key } = await createKey(ALL, { test: true });
    const uji = withKey(key);
    const ambil = async (route: string) => {
      const res = await uji('GET', route);
      assert.equal(res.status, 200, `${route}: ${JSON.stringify(res.body)}`);
      return res.body.data;
    };
    assert.equal((await ambil('/cabangs'))[0].tax_rate, '11.00');
    const salinan: any[] = await ambil('/products?limit=100');
    const nasi = salinan.find((row) => row.name === 'Nasi Rahasia');

    // sebagian saja, tetapi tiap kasusnya terwakili
    assert.equal(salinan.length, 20);
    for (const name of ['Es Jeruk', 'Hampir Habis', 'Nasi Rahasia']) assert.ok(salinan.some((row) => row.name === name), name);
    assert.ok(!salinan.some((row) => row.name === 'Menu 25'));
    assert.deepEqual((await ambil('/flex-params/type/CATEGORY_OWNER')).map((row: any) => row.value_param).sort(), ['Makanan', 'Minuman']);
    assert.deepEqual((await ambil('/promos')).map((row: any) => row.name), ['Promo Akhir Tahun']);
    const [bahan] = await ambil('/inventories/batches');
    assert.deepEqual([bahan.name, Number(bahan.stock), bahan.items[0].product.id], ['Beras', 900, nasi.id]);

    // id baru, dan semua yang rahasia tidak ikut
    assert.notEqual(nasi.id, berbahan.id);
    assert.ok(salinan.every((row) => Number(row.cost_price) === 12000));
    const isi = JSON.stringify([salinan, await ambil('/karyawan'), await ambil('/payment-methods'), await ambil('/inventories/batches'), await ambil('/purchases')]);
    for (const rahasia of ['Sari Asli', 'sari.asli', '081299998888', 'EMP-ASLI', 'M-ASLI', 'C-ASLI', 'M-TES', 'C-TES', 'Bu Sari', fotoId, pusat, kosong]) assert.ok(!isi.includes(rahasia), rahasia);
    assert.deepEqual((await ambil('/karyawan')).map((row: any) => row.role), ['Barista']);
    // tidak satu pun kunci Midtrans ikut, baik Sandbox maupun Production
    process.env.ENCRYPTION_KEY = aiEnv.ENCRYPTION_KEY;
    const [gateways] = await db.query(
      `SELECT environment, is_active, merchant_id, client_key, server_key FROM payment_gateways WHERE owner_id = (SELECT owner_id FROM companies WHERE id = :id)`,
      { replacements: { id: nasi.company_id } }
    );
    assert.deepEqual(
      (gateways as any[]).map((row) => ({ ...row, server_key: decrypt(row.server_key) })),
      [{ environment: 'production', is_active: true, merchant_id: 'SANDBOX', client_key: 'SANDBOX', server_key: 'LUMA-SANDBOX' }]
    );

    // mengubah dan menghapus salinan tidak menyentuh usaha aslinya
    assert.equal(nasi.photo_url, 'https://contoh.test/nasi.png');
    assert.equal((await uji('DELETE', `/products/${nasi.id}`)).status, 200);
    const asli = (await owner('GET', `/products/${berbahan.id}`)).body.data;
    assert.deepEqual([asli.name, asli.stock, asli.photo_url], ['Nasi Rahasia', 50, 'https://contoh.test/nasi.png']);

    // salin ulang mengambil keadaan terbaru
    await db.query(`UPDATE products SET name = 'Nasi Baru' WHERE id = :id`, { replacements: { id: berbahan.id } });
    await db.close();
    assert.equal((await owner('POST', '/api-keys/sandbox/reset')).status, 200);
    const terbaru: string[] = (await ambil('/products?limit=100')).map((row: any) => row.name);
    assert.ok(terbaru.includes('Nasi Baru') && !terbaru.includes('Nasi Rahasia'));
    assert.equal((await owner('GET', '/products')).body.meta.total, 28);
  });
});
