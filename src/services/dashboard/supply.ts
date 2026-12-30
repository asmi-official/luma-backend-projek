import type { Transaction } from 'sequelize';
import { getAllowedMenus } from '../access/service';
import { findBulkSellers } from '../company/business-type';
import Company from '../company/model';
import { daysPast } from '../payment-terms/terms';
import { growthPercent } from '../../utils/growth';
import { wibDate } from '../../utils/time';
import { resolveScope } from './service';
import {
  findDebitNoteWork,
  findDeliveryWork,
  findOrderSalesTotals,
  findOrderStages,
  findPayableWindows,
  findPurchaseStages,
  findReceivableWindows,
  findRunningProductions,
  findShortOrders,
  findTopCustomers,
  type BillWindow,
  type CashWindowKey,
  type SupplyScope,
} from './supply-repository';
import type { DashboardQuery, Requester } from './types';

const TOP_CUSTOMERS = 5;

export type SupplyTaskKind =
  | 'late_receivable'
  | 'late_payable'
  | 'late_purchase'
  | 'stock_short'
  | 'due_payable'
  | 'check_transfer'
  | 'check_receipt'
  | 'new_order'
  | 'missing_proof'
  | 'check_debit_note';

export type SupplyTask = { kind: SupplyTaskKind; count: number; amount: number | null; detail: string };

// Menu yang mengurus tiap pekerjaan; yang menunya tidak dimiliki peminta tidak ditampilkan
const TASK_MENU: Record<SupplyTaskKind, string> = {
  late_receivable: 'Hutang Piutang',
  late_payable: 'Hutang Piutang',
  late_purchase: 'Purchase Order',
  stock_short: 'Produksi',
  due_payable: 'Hutang Piutang',
  check_transfer: 'Sales Order',
  check_receipt: 'Sales Order',
  new_order: 'Sales Order',
  missing_proof: 'Sales Order',
  check_debit_note: 'Debit & Credit Note',
};

const windowOf = (windows: BillWindow[], key: CashWindowKey) => windows.find((row) => row.key === key)!;
const sumOf = (windows: BillWindow[]) => windows.reduce((sum, { amount }) => sum + amount, 0);
const billsOf = (windows: BillWindow[]) => ({ total: sumOf(windows), late: windowOf(windows, 'late').amount, due_soon: windowOf(windows, 'week').amount });
const since = (date: string | null) => (date ? Math.max(0, daysPast(date)) : 0);
const lateBy = (date: string | null) => `paling lama telat ${since(date)} hari`;
const waitingFor = (date: string | null) => (since(date) === 0 ? 'masuk hari ini' : `paling lama sejak ${since(date)} hari lalu`);

/** Ada cabang Supply Chain atau Keduanya di cakupannya: hanya cabang itu yang punya Sales Order */
const sellsInBulk = async (company_ids: string[], t: Transaction) =>
  (await findBulkSellers(await Company.findAll({ where: { id: company_ids }, attributes: ['id', 'business_type_id'], transaction: t }), t)).length > 0;

const loadSales = async (scope: SupplyScope & Awaited<ReturnType<typeof resolveScope>>, t: Transaction) => {
  const receivables = await findReceivableWindows(scope, t);
  const orders = await findOrderStages(scope, t);
  const { current, previous } = await findOrderSalesTotals(scope, t);
  const figure = (key: 'sales' | 'profit') => ({ value: current[key], growth_percent: growthPercent(current[key], previous[key]) });
  return {
    receivables,
    orders,
    short: await findShortOrders(scope, t),
    deliveries: await findDeliveryWork(scope, t),
    summary: {
      receivables: billsOf(receivables),
      running: orders.running,
      stages: orders.stages,
      productions: await findRunningProductions(scope, t),
      totals: { sales: figure('sales'), profit: figure('profit'), orders: current.orders },
      top_customers: await findTopCustomers(scope, TOP_CUSTOMERS, t),
    },
  };
};

type Sales = Awaited<ReturnType<typeof loadSales>>;
type Purchases = { payables: BillWindow[]; purchases: Awaited<ReturnType<typeof findPurchaseStages>>; debitNotes: Awaited<ReturnType<typeof findDebitNoteWork>> };

