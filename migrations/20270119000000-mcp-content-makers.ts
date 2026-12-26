import type { Migration } from '../src/databases/migrator';

/**
 * Pilihan pembuat konten selain AI Luma: AI milik Owner lewat Luma MCP, atau manual (gambarnya diunggah sendiri).
 * AI Luma dipakai bila mcp_connection_id kosong dan is_manual false.
 * - mcp_connections.callback_*: alamat dan token untuk memanggil AI itu, dan sebab panggilan terakhirnya gagal
 * - marketing_schedules / marketing_contents.mcp_connection_id: AI pembuatnya
 * - marketing_schedules / marketing_contents.is_manual: menunggu gambar dari pengguna
 * - marketing_contents.mcp_called_at: kapan AI itu dipanggil, untuk tahu kapan AI Luma mengambil alih
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE mcp_connections
      ADD COLUMN IF NOT EXISTS callback_id VARCHAR(100),
      ADD COLUMN IF NOT EXISTS callback_token TEXT,
      ADD COLUMN IF NOT EXISTS callback_error VARCHAR(255);
    ALTER TABLE marketing_schedules
      ADD COLUMN IF NOT EXISTS mcp_connection_id UUID,
      ADD COLUMN IF NOT EXISTS is_manual BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE marketing_contents
      ADD COLUMN IF NOT EXISTS mcp_connection_id UUID,
      ADD COLUMN IF NOT EXISTS is_manual BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS mcp_called_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS mkt_content_mcp_queue_idx ON marketing_contents (mcp_connection_id)
      WHERE status = 'queued' AND mcp_connection_id IS NOT NULL AND deleted_at IS NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP INDEX IF EXISTS mkt_content_mcp_queue_idx;
    ALTER TABLE marketing_contents
      DROP COLUMN IF EXISTS mcp_connection_id,
      DROP COLUMN IF EXISTS is_manual,
      DROP COLUMN IF EXISTS mcp_called_at;
    ALTER TABLE marketing_schedules
      DROP COLUMN IF EXISTS mcp_connection_id,
      DROP COLUMN IF EXISTS is_manual;
    ALTER TABLE mcp_connections
      DROP COLUMN IF EXISTS callback_id,
      DROP COLUMN IF EXISTS callback_token,
      DROP COLUMN IF EXISTS callback_error;
  `);
};
