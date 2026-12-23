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
    for (const route of ['/api/products', '/api/purchases', '/api/inventories', '/api/ingredients', '/api/sales', '/api/karyawan', '/api/cabangs']) {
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
      '/api/ingredients',
      '/api/sales',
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

    const category = await call('POST', '/flex-params', { type_param: 'CATEGORY_OWNER', value_param: 'Makanan' });
    const product = async (productName: string, sell_price: number, stock: number): Promise<string> => {
      const res = await call('POST', '/products', {
        name: productName, category: 'Makanan', category_id: category.body.data.id, unit: 'porsi', cost_price: 1, sell_price, stock,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return res.body.data.id;
    };
    const getProduct = async (id: string) => (await call('GET', `/products/${id}`)).body.data;
    const getIngredient = async (id: string) => (await call('GET', `/ingredients/${id}`)).body.data;
    const sell = (items: { product_id: string; quantity: number }[], total: number, client_reference: string = crypto.randomUUID()) =>
      call('POST', '/sales', { client_reference, payment_method: 'cash', total, items });

    return { call, unit, product, getProduct, getIngredient, sell };
  };

  it('penjualan mengurangi bahan sesuai takaran, dan stok produk untuk yang tanpa takaran', async () => {
    const { call, unit, product, getProduct, getIngredient, sell } = await setup('Warung');
    const nasiGoreng = await product('Nasi Goreng', 15000, 0);
    const nasiUduk = await product('Nasi Uduk', 10000, 0);
    const tehBotol = await product('Teh Botol', 5000, 10);

    const beras = await call('POST', '/ingredients', {
      name: 'Beras', unit_id: unit('kg'), stock: 100,
      products: [
        { product_id: nasiGoreng, quantity: 150, unit_id: unit('gram') },
        { product_id: nasiUduk, quantity: 0.2, unit_id: unit('kg') },
      ],
    });
    assert.equal(beras.status, 201, JSON.stringify(beras.body));
    const berasId = beras.body.data.id;

    assert.equal((await getProduct(nasiGoreng)).available_stock, 666);
    assert.equal((await getProduct(nasiUduk)).available_stock, 500);
    assert.deepEqual([(await getProduct(tehBotol)).available_stock, (await getProduct(tehBotol)).uses_ingredients], [10, false]);

    // 2 x 15.000 + 3 x 10.000 + 4 x 5.000 = 80.000 + PPN 10%
    const items = [
      { product_id: nasiGoreng, quantity: 2 },
      { product_id: nasiUduk, quantity: 3 },
      { product_id: tehBotol, quantity: 4 },
    ];
    const reference = crypto.randomUUID();
    const sale = await sell(items, 88000, reference);
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    // 100 - (2 x 0,15 + 3 x 0,2)
    assert.equal((await getIngredient(berasId)).stock, 99.1);
    assert.equal((await getProduct(tehBotol)).stock, 6);
    assert.equal((await getProduct(nasiGoreng)).stock, 0);

    // kiriman ulang pembayaran yang sama, termasuk yang bersamaan, tidak memotong dua kali
    const retries = await Promise.all([sell(items, 88000, reference), sell(items, 88000, reference)]);
    for (const retry of retries) assert.equal(retry.body.data.id, sale.body.data.id);
    assert.equal((await getIngredient(berasId)).stock, 99.1);

    const log = await call('GET', `/inventories?filter=${encodeURIComponent(JSON.stringify([{ key: 'sale_id', operator: 'equal', value: sale.body.data.id }]))}`);
    const logged = log.body.data.map((row: any) => [row.product?.name ?? row.ingredient.name, row.type_of_adjustment, row.stock, row.status_document]);
    assert.deepEqual(logged.sort(), [['Beras', 'Kurangi Stok', 0.9, 'Selesai'], ['Teh Botol', 'Kurangi Stok', 4, 'Selesai']]);

    const today = new Date().toLocaleDateString('sv-SE');
    const list = await call('GET', `/sales?search=uduk&start_date=${today}&end_date=${today}`);
    assert.deepEqual([list.body.total_sales, list.body.meta.total, list.body.data[0].items.length], [88000, 1, 3]);
  });

  it('bahan kurang atau harga berubah: seluruh transaksi batal', async () => {
    const { call, unit, product, getProduct, getIngredient, sell } = await setup('Kedai');
    const kopi = await product('Kopi', 10000, 0);
    const roti = await product('Roti', 5000, 5);
    const susu = await call('POST', '/ingredients', {
      name: 'Susu', unit_id: unit('liter'), stock: 0.3, products: [{ product_id: kopi, quantity: 100, unit_id: unit('ml') }],
    });

    assert.equal((await getProduct(kopi)).available_stock, 3);
    const short = await sell([{ product_id: roti, quantity: 1 }, { product_id: kopi, quantity: 4 }], 49500);
    assert.equal(short.status, 409);
    assert.match(short.body.errors[0].message, /Susu tersisa 0,3 liter, butuh 0,4 liter/);
    assert.equal((await sell([{ product_id: roti, quantity: 1 }], 1)).status, 409);
    assert.equal((await getProduct(roti)).stock, 5);

    // 5 pembeli bersamaan, bahan hanya cukup untuk 3
    const rush = await Promise.all(Array.from({ length: 5 }, () => sell([{ product_id: kopi, quantity: 1 }], 11000)));
    assert.deepEqual(rush.map((res) => res.status).sort(), [201, 201, 201, 409, 409]);
    assert.equal((await getIngredient(susu.body.data.id)).stock, 0);
  });

  it('penyesuaian mengubah stok hanya saat Selesai, dan hanya sekali', async () => {
    const { call, unit, product, getProduct, getIngredient } = await setup('Toko');
    const gula = await call('POST', '/ingredients', { name: 'Gula', unit_id: unit('kg'), stock: 1 });
    const id = gula.body.data.id;
    const kue = await product('Kue', 5000, 5);
    const company_id = (await call('GET', '/inventories')).body.data[0].company_id;
    const doc = { company_id, reason: 'Restock', type_of_adjustment: 'Tambah Stok' };

    const draft = await call('POST', '/inventories', { ...doc, ingredient_id: id, stock: 2.5 });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    assert.equal((await getIngredient(id)).stock, 1);

    const finish = () => call('PUT', `/inventories/${draft.body.data.id}`, { status_document: 'Selesai' });
    assert.deepEqual((await Promise.all([finish(), finish()])).map((res) => res.status).sort(), [200, 400]);
    assert.equal((await getIngredient(id)).stock, 3.5);
    assert.equal((await call('DELETE', `/inventories/${draft.body.data.id}`)).status, 400);

    const done = { ...doc, status_document: 'Selesai' };
    assert.equal((await call('POST', '/inventories', { ...done, product_id: kue, stock: 3 })).status, 201);
    assert.equal((await getProduct(kue)).stock, 8);
    assert.equal((await call('POST', '/inventories', { ...done, product_id: kue, stock: 1.5 })).status, 400);
    assert.equal((await call('POST', '/inventories', { ...done, product_id: kue, type_of_adjustment: 'Kurangi Stok', stock: 9 })).status, 400);
    assert.equal((await call('POST', '/inventories', { ...done, product_id: kue, ingredient_id: id, stock: 1 })).status, 400);
    assert.equal((await getProduct(kue)).stock, 8);
  });

  it('satuan tidak sejenis dan data usaha lain ditolak, master satuan terkunci', async () => {
    const a = await setup('UsahaA');
    const b = await setup('UsahaB');
    const sotoA = await a.product('Soto', 10000, 5);
    const ayam = { name: 'Ayam', unit_id: a.unit('kg'), stock: 1 };

    const mismatch = await a.call('POST', '/ingredients', { ...ayam, products: [{ product_id: sotoA, quantity: 1, unit_id: a.unit('liter') }] });
    assert.equal(mismatch.status, 400);
    assert.match(mismatch.body.errors[0].message, /sejenis dengan kg/);

    const stolen = await b.call('POST', '/ingredients', { ...ayam, products: [{ product_id: sotoA, quantity: 1, unit_id: b.unit('kg') }] });
    assert.equal(stolen.status, 400);
    const own = await a.call('POST', '/ingredients', ayam);
    assert.equal((await b.call('GET', `/ingredients/${own.body.data.id}`)).status, 404);
    assert.equal((await b.sell([{ product_id: sotoA, quantity: 1 }], 11000)).status, 404);

    assert.equal((await a.call('PUT', `/flex-params/${a.unit('gram')}`, { conversion: 5 })).status, 403);
    assert.equal((await a.call('DELETE', `/flex-params/${a.unit('gram')}`)).status, 403);
    assert.equal((await a.call('POST', '/flex-params', { type_param: 'UNIT', value_param: 'x' })).status, 403);
  });
});
