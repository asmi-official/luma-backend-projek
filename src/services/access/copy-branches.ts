import type { Transaction } from 'sequelize';
import { getAllowedBranchIds, resolveBranch, resolveOwnerId, type Requester } from './service';
import type Company from '../company/model';
import { findAllCompanies } from '../company/repository';
import { invalid, NotFoundError } from '../../utils/app-error';
import type { Copy } from '../../utils/copy-plan';
import { assertUuid } from '../../utils/quantity';

export type CopyActor = Requester & { email: string };

export const parseIds = (value: unknown, field: string, label: string): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw invalid(field, `Pilih minimal 1 ${label.toLowerCase()}`);
  return [...new Set(value.map((id) => assertUuid(id, field, label)))];
};

/** Cabang asal dan cabang tujuan untuk menyalin data; semuanya harus boleh dikelola peminta */
export const resolveCopyBranches = async (input: { from_company_id: unknown; company_ids: unknown }, requester: Requester, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const source = await resolveBranch(requester, owner_id, assertUuid(input.from_company_id, 'from_company_id', 'Cabang asal'), t);

  const ids = parseIds(input.company_ids, 'company_ids', 'Cabang');
  if (ids.includes(source.id)) throw invalid('company_ids', 'Cabang tujuan harus berbeda dari cabang asal');
  const [branches, allowed] = [await findAllCompanies({ id: ids, owner_id }, [], t), await getAllowedBranchIds(requester, t)];
  if (branches.length !== ids.length || (allowed && ids.some((id) => !allowed.includes(id)))) {
    throw new NotFoundError('Cabang tidak ditemukan');
  }
  return { owner_id, source, branches };
};

/** Jumlah yang dibuat, diperbarui, dan dilewati di tiap cabang tujuan */
export const summarizeCopies = <Row>(branches: Company[], copies: Copy<Row, Company>[], total: number) =>
  branches.map((branch) => {
    const own = copies.filter((copy) => copy.branch.id === branch.id);
    const updated = own.filter((copy) => copy.target).length;
    return { company_id: branch.id, company_name: branch.company_name, copied: own.length - updated, updated, skipped: total - own.length };
  });
