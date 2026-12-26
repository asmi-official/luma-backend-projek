import path from 'path';
import sharp from 'sharp';
import { invalid } from '../../utils/app-error';
import { readDocumentFile } from '../documents/service';
import type { Canvas } from './canvas';

/** Gambar konten yang digambar AI sebagai SVG, tanpa kuota pembuat gambar */

const MAX_SVG_LENGTH = 200_000;
const RENDER_TIMEOUT_SECONDS = 20;
// gambar yang menempel di SVG bisa besar; tanpa batas, satu SVG bisa menghabiskan memori server
const MAX_PIXELS = 4096 * 4096;

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

const HREF = /(\s(?:xlink:)?href\s*=\s*)(["'])(https?:[^"']+)\2/gi;

/** Alamat foto atau logo di Luma diganti isinya: pembuat gambar tidak mengunduh apa pun dari internet */
const embedLumaFiles = (svg: string): string =>
  svg.replace(HREF, (_all, attribute: string, quote: string, url: string) => {
    const mime = MIME_BY_EXTENSION[path.extname(url.split('?')[0] ?? '').toLowerCase()];
    const file = mime ? readDocumentFile(url) : null;
    if (!file) throw invalid('svg', `Gambar ${url} bukan file di Luma. Pakai file_url dari Pustaka Aset, brief, atau produk.`);
    return `${attribute}${quote}data:${mime};base64,${file.toString('base64')}${quote}`;
  });

/** SVG menjadi PNG seukuran kanvasnya. Yang tidak bisa dibaca ditolak dengan sebabnya, supaya AI bisa memperbaikinya */
export const renderSvg = async (svg: unknown, { width, height }: Canvas): Promise<Buffer> => {
  if (typeof svg !== 'string' || !/<svg[\s>]/i.test(svg)) throw invalid('svg', 'Isi SVG tidak ditemukan');
  if (svg.length > MAX_SVG_LENGTH) throw invalid('svg', `SVG maksimal ${MAX_SVG_LENGTH} karakter`);
  const source = Buffer.from(embedLumaFiles(svg));
  try {
    return await sharp(source, { limitInputPixels: MAX_PIXELS })
      .resize(width, height, { fit: 'contain', background: '#ffffff' })
      .timeout({ seconds: RENDER_TIMEOUT_SECONDS })
      .png()
      .toBuffer();
  } catch (err) {
    throw invalid('svg', `SVG tidak bisa digambar: ${err instanceof Error ? err.message.slice(0, 200) : 'isinya rusak'}`);
  }
};
