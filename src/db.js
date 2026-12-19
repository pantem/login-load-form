const { Pool } = require('pg');

function sslConfig(mode) {
  if (mode === 'disable') return false;
  if (mode === 'no-verify') return { rejectUnauthorized: false };
  if (mode === 'verify') return { rejectUnauthorized: true };
  return undefined;
}

function stripSslModeParams(connectionString) {
  const queryIndex = connectionString.indexOf('?');
  if (queryIndex === -1) return connectionString;

  const base = connectionString.slice(0, queryIndex);
  const params = connectionString
    .slice(queryIndex + 1)
    .split('&')
    .filter((param) => param !== '' && !/^(sslmode|uselibpqcompat)=/i.test(param));

  return params.length > 0 ? `${base}?${params.join('&')}` : base;
}

function createPool(config) {
  const ssl = sslConfig(config.pgSsl);
  const connectionString = ssl === undefined
    ? config.databaseUrl
    : stripSslModeParams(config.databaseUrl);

  const pool = new Pool({
    connectionString,
    max: config.pgPoolMax,
    idleTimeoutMillis: config.pgIdleTimeoutMs,
    connectionTimeoutMillis: config.pgConnectionTimeoutMs,
    ssl,
    application_name: 'login-load-form',
  });

  pool.on('error', (error) => {
    console.error(`[db] Error en un cliente inactivo del pool: ${error.message}`);
  });

  return pool;
}

module.exports = { createPool, sslConfig, stripSslModeParams };
