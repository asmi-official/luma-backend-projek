import { Transaction } from 'sequelize';
import FeedbackStatusHistory, { FeedbackStatusHistoryCreationAttributes } from './model';

export const createFeedbackStatusHistory = async (data: FeedbackStatusHistoryCreationAttributes, t?: Transaction) => {
  return FeedbackStatusHistory.create(data, { transaction: t });
};
