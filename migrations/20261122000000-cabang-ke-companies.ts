import type { Migration } from '../src/databases/migrator';

/**
 * Cabang dipindah dari tabel `cabangs` ke `companies`.
 *
 * Alasan: cabang sudah terwakili oleh companies.company_cabang + header_id,
 * jadi tabel terpisah membuat dua sumber kebenaran untuk hal yang sama.
 *
 * Perubahan:
 *   1. companies  : tambah address, phone, open_time, close_time
 *   2. users      : tambah type_user (owner | pengelola_cabang | karyawan)
 *   3. cabangs    : tabel dibuang
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    -- 1. detail cabang kini disimpan di companies
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS phone VARCHAR(30);
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS open_time TIME;
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS close_time TIME;

    -- 2. asal-usul user, berbeda dari kolom role yang mengatur hak akses.
    --    ditambah nullable dulu, diisi, baru dijadikan NOT NULL
    ALTER TABLE users ADD COLUMN IF NOT EXISTS type_user VARCHAR(30);

    -- user yang sudah ada: role Owner → owner, sisanya → karyawan
    UPDATE users SET type_user = 'owner' WHERE type_user IS NULL AND role = 'Owner';
    UPDATE users SET type_user = 'karyawan' WHERE type_user IS NULL;

    DO $$
    BEGIN
      ALTER TABLE users ALTER COLUMN type_user SET NOT NULL;
      ALTER TABLE users ALTER COLUMN type_user SET DEFAULT 'karyawan';
    EXCEPTION WHEN others THEN NULL;
    END $$;

    -- 3. tabel cabangs tidak dipakai lagi
    DROP TABLE IF EXISTS cabangs;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  // tabel cabangs TIDAK dibuat ulang: datanya sudah pindah ke companies,
  // membuat ulang tabel kosong hanya menghidupkan lagi duplikasi konsepnya
  await sequelize.query(`
    ALTER TABLE users DROP COLUMN IF EXISTS type_user;

    ALTER TABLE companies DROP COLUMN IF EXISTS close_time;
    ALTER TABLE companies DROP COLUMN IF EXISTS open_time;
    ALTER TABLE companies DROP COLUMN IF EXISTS phone;
    ALTER TABLE companies DROP COLUMN IF EXISTS address;
  `);
};
