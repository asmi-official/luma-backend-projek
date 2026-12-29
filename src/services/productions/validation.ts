import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { parseText, requireText } from '../sales-orders/validation';
import { PRODUCTION_STATUSES, type ProductionStatus } from './model';
import type { CreateProductionInput, FinishProductionInput } from './types';

/** Sama dengan batas jumlah di Sales Order */
const MAX_QUANTITY = 10_000_000;

export const parseCount = (value: unknown, field: string, { min }: { min: 0 | 1 }): number => {
  const count = value === '' || value === null || value === undefined ? NaN : Number(value);
  if (!Number.isInteger(count) || count < min) throw invalid(field, `Jumlah harus bilangan bulat, minimal ${min}`);
  if (count > MAX_QUANTITY) throw invalid(field, 'Jumlah terlalu besar');
  return count;
};

export const parseProduction = (input: CreateProductionInput = {}) => ({
  product_id: assertUuid(input.product_id, 'product_id', 'Produk'),
  quantity: parseCount(input.quantity, 'quantity', { min: 1 }),
  worker_name: requireText(input.worker_name, 'worker_name', 'Nama yang mengerjakan', 100),
});

export const parseResult = (input: FinishProductionInput = {}, quantity: number) => {
  const result_quantity = parseCount(input.result_quantity, 'result_quantity', { min: 0 });
  if (result_quantity > quantity) throw invalid('result_quantity', `Hasilnya tidak boleh lebih dari rencana (${quantity.toLocaleString('id-ID')})`);
  const isShort = result_quantity < quantity;
  const failure_note = isShort
    ? requireText(input.failure_note, 'failure_note', 'Catatan yang gagal', 200)
    : parseText(input.failure_note, 'failure_note', 'Catatan', 200);
  return { result_quantity, failure_note };
};

export const parseProductionStatus = (value: unknown): ProductionStatus | undefined => {
  if (value === undefined || value === '') return undefined;
  const status = PRODUCTION_STATUSES.find((known) => known === value);
  if (!status) throw invalid('status', `Status harus salah satu dari: ${PRODUCTION_STATUSES.join(', ')}`);
  return status;
};
