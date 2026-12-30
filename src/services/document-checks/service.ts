import { NotFoundError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { checkCreditNote } from '../credit-notes/check';
import { checkDebitNote } from '../debit-notes/check';
import { checkDeliveryOrder } from '../delivery-orders/check';
import { checkPurchaseOrder } from '../purchase-orders/check';
import { checkPurchasePayment } from '../purchase-payments/check';
import { checkReturnOrder } from '../return-orders/check';
import { checkSalesOrder } from '../sales-orders/check';
import { checkSupplierAgreement } from '../supplier-agreements/check';
import { checkTradePromo } from '../trade-promos/check';
import type { DocumentCheck, DocumentKind } from './types';

/** Dokumen baru cukup menambah barisnya di sini dan jenisnya di DocumentKind */
const READERS: Record<DocumentKind, (check_code: string) => Promise<DocumentCheck | null>> = {
  so: checkSalesOrder,
  do: checkDeliveryOrder,
  po: checkPurchaseOrder,
  rt: checkReturnOrder,
  bb: checkPurchasePayment,
  pr: checkTradePromo,
  ks: checkSupplierAgreement,
  dn: checkDebitNote,
  cn: checkCreditNote,
};

const isKind = (kind: string): kind is DocumentKind => Object.keys(READERS).includes(kind);

export const getDocumentCheckService = async (kind: string, check_code: string): Promise<DocumentCheck> => {
  const check = isKind(kind) && isUuid(check_code) ? await READERS[kind](check_code) : null;
  if (!check) throw new NotFoundError('Dokumen ini tidak tercatat di Luma');
  return check;
};
