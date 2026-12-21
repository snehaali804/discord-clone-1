import { prisma, pool } from '../src/database/prisma';
import { seedCoreData } from '../src/database/seed-core';

seedCoreData()
  .catch(e => {
    console.error('Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
    await pool.end().catch(() => {});
  });
