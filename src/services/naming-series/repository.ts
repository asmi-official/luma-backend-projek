import { Transaction } from "sequelize";
import NamingSeries, {
  NamingSeriesCreationAttributes,
  TypeNamingSeries,
} from "./model";

export const findNamingSeriesByKey = async (
  type_naming_series: TypeNamingSeries,
  owner_id: string,
  prefix: string,
  year: number,
  company_code: string,
  t?: Transaction,
) => {
  return NamingSeries.findOne({
    where: { type_naming_series, owner_id, prefix, year, company_code },
    transaction: t,
    lock: t ? Transaction.LOCK.UPDATE : undefined,
  });
};

export const createNamingSeries = async (
  data: NamingSeriesCreationAttributes,
  t?: Transaction,
) => {
  return NamingSeries.create(data, { transaction: t });
};

export const incrementSeq = async (id: string, by: number, t?: Transaction) => {
  return NamingSeries.increment("seq", {
    where: { id },
    transaction: t,
    by,
  });
};
