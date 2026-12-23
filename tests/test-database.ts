// sync({ alter: true }) dan data uji tidak boleh menyentuh database yang dipakai
export const assertTestDatabase = (): void => {
  const name = process.env.DB_NAME ?? '';
  if (!name.endsWith('_test')) {
    throw new Error(`DB_NAME harus berakhiran _test, sekarang: "${name}"`);
  }
};
