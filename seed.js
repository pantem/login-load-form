const { loadConfig } = require('./src/config');
const { createPool } = require('./src/db');
const { seedUsers } = require('./src/seed');

async function main() {
  const config = loadConfig();
  const pool = createPool(config);
  try {
    await seedUsers(pool, config);
  } finally {
    await pool.end().catch(() => {});
  }
}

main().catch((error) => {
  console.error(`Error en seed: ${error.message}`);
  process.exit(1);
});
