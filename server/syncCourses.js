import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sqlPath = path.join(__dirname, '..', 'src', 'data', 'coursesData.sql');

if (!config.migrationPg.host || !config.migrationPg.user || !config.migrationPg.password) {
  throw new Error('Set MIGRATION_PGUSER and MIGRATION_PGPASSWORD only in the course-sync command environment.');
}
const migrationPool = new Pool(config.migrationPg);

try {
  const connection = await migrationPool.query('SELECT current_database() AS database, current_user AS user');
  console.log(`Connected to PostgreSQL database "${connection.rows[0].database}" as "${connection.rows[0].user}".`);
  const sql = await fs.readFile(sqlPath, 'utf8');
  await migrationPool.query(sql);
  const result = await migrationPool.query(`
    SELECT id, category, name FROM courses
    ORDER BY CASE category WHEN 'aesthetics' THEN 1 WHEN 'trichology' THEN 2
      WHEN 'clinical_aesthetics' THEN 3 ELSE 4 END, name;
  `);
  console.log(`Course sync complete. ${result.rowCount} course records are now in PostgreSQL:`);
  for (const row of result.rows) console.log(`- ${row.id} | ${row.category} | ${row.name}`);
} catch (error) {
  console.error('\nCourse sync failed.');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await migrationPool.end();
}
