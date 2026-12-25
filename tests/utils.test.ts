import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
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
