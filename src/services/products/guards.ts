import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import { findProductBatches } from '../inventory/repository';
import { hasRunningProduction } from '../productions/repository';
import { findOpenOrderNo } from '../sales-orders/repository';
import { parseText, requireText } from '../sales-orders/validation';
import type Product from './model';
import type { UpdateProductInput } from './types';

/** Stoknya dan hasil produksinya tidak punya tempat lagi kalau produknya menjadi dibuat saat dipesan */
export const assertCanBeMadeToOrder = async ({ id, stock, unit }: Product, t: Transaction): Promise<void> => {
  if (await hasRunningProduction(id, t)) throw new ConflictError('Produk ini masih diproduksi. Selesaikan atau batalkan produksinya dulu.');
  if (stock > 0) throw new ConflictError(`Produk ini masih punya stok ${stock.toLocaleString('id-ID')} ${unit}. Cara menyiapkan bisa diganti sesudah stoknya habis.`);
};

/**
 * Stok produk yang punya bahan bertambah lewat Produksi, supaya bahannya ikut terpotong. Mengetiknya hanya untuk koreksi,
 * jadi alasannya wajib dan disimpan.
 */
export const readStockCorrection = async (product: Product, input: UpdateProductInput, email: string, t: Transaction) => {
  const stock = Number(input.stock);
  if (input.stock === undefined || stock === product.stock) return {};
  const hasMaterials = (await findProductBatches([product.id], t)).length > 0;
  const read = hasMaterials ? requireText : parseText;
  const stock_correction_reason = read(input.stock_reason, 'stock_reason', 'Alasan koreksi stok', 200);
  return { stock, stock_correction_reason, stock_corrected_at: new Date(), stock_corrected_by: email };
};

/** Pesanan dan produksi yang masih berjalan butuh produknya, jadi cukup dinonaktifkan */
export const assertDeletable = async (id: string, t: Transaction): Promise<void> => {
  const so_no = await findOpenOrderNo(id, t);
  if (so_no) throw new ConflictError(`Produk ini masih ada di ${so_no} yang belum selesai. Nonaktifkan saja produknya.`);
  if (await hasRunningProduction(id, t)) throw new ConflictError('Produk ini masih diproduksi. Selesaikan atau batalkan produksinya dulu.');
};
