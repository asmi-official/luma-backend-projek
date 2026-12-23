import path from 'path';
import { parseMarkdown } from './markdown';
import { renderCsv, renderXlsx } from './spreadsheet';
import { renderDocx } from './docx';
import { renderPdf } from './pdf';
import type { AnalystFile } from '../types';

/**
 * File yang dibuat Chat AI. AI hanya menulis isinya sebagai markdown di dalam tag <file name="laporan.pdf">, jadi
 * semua model bisa membuatnya; file sebenarnya dibuat di sini saat tombol unduh ditekan dan tidak disimpan di server.
 */

const MIME_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};
// ekstensi lain yang mungkin ditulis AI
const ALIASES: Record<string, string> = { '.doc': '.docx', '.xls': '.xlsx', '.markdown': '.md', '.txt': '.md' };
const MAX_NAME = 80;

/** Nama yang aman dipakai sebagai nama file, dengan ekstensi yang didukung (selain itu PDF) */
export const safeFileName = (name: string): string => {
  const written = path.extname(name).toLowerCase();
  const extension = ALIASES[written] ?? (MIME_TYPES[written] ? written : '.pdf');
  const base = (written ? name.slice(0, -written.length) : name)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, MAX_NAME);
  return `${base || 'laporan'}${extension}`;
};

// </file> yang hilang berarti jawabannya terpotong: isinya tetap dipakai sampai akhir
const FILE_TAG = /<file\s+name\s*=\s*["']([^"'\n]+)["']\s*>([\s\S]*?)(?:<\/file>|$)/gi;

/** Memisahkan file dari teks jawaban AI */
export const extractFiles = (text: string): { answer: string; files: AnalystFile[] } => {
  const files: AnalystFile[] = [];
  const rest = text.replace(FILE_TAG, (_, name: string, body: string) => {
    // AI kadang membungkus isinya lagi dengan ```markdown
    const content = body.trim().replace(/^```\w*\n([\s\S]*?)\n?```$/, '$1').trim();
    if (content) files.push({ name: safeFileName(name), content });
    return '\n';
  });
  // pagar ``` kosong yang tersisa bila seluruh tag dibungkus blok kode
  const answer = (files.length > 0 ? rest.replace(/```\w*\s*```/g, '') : text).replace(/\n{3,}/g, '\n\n').trim();
  return { answer: answer || (files.length > 0 ? 'File-nya sudah jadi, silakan diunduh.' : text.trim()), files };
};

export const renderFile = async ({ name, content }: AnalystFile): Promise<{ name: string; mimeType: string; buffer: Buffer }> => {
  const fileName = safeFileName(name);
  const extension = path.extname(fileName);
  const blocks = parseMarkdown(content);
  const render: Record<string, () => Buffer | Promise<Buffer>> = {
    '.pdf': () => renderPdf(blocks),
    '.docx': () => renderDocx(blocks),
    '.xlsx': () => renderXlsx(blocks),
    '.csv': () => renderCsv(blocks, content),
    '.md': () => Buffer.from(`${content}\n`),
  };
  return { name: fileName, mimeType: MIME_TYPES[extension], buffer: await render[extension]() };
};
