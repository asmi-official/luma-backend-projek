import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Op } from 'sequelize';
import sharp from 'sharp';
import { decrypt, encrypt, safeDecrypt } from '../src/utils/encryption';
import { BadRequestError } from '../src/utils/app-error';
import { wibDate, wibTime } from '../src/utils/time';
import { trackProgress } from '../src/utils/progress';
import { classifyAIFailure } from '../src/clients/ai-error';
import { assertStartNotPast } from '../src/services/promos/validation';
import { reuseLongPeriod } from '../src/services/dashboard/figures-cache';
import { parsePeriod } from '../src/services/dashboard/period';
import { MAX_BRANCHES, pickBranches, pickEmployees, pickProducts, type ProductCandidate } from '../src/services/sandbox/selection';
import { extractFiles, safeFileName } from '../src/services/ai-analyst/file-maker';
import { publishFacebookCarousel, publishFacebookStory, publishInstagramCarousel, publishInstagramStory } from '../src/clients/meta-publish';
import { readFacebookAudience, readFacebookPost, readInstagramAudience, readInstagramPost } from '../src/clients/meta-insights';
import { feedCanvas, fitToCanvas, STORY_CANVAS } from '../src/services/marketing-contents/canvas';
import { comparePosts } from '../src/services/marketing-contents/evaluation';
import { upcomingMoments } from '../src/services/marketing-contents/moments';
import { categoryOn, mediaTypeFor, slotsBetween, weeklyHorizon, type SlotSchedule } from '../src/services/marketing-schedules/slots';
import { countMakeable, latestCost, planMaterials, planProducts, unpricedMaterials } from '../src/services/inventory/materials';
import type { MaterialBatch } from '../src/services/inventory/repository';
import type TradePromoUsage from '../src/services/trade-promo-usages/model';
import { readClaim } from '../src/services/trade-promo-usages/claim';
import { ratioProblem } from '../src/utils/image-size';
import { turnsToSummarize } from '../src/services/ai-analyst/history';
import { parseMarkdown, parseNumber, plain } from '../src/services/ai-analyst/file-maker/markdown';
import { renderCsv } from '../src/services/ai-analyst/file-maker/spreadsheet';
import {
  MAX_DATE_RANGE_DAYS,
  buildDateRangeWhere,
  buildOrderFromSort,
  buildWhereFromFilters,
  parseFilterQuery,
  parseSortQuery,
} from '../src/utils/query-filter';
import { formatPacked, readPrice, shownPrice, toBoughtUnit, toPackPrice, toUnitPrice } from '../src/utils/pack';

describe('hitungan bahan', () => {
  const batch = (id: string, name: string, remaining: number, per_product: number, lain = {}): MaterialBatch =>
    ({ id, product_id: 'kopi', name, unit: 'gram', conversion: 1, per_product, remaining, unit_cost: null, ...lain });

  it('yang terlama dipakai dulu, dengan takaran dan satuannya sendiri', () => {
    const batches = [batch('lama', 'Susu', 100, 20), batch('baru', 'SUSU', 1, 0.01, { unit: 'kg', conversion: 1000 })];
    const { max, materials } = planMaterials(batches, 10);
    assert.equal(max, 105);
    assert.deepEqual(materials[0]!.uses, [
      { inventory_id: 'lama', name: 'SUSU', unit: 'gram', quantity: 100, unit_cost: null },
      { inventory_id: 'baru', name: 'SUSU', unit: 'kg', quantity: 0.05, unit_cost: null },
    ]);
    assert.deepEqual([materials[0]!.unit, materials[0]!.needed, materials[0]!.stock, materials[0]!.short], ['kg', 0.15, 1.1, 0]);
  });

  it('dibatasi bahan paling sedikit, dan takaran yang tidak habis dibagi tidak terbaca kurang', () => {
    assert.equal(countMakeable([batch('a', 'Susu', 100, 10), batch('b', 'Gula', 15, 5)]), 3);
    assert.equal(countMakeable([]), 0);
    assert.deepEqual([planMaterials([batch('a', 'Susu', 0.999999, 0.333333)], 3).max, planMaterials([batch('a', 'Susu', 1, 0.1)], 10).materials[0]!.short], [3, 0]);
  });

  it('biaya mengikuti belanja yang dipakai, dan belum ada selama satu bahan belum punya harga', () => {
    const susu = [batch('lama', 'Susu', 100, 20, { unit_cost: 10 }), batch('baru', 'Susu', 1, 0.02, { unit: 'kg', conversion: 1000, unit_cost: 15000 })];
    // 5 dari yang lama (100 gram), 5 dari yang baru (0,1 kg)
    assert.equal(Math.round(planMaterials(susu, 10).cost!), 2500);
    assert.deepEqual([planMaterials(susu, 1).cost, latestCost(susu), unpricedMaterials(susu)], [200, 300, []]);
    // yang kurang dihitung dari harga belanja terakhir
    assert.equal(planMaterials([batch('a', 'Susu', 0, 20, { unit_cost: 10 })], 2).cost, 400);
    const gula = batch('g', 'Gula', 10, 1);
    assert.deepEqual([planMaterials([...susu, gula], 1).cost, latestCost([...susu, gula]), unpricedMaterials([...susu, gula])], [null, null, ['Gula']]);
  });

  it('bahan yang dipakai dua produk tidak dihitung dua kali', () => {
    const batches = [batch('a', 'Susu', 100, 10), batch('a', 'Susu', 100, 10, { product_id: 'teh' })];
    const plans = planProducts(batches, new Map([['kopi', 8], ['teh', 5]]));
    assert.deepEqual([plans.get('kopi')!.max, plans.get('teh')!.max, plans.get('teh')!.materials[0]!.short], [10, 2, 30]);
  });
});

