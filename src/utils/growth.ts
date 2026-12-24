/** Persen perubahan, satu angka di belakang koma; null bila pembandingnya kosong, karena tidak ada yang bisa dibandingkan */
export const growthPercent = (current: number, previous: number): number | null =>
  previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10;
