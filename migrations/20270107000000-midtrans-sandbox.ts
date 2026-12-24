import type { Migration } from '../src/databases/migrator';

/**
 * Owner bisa menghubungkan Midtrans Sandbox dan Production sekaligus, lalu memilih mana yang dipakai.
 * Sebelumnya modenya satu untuk seluruh server (MIDTRANS_BASE_URL), jadi credential dan QR yang sudah ada
 * mengikuti nilai itu. Sesudah migration ini MIDTRANS_BASE_URL tidak dibaca lagi.
 */
export const up: Migration = async ({ context }) => {
  const environment = process.env.MIDTRANS_BASE_URL?.includes('sandbox') ? 'sandbox' : 'production';
  await context.sequelize.query(`
    ALTER TABLE payment_gateways ADD COLUMN IF NOT EXISTS environment VARCHAR(20) NOT NULL DEFAULT '${environment}';
    ALTER TABLE payment_gateways ALTER COLUMN environment DROP DEFAULT;
    ALTER TABLE payment_gateways ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE payment_gateways ALTER COLUMN is_active SET DEFAULT false;

    DROP INDEX IF EXISTS payment_gateways_owner_provider_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS payment_gateways_owner_environment_unique
      ON payment_gateways (owner_id, provider, environment) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS payment_gateways_owner_active_unique
      ON payment_gateways (owner_id, provider) WHERE is_active = true AND deleted_at IS NULL;

    ALTER TABLE transactions ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;
  `);
  if (environment === 'sandbox') {
    await context.sequelize.query(`
      -- usaha contoh API integrasi memakai kunci simulasi, bukan Midtrans Sandbox, dan penjualannya harus tetap dihitung
      UPDATE payment_gateways SET environment = 'production' WHERE merchant_id = 'SANDBOX' AND client_key = 'SANDBOX';

      -- yang masih menunggu harus tetap dicek ke Sandbox
      UPDATE transactions t SET is_test = true
      WHERE status = 'pending' AND NOT EXISTS (
        SELECT 1 FROM payment_gateways g WHERE g.owner_id = t.owner_id AND g.merchant_id = 'SANDBOX' AND g.client_key = 'SANDBOX'
      );
    `);
  }
};

// struktur lama hanya muat satu credential per owner, jadi yang tidak sedang dipakai dihapus (soft delete)
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    UPDATE payment_gateways SET deleted_at = now(), deleted_by = 'system' WHERE NOT is_active AND deleted_at IS NULL;
    DROP INDEX IF EXISTS payment_gateways_owner_active_unique;
    DROP INDEX IF EXISTS payment_gateways_owner_environment_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS payment_gateways_owner_provider_unique
      ON payment_gateways (owner_id, provider) WHERE deleted_at IS NULL;
    ALTER TABLE payment_gateways DROP COLUMN IF EXISTS is_active, DROP COLUMN IF EXISTS environment;
    ALTER TABLE transactions DROP COLUMN IF EXISTS is_test;
  `);
};
