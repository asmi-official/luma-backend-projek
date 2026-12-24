import { Transaction, WhereOptions, OrderItem, Op } from "sequelize";
import {
  createPromo,
  findAllPromos,
  findPromoById,
  findPromoByName,
  countPromosByStatus,
  findActivePromos,
  findPromosInPeriod,
  findExpiredActivePromoIds,
  bulkUpdatePromoStatus,
  updatePromo,
  toggleActivePromo,
  deletePromo,
} from "./repository";
import { assertBranchAccess, assertSameBranch, branchCondition, resolveBranch, resolveOwnerId } from "../access/service";
import { syncProductPromoService } from "../products/service";
import {
  findProductsByPromoId,
  bulkUpdateProductPromo,
} from "../products/repository";
import {
  NotFoundError,
  ConflictError,
  BadRequestError,
  invalid,
} from "../../utils/app-error";
import type { PromoStatus } from "./model";
import { CreatePromoInput, UpdatePromoInput } from "./types";
import { assertDiscount, assertHasProducts, assertPeriod, assertStartNotPast } from "./validation";
import { normalizeTime } from "../../utils/time";

// status default dihitung dari periode promo kalau client tidak menentukan sendiri
const resolveStatusFromPeriod = (
  start_date: string,
  end_date: string,
): PromoStatus => {
  const today = new Date().toISOString().split("T")[0] as string;

  if (end_date < today) return "Selesai";
  if (start_date > today) return "Terjadwal";
  return "Aktif";
};

const assertNameAvailable = async (
  name: string,
  company_id: string | null,
  t: Transaction,
  excludeId?: string,
): Promise<void> => {
  if (await findPromoByName(name, company_id, t, excludeId)) {
    throw new ConflictError("Nama promo sudah digunakan", [
      { field: "name", message: "Nama promo sudah digunakan" },
    ]);
  }
};

export const createPromoService = async (
  input: CreatePromoInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
) => {
  if (!input.name) throw invalid("name", "Nama promo wajib diisi");
  if (!input.start_date) throw invalid("start_date", "Tanggal mulai wajib diisi");
  if (!input.end_date) throw invalid("end_date", "Tanggal selesai wajib diisi");
  assertStartNotPast(input.start_date);
  assertPeriod(input.start_date, input.end_date);
  assertHasProducts(input.products);
  assertDiscount(input, true);

  const owner_id = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);

  await assertNameAvailable(input.name, company_id, t);

  const id = crypto.randomUUID();

  // discount_value menampung ketiga tipe:
  // percentage → nilai %, fixed → nominal potongan, special_price → harga tetap
  await createPromo(
    {
      id,
      name: input.name,
      description: input.description ?? null,
      discount_type: input.discount_type,
      discount_value: String(Number(input.discount_value ?? 0)),
      discount_text: input.discount_text ?? null,
      discount_description: input.discount_description ?? null,
      start_date: input.start_date,
      end_date: input.end_date,
      start_time: normalizeTime(input.start_time, "time"),
      end_time: normalizeTime(input.end_time, "time"),
      // status dihitung dari periode kalau client tidak menentukan sendiri
      status:
        input.status ??
        resolveStatusFromPeriod(input.start_date, input.end_date),
      user_id: requester.user_id,
      owner_id,
      company_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t,
  );

  // pasang promo ini ke produk-produk yang dipilih
  await syncProductPromoService({ id, owner_id, company_id }, input.products, requester, t);

  // dibaca ulang supaya produknya ikut lewat include
  return findPromoById(id, t);
};

