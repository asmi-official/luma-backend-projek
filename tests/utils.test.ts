import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Op } from 'sequelize';
import { decrypt, encrypt, safeDecrypt } from '../src/utils/encryption';
import { BadRequestError } from '../src/utils/app-error';
import {
  MAX_DATE_RANGE_DAYS,
  buildDateRangeWhere,
  buildOrderFromSort,
  buildWhereFromFilters,
  parseFilterQuery,
  parseSortQuery,
} from '../src/utils/query-filter';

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
