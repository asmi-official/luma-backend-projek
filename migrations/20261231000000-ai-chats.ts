import type { Migration } from '../src/databases/migrator';

/**
 * Riwayat Chat AI:
 *   ai_chats          — satu obrolan: judul, ringkasan bagian lamanya
 *   ai_chat_messages  — satu baris per tanya jawab; lampiran hanya dicatat namanya
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS ai_chats (
      id                UUID PRIMARY KEY,
      title             VARCHAR(100) NOT NULL,
      summary           TEXT,
      summarized_until  TIMESTAMPTZ,
      user_id           UUID NOT NULL,
      owner_id          UUID NOT NULL,
      created_by        VARCHAR(255) NOT NULL,
      updated_by        VARCHAR(255) NOT NULL,
      deleted_by        VARCHAR(255),
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at        TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS ai_chats_owner_user_updated_idx
      ON ai_chats (owner_id, user_id, updated_at DESC)
      WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS ai_chat_messages (
      id           UUID PRIMARY KEY,
      chat_id      UUID NOT NULL REFERENCES ai_chats (id) ON DELETE CASCADE,
      question     TEXT NOT NULL,
      attachments  JSONB NOT NULL DEFAULT '[]',
      answer       TEXT NOT NULL,
      user_id      UUID NOT NULL,
      owner_id     UUID NOT NULL,
      created_by   VARCHAR(255) NOT NULL,
      updated_by   VARCHAR(255) NOT NULL,
      deleted_by   VARCHAR(255),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at   TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS ai_chat_messages_chat_created_idx
      ON ai_chat_messages (chat_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS ai_chat_messages_owner_idx
      ON ai_chat_messages (owner_id);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('DROP TABLE IF EXISTS ai_chat_messages; DROP TABLE IF EXISTS ai_chats;');
};