describe('tanggal WIB', () => {
  it('berganti hari pukul 00.00 WIB, bukan 07.00', () => {
    assert.equal(wibDate(new Date('2026-12-24T16:59:59Z')), '2026-12-24');
    assert.equal(wibDate(new Date('2026-12-24T17:00:00Z')), '2026-12-25');
    assert.equal(wibTime(new Date('2026-12-24T17:00:00Z')), '00:00:00');
  });

  it('promo tidak bisa dimulai kemarin walau di UTC masih kemarin', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-24T18:00:00Z') }); // 25 Des pukul 01.00 WIB
    assert.throws(() => assertStartNotPast('2026-12-24'), BadRequestError);
    assert.doesNotThrow(() => assertStartNotPast('2026-12-25'));
  });
});

describe('rasio gambar konten', () => {
  const png = (width: number, height: number) => {
    const buffer = Buffer.alloc(24);
    buffer.writeUInt32BE(0x89504e47, 0);
    buffer.writeUInt32BE(width, 16);
    buffer.writeUInt32BE(height, 20);
    return buffer;
  };
  // SOI, segmen APP0 16 byte, lalu SOF0
  const jpeg = (width: number, height: number) => {
    const buffer = Buffer.alloc(40);
    buffer.writeUInt16BE(0xffd8, 0);
    buffer.writeUInt16BE(0xffe0, 2);
    buffer.writeUInt16BE(16, 4);
    buffer.writeUInt16BE(0xffc0, 20);
    buffer.writeUInt16BE(17, 22);
    buffer.writeUInt16BE(height, 25);
    buffer.writeUInt16BE(width, 27);
    return buffer;
  };

  it('gambar persegi untuk TikTok dianggap salah, selisih kecil tidak', () => {
    for (const make of [png, jpeg]) {
      assert.match(ratioProblem(make(1024, 1024), '1080x1920') ?? '', /1024x1024/);
      assert.equal(ratioProblem(make(1790, 2240), '1080x1350'), null);
    }
  });

  it('file yang tidak terbaca tidak dianggap salah', () => {
    assert.equal(ratioProblem(Buffer.from('bukan gambar'), '1080x1920'), null);
  });
});

describe('kegagalan AI', () => {
  it('membedakan limit, terlalu lama, gangguan, dan permintaan yang memang salah', () => {
    const cases: [number, string, ReturnType<typeof classifyAIFailure>][] = [
      [429, 'Too many requests', 'ai_limit'],
      [400, 'You exceeded your current quota', 'ai_limit'],
      [503, '9Router gagal (503): [429]: rate_limit_exceeded; akun AI juga gagal: sesi tidak berlaku', 'ai_limit'],
      [502, '9Router gagal (502): bad gateway; akun AI juga gagal: Gemini/Toko: limit akun habis', 'ai_limit'],
      [502, 'akun AI juga gagal: tidak ada akun AI yang bisa dipakai (belum ditambahkan, atau limitnya habis)', 'ai_unavailable'],
      [504, '9Router tidak merespons tepat waktu', 'ai_timeout'],
      [400, 'Upstream request failed: Model is unavailable.', 'ai_unavailable'],
      [400, "This model's maximum context length is 128000 tokens", null],
    ];
    for (const [status, message, expected] of cases) assert.equal(classifyAIFailure(status, message), expected, message);
  });
});

describe('enkripsi credential', () => {
  const original = process.env.ENCRYPTION_KEY;
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = 'ab'.repeat(32);
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = original;
  });

  it('mengembalikan teks asli, dan hasilnya berbeda setiap kali', () => {
    const first = encrypt('server-key-midtrans');
    assert.notEqual(first, encrypt('server-key-midtrans'));
    assert.equal(decrypt(first), 'server-key-midtrans');
  });

  it('menolak ciphertext yang diubah', () => {
    const [iv, tag, data] = encrypt('rahasia').split(':') as [string, string, string];
    const flipped = (data[0] === '0' ? '1' : '0') + data.slice(1);
    assert.throws(() => decrypt(`${iv}:${tag}:${flipped}`));
  });

  it('menolak ciphertext dari kunci lain', () => {
    const encrypted = encrypt('rahasia');
    process.env.ENCRYPTION_KEY = 'cd'.repeat(32);
    assert.throws(() => decrypt(encrypted));
  });

  it('safeDecrypt membiarkan data lama yang belum dienkripsi', () => {
    assert.equal(safeDecrypt('plain'), 'plain');
    assert.equal(safeDecrypt(null), '');
  });
});

