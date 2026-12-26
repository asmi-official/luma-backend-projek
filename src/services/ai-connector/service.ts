import crypto from 'crypto';
import { Transaction } from 'sequelize';
import sequelize from '../../databases';
import {
  isMiddlewareConfigured,
  verifyMiddlewareKey,
  registerMiddlewareAccount,
  loginMiddlewareAccount,
  createMiddlewareSecretKey,
  listAIProviders,
  listAIAccounts,
  getAILoginAvailable,
  startAILogin,
  getAILogin,
  cancelAILogin,
  checkAIAccount,
  createAIAccount,
  updateAIAccount,
  deleteAIAccount,
  type MiddlewareAILogin,
} from '../../clients/middleware-ai';
import { OWNER_ROLE } from '../users/model';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError, invalid } from '../../utils/app-error';
import { encrypt, decrypt } from '../../utils/encryption';
import { findCredentialByOwner, findCredentialWithKey, createCredential, updateCredential, deleteCredential } from './repository';
import type AIConnectorCredential from './model';
import { AI_LOGIN_SCREEN_PATH } from './vnc-proxy';
import { AIConnectorStatus, Requester, SaveAIKeyInput, SaveMiddlewareKeyInput, StartAILoginInput, UpdateAIAccountInput } from './types';

// awal key yang boleh ditampilkan, mis. "msk_Ab12Cd34"
const KEY_PREFIX_LENGTH = 12;
// nama secret key yang dibuat Luma di akun middleware otomatis (terlihat di daftar key middleware)
const AUTOMATIC_KEY_NAME = 'Luma';

// nama akun AI yang dihubungkan dengan API key: satu key per layanan, jadi tidak perlu dinamai user
const AI_KEY_ACCOUNT_NAME = 'API key';
// batas panjang API key di middleware
const AI_KEY_MAX_LENGTH = 1000;

const keyPrefix = (apiKey: string) => apiKey.slice(0, KEY_PREFIX_LENGTH);

// akun AI dipakai untuk seluruh bisnis, jadi hanya Owner yang boleh melihat & mengubahnya
// (sama seperti credential payment gateway). Bisnis seorang Owner = owner_id-nya sendiri
const ownerOf = (requester: { user_id: string; role: string }): string => {
  if (requester.role !== OWNER_ROLE) {
    throw new ForbiddenError('Hanya Owner yang dapat mengatur koneksi AI');
  }
  return requester.user_id;
};

const isKeyRejected = (err: unknown) =>
  err instanceof AppError && err.statusCode === 400 && err.errors?.[0]?.field === 'api_key';

// ---------- akun middleware otomatis ----------

/** Buat secret key baru untuk akun otomatis (login dengan email & password yang tersimpan) */
const issueAutomaticKey = async (email: string, password: string): Promise<string> => {
  const { access_token } = await loginMiddlewareAccount(email, password);
  const { key } = await createMiddlewareSecretKey(access_token, AUTOMATIC_KEY_NAME);
  return key;
};

const saveRow = async (fn: (t: Transaction) => Promise<unknown>) => {
  const t = await sequelize.transaction();
  try {
    await fn(t);
    await t.commit();
  } catch (err) {
    await t.rollback();
    throw err;
  }
};

const isEmailTaken = (err: unknown) => err instanceof AppError && err.statusCode === 409;

/**
 * Bisnis yang belum punya secret key didaftarkan sebagai akun middleware baru dengan email asli
 * Owner, lalu dibuatkan secret key-nya. Semua disimpan di database (key & password terenkripsi),
 * jadi tidak perlu login lagi. Password-nya acak: Owner yang ingin membuka web middleware memakai
 * "lupa password" di sana. Email yang sudah punya akun middleware tidak bisa dipakai lagi, jadi
 * Owner diminta memakai secret key dari akun itu (sekalian sinkron dengan web middleware).
 */