export const getAllPromosService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string,
) => {
  const owner_id = await resolveOwnerId(requester, t);

  // search dicari ke name (iLike = tidak peduli huruf besar/kecil).
  // digabung sebagai [Op.and] supaya tidak menimpa kondisi dari `filter`
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    owner_id,
    [Op.and]: [
      await branchCondition(requester, "company_id", t),
      ...(keyword ? [{ name: { [Op.iLike]: `%${keyword}%` } }] : []),
    ],
  };

  // produk ikut lewat include di repository, jadi tidak perlu digabung manual
  const { rows, count } = await findAllPromos(
    effectiveWhere,
    order,
    page,
    limit,
    t,
  );

  // ringkasan per status dihitung tanpa kondisi `status` dari filter user,
  // supaya saat user memfilter status=Aktif angka status lain tidak jadi 0
  const { status: _status, ...whereWithoutStatus } = effectiveWhere as Record<
    string,
    unknown
  >;
  const summary = await countPromosByStatus(
    whereWithoutStatus as WhereOptions,
    t,
  );

  return { rows, count, ...summary };
};

export const getPromoByIdService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction,
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const promo = await findPromoById(id, t);

  if (!promo || promo.owner_id !== owner_id) {
    throw new NotFoundError("Promo tidak ditemukan");
  }

  await assertBranchAccess(requester, promo.company_id, t, "Promo tidak ditemukan");

  // produk ikut lewat include di findPromoById
  return promo;
};

export const getActivePromosService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  t: Transaction,
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const branches = await branchCondition(requester, "company_id", t);

  // produk ikut lewat include di findActivePromos
  return findActivePromos({ ...where, owner_id, [Op.and]: [branches] }, t);
};

export const updatePromoService = async (
  id: string,
  input: UpdatePromoInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
) => {
  const promo = await getPromoByIdService(id, requester, t);

  assertSameBranch(promo.company_id, input.company_id);

  // promo yang masa berlakunya sudah berakhir tidak boleh diubah lagi
  if (promo.status === "Selesai") {
    throw new BadRequestError("Promo yang sudah selesai tidak dapat diubah", [
      {
        field: "status",
        message: "Promo dengan status Selesai tidak dapat diubah",
      },
    ]);
  }

  if (input.name && input.name !== promo.name) {
    await assertNameAvailable(input.name, promo.company_id, t, id);
  }

  // DATEONLY disimpan & dikembalikan sebagai string 'YYYY-MM-DD',
  // tidak dikonversi ke Date supaya tidak bergeser karena timezone
  const startDate = input.start_date ?? promo.start_date;
  const endDate = input.end_date ?? promo.end_date;

  // dicek hanya kalau start_date ikut diubah, supaya promo yang sudah
  // berjalan (start_date-nya di masa lalu) tetap bisa diupdate field lainnya
  if (input.start_date) assertStartNotPast(input.start_date);
  assertPeriod(startDate, endDate);
  assertHasProducts(input.products);
  assertDiscount(input, false);

  // field yang tidak dikirim (undefined) tidak ikut diubah
  await updatePromo(
    id,
    {
      name: input.name ?? promo.name,
      description: input.description,
      discount_type: input.discount_type ?? promo.discount_type,
      // menampung ketiga tipe, termasuk harga tetap untuk special_price
      ...(input.discount_value !== undefined && { discount_value: String(Number(input.discount_value)) }),
      discount_text: input.discount_text,
      discount_description: input.discount_description,
      start_date: startDate,
      end_date: endDate,
      ...(input.start_time !== undefined && { start_time: normalizeTime(input.start_time, "time") }),
      ...(input.end_time !== undefined && { end_time: normalizeTime(input.end_time, "time") }),
      status: input.status ?? promo.status,
      updated_by: requester.email,
    },
    t,
  );

  // sync penuh: produk di luar daftar ini dilepas dari promo
  await syncProductPromoService(promo, input.products, requester, t);

  return getPromoByIdService(id, requester, t);
};

// toggle aktif / non-aktif promo
export const togglePromoActiveService = async (
  id: string,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
) => {
  const promo = await getPromoByIdService(id, requester, t);

  // Nonaktif → kembali mengikuti periode (Aktif/Terjadwal/Selesai),
  // status lainnya → dimatikan jadi Nonaktif
  const newStatus: PromoStatus =
    promo.status === "Nonaktif"
      ? resolveStatusFromPeriod(promo.start_date, promo.end_date)
      : "Nonaktif";

  await toggleActivePromo(id, newStatus, requester.email, t);
  return getPromoByIdService(id, requester, t);
};