describe('filter dan urutan list', () => {
  it('hanya menerima kolom yang diizinkan', () => {
    const filters = parseFilterQuery('[{"key":"password","operator":"equal","value":"x"}]');
    assert.throws(() => buildWhereFromFilters(filters, ['name']), BadRequestError);
    assert.throws(() => buildOrderFromSort({ key: 'password', order: 'asc' }, ['name']), BadRequestError);
  });

  it('menambahkan id supaya urutan antar halaman tetap', () => {
    assert.deepEqual(buildOrderFromSort({ key: 'name', order: 'asc' }, ['name']), [['name', 'ASC'], ['id', 'ASC']]);
    assert.deepEqual(buildOrderFromSort({ key: 'id', order: 'desc' }, ['id']), [['id', 'DESC']]);
  });

  it('menolak operator yang tidak dikenal dan JSON yang rusak', () => {
    assert.throws(() => parseFilterQuery('[{"key":"name","operator":"drop","value":"x"}]'), BadRequestError);
    assert.throws(() => parseFilterQuery('{bukan json'), BadRequestError);
  });

  it('like mencari sebagian teks', () => {
    const where = buildWhereFromFilters([{ key: 'name', operator: 'like', value: 'kopi' }], ['name']);
    assert.deepEqual(where, { name: { [Op.iLike]: '%kopi%' } });
  });

  it('urutan default asc', () => {
    assert.deepEqual(parseSortQuery('name', undefined), { key: 'name', order: 'asc' });
    assert.throws(() => parseSortQuery('name', 'acak'), BadRequestError);
  });
});

describe('rentang tanggal', () => {
  it('menerima tepat batas maksimal dan menolak lebih sehari', () => {
    assert.equal(MAX_DATE_RANGE_DAYS, 90);
    assert.deepEqual(buildDateRangeWhere('2026-01-01', '2026-03-31', 'purchase_date', true), {
      purchase_date: { [Op.gte]: '2026-01-01', [Op.lte]: '2026-03-31' },
    });
    assert.throws(() => buildDateRangeWhere('2026-01-01', '2026-04-01'), BadRequestError);
  });

  it('wajib berpasangan dan berurutan', () => {
    assert.deepEqual(buildDateRangeWhere(undefined, ''), {});
    assert.throws(() => buildDateRangeWhere('2026-01-01', undefined), BadRequestError);
    assert.throws(() => buildDateRangeWhere('2026-02-01', '2026-01-01'), BadRequestError);
  });
});

describe('file buatan Chat AI', () => {
  it('mengenali angka Indonesia, dan membiarkan nomor telepon, kode, dan tanggal sebagai teks', () => {
    const numbers: [string, number][] = [
      ['Rp 1.250.000', 1250000],
      ['-Rp5.000', -5000],
      ['**12**', 12],
      ['12,5%', 0.125],
      ['1.250,75', 1250.75],
    ];
    for (const [cell, value] of numbers) assert.equal(parseNumber(cell)?.value, value, cell);
    for (const cell of ['08123456789', '81234567890', 'PBL/2026/1', '24/12/2026', '12 kg', '-', '']) assert.equal(parseNumber(cell), null, cell);
  });

  it('membaca judul, daftar, dan tabel, termasuk | di dalam sel', () => {
    assert.deepEqual(parseMarkdown('# Judul\nIsi\n- a\n- b\n\n| A | B |\n|---|:-:|\n| x \\| y |\n'), [
      { type: 'heading', level: 1, text: 'Judul' },
      { type: 'paragraph', text: 'Isi' },
      { type: 'list', ordered: false, items: ['a', 'b'] },
      { type: 'table', header: ['A', 'B'], rows: [['x | y', '']] },
    ]);
    assert.equal(plain('**Total** *miring* 2*3*4 nama_file_a'), 'Total miring 2*3*4 nama_file_a');
  });

  it('memakai isi file walau jawabannya terpotong, dan mengamankan nama file', () => {
    assert.deepEqual(extractFiles('<file name="a/b.xls">```markdown\n# X\n```</file>').files, [{ name: 'a b.xlsx', content: '# X' }]);
    assert.deepEqual(extractFiles('Ini\n<file name="x.md">\nputus di te'), { answer: 'Ini', files: [{ name: 'x.md', content: 'putus di te' }] });
    assert.deepEqual(extractFiles('Tanpa file'), { answer: 'Tanpa file', files: [] });
    assert.equal(safeFileName('../../etc/passwd'), 'etc passwd.pdf');
  });

  it('CSV tidak bisa menjalankan rumus', () => {
    const table = '| A |\n|---|\n| =HYPERLINK("x") |';
    assert.match(renderCsv(parseMarkdown(table), table).toString(), /"'=HYPERLINK\(""x""\)"/);
  });
});

