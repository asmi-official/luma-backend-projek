import { invalid } from './app-error';

const SIGNATURES = [
  { type: 'image/jpeg', extension: 'jpg', matches: (file: Buffer) => file.subarray(0, 3).toString('hex') === 'ffd8ff' },
  { type: 'image/png', extension: 'png', matches: (file: Buffer) => file.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' },
  { type: 'image/webp', extension: 'webp', matches: (file: Buffer) => file.subarray(0, 4).toString() === 'RIFF' && file.subarray(8, 12).toString() === 'WEBP' },
  { type: 'application/pdf', extension: 'pdf', matches: (file: Buffer) => file.subarray(0, 5).toString() === '%PDF-' },
];

/**
 * Foto atau PDF bukti, dikenali dari isinya. File tersimpan bisa dibuka dari alamat API, jadi nama dan jenis dari
 * pengunggah tidak dipakai: file .html yang mengaku gambar tidak pernah tersimpan.
 */
export const parseEvidence = (file: Express.Multer.File | undefined, field: string, label: string, name: string): Express.Multer.File => {
  if (!file) throw invalid(field, `${label} wajib diisi`);
  const known = SIGNATURES.find(({ matches }) => matches(file.buffer));
  if (!known) throw invalid(field, `${label} harus berupa JPG, PNG, WEBP, atau PDF`);
  return { ...file, originalname: `${name}.${known.extension}`, mimetype: known.type };
};
