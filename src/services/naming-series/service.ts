import { Transaction } from 'sequelize';
import { findNamingSeriesByKey, createNamingSeries, incrementSeq } from './repository';
import type { TypeNamingSeries } from './model';

// Format id: TYPE_OWNERID_PREFIX_YEAR_COMPANYCODE.
// owner_id ikut masuk id supaya counter tiap owner tidak saling bertabrakan di primary key
const buildId = (
  type_naming_series: TypeNamingSeries,
  owner_id: string,
  prefix: string,
  year: number,
  company_code: string
) => `${type_naming_series}_${owner_id}_${prefix}_${year}_${company_code}`;

// Format nomor dokumen: PREFIX/YEAR/COMPANYCODE/SEQ (SEQ 7 digit), contoh: PROD/2026/A3F9/0000001
const buildSerialNumber = (prefix: string, year: number, company_code: string, seq: number) =>
  `${prefix}/${year}/${company_code}/${String(seq).padStart(7, '0')}`;

type SerialKey = {
  type_naming_series: TypeNamingSeries;
  owner_id: string;
  prefix: string;
  year: number;
  company_code: string;
};

/** Beberapa nomor berurutan sekaligus, dengan jumlah query yang sama seperti satu nomor */
export const generateSerialNumbers = async (key: SerialKey, count: number, t?: Transaction): Promise<string[]> => {
  const { type_naming_series, owner_id, prefix, year, company_code } = key;
  const find = () => findNamingSeriesByKey(type_naming_series, owner_id, prefix, year, company_code, t);
  let last = count;

  const existing = await find();
  if (existing) {
    // increment di DB dulu, lalu baca ulang supaya dapat nilai aktual bukan nilai lama di memory
    await incrementSeq(existing.id, count, t);
    last = (await find())!.seq;
  } else {
    // belum ada kombinasi type+owner+prefix+year+company_code → buat record baru, seq mulai 1
    const id = buildId(type_naming_series, owner_id, prefix, year, company_code);
    await createNamingSeries({ id, ...key, seq: count }, t);
  }

  return Array.from({ length: count }, (_, index) => buildSerialNumber(prefix, year, company_code, last - count + 1 + index));
};

// counter dipisah per type_naming_series + owner_id, jadi PRODUCT dan INVOICE punya
// urutan sendiri-sendiri, dan tiap owner punya urutannya sendiri juga
export const generateSerialNumber = async (
  type_naming_series: TypeNamingSeries,
  owner_id: string,
  prefix: string,
  year: number,
  company_code: string,
  t?: Transaction
): Promise<string> => {
  const [serial] = await generateSerialNumbers({ type_naming_series, owner_id, prefix, year, company_code }, 1, t);
  return serial!;
};
