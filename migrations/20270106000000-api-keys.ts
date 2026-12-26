import type { Migration } from '../src/databases/migrator';

/**
 * Key API integrasi memakai tabel yang sama dengan sambungan Luma MCP, dibedakan lewat type 'api'.
 * access = data yang boleh dibuka key itu; kosong untuk sambungan MCP.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE mcp_connections ADD COLUMN IF NOT EXISTS access JSONB;
    ALTER TABLE mcp_connections DROP CONSTRAINT IF EXISTS mcp_connections_type_check;
    ALTER TABLE mcp_connections ADD CONSTRAINT mcp_connections_type_check CHECK (type IN ('key', 'login', 'api'));
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM mcp_connections WHERE type = 'api';
    ALTER TABLE mcp_connections DROP CONSTRAINT IF EXISTS mcp_connections_type_check;
    ALTER TABLE mcp_connections ADD CONSTRAINT mcp_connections_type_check CHECK (type IN ('key', 'login'));
    ALTER TABLE mcp_connections DROP COLUMN IF EXISTS access;
  `);
};