describe('turnsToSummarize', () => {
  const turns = (count: number, chars: number) => Array.from({ length: count }, () => ({ question: '', attachments: [], answer: 'x'.repeat(chars) }));

  it('membiarkan obrolan pendek dan menyisakan tanya jawab terbaru', () => {
    assert.equal(turnsToSummarize(turns(16, 100)).length, 0);
    assert.equal(turnsToSummarize(turns(17, 100)).length, 11); // 6 terbaru tetap utuh
    assert.equal(turnsToSummarize(turns(5, 9000)).length, 4); // 9.000 x 2 sudah lebih dari 15.000
    assert.equal(turnsToSummarize(turns(1, 90000)).length, 0); // yang terbaru tidak pernah diringkas
  });
});

describe('hasil hitungan Dashboard', () => {
  it('periode panjang dipakai ulang, periode pendek dan yang gagal dihitung lagi', async () => {
    const range = (start_date: string, end_date: string) => parsePeriod({ period: 'custom', start_date, end_date }, new Date('2026-12-24T05:00:00Z'));
    const [long, short] = [range('2026-01-01', '2026-12-24'), range('2026-12-01', '2026-12-24')];
    let computed = 0;
    const compute = async () => ++computed;

    assert.deepEqual(await Promise.all([reuseLongPeriod(['a', 'b'], long, compute), reuseLongPeriod(['b', 'a'], long, compute)]), [1, 1]);
    assert.equal(await reuseLongPeriod(['a'], long, compute), 2); // cabang lain punya hitungannya sendiri
    assert.equal(await reuseLongPeriod(['a'], short, compute), 3);
    assert.equal(await reuseLongPeriod(['a'], short, compute), 4);

    await assert.rejects(reuseLongPeriod(['c'], long, async () => { throw new Error('gagal'); }));
    assert.equal(await reuseLongPeriod(['c'], long, compute), 5);
  });
});

describe('isi salinan untuk key uji coba', () => {
  const product = (id: string, extra: Partial<ProductCandidate> = {}): ProductCandidate => ({
    id, company_id: 'pusat', category_id: 'makanan', stock: 100, active: true, has_promo: false, has_ingredient: false, sold: 0, ...extra,
  });
  const many = (total: number, prefix: string, extra?: Partial<ProductCandidate>) => Array.from({ length: total }, (_, index) => product(`${prefix}${index}`, extra));

  it('paling banyak 20 produk, dan tiap kasus terwakili walau salah satunya sangat banyak', () => {
    const picked = pickProducts([
      ...many(100, 'promo', { has_promo: true }),
      ...many(50, 'biasa'),
      product('laris', { sold: 999 }),
      product('menipis', { stock: 0 }),
      product('berbahan', { has_ingredient: true }),
      product('minuman', { category_id: 'minuman' }),
      product('cabang', { company_id: 'cabang' }),
    ]);
    assert.equal(picked.length, 20);
    for (const id of ['promo0', 'laris', 'menipis', 'berbahan', 'minuman', 'cabang']) assert.ok(picked.includes(id), id);
  });

  it('produk yang sedikit disalin semua, dan wakil kategori yang banyak dibagi ke semua cabang', () => {
    assert.deepEqual(pickProducts(many(7, 'p')).sort(), many(7, 'p').map(({ id }) => id));
    const categories = (company_id: string) => Array.from({ length: 30 }, (_, index) => product(`${company_id}${index}`, { company_id, category_id: `k${index}` }));
    const picked = pickProducts([...categories('a'), ...categories('b')]);
    assert.deepEqual([picked.filter((id) => id.startsWith('a')).length, picked.filter((id) => id.startsWith('b')).length], [10, 10]);
  });

  it('Pusat dan cabang terbesar ikut, dan tiap role karyawan terwakili', () => {
    const companies = ['pusat', 'kecil', 'sedang', 'besar'].map((id) => ({ id }));
    const products = [...many(1, 'a', { company_id: 'kecil' }), ...many(2, 'b', { company_id: 'sedang' }), ...many(3, 'c', { company_id: 'besar' })];
    assert.deepEqual(pickBranches(companies, products).map(({ id }) => id), ['pusat', 'besar', 'sedang'].slice(0, MAX_BRANCHES));
    const roles = pickEmployees([...Array(9).fill({ role: 'Kasir' }), { role: 'Gudang' }]).map(({ role }) => role);
    assert.deepEqual(roles, ['Kasir', 'Gudang', 'Kasir', 'Kasir', 'Kasir']);
  });
});

