import logger from '../../config/logger';
import { sendWhatsappFile } from '../../clients/whatsapp';
import { rupiah } from '../../utils/pdf';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import { frontendUrl } from '../../utils/document-check';
import { describeGoods, versionOf } from './agreement';
import { describeReturn, documentFileName, renderReturnDocument, type ReturnForDocument } from './document';
import { cashOf, refreshOffset } from './offset';
import { findReturnForDocument, updateReturnOrder } from './repository';

const approvalUrl = (id: string): string => {
  const base = frontendUrl();
  if (!base) throw new Error('FRONTEND_URL belum diatur di server');
  return `${base}/persetujuan/${id}`;
};

/** Yang berikutnya terjadi sesudah return-nya resmi */
const describeNext = (row: ReturnForDocument): string => {
  const { type, resolution, refund_account } = row;
  if (resolution === 'replacement') return type === 'sales' ? 'Barang penggantinya kami kirim tanpa tagihan.' : 'Kami tunggu barang penggantinya.';
  const offset = Number(row.offset_amount);
  const cut = offset > 0 ? `Tagihannya dipotong ${rupiah(offset)}. ` : '';
  const money = rupiah(cashOf(row));
  if (type === 'sales') return `${cut}Uang ${money} akan ditransfer${refund_account ? ` ke ${refund_account}` : ''}.`;
  return `${cut}Kami tunggu uang kembalinya ${money}${refund_account ? ` ke ${refund_account}` : ''}.`;
};

const describeDone = (row: ReturnForDocument): string => {
  const { type, resolution } = row;
  if (resolution === 'replacement') return 'barang penggantinya sudah lengkap diterima';
  const cash = cashOf(row);
  if (cash === 0) return `tagihannya sudah dipotong ${rupiah(Number(row.offset_amount))}`;
  return type === 'sales' ? `uang ${rupiah(cash)} sudah ditransfer. Bukti transfernya ada di link di bawah` : `uang ${rupiah(cash)} sudah kami terima`;
};

const buildCaption = (row: ReturnForDocument): string => {
  const { seller, party, source_no, items } = describeReturn(row);
  const hello = `Halo ${party.contact},`;
  const link = approvalUrl(row.id);
  if (row.status === 'cancelled') return `${hello} return *${row.return_no}* dari *${seller}* untuk ${source_no} dibatalkan: ${row.cancel_reason}\n\nRinciannya: ${link}`;
  if (row.status === 'done') return `${hello} return *${row.return_no}* dari *${seller}* selesai, ${describeDone(row)}.\n\nDokumennya bisa diunduh lagi di sini: ${link}`;
  if (row.status === 'open') return `${hello} return *${row.return_no}* dengan *${seller}* sudah resmi. ${describeNext(row)}\n\nSimpan dokumen ini. Bisa diunduh lagi di sini: ${link}`;
  const goods = describeGoods(items);
  const what = row.kind === 'unfulfilled' ? `${goods} dari pesanan ${source_no} tidak bisa kami kirim` : `${goods} dari ${source_no} rusak`;
  const offset = Number(row.offset_amount);
  const cash = cashOf(row);
  const money = [...(offset > 0 ? [`tagihan dipotong ${rupiah(offset)}`] : []), ...(cash > 0 ? [`uang ${rupiah(cash)} kembali`] : [])].join(' dan ');
  const offer = row.resolution === 'refund' ? money : 'diganti barang baru';
  return `${hello} ini usulan return *${row.return_no}* dari *${seller}*: ${what}, ${offer}.\n\nTolong dicek, lalu tekan *Saya Setuju* atau *Minta Diubah* di sini: ${link}`;
};

/** PDF sesuai keadaan return-nya sekarang; yang diunduh kedua pihak dan yang dikirim ke WhatsApp selalu sama */
export const buildReturnDocument = async (row: ReturnForDocument) => ({ name: documentFileName(row), content: await renderReturnDocument(row) });

const send = async (id: string): Promise<void> => {
  const row = await refreshOffset((await findReturnForDocument({ id })) as ReturnForDocument);
  const { name, content } = await buildReturnDocument(row);
  await sendWhatsappFile(row.owner_id, {
    phone: describeReturn(row).party.phone,
    content,
    name,
    type: 'application/pdf',
    caption: buildCaption(row),
    key: `return-order-${id}-${row.status}-${versionOf(row)}-${Math.floor(Date.now() / 60_000)}`,
  });
  await updateReturnOrder(id, { document_sent_at: new Date() });
};

/** Tidak pernah melempar error: return-nya sudah tercatat, dan link-nya masih bisa disalin atau dikirim ulang */
export const sendReturnDocument = async (id: string): Promise<void> => {
  if (!process.env.WHATSAPP_GATEWAY_URL) return;
  await send(id).catch((err: unknown) => {
    // usaha yang belum menghubungkan WhatsApp bukan kegagalan
    if (!(err instanceof NotFoundError)) logger.warn(`[return-orders] dokumen ${id} gagal dikirim: ${err instanceof Error ? err.message : String(err)}`);
  });
};

/** Dari tombol Kirim Ulang, jadi kegagalannya ditampilkan */
export const resendReturnDocument = async (id: string): Promise<void> => {
  try {
    await send(id);
  } catch (err) {
    if (err instanceof NotFoundError) throw new ConflictError('WhatsApp usaha belum terhubung. Owner bisa menghubungkannya di Metode Pembayaran');
    throw err;
  }
};