const createAutomaticCredential = async (owner_id: string, requester: Requester): Promise<string> => {
  const email = requester.email.trim().toLowerCase();
  const password = crypto.randomBytes(24).toString('base64url');

  let access_token: string;
  try {
    ({ access_token } = await registerMiddlewareAccount(email, password));
  } catch (err) {
    if (!isEmailTaken(err)) throw err;
    throw new ConflictError('Email sudah punya akun Middleware AI', [
      { field: 'api_key', message: `Email ${email} sudah punya akun di Middleware AI. Pakai secret key dari akun itu.` },
    ]);
  }

  const { key } = await createMiddlewareSecretKey(access_token, AUTOMATIC_KEY_NAME);

  await saveRow((t) =>
    createCredential(
      {
        api_key: encrypt(key),
        key_prefix: keyPrefix(key),
        source: 'automatic',
        account_email: email,
        account_password: encrypt(password),
        is_connected: true,
        last_checked_at: new Date(),
        user_id: requester.user_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    )
  );
  return key;
};

// satu proses pembuatan akun per bisnis sekaligus (dua tab terbuka bersamaan tidak membuat dua akun)
const creatingAutomatic = new Map<string, Promise<string>>();

/** Secret key bisnis ini: milik Owner, atau akun otomatis (dibuat sekali bila belum ada) */
const middlewareKeyOf = async (requester: Requester): Promise<{ apiKey: string; credential: AIConnectorCredential | null }> => {
  const owner_id = ownerOf(requester);
  const credential = await findCredentialWithKey(owner_id);
  if (credential) return { apiKey: decrypt(credential.api_key), credential };

  let pending = creatingAutomatic.get(owner_id);
  if (!pending) {
    pending = createAutomaticCredential(owner_id, requester).finally(() => creatingAutomatic.delete(owner_id));
    creatingAutomatic.set(owner_id, pending);
  }
  return { apiKey: await pending, credential: null };
};

/**
 * Jalankan panggilan ke middleware dengan key bisnis ini. Key akun otomatis yang ditolak
 * (mis. terhapus di middleware) diganti sendiri: login ulang, buat key baru, simpan, ulangi sekali.
 */
const withMiddleware = async <T>(requester: Requester, call: (auth: { apiKey: string }) => Promise<T>): Promise<T> => {
  const { apiKey, credential } = await middlewareKeyOf(requester);
  return callWithRenewal(apiKey, credential, call);
};

const callWithRenewal = async <T>(
  apiKey: string,
  credential: AIConnectorCredential | null,
  call: (auth: { apiKey: string }) => Promise<T>
): Promise<T> => {
  try {
    return await call({ apiKey });
  } catch (err) {
    const canRenew = credential?.source === 'automatic' && credential.account_email && credential.account_password;
    if (!isKeyRejected(err) || !canRenew) throw err;

    const renewed = await issueAutomaticKey(credential.account_email!, decrypt(credential.account_password!));
    await updateCredential(credential.id, {
      api_key: encrypt(renewed),
      key_prefix: keyPrefix(renewed),
      is_connected: true,
      last_error: null,
      last_checked_at: new Date(),
      updated_by: 'system',
    });
    return call({ apiKey: renewed });
  }
};

/**
 * Panggilan middleware atas nama sebuah bisnis (dipakai fitur AI, mis. worker konten), tanpa mewajibkan
 * peminta adalah Owner. Bisnis yang belum punya key: Owner dibuatkan akun otomatis seperti di AI Connect,
 * selain Owner diminta menunggu Owner menyambungkannya.
 */
export const withBusinessMiddleware = async <T>(
  owner_id: string,
  requester: Requester | null,
  call: (auth: { apiKey: string }) => Promise<T>
): Promise<T> => {
  const credential = await findCredentialWithKey(owner_id);
  if (credential) return callWithRenewal(decrypt(credential.api_key), credential, call);

  if (requester?.role === OWNER_ROLE && requester.user_id === owner_id) return withMiddleware(requester, call);
  throw new BadRequestError('AI belum terhubung', [
    { field: 'ai_connector', message: 'Luma AI bisnis ini belum tersambung. Minta Owner membuka menu AI Connect sekali.' },
  ]);
};

// ---------- secret key milik Owner ----------

/**
 * Pakai akun web middleware milik Owner: key disimpan dulu lalu dites ke middleware di transaksi yang
 * sama, key ditolak = rollback (akun yang lama tetap dipakai). Data akun otomatis tetap disimpan,
 * supaya "Putuskan" bisa kembali ke sana.
 */
export const saveMiddlewareKeyService = async (input: SaveMiddlewareKeyInput, requester: Requester, t: Transaction) => {
  const owner_id = ownerOf(requester);
  const apiKey = input.api_key?.trim() ?? '';

  if (!apiKey) {
    throw new BadRequestError('Validasi gagal', [{ field: 'api_key', message: 'Secret key wajib diisi' }]);
  }
  if (!apiKey.startsWith('msk_')) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'api_key', message: 'Secret key berawalan msk_, salin dari halaman Profil web middleware' },
    ]);
  }

  const columns = {
    api_key: encrypt(apiKey),
    key_prefix: keyPrefix(apiKey),
    source: 'own' as const,
    is_connected: true,
    last_error: null,
    last_checked_at: new Date(),
    updated_by: requester.email,
  };

  const existing = await findCredentialByOwner(owner_id, t);
  if (existing) {
    await updateCredential(existing.id, columns, t);
  } else {
    await createCredential({ ...columns, user_id: requester.user_id, owner_id, created_by: requester.email }, t);
  }

  // tes koneksi: key ditolak = BadRequestError (field api_key) dan semuanya di-rollback
  await verifyMiddlewareKey(apiKey);

  return findCredentialByOwner(owner_id, t);
};

