// Dijalankan deploy.sh di dalam container backend: mencetak koneksi database sebagai env pg_dump (PGHOST, ...)
// plus versi mayor server, supaya pg_dump yang dipakai versinya sama. Hasilnya ditulis ke file sementara di VPS.
const { Client } = require('pg');

const env = {
  PGHOST: process.env.DB_HOST ?? 'localhost',
  PGPORT: process.env.DB_PORT ?? '5432',
  PGDATABASE: process.env.DB_NAME ?? '',
  PGUSER: process.env.DB_USER ?? '',
  PGPASSWORD: process.env.DB_PASSWORD ?? '',
};

(async () => {
  const client = new Client({
    host: env.PGHOST,
    port: Number(env.PGPORT),
    database: env.PGDATABASE,
    user: env.PGUSER,
    password: env.PGPASSWORD,
  });
  await client.connect();
  const { rows } = await client.query('SHOW server_version_num');
  await client.end();
  env.PG_MAJOR = String(Math.floor(Number(rows[0].server_version_num) / 10000));
  for (const [key, value] of Object.entries(env)) console.log(`${key}=${value}`);
})().catch((err) => {
  console.error('Database tidak bisa dihubungi:', err.message);
  process.exit(1);
});
