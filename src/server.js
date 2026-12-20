const http = require('node:http');
const { loadConfig } = require('./config');
const { createPool } = require('./db');
const { createApp } = require('./app');

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const pool = createPool(config);
  try {
    await pool.query('SELECT 1');
  } catch (error) {
    console.error(`No se pudo conectar a PostgreSQL: ${error.message}`);
    await pool.end().catch(() => {});
    process.exit(1);
  }

  const app = createApp({ pool, config });
  const server = http.createServer(app);

  server.listen(config.port, () => {
    console.log(`Servidor escuchando en http://localhost:${config.port} (${config.nodeEnv})`);
    console.log(`Pool PostgreSQL: max=${config.pgPoolMax}, ssl=${config.pgSsl}`);
    console.log('Tablas: lltf_users, lltf_submissions');
    console.log(`Limpieza de pruebas: ${config.enableTestCleanup ? 'habilitada' : 'deshabilitada'}`);
  });

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Recibido ${signal}. Cerrando servidor...`);

    const forceExit = setTimeout(() => {
      console.error('Cierre forzado tras 10 s de espera.');
      process.exit(1);
    }, 10000);
    forceExit.unref();

    server.close(async () => {
      clearTimeout(forceExit);
      try {
        await pool.end();
      } catch (error) {
        console.error(`Error al cerrar el pool: ${error.message}`);
      }
      process.exit(0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