describe('trackProgress', () => {
  it('menyimpan persennya, tidak lebih dari dua kali per detik dan tidak pernah 100 sebelum selesai', () => {
    const saved: number[] = [];
    const step = trackProgress(4, (percent) => saved.push(percent));
    step(1);
    step(1);
    assert.deepEqual(saved, [25]);
    trackProgress(1, (percent) => saved.push(percent))(1);
    assert.deepEqual(saved, [25, 99]);
  });
});

describe('gambar untuk Instagram dan Facebook', () => {
  const paint = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#4e5bd6' } });

  it('kanvas feed mengikuti gambar pertama, dibatasi 4:5 sampai 1.91:1', async () => {
    const canvas = async (width: number, height: number) => Object.values(await feedCanvas(await paint(width, height).png().toBuffer()));
    assert.deepEqual(await canvas(1080, 1920), [1080, 1350]);
    assert.deepEqual(await canvas(500, 500), [1080, 1080]);
    assert.deepEqual(await canvas(3000, 1000), [1080, 566]);
  });

  it('foto HP yang diputar lewat EXIF tetap tegak', async () => {
    const rotated = await paint(1500, 1000).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    assert.deepEqual(Object.values(await feedCanvas(rotated)), [1080, 1350]);
    const { format, width, height } = await sharp(await fitToCanvas(rotated, STORY_CANVAS)).metadata();
    assert.deepEqual([format, width, height], ['jpeg', 1080, 1920]);
  });

  it('sisa kanvas meneruskan warna tepi gambar, tanpa garis sambungan', async () => {
    // latar gelap dengan kartu putih di tengah; warna kartu tidak boleh bocor ke sisa kanvas
    const card = await paint(600, 600).png().toBuffer();
    const square = await sharp({ create: { width: 1080, height: 1080, channels: 3, background: '#061530' } })
      .composite([{ input: card }])
      .png()
      .toBuffer();
    const { data, info } = await sharp(await fitToCanvas(square, { width: 1080, height: 1350 })).raw().toBuffer({ resolveWithObject: true });
    const pixel = (y: number) => [...data.subarray((y * info.width + 540) * info.channels, (y * info.width + 540) * info.channels + 3)];
    for (const y of [0, 130, 140, 1210, 1220, 1349]) {
      pixel(y).forEach((value, channel) => assert.ok(Math.abs(value - [6, 21, 48][channel]!) <= 4, `y=${y}: ${pixel(y).join()}`));
    }
  });
});

