const DAY = 24 * 60 * 60 * 1000;

/** Supplier yang tidak menjawab selama ini dianggap sudah menerima uangnya: banyak yang hanya melihat buktinya */
export const CONFIRM_DAYS = 3;
/** Diingatkan sekali, sehari sebelum batasnya */
export const REMIND_BEFORE = DAY;

export const autoConfirmFrom = (sent_at: Date): Date => new Date(sent_at.getTime() + CONFIRM_DAYS * DAY);