/**
 * Berhenti memakai akun web middleware milik Owner: kembali ke akun otomatis bisnis ini
 * (beserta akun AI yang dulu dihubungkan lewat Luma). Akun web middleware-nya tidak disentuh.
 */
export const deleteMiddlewareKeyService = async (requester: Requester, t: Transaction) => {
  const owner_id = ownerOf(requester);
  const existing = await findCredentialWithKey(owner_id, t);
  if (!existing || existing.source !== 'own') throw new NotFoundError('Secret key milikmu belum dipakai');

  if (existing.account_email && existing.account_password) {
    const key = await issueAutomaticKey(existing.account_email, decrypt(existing.account_password));
    await updateCredential(
      existing.id,
      {
        api_key: encrypt(key),
        key_prefix: keyPrefix(key),
        source: 'automatic',
        is_connected: true,
        last_error: null,
        last_checked_at: new Date(),
        updated_by: requester.email,
      },
      t
    );
    return;
  }

  // belum pernah punya akun otomatis: dibuat saat AI Connect dibuka lagi
  await deleteCredential(existing.id, requester.email, t);
};

// ---------- status & akun AI (dari akun middleware bisnis ini) ----------

// status Luma = status akun middleware bisnis ini. Tidak ada salinan akun AI di database Luma,
// jadi bila Owner memakai secret key sendiri, login Gemini di web middleware langsung terlihat di sini
export const getAIConnectorStatusService = async (requester: Requester): Promise<AIConnectorStatus> => {
  const owner_id = ownerOf(requester);

  if (!isMiddlewareConfigured()) {
    return { configured: false, middleware: null, existing_account_email: null, login_available: false, connections: [] };
  }

  try {
    const [providers, accounts, login] = await withMiddleware(requester, (auth) =>
      Promise.all([listAIProviders(auth), listAIAccounts(auth), getAILoginAvailable(auth)])
    );
    const credential = await findCredentialByOwner(owner_id);
    if (credential && !credential.is_connected) {
      await updateCredential(credential.id, { is_connected: true, last_error: null, last_checked_at: new Date() });
    }

    return {
      configured: true,
      existing_account_email: null,
      middleware: credential && {
        source: credential.source,
        key_prefix: credential.key_prefix,
        connected: true,
        last_error: null,
        connected_by: credential.updated_by,
        last_checked_at: credential.last_checked_at,
      },
      login_available: login.available,
      connections: providers.map((provider) => ({
        provider,
        accounts: accounts.filter((account) => account.provider_id === provider.id),
      })),
    };
  } catch (err) {
    // email Owner sudah punya akun middleware: minta secret key dari akun itu, bukan error halaman
    if (isEmailTaken(err)) {
      return {
        configured: true,
        middleware: null,
        existing_account_email: requester.email.trim().toLowerCase(),
        login_available: false,
        connections: [],
      };
    }

    // secret key milik Owner yang sudah dihapus di middleware: tampilkan "perlu key baru", bukan error halaman
    const credential = await findCredentialByOwner(owner_id);
    if (!credential || credential.source !== 'own' || !isKeyRejected(err)) throw err;

    const message = (err as AppError).errors?.[0]?.message ?? (err as AppError).message;
    await updateCredential(credential.id, { is_connected: false, last_error: message, last_checked_at: new Date() });
    return {
      configured: true,
      existing_account_email: null,
      middleware: {
        source: credential.source,
        key_prefix: credential.key_prefix,
        connected: false,
        last_error: message,
        connected_by: credential.updated_by,
        last_checked_at: new Date(),
      },
      login_available: false,
      connections: [],
    };
  }
};