const salesTasks = ({ receivables, orders, short, deliveries }: Sales): SupplyTask[] => {
  const late = windowOf(receivables, 'late');
  const names = short.products.slice(0, 2).join(', ') + (short.products.length > 2 ? `, dan ${short.products.length - 2} lainnya` : '');
  return [
    { kind: 'late_receivable', count: late.count, amount: late.amount, detail: lateBy(late.oldest_due) },
    { kind: 'stock_short', count: short.count, amount: null, detail: names },
    { kind: 'check_transfer', count: orders.checking.count, amount: null, detail: waitingFor(orders.checking.oldest) },
    { kind: 'check_receipt', count: deliveries.checking, amount: null, detail: 'Foto dari customer, cek lalu terima' },
    { kind: 'new_order', count: orders.stages.waiting, amount: null, detail: waitingFor(orders.waiting.oldest) },
    { kind: 'missing_proof', count: deliveries.unproven, amount: null, detail: 'Dikirim sebelum hari ini, foto surat jalannya belum ada' },
  ];
};

const purchaseTasks = ({ payables, purchases }: Purchases): SupplyTask[] => {
  const late = windowOf(payables, 'late');
  const week = windowOf(payables, 'week');
  return [
    { kind: 'late_payable', count: late.count, amount: late.amount, detail: lateBy(late.oldest_due) },
    { kind: 'late_purchase', count: purchases.late, amount: null, detail: lateBy(purchases.oldest_late) },
    { kind: 'due_payable', count: week.count, amount: week.amount, detail: 'Jatuh tempo dalam 7 hari ke depan' },
  ];
};

// Menu Debit & Credit Note hanya ada di cabang Supply Chain dan Keduanya, jadi pekerjaannya juga hanya tampil di sana
const debitNoteTasks = ({ debitNotes }: Purchases): SupplyTask[] => [
  { kind: 'check_debit_note', count: debitNotes.checking, amount: null, detail: 'Penggantian dari supplier, cek lalu terima' },
];

// Yang paling mendesak di atas: uang dan barang yang sudah telat, lalu yang menunggu jawaban
const URGENCY: SupplyTaskKind[] = [
  'late_receivable', 'late_payable', 'late_purchase', 'stock_short', 'due_payable', 'check_transfer', 'check_receipt', 'new_order', 'missing_proof', 'check_debit_note',
];

const pickTasks = (tasks: SupplyTask[], menus: string[] | null) =>
  tasks
    .filter(({ kind, count }) => count > 0 && (menus === null || menus.includes(TASK_MENU[kind])))
    .sort((a, b) => URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind));

/** Uang yang akan masuk dan harus keluar per jatuh tempo */
const cashOf = (receivables: BillWindow[] | null, payables: BillWindow[]) =>
  payables.map(({ key, amount }) => ({ key, incoming: receivables ? windowOf(receivables, key).amount : 0, outgoing: amount }));

/** Tab Supply Chain: keadaan per hari ini, kecuali penjualan SO yang mengikuti periode */
export const getSupplyDashboardService = async (query: DashboardQuery, requester: Requester, t: Transaction) => {
  const base = await resolveScope(query, requester, t);
  const scope = { ...base, today: wibDate(new Date()) };
  const sales = (await sellsInBulk(scope.company_ids, t)) ? await loadSales(scope, t) : null;
  const purchases: Purchases = {
    payables: await findPayableWindows(scope, t),
    purchases: await findPurchaseStages(scope, t),
    debitNotes: await findDebitNoteWork(scope, t),
  };
  const tasks = [...(sales ? [...salesTasks(sales), ...debitNoteTasks(purchases)] : []), ...purchaseTasks(purchases)];
  return {
    tasks: pickTasks(tasks, await getAllowedMenus(requester, t)),
    payables: billsOf(purchases.payables),
    purchases: { open: purchases.purchases.open, late: purchases.purchases.late, ordered: purchases.purchases.ordered, partial: purchases.purchases.partial },
    debit_notes: { open: purchases.debitNotes.open },
    cash: cashOf(sales?.receivables ?? null, purchases.payables),
    sales: sales?.summary ?? null,
  };
};
