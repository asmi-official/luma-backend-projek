import nodemailer, { type Transporter } from 'nodemailer';
import logger from '../config/logger';
import { AppError } from '../utils/app-error';

/**
 * Pengirim email lewat SMTP, bawaannya Gmail. SMTP_PASSWORD untuk Gmail adalah "Sandi aplikasi" 16 huruf
 * (myaccount.google.com/apppasswords), bukan password akun Google.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: { filename: string; path: string; cid: string }[];
}

const TIMEOUT_MS = 10_000;

let transporter: Transporter | undefined;

const getTransporter = (user: string, pass: string): Transporter => {
  const port = Number(process.env.SMTP_PORT || 465);
  transporter ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user, pass },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  return transporter;
};

export const sendMail = async (mail: Mail): Promise<void> => {
  const user = process.env.SMTP_USER?.trim();
  // Google menampilkan sandi aplikasi berkelompok dengan spasi
  const pass = process.env.SMTP_PASSWORD?.replace(/\s/g, '');
  if (!user || !pass) {
    logger.error('[mail] SMTP_USER atau SMTP_PASSWORD belum diisi di server');
    throw new AppError('Pengiriman email belum aktif. Hubungi admin LUMA', 503);
  }

  try {
    await getTransporter(user, pass).sendMail({ from: { name: 'LUMA', address: user }, ...mail });
  } catch (err) {
    // isi email dan alamat tujuan tidak dicatat, karena memuat kode
    const { code, responseCode } = err as { code?: string; responseCode?: number };
    logger.error(`[mail] email gagal dikirim (${code ?? 'tanpa kode'}${responseCode ? `, ${responseCode}` : ''})`);
    throw new AppError('Email gagal dikirim. Coba lagi beberapa saat lagi', 502);
  }
};
