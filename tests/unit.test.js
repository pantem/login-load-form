const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { loadConfig } = require('../src/config');
const { createRequestLogger } = require('../src/middleware/request-logger');
const { sslConfig, stripSslModeParams } = require('../src/db');
const { charLength, escapeHtml, normalizeText, sanitizeText } = require('../src/utils/sanitize');
const {
  CATEGORIES,
  isValidEmail,
  validateLogin,
  validatePagination,
  validateRegistration,
  validateSubmission,
} = require('../src/utils/validation');
const { buildTestConfig } = require('./helpers');

function fieldErrors(result) {
  return result.errors.map((item) => item.field);
}

test('sanitize: escapa HTML, conserva apóstrofos y normaliza espacios', () => {
  assert.equal(escapeHtml('<script>alert("x")</script> & m\'as'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; m\'as');
  assert.equal(normalizeText('  Ana   María \n\t López  '), 'Ana María López');
  assert.equal(normalizeText('a & b < c'), 'a & b < c');
  assert.equal(sanitizeText('Tom & Jerry <3'), 'Tom &amp; Jerry &lt;3');
  assert.equal(charLength('María'), 5);
  assert.equal(charLength('😀'), 1);
});

test('sanitize: notas multilínea elimina controles y limita saltos de línea', () => {
  const raw = '  <script>alert("xss")</script> & <b>negrita</b>\n\n\n\nSegunda línea\u0000\u0007  ';
  assert.equal(
    sanitizeText(raw, { allowNewlines: true }),
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &lt;b&gt;negrita&lt;/b&gt;\n\nSegunda línea',
  );
  assert.equal(normalizeText('linea 1\r\nlinea 2\rlinea 3', { allowNewlines: true }), 'linea 1\nlinea 2\nlinea 3');
  assert.equal(sanitizeText('texto con \'comillas simples\'', { allowNewlines: true }), 'texto con \'comillas simples\'');
});

test('email: acepta formatos válidos y rechaza inválidos', () => {
  for (const email of ['user@example.com', 'User+tag@example.co.uk', 'a@b.co', 'nombre.apellido@sub.dominio.org']) {
    assert.equal(isValidEmail(email), true, email);
  }
  for (const email of ['', 'sin-arroba', 'a@b', 'a@b.c', 'a..b@example.com', '.a@example.com', 'a.@example.com', 'a@-example.com', 'a@example..com', 'a@example.com ', '<a>@example.com']) {
    assert.equal(isValidEmail(email), false, email);
  }
});

test('registro: normaliza email y aplica reglas estrictas de contraseña', () => {
  const ok = validateRegistration({ email: '  Nuevo@Example.COM ', password: 'Password1' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.value, { email: 'nuevo@example.com', password: 'Password1' });

  const invalids = [
    { email: 'no-es-email', password: 'Password1' },
    { email: 'a@example.com', password: 'Corta1' },
    { email: 'a@example.com', password: 'sololetras' },
    { email: 'a@example.com', password: '12345678' },
    { email: 'a@example.com', password: `${'a'.repeat(72)}1` },
    { email: 'a@example.com', password: `${'á'.repeat(39)}1` },
    { email: 'a@example.com', password: 'Password1\u0000' },
    { email: 'a@example.com', password: 12345678 },
  ];
  for (const body of invalids) {
    const result = validateRegistration(body);
    assert.ok(result.errors.length > 0, JSON.stringify(body));
    assert.equal(result.value, null);
  }

  assert.equal(validateRegistration({ email: 'a@example.com', password: 'a1'.padEnd(72, 'x') }).errors.length, 0);
  assert.equal(validateRegistration(null).errors[0].field, 'body');
  assert.equal(validateRegistration([]).errors[0].field, 'body');
});

test('login: exige email válido y contraseña de texto dentro del límite de bcrypt', () => {
  const ok = validateLogin({ email: ' USER@Example.com ', password: 'x' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.value, { email: 'user@example.com', password: 'x' });

  assert.deepEqual(fieldErrors(validateLogin({ email: 'mal', password: 'x' })), ['email']);
  assert.deepEqual(fieldErrors(validateLogin({ email: 'a@example.com', password: '' })), ['password']);
  assert.deepEqual(fieldErrors(validateLogin({ email: 'a@example.com', password: 123 })), ['password']);
  assert.deepEqual(fieldErrors(validateLogin({ email: 'a@example.com', password: `${'á'.repeat(40)}` })), ['password']);
});

test('submissions: normaliza un envío válido y sanea las notas', () => {
  const result = validateSubmission({
    full_name: '  Ana   María O\'Connor-López. ',
    category: 'FINANCE',
    amount: 1234.5,
    notes: '  <script>alert("xss")</script> & <b>negrita</b>\n\n\n\nSegunda línea\u0000\u0007  ',
  });

  assert.deepEqual(result.errors, []);
  assert.equal(result.value.full_name, 'Ana María O\'Connor-López.');
  assert.equal(result.value.category, 'finance');
  assert.equal(result.value.amount, '1234.50');
  assert.equal(
    result.value.notes,
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &lt;b&gt;negrita&lt;/b&gt;\n\nSegunda línea',
  );
});

test('submissions: notas vacías o ausentes se guardan como null', () => {
  for (const notes of [undefined, null, '', '   ', '\n\n\t']) {
    const result = validateSubmission({ full_name: 'Ana López', category: 'general', amount: 10, notes });
    assert.deepEqual(result.errors, []);
    assert.equal(result.value.notes, null);
  }
});

test('submissions: amount acepta solo números finitos, en rango y con hasta 2 decimales', () => {
  for (const amount of [0.01, 1, 10.5, 999999999.99, 1234.56]) {
    const result = validateSubmission({ full_name: 'Ana López', category: 'general', amount });
    assert.deepEqual(result.errors, [], String(amount));
    assert.equal(result.value.amount, amount.toFixed(2));
  }

  for (const amount of [0, -1, 0.001, 1.234, 1000000000, 999999999.999, NaN, Infinity, '100', null, undefined, true]) {
    const result = validateSubmission({ full_name: 'Ana López', category: 'general', amount });
    assert.deepEqual(fieldErrors(result), ['amount'], String(amount));
  }
});

test('submissions: nombre, categoría y notas tienen reglas estrictas', () => {
  const base = { full_name: 'Ana López', category: 'general', amount: 25, notes: 'ok' };

  assert.deepEqual(fieldErrors(validateSubmission({ ...base, full_name: 'A' })), ['full_name']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, full_name: 'a'.repeat(121) })), ['full_name']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, full_name: '<script>alert(1)</script>' })), ['full_name']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, full_name: 'Ana 😀' })), ['full_name']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, full_name: 123 })), ['full_name']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, full_name: 'Ana\nLópez' })).length, 0);

  assert.deepEqual(fieldErrors(validateSubmission({ ...base, category: 'otra' })), ['category']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, category: null })), ['category']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, category: 'General' })).length, 0);

  assert.deepEqual(fieldErrors(validateSubmission({ ...base, notes: 123 })), ['notes']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, notes: 'x'.repeat(1001) })), ['notes']);
  assert.deepEqual(fieldErrors(validateSubmission({ ...base, notes: 'x'.repeat(1000) })).length, 0);
  assert.equal(CATEGORIES.length, 5);
});

