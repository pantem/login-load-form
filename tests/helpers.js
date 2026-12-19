const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { PGlite } = require('@electric-sql/pglite');
const { loadConfig } = require('../src/config');
const { createApp } = require('../src/app');

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, '..', 'sql', 'schema.sql'), 'utf8');

const TEST_ENV = Object.freeze({
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  PG_SSL: 'disable',
  PG_POOL_MAX: '5',
  PG_IDLE_TIMEOUT_MS: '30000',
  PG_CONNECTION_TIMEOUT_MS: '5000',
  JWT_SECRET: 'test-secret-0123456789abcdef0123456789abcdef0123456789abcdef',
  JWT_EXPIRES_IN: '1h',
  BCRYPT_ROUNDS: '10',
  ENABLE_TEST_CLEANUP: 'false',
  SEED_USERS: '5',
  SEED_PASSWORD: 'LoadTest123!',
  SEED_EMAIL_PREFIX: 'loadtest',
  SEED_EMAIL_DOMAIN: 'example.com',
});

function buildTestConfig(overrides = {}) {
  return loadConfig({ ...TEST_ENV, ...overrides });
}

async function startTestServer(overrides = {}) {
  const config = buildTestConfig(overrides);
  const db = new PGlite();
  await db.exec(SCHEMA_SQL);

  const pool = {
    query(text, params = []) {
      return db.query(text, params);
    },
  };

  const app = createApp({
    pool,
    config,
    writeLog() {},
    writeError() {},
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  return {
    app,
    config,
    db,
    pool,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await db.close();
    },
  };
}

async function apiRequest(baseUrl, route, { method = 'GET', token, body, rawBody, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  let payload;

  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  if (rawBody !== undefined) {
    payload = rawBody;
    if (!requestHeaders['Content-Type']) requestHeaders['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    if (!requestHeaders['Content-Type']) requestHeaders['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: requestHeaders,
    body: payload,
  });

  const text = await response.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  return { status: response.status, headers: response.headers, body: json, text };
}

module.exports = {
  SCHEMA_SQL,
  TEST_ENV,
  apiRequest,
  buildTestConfig,
  startTestServer,
};
