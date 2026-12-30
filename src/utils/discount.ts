type Discounted = { total: string | number; discount_amount: string | number; balance_amount?: string | number };

/** Bagian harga yang benar-benar dibayar di dokumen yang totalnya sudah dipotong, untuk menilai barangnya satu per satu */
export const paidShare = ({ total, discount_amount, balance_amount = 0 }: Discounted): number => {
  const cut = Number(discount_amount) + Number(balance_amount);
  return cut > 0 ? Number(total) / (Number(total) + cut) : 1;
};

/**
 * Bagian harga yang dikembalikan saat barangnya di-return. Saldo credit note adalah uang customer, jadi ikut kembali;
 * credit note untuk SO itu sendiri sudah dipotong, jadi tidak kembali dua kali.
 */
export const refundShare = ({ total, discount_amount, balance_amount = 0, note_amount = 0 }: Discounted & { note_amount?: string | number }): number => {
  const paid = Number(total) + Number(balance_amount);
  const full = paid + Number(discount_amount);
  return full > 0 ? Math.max(0, paid - Number(note_amount)) / full : 1;
};
