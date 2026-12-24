import { Op, OrderItem, WhereOptions } from 'sequelize';
import { BadRequestError } from './app-error';

export type FilterOperator = 'equal' | 'notEqual' | 'like' | 'in' | 'gt' | 'gte' | 'lt' | 'lte';

export interface FilterCondition {
  key: string;
  operator: FilterOperator;
  value: unknown;
}

export interface SortCondition {
  key: string;
  order: 'asc' | 'desc';
}

const OPERATOR_MAP: Record<FilterOperator, symbol> = {
  equal: Op.eq,
  notEqual: Op.ne,
  like: Op.iLike, // tidak membedakan huruf besar/kecil, supaya pencarian "kas" tetap menemukan "Kasir"
  in: Op.in,
  gt: Op.gt,
  gte: Op.gte,
  lt: Op.lt,
  lte: Op.lte,
};

// parse query param JSON seperti ?filter=[{"key":"type_param","operator":"equal","value":"PAYMENT"}]
export const parseJsonArrayQuery = <T>(raw: unknown, paramName: string): T[] => {
  if (raw === undefined || raw === null || raw === '') return [];

  if (typeof raw !== 'string') {
    throw new BadRequestError(`${paramName} harus berupa JSON array yang valid`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestError(`${paramName} harus berupa JSON array yang valid`);
  }

  if (!Array.isArray(parsed)) {
    throw new BadRequestError(`${paramName} harus berupa JSON array`);
  }

  return parsed as T[];
};

export const parseFilterQuery = (raw: unknown): FilterCondition[] => {
  const items = parseJsonArrayQuery<FilterCondition>(raw, 'filter');

  return items.map((item) => {
    if (!item || typeof item.key !== 'string' || typeof item.operator !== 'string' || !(item.operator in OPERATOR_MAP)) {
      throw new BadRequestError('filter tidak valid, wajib berisi key dan operator yang didukung');
    }
    return item;
  });
};

// parse query param sederhana seperti ?sort=created_at&order=asc
export const parseSortQuery = (sort: unknown, order: unknown): SortCondition | null => {
  if (sort === undefined || sort === null || sort === '') return null;

  if (typeof sort !== 'string') {
    throw new BadRequestError('Validasi gagal', [
      { field: 'sort', message: 'sort harus berupa nama kolom' },
    ]);
  }

  const orderValue = typeof order === 'string' ? order.toLowerCase() : 'asc';
  if (orderValue !== 'asc' && orderValue !== 'desc') {
    throw new BadRequestError('Validasi gagal', [
      { field: 'order', message: "order harus 'asc' atau 'desc'" },
    ]);
  }

  return { key: sort, order: orderValue };
};

const assertAllowedKey = (key: string, allowedKeys: readonly string[]): void => {
  if (!allowedKeys.includes(key)) {
    throw new BadRequestError(`Kolom '${key}' tidak dapat difilter/diurutkan`);
  }
};

// bangun WhereOptions dari filter conditions, hanya untuk kolom yang ada di allowedKeys
export const buildWhereFromFilters = <T extends object = any>(
  filters: FilterCondition[],
  allowedKeys: readonly string[]
): WhereOptions<T> => {
  const where: Record<string | symbol, unknown> = {};

  for (const { key, operator, value } of filters) {
    assertAllowedKey(key, allowedKeys);
    const opSymbol = OPERATOR_MAP[operator];

    if (operator === 'like') {
      where[key] = { [opSymbol]: `%${value}%` };
    } else if (operator === 'in') {
      where[key] = { [opSymbol]: Array.isArray(value) ? value : [value] };
    } else {
      where[key] = { [opSymbol]: value };
    }
  }

  return where as WhereOptions<T>;
};

// bangun Order sequelize dari 1 sort condition, hanya untuk kolom yang ada di allowedKeys.
// id jadi penentu bila nilainya sama: tanpa itu urutannya bisa berbeda antar halaman, dan ada baris yang
// tampil dua kali atau tidak tampil sama sekali
export const buildOrderFromSort = (sort: SortCondition | null, allowedKeys: readonly string[]): OrderItem[] => {
  if (!sort) return [];

  assertAllowedKey(sort.key, allowedKeys);
  const direction = sort.order.toUpperCase();
  return sort.key === 'id' ? [['id', direction]] : [[sort.key, direction], ['id', direction]];
};

// batas rentang tanggal untuk start_date/end_date, supaya export/list tidak menarik data terlalu besar
export const MAX_DATE_RANGE_DAYS = 90;

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// ?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD → kondisi rentang untuk 1 kolom tanggal (default created_at).
// dibuat terpisah dari `filter`, karena buildWhereFromFilters hanya menyimpan 1 kondisi per kolom
// (gte + lte di kolom yang sama akan saling menimpa).
// tanggal dibaca dalam zona waktu server: start_date mulai 00:00:00, end_date sampai 23:59:59.999
// dateOnly = true untuk kolom DATEONLY (mis. purchase_date): dibandingkan sebagai teks 'YYYY-MM-DD',
// supaya tidak bergeser 1 hari saat Date lokal dikonversi ke UTC
export const buildDateRangeWhere = (
  startDate: unknown,
  endDate: unknown,
  column = 'created_at',
  dateOnly = false
): Record<string, unknown> => {
  const hasStart = startDate !== undefined && startDate !== '';
  const hasEnd = endDate !== undefined && endDate !== '';
  if (!hasStart && !hasEnd) return {};

  if (!hasStart || !hasEnd) {
    throw new BadRequestError('start_date dan end_date wajib diisi bersamaan', [
      { field: hasStart ? 'end_date' : 'start_date', message: 'Tanggal wajib diisi' },
    ]);
  }

  const parse = (value: unknown, field: string, time: string): Date => {
    const date = typeof value === 'string' && DATE_ONLY_PATTERN.test(value) ? new Date(`${value}T${time}`) : null;
    if (!date || Number.isNaN(date.getTime())) {
      throw new BadRequestError('Format tanggal tidak valid', [
        { field, message: 'Format tanggal harus YYYY-MM-DD' },
      ]);
    }
    return date;
  };

  const start = parse(startDate, 'start_date', '00:00:00');
  const end = parse(endDate, 'end_date', '23:59:59.999');

  if (start > end) {
    throw new BadRequestError('Rentang tanggal tidak valid', [
      { field: 'end_date', message: 'Tanggal akhir tidak boleh sebelum tanggal awal' },
    ]);
  }

  const rangeDays = Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (rangeDays > MAX_DATE_RANGE_DAYS) {
    throw new BadRequestError('Rentang tanggal terlalu panjang', [
      { field: 'end_date', message: `Rentang tanggal maksimal ${MAX_DATE_RANGE_DAYS} hari` },
    ]);
  }

  if (dateOnly) {
    return { [column]: { [Op.gte]: startDate as string, [Op.lte]: endDate as string } };
  }

  return { [column]: { [Op.gte]: start, [Op.lte]: end } };
};