// vnc_path dari middleware diganti ke alamat proxy Luma, supaya browser cukup
// berbicara dengan backend Luma (tiketnya tetap tiket sekali pakai dari middleware)
const toLumaLogin = (login: MiddlewareAILogin): MiddlewareAILogin => {
  const ticket = new URL(login.vnc_path, 'http://middleware').searchParams.get('ticket') ?? '';
  return { ...login, vnc_path: `${AI_LOGIN_SCREEN_PATH}?ticket=${encodeURIComponent(ticket)}` };
};

export const startAILoginService = async (input: StartAILoginInput, requester: Requester) => {
  const provider_id = input.provider_id?.trim();
  const account_id = input.account_id?.trim();
  if (!provider_id && !account_id) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'provider_id', message: 'Pilih layanan AI yang akan dihubungkan' },
    ]);
  }

  const login = await withMiddleware(requester, (auth) => startAILogin(auth, account_id ? { account_id } : { provider_id }));
  return toLumaLogin(login);
};

// FE memantau ini sampai state "saved": middleware menyimpan akun sendiri begitu login selesai
export const getAILoginService = async (id: string, requester: Requester) => {
  return toLumaLogin(await withMiddleware(requester, (auth) => getAILogin(auth, id)));
};

export const cancelAILoginService = async (id: string, requester: Requester) => {
  await withMiddleware(requester, (auth) => cancelAILogin(auth, id));
};

/**
 * Simpan API key layanan AI (mis. ChatGPT): key pertama membuat akun, key berikutnya mengganti yang lama.
 * Key hanya diteruskan ke middleware (tersimpan terenkripsi di sana), tidak pernah disimpan di Luma.
 */
export const saveAIKeyService = async (input: SaveAIKeyInput, requester: Requester) => {
  const provider_id = String(input.provider_id ?? '').trim();
  const api_key = String(input.api_key ?? '').trim();
  if (!provider_id) throw invalid('provider_id', 'Pilih layanan AI yang akan dihubungkan');
  if (!api_key) throw invalid('api_key', 'API key wajib diisi');
  if (api_key.length > AI_KEY_MAX_LENGTH) throw invalid('api_key', 'API key terlalu panjang, salin ulang dari halaman API keys');

  return withMiddleware(requester, async (auth) => {
    const existing = (await listAIAccounts(auth)).find((account) => account.provider_id === provider_id);
    if (existing) return updateAIAccount(auth, existing.id, { api_key, enabled: true });
    return createAIAccount(auth, { provider_id, name: AI_KEY_ACCOUNT_NAME, api_key });
  });
};

export const checkAIAccountService = async (id: string, requester: Requester) => {
  return withMiddleware(requester, (auth) => checkAIAccount(auth, id));
};

export const updateAIAccountService = async (id: string, input: UpdateAIAccountInput, requester: Requester) => {
  if (typeof input.enabled !== 'boolean') {
    throw new BadRequestError('Validasi gagal', [{ field: 'enabled', message: 'enabled harus true atau false' }]);
  }
  return withMiddleware(requester, (auth) => updateAIAccount(auth, id, { enabled: input.enabled }));
};

// memutuskan = menghapus akun AI itu dari akun middleware bisnis ini
export const disconnectAIAccountService = async (id: string, requester: Requester) => {
  await withMiddleware(requester, (auth) => deleteAIAccount(auth, id));
};
