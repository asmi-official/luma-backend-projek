import type { Migration } from '../src/databases/migrator';

/**
 * Brief dirampingkan supaya pengguna tidak banyak mengisi. Gaya caption kini dari Kategori Konten,
 * detail promo dari permintaan per konten, dan referensi gaya dari Pustaka Aset. Isi lama dipindah dulu:
 *   selling_points            → ditambahkan ke description ("Keunggulan: ...")
 *   audience (usia, gender,   → target_audience (teks bebas, kolom baru)
 *     lokasi, minat, masalah)
 *   rules (klaim boleh, kata  → ditambahkan ke notes ("Catatan untuk AI")
 *     terlarang, wajib sebut)
 *   tone                      → dihapus (bertabrakan dengan Kategori Konten)
 *   aset brief "foto_lainnya" → dipindah ke Pustaka Aset, folder "Dari Brief"; yang hanya menunjuk foto
 *                               Produk (tanpa file sendiri) cukup dihapus dari brief
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE marketing_briefs ADD COLUMN IF NOT EXISTS target_audience TEXT;
  `);

  // kolom lama bisa sudah hilang (database dev yang di-sync model baru): pemindahan data dilewati
  const [columns] = (await sequelize.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'marketing_briefs' AND column_name IN ('selling_points', 'audience', 'rules')
  `)) as [{ column_name: string }[], unknown];

  if (columns.length === 3) {
    await sequelize.query(`
      UPDATE marketing_briefs SET
        description = NULLIF(concat_ws(E'\\n\\n',
          NULLIF(description, ''),
          CASE WHEN jsonb_array_length(selling_points) > 0
            THEN 'Keunggulan: ' || (SELECT string_agg(v, '; ') FROM jsonb_array_elements_text(selling_points) v) END
        ), ''),
        target_audience = NULLIF(concat_ws('. ',
          NULLIF(concat_ws(', ', NULLIF(audience->>'age', ''), NULLIF(audience->>'gender', ''), NULLIF(audience->>'location', '')), ''),
          CASE WHEN jsonb_typeof(audience->'interests') = 'array' AND jsonb_array_length(audience->'interests') > 0
            THEN 'Minat: ' || (SELECT string_agg(v, ', ') FROM jsonb_array_elements_text(audience->'interests') v) END,
          CASE WHEN jsonb_typeof(audience->'problems') = 'array' AND jsonb_array_length(audience->'problems') > 0
            THEN 'Masalah yang diselesaikan: ' || (SELECT string_agg(v, '; ') FROM jsonb_array_elements_text(audience->'problems') v) END
        ), ''),
        notes = NULLIF(concat_ws(E'\\n',
          NULLIF(notes, ''),
          CASE WHEN jsonb_typeof(rules->'allowed_claims') = 'array' AND jsonb_array_length(rules->'allowed_claims') > 0
            THEN 'Klaim yang boleh dipakai: ' || (SELECT string_agg(v, '; ') FROM jsonb_array_elements_text(rules->'allowed_claims') v) END,
          CASE WHEN jsonb_typeof(rules->'forbidden_words') = 'array' AND jsonb_array_length(rules->'forbidden_words') > 0
            THEN 'Jangan memakai kata: ' || (SELECT string_agg(v, ', ') FROM jsonb_array_elements_text(rules->'forbidden_words') v) END,
          CASE WHEN jsonb_typeof(rules->'must_mention') = 'array' AND jsonb_array_length(rules->'must_mention') > 0
            THEN 'Wajib menyebut: ' || (SELECT string_agg(v, '; ') FROM jsonb_array_elements_text(rules->'must_mention') v) END
        ), '');
    `);
  }

  // foto_lainnya yang punya file sendiri pindah ke Pustaka Aset (satu folder "Dari Brief" per bisnis)
  await sequelize.query(`
    INSERT INTO marketing_asset_folders (id, name, user_id, owner_id, created_by, updated_by)
    SELECT gen_random_uuid(), 'Dari Brief', (array_agg(a.user_id))[1], a.owner_id, 'system', 'system'
    FROM marketing_brief_assets a
    WHERE a.kind = 'foto_lainnya' AND a.deleted_at IS NULL AND a.file_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM marketing_asset_folders f
        WHERE f.owner_id = a.owner_id AND lower(f.name) = 'dari brief' AND f.deleted_at IS NULL
      )
    GROUP BY a.owner_id;

    WITH moved AS (
      INSERT INTO marketing_assets
        (id, folder_id, name, media_type, mime_type, file_id, file_url, user_id, owner_id, created_by, updated_by, created_at, updated_at)
      SELECT gen_random_uuid(), f.id, left(coalesce(nullif(a.name, ''), 'Foto dari brief'), 150), 'image',
        coalesce(nullif(fl.file_type, ''), 'image/jpeg'), a.file_id, a.file_url, a.user_id, a.owner_id, a.created_by, 'system', a.created_at, now()
      FROM marketing_brief_assets a
      JOIN marketing_asset_folders f
        ON f.owner_id = a.owner_id AND lower(f.name) = 'dari brief' AND f.deleted_at IS NULL
      LEFT JOIN files fl ON fl.id = a.file_id
      WHERE a.kind = 'foto_lainnya' AND a.deleted_at IS NULL AND a.file_id IS NOT NULL
      RETURNING id, file_id
    )
    UPDATE files SET ref_id = moved.id, ref_type = 'FILE_MARKETING_ASSET', updated_at = now()
    FROM moved WHERE files.id = moved.file_id;

    UPDATE marketing_brief_assets SET deleted_at = now(), deleted_by = 'system'
    WHERE kind = 'foto_lainnya' AND deleted_at IS NULL;
  `);

  await sequelize.query(`
    ALTER TABLE marketing_briefs
      DROP COLUMN IF EXISTS selling_points,
      DROP COLUMN IF EXISTS tone,
      DROP COLUMN IF EXISTS audience,
      DROP COLUMN IF EXISTS rules;
  `);
};

// kolom lama dibuat lagi dalam keadaan kosong; isi yang sudah digabung tetap di description/notes
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_briefs
      ADD COLUMN IF NOT EXISTS selling_points JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS tone VARCHAR(50),
      ADD COLUMN IF NOT EXISTS audience JSONB NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS rules JSONB NOT NULL DEFAULT '{}'::jsonb,
      DROP COLUMN IF EXISTS target_audience;
  `);
};
