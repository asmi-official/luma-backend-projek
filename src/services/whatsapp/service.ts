import logger from '../../config/logger';
import {
  addWhatsappDevice,
  getWhatsappDevice,
  getWhatsappPairCode,
  removeWhatsappDevice,
  sendWhatsappMessage,
} from '../../clients/whatsapp';
import { ConflictError, ForbiddenError, NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import { hitRateLimit } from '../../utils/rate-limit';
import { findCompanyById } from '../company/repository';
import type SalesTransaction from '../transactions/model';
import { recordInvoice } from '../transactions/repository';
import { parsePhone } from '../transactions/validation';
import { OWNER_ROLE } from '../users/model';
import { findUserById } from '../users/repository';

type OwnerRequester = { user_id: string; role: string };

// setiap kode memunculkan notifikasi di HP Owner, dan WhatsApp membatasi permintaan yang terlalu sering
const CODES_PER_MINUTE = 3;

const assertOwner = ({ role, user_id }: OwnerRequester): string => {
  if (role !== OWNER_ROLE) throw new ForbiddenError('Hanya Owner yang dapat mengatur WhatsApp usaha');
  return user_id;
};

/** Nomor yang diisi Owner saat mendaftar */
const getOwnerPhone = async (owner_id: string): Promise<string | null> => (await findUserById(owner_id))?.phone ?? null;

export const getWhatsappService = async (requester: OwnerRequester) => {
  const owner_id = assertOwner(requester);
  const [device, phone] = await Promise.all([getWhatsappDevice(owner_id), getOwnerPhone(owner_id)]);
  // nomor Profil bisa diganti sesudah tertaut, jadi yang ditampilkan nomor yang benar-benar mengirim
  const sender = device?.is_logged_in ? device.jid.replace(/[:@].*$/, '').replace(/^62/, '0') : null;
  return { is_linked: Boolean(sender), is_online: Boolean(sender && device?.is_connected), sender, phone };
};

/** Kode untuk Perangkat Tertaut di WhatsApp Owner; sesudah diketik di sana, Luma bisa mengirim dari nomornya */
export const linkWhatsappService = async (requester: OwnerRequester) => {
  const owner_id = assertOwner(requester);
  const phone = parsePhone(await getOwnerPhone(owner_id), 'phone', 'Nomor HP di Profil');
  const device = await getWhatsappDevice(owner_id);
  if (device?.is_logged_in) throw new ConflictError('WhatsApp usaha sudah terhubung');

  const wait = hitRateLimit(`whatsapp-code:${owner_id}`, CODES_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering meminta kode. Coba lagi dalam ${wait} detik.`, wait);
  if (!device) await addWhatsappDevice(owner_id);
  return { phone, code: await getWhatsappPairCode(owner_id, phone) };
};

export const unlinkWhatsappService = (requester: OwnerRequester): Promise<void> => removeWhatsappDevice(assertOwner(requester));

const invoiceUrl = (id: string): string => {
  const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '');
  if (!frontendUrl) throw new Error('FRONTEND_URL belum diatur di server');
  return `${frontendUrl}/pesanan/${id}`;
};

const invoiceText = ({ id, customer_name, transaction_no, total }: SalesTransaction, branch: string): string =>
  [
    `Halo ${customer_name}, pembayaran pesanan Anda di *${branch}* sudah kami terima.`,
    '',
    `No. Pesanan: *${transaction_no.slice(-4)}*`,
    `No. Invoice: ${transaction_no}`,
    `Total: Rp${Number(total).toLocaleString('id-ID')}`,
    '',
    'Rincian dan bukti pesanan:',
    invoiceUrl(id),
  ].join('\n');

const MAX_ERROR = 255;

/**
 * Mengirim invoice begitu pesanan pelanggan lunas. Tidak pernah melempar error: pembayarannya sudah tercatat, dan
 * invoice yang gagal masih bisa dikirim dari tombol di Riwayat Transaksi.
 */
export const sendPaidInvoice = async (order: SalesTransaction): Promise<void> => {
  const { id, owner_id, company_id, customer_phone, transaction_no } = order;
  // server tanpa layanan WhatsApp tetap bisa menerima pesanan
  if (!customer_phone || !process.env.WHATSAPP_GATEWAY_URL) return;
  try {
    const branch = await findCompanyById(company_id);
    await sendWhatsappMessage(owner_id, customer_phone, invoiceText(order, branch?.company_name ?? 'toko kami'), `invoice-${id}`);
    await recordInvoice(id, { invoice_sent_at: new Date(), invoice_error: null });
  } catch (err) {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (err instanceof NotFoundError) return;
    const reason = err instanceof Error ? err.message : String(err);
    logger.warn(`[whatsapp] invoice ${transaction_no} gagal dikirim: ${reason}`);
    await recordInvoice(id, { invoice_error: reason.slice(0, MAX_ERROR) }).catch(() => undefined);
  }
};
