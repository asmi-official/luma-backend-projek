import path from 'path';
import type { Mail } from '../../clients/mail';

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const LOGO_CID = 'luma-logo';

// Tabel dan style di tiap elemen, karena Gmail dan Outlook membuang <style> dan tidak mengenal flexbox
const html = (name: string, code: string, minutes: number) => `<!doctype html>
<html lang="id">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kode ganti password LUMA</title></head>
<body style="margin:0;padding:0;background:#f3f4fb;">
<div style="display:none;max-height:0;overflow:hidden;">Kode ini berlaku ${minutes} menit. Jangan berikan ke siapa pun.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4fb;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;font-family:Inter,Arial,Helvetica,sans-serif;color:#20242d;">
<tr><td style="padding:28px 28px 0;"><img src="cid:${LOGO_CID}" width="96" alt="LUMA" style="display:block;border:0;"></td></tr>
<tr><td style="padding:24px 28px 0;">
<h1 style="margin:0;font-size:22px;line-height:1.3;font-weight:700;">Ganti password Anda</h1>
<p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#4f5a6b;">Halo ${escapeHtml(name)}, masukkan kode ini di halaman Lupa Password LUMA.</p>
</td></tr>
<tr><td style="padding:20px 28px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td align="center" style="background:#eef0fd;border-radius:12px;padding:20px 8px;font-size:34px;line-height:1.2;font-weight:700;letter-spacing:8px;color:#4e5bd6;">${code}</td>
</tr></table>
<p style="margin:12px 0 0;font-size:13px;line-height:1.6;color:#6a7789;text-align:center;">Berlaku ${minutes} menit</p>
</td></tr>
<tr><td style="padding:20px 28px 28px;">
<p style="margin:0;padding-top:20px;border-top:1px solid #e9e9ea;font-size:13px;line-height:1.6;color:#6a7789;">Jangan berikan kode ini ke siapa pun, termasuk yang mengaku dari LUMA. Kalau Anda tidak meminta ganti password, abaikan email ini. Password Anda tidak berubah.</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

export const resetCodeEmail = ({ name, code, minutes }: { name: string; code: string; minutes: number }): Omit<Mail, 'to'> => ({
  subject: `${code} adalah kode ganti password LUMA Anda`,
  text: [
    `Halo ${name},`,
    `Kode ganti password LUMA Anda: ${code}`,
    `Kode ini berlaku ${minutes} menit. Jangan berikan ke siapa pun, termasuk yang mengaku dari LUMA.`,
    'Kalau Anda tidak meminta ganti password, abaikan email ini. Password Anda tidak berubah.',
  ].join('\n\n'),
  html: html(name, code, minutes),
  attachments: [{ filename: 'luma.png', path: path.resolve('assets/email/luma-logo.png'), cid: LOGO_CID }],
});
