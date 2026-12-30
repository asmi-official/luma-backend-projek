/** Bagian harga yang benar-benar dibayar di dokumen yang totalnya sudah dipotong, untuk menilai barangnya satu per satu */
export const paidShare = ({ total, discount_amount }: { total: string | number; discount_amount: string | number }): number => {
  const discount = Number(discount_amount);
  return discount > 0 ? Number(total) / (Number(total) + discount) : 1;
};
