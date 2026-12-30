import { randomBytes, randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import type { MidtransAccount } from '../../clients/midtrans';
import { sellsDirectly } from '../company/business-type';
import { findFlexParamIdsByName } from '../flex-params/repository';
import { TRANSACTION_SOURCE_TYPE_PARAM } from '../flex-params/model';
import { lockMaterials } from '../material-uses/service';
import type PaymentGateway from '../payment-gateway/model';
import { requireActivePaymentMethod, requireConnectedGateway } from '../payment-methods/service';
import { findActivePromos } from '../promos/repository';
import { ConflictError, InternalServerError, NotFoundError } from '../../utils/app-error';
import { decrypt } from '../../utils/encryption';
import { getPublicBaseUrl } from '../../utils/public-url';
import { wibDate } from '../../utils/time';
import type { PaymentProof, TransactionCreationAttributes } from './model';
import { createTransaction, lockProducts } from './repository';
import { assertPayableAmount, requestPayment, type OnlinePayment, type PaymentReply } from './payment';
import { getPromoPrice, getTotals } from './pricing';

/** Asal transaksi di flex_params TRANSACTION_SOURCE */
export type SaleSource = 'LUMA' | 'QR MENU' | 'SALES ORDER';

interface SaleInput {
  source: SaleSource;
  method: string;
  quantities: Map<string, number>;
  /** Total yang dilihat kasir atau pelanggan */
  total: number | undefined;
}

type SaleBranch = { id: string; owner_id: string; tax_rate: string | number; business_type_id: string };

// nomor ini juga menjadi order_id di Midtrans, supaya owner bisa mencocokkannya dengan dashboard Midtrans
export const createTransactionNo = (): string => {
  const day = wibDate(new Date()).replace(/-/g, '');
  return `TRX-${day}-${randomBytes(6).toString('hex').toUpperCase()}`;
};

/** Harga, promo, dan stok dibaca dari server; dari client hanya produk dan jumlahnya */
const prepareItems = async (quantities: Map<string, number>, owner_id: string, company_id: string, t: Transaction) => {
  const ids = [...quantities.keys()];
  const products = await lockProducts(ids, company_id, t);
  if (products.length !== ids.length) throw new NotFoundError('Ada produk yang tidak ditemukan di cabang ini');

  const made = products.filter(({ made_to_order }) => made_to_order);
  const plans = await lockMaterials(new Map(made.map(({ id }) => [id, quantities.get(id)!])), t);
  const problems = products.flatMap((product) => {
    if (!product.active) return [`${product.name} sedang tidak aktif`];
    if (Number(product.sell_price) <= 0) return [`${product.name} belum punya harga jual`];
    const quantity = quantities.get(product.id)!;
    if (product.made_to_order) {
      const { max, materials } = plans.get(product.id)!;
      if (materials.length === 0) return [`Bahan ${product.name} belum diisi`];
      if (max >= quantity) return [];
      return [max === 0 ? `Bahan ${product.name} habis` : `Bahan ${product.name} hanya cukup untuk ${max}`];
    }
    return product.stock < quantity ? [`Stok ${product.name} tersisa ${product.stock}`] : [];
  });
  if (problems.length > 0) throw new ConflictError(`Pembayaran dibatalkan: ${problems.join(', ')}`);

  const promoIds = [...new Set(products.flatMap((product) => product.promo_id ?? []))];
  const promos = promoIds.length > 0 ? await findActivePromos({ id: promoIds, owner_id, company_id }, t) : [];
  const promoById = new Map(promos.map((promo) => [promo.id, promo]));

  return products.map((product) => {
    const normal_price = Number(product.sell_price);
    const price = getPromoPrice(product, promoById.get(product.promo_id ?? ''));
    return {
      product_id: product.id,
      product_name: product.name,
      quantity: quantities.get(product.id)!,
      normal_price,
      price,
      cost_price: Number(product.cost_price),
      promo_id: price < normal_price ? product.promo_id : null,
      made_to_order: product.made_to_order,
    };
  });
};

export const requireSaleSource = async (source: SaleSource, t: Transaction): Promise<string> => {
  const [source_id] = await findFlexParamIdsByName(TRANSACTION_SOURCE_TYPE_PARAM, [source], t);
  if (!source_id) throw new InternalServerError('Master data asal transaksi belum ada, jalankan migration');
  return source_id;
};

/** Isi penjualan yang sama untuk Kasir dan pesanan pelanggan */
export const prepareSale = async ({ source, method, quantities, total }: SaleInput, branch: SaleBranch, t: Transaction) => {
  const { id: company_id, owner_id, tax_rate } = branch;
  if (!(await sellsDirectly(branch, t))) {
    throw new ConflictError('Jenis usaha cabang ini Supply Chain, jadi tidak menerima penjualan lewat Kasir dan menu QR.');
  }
  const paymentMethod = await requireActivePaymentMethod(owner_id, method, t);
  const source_id = await requireSaleSource(source, t);

  const items = await prepareItems(quantities, owner_id, company_id, t);
  const totals = getTotals(items, Number(tax_rate));
  if (totals.total !== total) {
    throw new ConflictError('Harga, promo, atau pajak baru saja berubah. Periksa totalnya lalu coba lagi.');
  }
  return { items, data: { transaction_no: createTransactionNo(), source_id, payment_method_id: paymentMethod.id, ...totals, company_id, owner_id } };
};

type PreparedItem = Awaited<ReturnType<typeof prepareSale>>['items'][number];
/** product_id kosong = barang gratis SO yang bukan produk */
export type SaleItems = (Omit<PreparedItem, 'product_id'> & { product_id: string | null })[];

export const toAccount = ({ environment, server_key }: PaymentGateway): MidtransAccount => ({ environment, serverKey: decrypt(server_key) });

/** Akun Midtrans untuk pembayaran baru sebesar `total` */
export const requirePaymentAccount = async (payment: OnlinePayment, total: number, owner_id: string, t: Transaction): Promise<MidtransAccount> => {
  assertPayableAmount(payment, total);
  return toAccount(await requireConnectedGateway(owner_id, t));
};

interface OnlineSale {
  data: Omit<TransactionCreationAttributes, 'id' | 'status' | 'payment_proof' | 'is_test'>;
  items: SaleItems;
  payment: OnlinePayment;
  account: MidtransAccount;
  va_expiry_minutes?: number;
}

/**
 * Meminta pembayaran ke Midtrans lalu menyimpan transaksinya pending. Dipanggil di luar transaksi database, supaya
 * kunci stok tidak ditahan selama menunggu Midtrans.
 */
export const createOnlineSale = async (
  { data, items, payment, account, va_expiry_minutes }: OnlineSale,
  toProof: (proof: PaymentProof, reply: PaymentReply) => PaymentProof = (proof) => proof
) => {
  const id = randomUUID();
  const base = getPublicBaseUrl();
  const { proof, reply } = await requestPayment(payment, {
    account,
    transaction_no: data.transaction_no,
    total: Number(data.total),
    callbackUrl: base && `${base}/api/transactions/${id}/midtrans-callback`,
    va_expiry_minutes,
  });

  // disimpan sebelum cara membayarnya dikirim ke client, jadi tidak ada yang bisa dibayar tanpa catatan
  await sequelize.transaction((t) =>
    createTransaction({ ...data, id, status: 'pending', payment_proof: toProof(proof, reply), is_test: account.environment === 'sandbox' }, items, t)
  );
  return { id, reply };
};
