import { Transaction } from 'sequelize';
import { branchCondition, resolveOwnerId } from '../access/service';
import { findLowStockProducts } from '../products/repository';
import { wibDate } from '../../utils/time';
import { findCompanyIds } from './repository';
import { getCabangByIdService } from './service';
import { findBranchActivities, findBranchTotals } from './summary-repository';

type Requester = { user_id: string; role: string };

const LOW_STOCK_ITEMS = 5;
const ACTIVITY_ITEMS = 8;

/** Angka hari ini (WIB) untuk semua cabang yang boleh dibuka peminta */
export const getCabangTodayTotalsService = async (requester: Requester, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const company_ids = await findCompanyIds({ owner_id, ...(await branchCondition(requester, 'id', t)) }, t);
  const today = wibDate(new Date());
  return findBranchTotals(company_ids, { from: today, to: today }, t);
};

/** Isi halaman Detail Cabang: angka hari ini, arus kas bulan berjalan, stok menipis, dan aktivitas terbaru */
export const getCabangSummaryService = async (id: string, requester: Requester, t: Transaction) => {
  // sekaligus memastikan cabangnya milik usaha ini dan boleh dibuka peminta
  await getCabangByIdService(id, requester, t);

  const today = wibDate(new Date());
  const [todayTotals] = await findBranchTotals([id], { from: today, to: today }, t);
  const [monthTotals] = await findBranchTotals([id], { from: `${today.slice(0, 8)}01`, to: today }, t);

  return {
    today: todayTotals!,
    month: monthTotals!,
    low_stock: await findLowStockProducts(id, LOW_STOCK_ITEMS, t),
    activities: await findBranchActivities([id], { limit: ACTIVITY_ITEMS }, t),
  };
};
