import { Transaction } from 'sequelize';
import {
  createPaymentGateway,
  findActivePaymentGateway,
  findPaymentGatewayByEnvironment,
  findPaymentGatewaysByOwner,
  updatePaymentGateway,
  deletePaymentGateway,
} from './repository';
import { replacePaymentGateway } from '../payment-methods/repository';
import { OWNER_ROLE } from '../users/model';
import { NotFoundError, ConflictError, BadRequestError, ForbiddenError, invalid } from '../../utils/app-error';
import { encrypt, safeDecrypt } from '../../utils/encryption';
import { verifyMidtransCredential } from '../../clients/midtrans';
import PaymentGateway, { GATEWAY_ENVIRONMENTS, type GatewayEnvironment, type PaymentGatewayProvider } from './model';
import { CreatePaymentGatewayInput, UpdatePaymentGatewayInput } from './types';

const DEFAULT_PROVIDER: PaymentGatewayProvider = 'MIDTRANS';

// credential payment gateway hanya boleh diakses oleh role Owner.
// staff/hrd ditolak walau terikat ke owner, karena isinya kunci rahasia pembayaran.
// owner_id tidak pernah dikirim client — selalu user_id milik owner itu sendiri,
// jadi owner tidak bisa menyentuh credential owner lain
const assertOwner = (requester: { user_id: string; role: string }): string => {
  if (requester.role !== OWNER_ROLE) {
    throw new ForbiddenError('Hanya Owner yang dapat mengakses credential payment gateway');
  }

  return requester.user_id;
};

// server_key disembunyikan sebagian saat tidak diminta secara eksplisit,
// supaya kunci rahasia tidak ikut terkirim di setiap pemuatan halaman
const maskSecret = (value: string): string => {
  if (!value) return '';
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
};

// credential disimpan terenkripsi di DB, jadi di sini didekripsi dulu
// supaya user bisa mencocokkan dengan data di portal Midtrans.
// reveal=true → server_key ikut ditampilkan utuh (dipakai tombol mata di form)
const toResponse = (row: PaymentGateway, reveal = false) => {
  const plain = row.toJSON();
  const serverKey = safeDecrypt(row.server_key);

  return {
    ...plain,
    merchant_id: safeDecrypt(row.merchant_id),
    client_key: safeDecrypt(row.client_key),
    server_key: reveal ? serverKey : maskSecret(serverKey),
  };
};

const parseEnvironment = (value: unknown): GatewayEnvironment => {
  const environment = GATEWAY_ENVIRONMENTS.find((item) => item === value);
  if (!environment) throw invalid('environment', 'Mode harus sandbox atau production');
  return environment;
};

const NOT_CONNECTED = 'Credential Midtrans belum terhubung';

/** Credential untuk mode yang disebut, atau yang sedang dipakai kalau tidak disebut */
const requireGateway = async (owner_id: string, environment: string | undefined, t: Transaction): Promise<PaymentGateway> => {
  const gateway = environment
    ? await findPaymentGatewayByEnvironment(owner_id, DEFAULT_PROVIDER, parseEnvironment(environment), t)
    : await findActivePaymentGateway(owner_id, DEFAULT_PROVIDER, t);
  if (!gateway) throw new NotFoundError(NOT_CONNECTED);
  return gateway;
};

