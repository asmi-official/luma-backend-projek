import type { Migration } from '../src/databases/migrator';

// value_param = kode bank di Midtrans (huruf besar), logonya di assets/banks
const BANKS: [code: string, name: string][] = [
  ['BCA', 'BCA'],
  ['MANDIRI', 'Bank Mandiri'],
  ['BNI', 'BNI'],
  ['BRI', 'BRI'],
  ['PERMATA', 'Permata Bank'],
  ['CIMB', 'CIMB Niaga'],
  ['DANAMON', 'Danamon'],
  ['BSI', 'Bank Syariah Indonesia'],
  ['SEABANK', 'SeaBank'],
  ['SAQU', 'Bank Saqu'],
];

/** Master bank Virtual Account yang didukung Midtrans, global untuk semua usaha */
export const up: Migration = async ({ context }) => {
  // sama seperti file_url hasil upload (documents/service)
  const baseUrl = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
  await context.sequelize.query(
    `INSERT INTO flex_params
       (id, type_param, value_param, description, photo_url, user_id, level, active, created_by, updated_by, created_at, updated_at)
     SELECT gen_random_uuid(), 'VA_BANK', bank.code, bank.name, bank.photo_url,
            '00000000-0000-0000-0000-000000000000', 1, true, 'system', 'system', now(), now()
     FROM jsonb_to_recordset(CAST(:banks AS jsonb)) AS bank (code text, name text, photo_url text)
     WHERE NOT EXISTS (
       SELECT 1 FROM flex_params WHERE type_param = 'VA_BANK' AND value_param = bank.code AND owner_id IS NULL
     )`,
    {
      replacements: {
        banks: JSON.stringify(
          BANKS.map(([code, name]) => ({ code, name, photo_url: `${baseUrl}/assets/banks/${code.toLowerCase()}.png` }))
        ),
      },
    }
  );
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`DELETE FROM flex_params WHERE type_param = 'VA_BANK' AND owner_id IS NULL`);
};
