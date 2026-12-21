import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { config } from '../config';
import { prisma, pool } from '../database/prisma';
import { seedCoreData } from '../database/seed-core';
import { seedRichDemonstrationData } from '../database/seed-rich';

async function bootstrapPortableDatabase(): Promise<void> {
  const schemaPath = process.env.PORTABLE_SCHEMA_SQL
    ? path.resolve(process.env.PORTABLE_SCHEMA_SQL)
    : path.resolve(__dirname, '../../../bootstrap/schema.sql');

  const pgClient = new pg.Client({ connectionString: config.databaseUrl });
  await pgClient.connect();
  try {
    const check = await pgClient.query<{ exists: string | null }>(
      `SELECT to_regclass('public.users') AS exists`
    );
    if (!check.rows[0]?.exists) {
      if (!fs.existsSync(schemaPath)) {
        throw new Error(`Offline SQL schema file missing at ${schemaPath}`);
      }
      const schemaSql = fs.readFileSync(schemaPath, 'utf8');
      console.log(`📐 Applying offline PostgreSQL schema from ${schemaPath}...`);
      await pgClient.query(schemaSql);
      console.log('✓ Applied 24 database models cleanly.');
    } else {
      console.log('✓ Existing PostgreSQL schema detected — skipping DDL creation.');
    }
  } finally {
    await pgClient.end();
  }

  const existingSneha = await prisma.user.findUnique({ where: { username: 'sneha' } });
  const existingMsgCount = await prisma.message.count();

  if (!existingSneha || existingMsgCount === 0) {
    console.log('🌱 Initializing portable demonstration dataset...');
    await seedCoreData();
    await seedRichDemonstrationData();
  } else {
    console.log(
      `✓ Existing portable data preserved (${existingMsgCount} messages already stored).`
    );
  }
}

bootstrapPortableDatabase()
  .catch(err => {
    console.error('❌ Portable database bootstrap failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
    await pool.end().catch(() => {});
  });
