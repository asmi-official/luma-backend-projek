// Menyiapkan database uji kosong. Migration pertama (baseline) mengandaikan tabel sudah dibentuk sync(), jadi
// struktur dibuat dengan sync() dulu, lalu semua migration dijalankan di atasnya (npm run migrate).
import { assertTestDatabase } from './test-database';

assertTestDatabase();
process.env.DB_SYNC_ALTER = 'true';

import('../src/databases')
  .then(({ connectDB }) => connectDB())
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error('Database uji gagal disiapkan:', err);
    process.exit(1);
  });
