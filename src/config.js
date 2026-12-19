const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const PG_SSL_MODES = new Set(['auto', 'disable', 'no-verify', 'verify']);
const SEED_EMAIL_PREFIX_RE = /^[a-z0-9][a-z0-9._-]{0,30}$/i;
const SEED_EMAIL_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function fail(message) {
  throw new Error(`Configuración inválida: ${message}`);
}

function parseInteger(env, name, defaultValue, { min, max }) {
  const raw = env[name];
  if (raw === undefined || raw === '') return defaultValue;

  const value = String(raw).trim();
  if (!/^\d+$/.test(value)) fail(`${name} debe ser un número entero.`);

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    fail(`${name} debe estar entre ${min} y ${max}.`);
  }
  return parsed;
}

function parseBoolean(env, name, defaultValue) {
  const raw = env[name];
  if (raw === undefined || raw === '') return defaultValue;

  const value = String(raw).trim().toLowerCase();
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return fail(`${name} debe ser true o false.`);
}

function parseExpiresIn(env) {
  const raw = String(env.JWT_EXPIRES_IN ?? '1h').trim();
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw);
    if (!Number.isSafeInteger(seconds) || seconds < 1) fail('JWT_EXPIRES_IN debe ser mayor que 0.');
    return seconds;
  }
  if (/^\d+[smhd]$/.test(raw)) {
    const amount = Number(raw.slice(0, -1));
    if (!Number.isSafeInteger(amount) || amount < 1) fail('JWT_EXPIRES_IN debe ser mayor que 0.');
    return raw;
  }
  return fail('JWT_EXPIRES_IN debe ser un número de segundos o usar el formato 15m, 1h, 7d.');
}

function loadConfig(env = process.env) {
  const nodeEnv = String(env.NODE_ENV ?? 'development').trim() || 'development';
  const port = parseInteger(env, 'PORT', 3000, { min: 1, max: 65535 });

  const databaseUrl = String(env.DATABASE_URL ?? '').trim();
  if (!databaseUrl) {
    fail('DATABASE_URL es obligatoria. Copia .env.example a .env y usa la cadena de conexión de Supabase.');
  }
  if (!/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
    fail('DATABASE_URL debe comenzar con postgres:// o postgresql://.');
  }

  const pgSsl = String(env.PG_SSL ?? 'auto').trim().toLowerCase();
  if (!PG_SSL_MODES.has(pgSsl)) fail('PG_SSL debe ser auto, disable, no-verify o verify.');

  const pgPoolMax = parseInteger(env, 'PG_POOL_MAX', 10, { min: 1, max: 100 });
  const pgIdleTimeoutMs = parseInteger(env, 'PG_IDLE_TIMEOUT_MS', 30000, { min: 1000, max: 600000 });
  const pgConnectionTimeoutMs = parseInteger(env, 'PG_CONNECTION_TIMEOUT_MS', 5000, { min: 500, max: 60000 });

  const jwtSecret = String(env.JWT_SECRET ?? '').trim();
  if (Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    fail('JWT_SECRET es obligatorio y debe tener al menos 32 caracteres. Genera uno con crypto.randomBytes(48).toString("hex").');
  }

  const bcryptRounds = parseInteger(env, 'BCRYPT_ROUNDS', 10, { min: 10, max: 15 });
  const enableTestCleanup = parseBoolean(env, 'ENABLE_TEST_CLEANUP', false);

  const seedUsers = parseInteger(env, 'SEED_USERS', 10, { min: 1, max: 1000 });
  const seedPassword = String(env.SEED_PASSWORD ?? 'LoadTest123!');
  const seedEmailPrefix = String(env.SEED_EMAIL_PREFIX ?? 'loadtest').trim();
  const seedEmailDomain = String(env.SEED_EMAIL_DOMAIN ?? 'example.com').trim().toLowerCase();

  if (!SEED_EMAIL_PREFIX_RE.test(seedEmailPrefix)) {
    fail('SEED_EMAIL_PREFIX solo admite letras, números, punto, guion y guion bajo (máximo 31 caracteres).');
  }
  if (!SEED_EMAIL_DOMAIN_RE.test(seedEmailDomain)) fail('SEED_EMAIL_DOMAIN no es un dominio válido.');

  return Object.freeze({
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port,
    databaseUrl,
    pgSsl,
    pgPoolMax,
    pgIdleTimeoutMs,
    pgConnectionTimeoutMs,
    jwtSecret,
    jwtExpiresIn: parseExpiresIn(env),
    jwtIssuer: 'login-load-form',
    jwtAudience: 'login-load-form-web',
    bcryptRounds,
    enableTestCleanup,
    seed: Object.freeze({
      users: seedUsers,
      password: seedPassword,
      emailPrefix: seedEmailPrefix,
      emailDomain: seedEmailDomain,
    }),
  });
}

module.exports = { loadConfig };