describe('posting slide dan Story lewat Graph API', () => {
  // pengganti Graph API: mencatat setiap permintaan, dan membalas id berurutan
  const calls: { path: string; params: URLSearchParams; body: string }[] = [];
  let failWith: object | null = null;
  const graph = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const { pathname, searchParams } = new URL(req.url ?? '', 'http://graph');
    const send = (status: number, data: object) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (req.method === 'GET') return void send(200, { status_code: 'FINISHED', permalink: 'https://instagram.test/p/1' });
    calls.push({ path: pathname, params: searchParams, body: Buffer.concat(chunks).toString('latin1') });
    if (failWith) return void send(400, { error: failWith });
    send(200, { id: `id${calls.length}`, success: true, post_id: 'story1' });
  });

  beforeEach(async () => {
    calls.length = 0;
    failWith = null;
    await new Promise<void>((resolve) => graph.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(graph.address() as AddressInfo).port}`;
    Object.assign(process.env, { META_GRAPH_URL: address, INSTAGRAM_GRAPH_URL: address, META_GRAPH_VERSION: 'v1' });
  });
  afterEach(() => new Promise((resolve) => graph.close(resolve)));

  const instagram = { igUserId: 'ig', accessToken: 'IGtoken' };
  const facebook = { pageId: 'page', accessToken: 'token' };

  it('slide Instagram: satu container per gambar, urut, caption hanya di induknya', async () => {
    const post = await publishInstagramCarousel({ ...instagram, imageUrls: ['https://a/1.jpg', 'https://a/2.jpg'], caption: 'Halo' });
    assert.deepEqual(calls.map(({ path }) => path), ['/v1/ig/media', '/v1/ig/media', '/v1/ig/media', '/v1/ig/media_publish']);
    assert.deepEqual(calls.slice(0, 2).map(({ params }) => [params.get('image_url'), params.get('is_carousel_item'), params.get('caption')]), [
      ['https://a/1.jpg', 'true', null],
      ['https://a/2.jpg', 'true', null],
    ]);
    const [parent, publish] = [calls[2]!.params, calls[3]!.params];
    assert.deepEqual([parent.get('media_type'), parent.get('children'), parent.get('caption')], ['CAROUSEL', 'id1,id2', 'Halo']);
    assert.equal(publish.get('creation_id'), 'id3');
    assert.deepEqual(post, { id: 'id4', permalink: 'https://instagram.test/p/1' });
  });

  it('Story Instagram memakai media_type STORIES tanpa caption', async () => {
    await publishInstagramStory({ ...instagram, imageUrl: 'https://a/1.jpg' });
    assert.deepEqual([calls[0]!.params.get('media_type'), calls[0]!.params.get('caption')], ['STORIES', null]);
  });

  it('slide Facebook: foto diunggah tanpa diterbitkan, lalu dilampirkan ke satu postingan', async () => {
    await publishFacebookCarousel({ ...facebook, images: [Buffer.from('a'), Buffer.from('b')], caption: 'Halo' });
    assert.deepEqual(calls.map(({ path }) => path), ['/v1/page/photos', '/v1/page/photos', '/v1/page/feed']);
    for (const { body } of calls.slice(0, 2)) assert.match(body, /name="published"\r\n\r\nfalse/);
    const feed = new URLSearchParams(calls[2]!.body);
    assert.deepEqual([feed.get('message'), feed.get('attached_media[0]'), feed.get('attached_media[1]')], ['Halo', '{"media_fbid":"id1"}', '{"media_fbid":"id2"}']);
  });

  it('Story Facebook memakai foto yang belum diterbitkan, dan izin yang kurang dijelaskan', async () => {
    assert.deepEqual(await publishFacebookStory({ ...facebook, image: Buffer.from('a') }), { id: 'story1', permalink: null });
    assert.equal(calls[1]!.path, '/v1/page/photo_stories');
    assert.equal(new URLSearchParams(calls[1]!.body).get('photo_id'), 'id1');
    failWith = { code: 200, message: 'Permissions error' };
    await assert.rejects(publishFacebookStory({ ...facebook, image: Buffer.from('a') }), /pages_manage_posts/);
  });
});

describe('audiens dari Graph API', () => {
  const requests: URLSearchParams[] = [];
  let followers = 0;
  /** Balasan per metrik; metrik yang tidak ada di sini ditolak seperti metrik yang sudah dihapus Meta */
  let metrics: Record<string, object> = {};
  let denied = false;
  let deniedField = '';
  const graph = http.createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? '', 'http://graph');
    const send = (status: number, data: object) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (!pathname.endsWith('/insights')) {
      if (deniedField && searchParams.get('fields')!.includes(deniedField)) return void send(400, { error: { code: 10, message: 'permission' } });
      return void send(200, { followers_count: followers, reactions: { summary: { total_count: 4 } }, comments: { summary: { total_count: 2 } } });
    }
    requests.push(searchParams);
    if (denied) return void send(403, { error: { code: 200, message: 'Requires read_insights' } });
    const names = searchParams.get('metric')!.split(',');
    if (names.some((name) => !metrics[name])) return void send(400, { error: { code: 100, message: 'invalid metric' } });
    send(200, { data: names.map((name) => ({ name, ...metrics[name] })) });
  });

  beforeEach(async () => {
    requests.length = 0;
    denied = false;
    await new Promise<void>((resolve) => graph.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${(graph.address() as AddressInfo).port}`;
    Object.assign(process.env, { META_GRAPH_URL: address, INSTAGRAM_GRAPH_URL: address, META_GRAPH_VERSION: 'v1' });
  });
  afterEach(() => new Promise((resolve) => graph.close(resolve)));

  const target = { externalId: 'akun', accessToken: 'token' };
  const totals = { reach: { total_value: { value: 90 } }, views: { total_value: { value: 200 } }, total_interactions: { total_value: { value: 7 } } };

  it('Instagram: demografi baru diminta setelah 100 pengikut', async () => {
    followers = 99;
    metrics = totals;
    assert.deepEqual(await readInstagramAudience(target), {
      status: 'too_small', followers: 99, reach: 90, views: 200, interactions: 7, demographics: {},
    });
    assert.equal(requests.length, 1);

    followers = 150;
    const results = [{ dimension_values: ['25-34'], value: 80 }, { dimension_values: ['18-24'], value: 40 }];
    metrics = { ...totals, follower_demographics: { total_value: { breakdowns: [{ results }] } } };
    const reading = await readInstagramAudience(target);
    assert.equal(reading.status, 'ready');
    assert.deepEqual(reading.demographics.followers!.age, { '25-34': 80, '18-24': 40 });
    // interaksi belum cukup untuk demografi "yang berinteraksi": kosong, bukan gagal
    assert.deepEqual(reading.demographics.engaged, {});
  });

  it('Facebook: metrik yang dihapus Meta tidak menggagalkan yang lain, dan izin yang kurang ditandai', async () => {
    followers = 300;
    metrics = { page_media_view: { values: [{ value: 10 }, { value: 12 }] }, page_follows_city: { values: [{ value: { 'Bandung, Indonesia': 60 } }] } };
    assert.deepEqual(await readFacebookAudience(target), {
      status: 'ready', followers: 300, reach: null, views: 12, interactions: null, demographics: { followers: { city: { 'Bandung, Indonesia': 60 } } },
    });
    denied = true;
    const reading = await readFacebookAudience(target);
    assert.deepEqual([reading.status, reading.followers], ['need_permission', 300]);
  });

  it('hasil postingan: Story yang penontonnya sedikit kosong, Facebook tetap punya suka dan komentar tanpa izin insight', async () => {
    metrics = {};
    assert.equal(await readInstagramPost(target, true), null);
    denied = true;
    assert.deepEqual(await readFacebookPost(target), { likes: 4, comments: 2, shares: 0, interactions: 6 });
    // komentar butuh izin tersendiri; penolakannya tidak menghilangkan suka
    deniedField = 'comments';
    assert.deepEqual(await readFacebookPost(target), { likes: 4, shares: 0, interactions: 4 });
  });
});

