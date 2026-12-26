import type { Migration } from '../src/databases/migrator';

/**
 * Sambungan AI milik Owner (Claude, ChatGPT, dll) ke data usahanya, dibuat dari menu Luma MCP.
 * Rahasianya hanya disimpan sebagai hash, jadi isi tabel ini tidak bisa dipakai untuk masuk.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS mcp_connections (
      id            UUID PRIMARY KEY,
      name          VARCHAR(100) NOT NULL,
      type          VARCHAR(20) NOT NULL CONSTRAINT mcp_connections_type_check CHECK (type IN ('key', 'login')),
      secret_hash   VARCHAR(64) NOT NULL,
      key_prefix    VARCHAR(16),
      last_used_at  TIMESTAMPTZ,
      expires_at    TIMESTAMPTZ,
      user_id       UUID NOT NULL,
      owner_id      UUID NOT NULL,
      created_by    VARCHAR(255) NOT NULL,
      updated_by    VARCHAR(255) NOT NULL,
      deleted_by    VARCHAR(255),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at    TIMESTAMPTZ
    );

    CREATE UNIQUE INDEX IF NOT EXISTS mcp_connections_secret_unique ON mcp_connections (secret_hash);
    CREATE INDEX IF NOT EXISTS mcp_connections_owner_idx ON mcp_connections (owner_id) WHERE deleted_at IS NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('DROP TABLE IF EXISTS mcp_connections;');
};