export const deletePromoService = async (
  id: string,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
) => {
  const promo = await getPromoByIdService(id, requester, t);

  // lepas dulu promo dari produk-produknya, kalau tidak promo_id & promo_discount
  // akan tetap menempel dan menunjuk promo yang sudah dihapus
  const attachedProducts = await findProductsByPromoId(id, promo.owner_id, t);
  if (attachedProducts.length > 0) {
    await bulkUpdateProductPromo(
      attachedProducts.map((product) => ({
        id: product.id,
        promo_id: null,
        promo_discount: null,
      })),
      requester.email,
      t,
    );
  }

  await deletePromo(id, requester.email, t);
};

export interface SyncPromoStatusResult {
  checked_at: string;
  checked_time: string;
  activated: number;    // Terjadwal → Aktif
  finished: number;     // Aktif → Selesai
  paused: number;       // Aktif → Terjadwal (di luar jam berlaku)
}

/**
 * Selaraskan kolom `status` promo dengan periode berjalannya.
 * Dipanggil worker secara berkala, bukan lewat HTTP.
 *
 * Jam ikut diperhitungkan kalau promo punya start_time/end_time:
 *   - punya jam  → hanya Aktif saat jam sekarang masuk rentangnya
 *   - tanpa jam  → berlaku sepanjang hari, cukup cek tanggal
 *
 * Transisi yang dilakukan:
 *   Terjadwal → Aktif     : tanggal & jam sedang berjalan
 *   Aktif     → Terjadwal : tanggal masih berlaku tapi jam sudah di luar rentang
 *                           (menunggu jam berikutnya, mis. promo 08:00-12:00 pada jam 14:00)
 *   Aktif     → Selesai   : end_date sudah lewat
 *
 * Yang sengaja TIDAK disentuh:
 *   - status `Nonaktif` (disetel manual user, tidak boleh dihidupkan worker)
 *   - promo `Terjadwal` yang end_date-nya sudah lewat tanpa pernah Aktif —
 *     hanya promo ber-status Aktif yang boleh jadi Selesai
 */
export const syncPromoStatusService = async (
  updated_by = 'system',
  t?: Transaction,
): Promise<SyncPromoStatusResult> => {
  const now = new Date();
  const today = now.toISOString().split('T')[0] as string;
  const currentTime = now.toTimeString().slice(0, 8); // 'HH:mm:ss' waktu lokal server

  // promo yang tanggal DAN jamnya sedang berjalan.
  // promo tanpa jam otomatis lolos filter waktu (berlaku sepanjang hari)
  const running = await findPromosInPeriod(
    { date: today, start_time: currentTime, end_time: currentTime },
    t,
  );
  const runningIds = new Set(running.map((promo) => promo.id));

  const toActivate = running
    .filter((promo) => promo.status === 'Terjadwal')
    .map((promo) => promo.id);

  // promo yang tanggalnya masih berlaku tapi TIDAK ikut hasil di atas
  // berarti jamnya sedang di luar rentang → dikembalikan ke Terjadwal
  const inDateRange = await findPromosInPeriod({ date: today }, t);
  const toPause = inDateRange
    .filter((promo) => promo.status === 'Aktif' && !runningIds.has(promo.id))
    .map((promo) => promo.id);

  // promo Aktif yang end_date-nya sudah lewat ditandai selesai
  const toFinish = await findExpiredActivePromoIds(today, t);

  if (toActivate.length > 0) {
    await bulkUpdatePromoStatus(toActivate, 'Aktif', updated_by, t);
  }

  if (toPause.length > 0) {
    await bulkUpdatePromoStatus(toPause, 'Terjadwal', updated_by, t);
  }

  if (toFinish.length > 0) {
    await bulkUpdatePromoStatus(toFinish, 'Selesai', updated_by, t);
  }

  return {
    checked_at: today,
    checked_time: currentTime,
    activated: toActivate.length,
    paused: toPause.length,
    finished: toFinish.length,
  };
};