describe('ide dan evaluasi konten', () => {
  it('momen mengikuti tanggal tayang, termasuk Ramadhan dan Lebaran', () => {
    const at = (date: string) => upcomingMoments(new Date(`${date}T19:00:00+07:00`));
    assert.deepEqual(at('2026-12-24'), ['Natal (1 hari lagi)', 'Malam Tahun Baru (7 hari lagi)', 'Tahun Baru (8 hari lagi)']);
    assert.ok(at('2027-02-01').some((moment) => /^Ramadhan \(\d hari lagi\)$/.test(moment)));
    const ramadhan = at('2027-03-01');
    assert.equal(ramadhan[0], 'Ramadhan (sedang berlangsung)');
    assert.ok(ramadhan.some((moment) => moment.startsWith('Idul Fitri')));
    assert.deepEqual(at('2027-07-10'), []);
  });

  it('postingan dibandingkan setelah datanya cukup, yang paling ramai lebih dulu', () => {
    const post = (interactions: number, topic: string) =>
      ({ published_at: new Date('2026-12-21T19:00:00+07:00'), media_type: 'carousel', category: 'Edukasi', topic, insights: { reach: 50, interactions } }) as const;
    assert.equal(comparePosts([post(1, 'a'), post(2, 'b'), post(3, 'c'), post(4, 'd')]), null);
    const text = comparePosts([1, 9, 5, 7, 3].map((value) => post(value, `topik ${value}`)))!;
    assert.match(text, /^Paling berhasil:\n- Edukasi, slide, Senin.*interaksi 9. Isi: topik 9\n.*topik 7\n\nPaling sepi:\n.*topik 3\n.*topik 1$/);
  });
});

describe('jadwal konten mingguan', () => {
  const wib = (value: string) => new Date(`${value}:00+07:00`);
  // Senin sampai Jumat, mulai Rabu 6 Januari 2027
  const schedule: SlotSchedule = {
    repeat_type: 'weekly', days_of_week: [1, 2, 3, 4, 5], publish_times: ['19:00'], start_date: '2027-01-06', end_date: null,
    category_id: 'promo', category_ids: ['promo', 'edukasi'], media_type: 'carousel', with_story: true,
  };

  it('Sabtu menyiapkan sampai Minggu pekan berikutnya, dan tetap di pekan itu sampai Jumat', () => {
    assert.equal(weeklyHorizon(wib('2027-01-09T00:00')).toISOString(), wib('2027-01-17T23:59').toISOString());
    assert.equal(weeklyHorizon(wib('2027-01-15T23:00')).toISOString(), wib('2027-01-17T23:59').toISOString());
    assert.equal(weeklyHorizon(wib('2027-01-16T00:00')).toISOString(), wib('2027-01-24T23:59').toISOString());
  });

  it('kategori berganti tiap hari tayang, akhir pekan tidak dihitung', () => {
    const days = ['2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-20'];
    assert.deepEqual(days.map((day) => categoryOn(schedule, day)), ['promo', 'edukasi', 'promo', 'edukasi', 'promo', 'promo']);
    assert.equal(categoryOn({ ...schedule, category_ids: [] }, '2027-01-07'), 'promo');
    assert.equal(categoryOn({ ...schedule, repeat_type: 'daily', days_of_week: [] }, '2027-01-09'), 'edukasi');
  });

  it('Story menyusul 30 menit setelah postingan dengan kategori yang sama', () => {
    const slots = slotsBetween(schedule, wib('2027-01-09T09:00'), weeklyHorizon(wib('2027-01-09T09:00')));
    assert.equal(slots.length, 10);
    assert.deepEqual(slots.slice(0, 2), [
      { scheduledAt: wib('2027-01-11T19:00'), media_type: 'carousel', category_id: 'edukasi' },
      { scheduledAt: wib('2027-01-11T19:30'), media_type: 'story', category_id: 'edukasi' },
    ]);
    // postingannya sudah tayang, Story-nya belum
    const between = slotsBetween(schedule, wib('2027-01-11T19:10'), wib('2027-01-11T21:00'));
    assert.deepEqual(between.map((slot) => slot.media_type), ['story']);
  });

  it('Facebook cukup satu gambar, dan Story hanya untuk Instagram dan Facebook', () => {
    const options = { facebook_single_image: true, with_story: true };
    assert.equal(mediaTypeFor(options, { media_type: 'carousel' }, 'Facebook'), 'image');
    assert.equal(mediaTypeFor(options, { media_type: 'carousel' }, 'Instagram'), 'carousel');
    assert.equal(mediaTypeFor(options, { media_type: 'story' }, 'TikTok'), null);
    assert.equal(mediaTypeFor({ ...options, facebook_single_image: false }, { media_type: 'carousel' }, 'Facebook'), 'carousel');
  });
});