test('submissions: devuelve todos los errores de campos a la vez', () => {
  const errors = fieldErrors(validateSubmission({ full_name: 5, category: 5, amount: '5', notes: 5 }));
  assert.deepEqual(errors, ['full_name', 'category', 'amount', 'notes']);
  assert.deepEqual(fieldErrors(validateSubmission(null)), ['body']);
  assert.deepEqual(fieldErrors(validateSubmission([])), ['body']);
});

test('paginación: valores por defecto, límites y rechazo de entradas inválidas', () => {
  assert.deepEqual(validatePagination({}), { value: { page: 1, limit: 20 }, errors: [] });
  assert.deepEqual(validatePagination({ page: '3', limit: '100' }), { value: { page: 3, limit: 100 }, errors: [] });

  for (const query of [
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: 'abc' },
    { page: ' 1' },
    { page: '' },
    { page: ['1', '2'] },
    { page: '99999999999999999999' },
    { limit: '0' },
    { limit: '101' },
    { limit: 'x' },
  ]) {
    const result = validatePagination(query);
    assert.ok(result.errors.length > 0, JSON.stringify(query));
    assert.equal(result.value, null);
  }
});

test('logger: registra método, ruta, código HTTP, duración en ms y usuario', () => {
  const lines = [];
  const logger = createRequestLogger((line) => lines.push(line));
  const req = {
    method: 'POST',
    originalUrl: '/api/submissions?origen=test\r\ninyectado',
    user: { id: 7 },
  };
  const res = new EventEmitter();
  res.statusCode = 201;

  let nextCalled = false;
  logger(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
  assert.equal(lines.length, 0);

  res.emit('finish');
  assert.equal(lines.length, 1);
  assert.match(
    lines[0],
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z POST \/api\/submissions\?origen=testinyectado 201 \d+\.\d{2}ms user=7$/,
  );
});

test('logger: no añade usuario cuando la petición no está autenticada', () => {
  const lines = [];
  const logger = createRequestLogger((line) => lines.push(line));
  const res = new EventEmitter();
  res.statusCode = 404;

  logger({ method: 'GET', originalUrl: '/api/no-existe' }, res, () => {});
  res.emit('finish');

  assert.match(lines[0], / GET \/api\/no-existe 404 \d+\.\d{2}ms$/);
  assert.doesNotMatch(lines[0], /user=/);
});

test('db: PG_SSL controla TLS sin perder credenciales ni otros parámetros del URL', () => {
  assert.equal(sslConfig('disable'), false);
  assert.deepEqual(sslConfig('no-verify'), { rejectUnauthorized: false });
  assert.deepEqual(sslConfig('verify'), { rejectUnauthorized: true });
  assert.equal(sslConfig('auto'), undefined);

  const supabaseUrl = 'postgresql://postgres.ref:p@ss%40word@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&application_name=test';
  assert.equal(
    stripSslModeParams(supabaseUrl),
    'postgresql://postgres.ref:p@ss%40word@aws-0-us-east-1.pooler.supabase.com:5432/postgres?application_name=test',
  );
  assert.equal(
    stripSslModeParams('postgresql://u:p@host:5432/db?sslmode=require&uselibpqcompat=true'),
    'postgresql://u:p@host:5432/db',
  );
  assert.equal(stripSslModeParams('postgresql://u:p@host:5432/db'), 'postgresql://u:p@host:5432/db');
});

test('config: exige DATABASE_URL, JWT_SECRET fuerte y rangos válidos', () => {
  const valid = buildTestConfig();
  assert.equal(valid.pgPoolMax, 5);
  assert.equal(valid.jwtExpiresIn, '1h');
  assert.equal(valid.enableTestCleanup, false);

  assert.equal(buildTestConfig({ JWT_EXPIRES_IN: '3600' }).jwtExpiresIn, 3600);
  assert.equal(buildTestConfig({ JWT_EXPIRES_IN: '15m' }).jwtExpiresIn, '15m');
  assert.equal(buildTestConfig({ ENABLE_TEST_CLEANUP: 'true' }).enableTestCleanup, true);
  assert.equal(buildTestConfig({ ENABLE_TEST_CLEANUP: '1' }).enableTestCleanup, true);
  assert.equal(buildTestConfig({ PG_SSL: 'auto' }).pgSsl, 'auto');

  const invalids = [
    { DATABASE_URL: '' },
    { DATABASE_URL: 'mysql://user:pass@localhost/db' },
    { JWT_SECRET: 'corto' },
    { JWT_EXPIRES_IN: 'siempre' },
    { JWT_EXPIRES_IN: '0h' },
    { PORT: '70000' },
    { PG_POOL_MAX: '0' },
    { PG_POOL_MAX: '101' },
    { PG_POOL_MAX: 'abc' },
    { PG_SSL: 'inseguro' },
    { BCRYPT_ROUNDS: '4' },
    { BCRYPT_ROUNDS: '16' },
    { ENABLE_TEST_CLEANUP: 'quizas' },
    { SEED_USERS: '0' },
    { SEED_EMAIL_PREFIX: 'prefijo con espacios' },
  ];
  for (const override of invalids) {
    assert.throws(() => buildTestConfig(override), /Configuración inválida/, JSON.stringify(override));
  }
});