export const createPaymentGatewayService = async (
  input: CreatePaymentGatewayInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const errors: { field: string; message: string }[] = [];
  if (!input.merchant_id?.trim()) errors.push({ field: 'merchant_id', message: 'Merchant ID wajib diisi' });
  if (!input.client_key?.trim()) errors.push({ field: 'client_key', message: 'Client Key wajib diisi' });
  if (!input.server_key?.trim()) errors.push({ field: 'server_key', message: 'Server Key wajib diisi' });

  if (errors.length > 0) throw new BadRequestError('Validasi gagal', errors);

  const owner_id = assertOwner(requester);

  const environment = parseEnvironment(input.environment ?? 'production');

  // tiap mode hanya dihubungkan sekali; selanjutnya wajib lewat update
  const gateways = await findPaymentGatewaysByOwner(owner_id, DEFAULT_PROVIDER, t);
  if (gateways.some((gateway) => gateway.environment === environment)) {
    throw new ConflictError('Midtrans sudah terhubung, gunakan update untuk mengubah credential', [
      { field: 'merchant_id', message: 'Credential Midtrans sudah terdaftar untuk owner ini' },
    ]);
  }

  // credential diuji ke Midtrans dulu; kalau ditolak, tidak ada yang disimpan
  await verifyMidtransCredential({ environment, serverKey: input.server_key.trim() });

  // credential dienkripsi sebelum masuk DB, didekripsi lagi saat ditampilkan
  const created = await createPaymentGateway(
    {
      provider: DEFAULT_PROVIDER,
      environment,
      // yang sedang dipakai tidak diganti diam-diam, supaya pembayaran asli tidak tiba-tiba menjadi tes
      is_active: !gateways.some((gateway) => gateway.is_active),
      merchant_id: encrypt(input.merchant_id.trim()),
      client_key: encrypt(input.client_key.trim()),
      server_key: encrypt(input.server_key.trim()),
      is_connected: true,
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  if (created.is_active) await replacePaymentGateway(owner_id, created.id, t);

  return toResponse(created);
};

// dipakai halaman Metode Pembayaran untuk tahu apakah perlu menampilkan
// peringatan "Midtrans belum terhubung" dan mengunci toggle.
// isinya credential yang sedang dipakai, dan `gateways` = semua mode yang sudah dihubungkan
export const getPaymentGatewayService = async (
  requester: { user_id: string; role: string },
  t: Transaction,
  reveal = false
) => {
  const owner_id = assertOwner(requester);
  const gateways = (await findPaymentGatewaysByOwner(owner_id, DEFAULT_PROVIDER, t)).map((row) => toResponse(row, reveal));

  // belum pernah dihubungkan bukan error — UI butuh tahu statusnya
  const active = gateways.find((gateway) => gateway.is_active) ?? {
    provider: DEFAULT_PROVIDER,
    environment: null,
    is_connected: false,
    merchant_id: null,
    client_key: null,
    server_key: null,
  };
  return { ...active, gateways };
};

export const updatePaymentGatewayService = async (
  input: UpdatePaymentGatewayInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const owner_id = assertOwner(requester);

  const existing = await requireGateway(owner_id, input.environment, t);

  // server key baru wajib lolos tes koneksi dulu sebelum menimpa yang lama
  const newServerKey = input.server_key?.trim();
  if (newServerKey) {
    await verifyMidtransCredential({ environment: existing.environment, serverKey: newServerKey });
  }

  // field diambil eksplisit (bukan ...input) supaya owner_id/user_id/provider
  // tidak bisa ikut tertimpa lewat body request.
  // string kosong diabaikan: dianggap "tidak diubah", bukan "dikosongkan"
  const payload: Record<string, unknown> = { updated_by: requester.email };

  if (input.merchant_id?.trim()) payload['merchant_id'] = encrypt(input.merchant_id.trim());
  if (input.client_key?.trim()) payload['client_key'] = encrypt(input.client_key.trim());
  if (newServerKey) {
    payload['server_key'] = encrypt(newServerKey);
    // server key baru sudah terbukti valid barusan
    payload['is_connected'] = true;
  }
  if (input.is_connected !== undefined) payload['is_connected'] = input.is_connected;

  await updatePaymentGateway(existing.id, payload, t);

  return toResponse(await existing.reload({ transaction: t }));
};

/** Mengganti mode untuk pembayaran baru. Yang masih menunggu tetap dicek dengan credential mode asalnya */
export const activatePaymentGatewayService = async (
  environment: unknown,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const owner_id = assertOwner(requester);
  const gateway = await requireGateway(owner_id, parseEnvironment(environment), t);
  const current = await findActivePaymentGateway(owner_id, DEFAULT_PROVIDER, t);

  if (current?.id !== gateway.id) {
    if (current) await updatePaymentGateway(current.id, { is_active: false, updated_by: requester.email }, t);
    await updatePaymentGateway(gateway.id, { is_active: true, updated_by: requester.email }, t);
    await replacePaymentGateway(owner_id, gateway.id, t);
  }

  return toResponse(await gateway.reload({ transaction: t }));
};

export const deletePaymentGatewayService = async (
  environment: string | undefined,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const owner_id = assertOwner(requester);
  const existing = await requireGateway(owner_id, environment, t);

  await deletePaymentGateway(existing.id, requester.email, t);
};