describe('satuan besar', () => {
  const karton = { pack_unit: 'karton', pack_size: 24 };

  it('jumlah ditulis dalam satuan besar dan sisanya', () => {
    const tulis = (quantity: number, pack = {}) => formatPacked(quantity, 'botol', pack);
    assert.deepEqual([246, 240, 6, 0].map((quantity) => tulis(quantity, karton)), ['10 karton + 6 botol', '10 karton', '6 botol', '0 botol']);
    assert.equal(tulis(1246), '1.246 botol');
    // isi berdesimal, misalnya jeriken 2,5 liter
    assert.equal(formatPacked(8.7, 'liter', { pack_unit: 'jeriken', pack_size: '2.50' }), '3 jeriken + 1,2 liter');
  });

  it('harga karton yang tidak habis dibagi tetap pas saat dikali lagi', () => {
    for (const [harga, isi, jumlah] of [[100000, 24, 100000], [99999, 7, 14285], [576000, 24, 10]] as const) {
      const satuan = toUnitPrice(harga, isi);
      assert.equal(toPackPrice(satuan, isi), harga);
      assert.equal(Math.round(satuan * isi * jumlah), harga * jumlah);
    }
    assert.deepEqual([readPrice('24000'), readPrice('4166.66666667')], ['24000.00', '4166.66666667']);
  });

  it('dokumen memakai satuan yang dibeli selama kartonnya utuh', () => {
    const baris = { unit: 'botol', price: 24000, ...karton };
    assert.deepEqual(toBoughtUnit({ ...baris, quantity: 240 }), { quantity: 10, unit: 'karton', price: 576000 });
    assert.deepEqual(toBoughtUnit({ ...baris, quantity: 26 }), { quantity: 26, unit: 'botol', price: 24000 });
    assert.deepEqual([shownPrice({ ...baris, quantity: 26 }), shownPrice({ ...baris, quantity: 2 })], [576000, 24000]);
  });
});

describe('klaim promo supplier', () => {
  const barang = [{ id: 'rose', name: 'Rose', unit: 'botol' }];
  const pakai = (items: object[], lain: object) =>
    ({ sales_order_id: 'so', debit_note_id: null, sales_order: { status: 'sent', items }, ...lain }) as unknown as TradePromoUsage;
  const kembali = (jumlah: Record<string, number>, pending: string[] = []) => ({ refunded: new Map(Object.entries(jumlah)), pending: new Set(pending) });

  it('potongan hanya diklaim untuk barang yang tidak kembali, sebesar bagian yang ditanggung', () => {
    const promo = { form: 'percent' as const, value: 5, products: barang, buy_quantity: null, free_quantity: null, free_product: null };
    const item = { id: 'a', product_id: 'rose', quantity: 300, price: '23750', normal_price: '25000', is_bonus: false };
    const penuh = pakai([item], { given_amount: 375000, covered_amount: 375000 });
    assert.deepEqual(readClaim(promo, penuh, kembali({ a: 20 })), { state: 'ready', amount: 350000, quantity: 0 });
    const separuh = pakai([item], { given_amount: 375000, covered_amount: 187500 });
    assert.equal(readClaim(promo, separuh, kembali({ a: 150 })).amount, 93750);
    assert.equal(readClaim(promo, penuh, kembali({ a: 300 })).state, 'empty');
    assert.equal(readClaim(promo, penuh, kembali({}, ['so'])).state, 'returning');
  });

  it('barang gratis mengikuti jumlah yang tetap dibeli', () => {
    const promo = { form: 'goods' as const, value: 18000, products: barang, buy_quantity: 100, free_quantity: 5, free_product: { id: 'rose', name: 'Rose', unit: 'botol' } };
    const usage = pakai(
      [
        { id: 'a', product_id: 'rose', product_name: 'Rose', quantity: 300, price: '25000', normal_price: null, is_bonus: false },
        { id: 'c', product_id: null, product_name: 'Botol (Bonus)', quantity: 15, price: '0', normal_price: null, is_bonus: true },
        { id: 'b', product_id: 'rose', product_name: 'Rose (Bonus)', quantity: 15, price: '0', normal_price: null, is_bonus: true },
      ],
      { given_quantity: 15, covered_quantity: 15 }
    );
    assert.deepEqual(readClaim(promo, usage, kembali({ a: 100 })), { state: 'ready', amount: 180000, quantity: 10 });
    assert.equal(readClaim(promo, usage, kembali({ b: 12 })).quantity, 3);
  });
});
