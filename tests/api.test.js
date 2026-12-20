const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { seedUsers } = require('../src/seed');
const { apiRequest, startTestServer } = require('./helpers');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let ctx;
let sequence = 0;

function nextEmail(prefix = 'user') {
  sequence += 1;
  return `${prefix}.${sequence}.${Date.now()}@example.com`;
}

async function registerUser(baseUrl, prefix = 'user', password = 'Passw0rd!') {
  const email = nextEmail(prefix);
  const response = await apiRequest(baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(response.status, 201, response.text);
  return { email, password, token: response.body.token, user: response.body.user };
}

async function createSubmission(baseUrl, token, overrides = {}) {
  return apiRequest(baseUrl, '/api/submissions', {
    method: 'POST',
    token,
    body: {
      full_name: 'Ana María López',
      category: 'general',
      amount: 125.5,
      notes: 'Registro de prueba',
      ...overrides,
    },
  });
}

test.before(async () => {
  ctx = await startTestServer();
});

test.after(async () => {
  await ctx.close();
});

test('health: responde 200, consulta la base y aplica cabeceras de helmet', async () => {
  const response = await apiRequest(ctx.baseUrl, '/api/health');

  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ok');
  assert.equal(response.body.database, 'up');
  assert.equal(response.body.schema_prefix, 'lltf_');
  assert.equal(typeof response.body.uptime_seconds, 'number');

  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('etag'), null);
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.ok(response.headers.get('cross-origin-opener-policy'));
  assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
  assert.doesNotMatch(response.headers.get('content-security-policy'), /upgrade-insecure-requests/);
});

test('schema: crea solo las tablas e índices con prefijo lltf_', async () => {
  const tables = await ctx.db.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('users', 'submissions', 'lltf_users', 'lltf_submissions') ORDER BY tablename",
  );
  assert.deepEqual(tables.rows.map((row) => row.tablename), ['lltf_submissions', 'lltf_users']);

  const indexes = await ctx.db.query(
    "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('lltf_users', 'lltf_submissions') ORDER BY indexname",
  );
  assert.ok(indexes.rows.length >= 5);
  assert.ok(indexes.rows.every((row) => row.indexname.startsWith('lltf_')));
});

test('frontend: sirve index.html, CSS y JS sin estilos ni scripts inline', async () => {
  const page = await fetch(`${ctx.baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();

  assert.match(html, /id="auth-form"/);
  assert.match(html, /id="submission-form"/);
  assert.match(html, /src="\/app\.js"/);
  assert.match(html, /href="\/styles\.css"/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);

  const css = await fetch(`${ctx.baseUrl}/styles.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);

  const js = await fetch(`${ctx.baseUrl}/app.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
});

test('registro: valida datos, normaliza email, hashea con bcrypt y rechaza duplicados', async () => {
  const invalid = await apiRequest(ctx.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { email: 'no-es-email', password: 'corta' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, 'VALIDATION_ERROR');
  assert.deepEqual(invalid.body.details.map((item) => item.field).sort(), ['email', 'password']);

  const mixedEmail = `MiXeD.${Date.now()}@Example.COM`;
  const password = 'Passw0rd!';
  const created = await apiRequest(ctx.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { email: mixedEmail, password },
  });

  assert.equal(created.status, 201, created.text);
  assert.equal(typeof created.body.token, 'string');
  assert.equal(created.body.token.split('.').length, 3);
  assert.equal(created.body.user.email, mixedEmail.toLowerCase());
  assert.equal(created.body.user.role, 'user');
  assert.ok(Number.isInteger(created.body.user.id));
  assert.ok(!Number.isNaN(Date.parse(created.body.user.created_at)));
  assert.equal('password_hash' in created.body.user, false);
  assert.equal(created.text.includes(password), false);

  const stored = await ctx.db.query('SELECT email, password_hash, role FROM lltf_users WHERE email = $1', [mixedEmail.toLowerCase()]);
  assert.equal(stored.rows.length, 1);
  assert.equal(stored.rows[0].role, 'user');
  assert.notEqual(stored.rows[0].password_hash, password);
  assert.match(stored.rows[0].password_hash, /^\$2[aby]\$10\$/);
  assert.equal(await bcrypt.compare(password, stored.rows[0].password_hash), true);

  const duplicate = await apiRequest(ctx.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { email: mixedEmail.toUpperCase(), password: 'OtraPassword1' },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, 'EMAIL_TAKEN');
});

test('login: devuelve JWT usable y responde 401 genérico ante credenciales incorrectas', async () => {
  const user = await registerUser(ctx.baseUrl, 'login');

  const ok = await apiRequest(ctx.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: user.email.toUpperCase(), password: user.password },
  });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(typeof ok.body.token, 'string');
  assert.equal(ok.body.user.email, user.email);
  assert.equal('password_hash' in ok.body.user, false);

  const payload = jwt.verify(ok.body.token, ctx.config.jwtSecret, {
    algorithms: ['HS256'],
    issuer: ctx.config.jwtIssuer,
    audience: ctx.config.jwtAudience,
  });
  assert.equal(payload.sub, String(user.user.id));
  assert.equal(payload.email, user.email);
  assert.equal(payload.role, 'user');

  const wrongPassword = await apiRequest(ctx.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: user.email, password: 'WrongPassword1' },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.code, 'INVALID_CREDENTIALS');

  const unknownUser = await apiRequest(ctx.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: nextEmail('fantasma'), password: 'WrongPassword1' },
  });
  assert.equal(unknownUser.status, 401);
  assert.equal(unknownUser.body.code, 'INVALID_CREDENTIALS');
  assert.equal(unknownUser.body.error, wrongPassword.body.error);

  const malformed = await apiRequest(ctx.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'mal', password: 'x' },
  });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.code, 'VALIDATION_ERROR');
});

test('verifyToken: rechaza token ausente, mal formado, inválido y expirado', async () => {
  const user = await registerUser(ctx.baseUrl, 'tokens');

  const noToken = await apiRequest(ctx.baseUrl, '/api/submissions');
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.code, 'NO_TOKEN');
  assert.match(noToken.headers.get('www-authenticate'), /^Bearer/);

  for (const header of ['Basic abc', 'Bearer', 'Bearer dos partes', 'Token abc.def.ghi']) {
    const response = await apiRequest(ctx.baseUrl, '/api/submissions', { headers: { Authorization: header } });
    assert.equal(response.status, 401, header);
    assert.equal(response.body.code, 'TOKEN_INVALID', header);
  }

  const garbage = await apiRequest(ctx.baseUrl, '/api/submissions', { token: 'no.es.un.jwt' });
  assert.equal(garbage.status, 401);
  assert.equal(garbage.body.code, 'TOKEN_INVALID');

  const now = Math.floor(Date.now() / 1000);
  const expiredToken = jwt.sign(
    { role: 'user', email: user.email, iat: now - 120, exp: now - 60 },
    ctx.config.jwtSecret,
    {
      algorithm: 'HS256',
      issuer: ctx.config.jwtIssuer,
      audience: ctx.config.jwtAudience,
      subject: String(user.user.id),
    },
  );
  const expired = await apiRequest(ctx.baseUrl, '/api/submissions', { token: expiredToken });
  assert.equal(expired.status, 401);
  assert.equal(expired.body.code, 'TOKEN_EXPIRED');

  const wrongSecretToken = jwt.sign({ role: 'user', email: user.email }, 'otro-secreto-que-no-es-el-nuestro-0123456789', {
    algorithm: 'HS256',
    issuer: ctx.config.jwtIssuer,
    audience: ctx.config.jwtAudience,
    subject: String(user.user.id),
    expiresIn: '1h',
  });
  const wrongSecret = await apiRequest(ctx.baseUrl, '/api/submissions', { token: wrongSecretToken });
  assert.equal(wrongSecret.status, 401);
  assert.equal(wrongSecret.body.code, 'TOKEN_INVALID');

  const valid = await apiRequest(ctx.baseUrl, '/api/submissions', { token: user.token });
  assert.equal(valid.status, 200);
});

test('POST /api/submissions: exige todos los campos con tipos, longitudes y rangos estrictos', async () => {
  const user = await registerUser(ctx.baseUrl, 'invalid-submission');

  const missing = await apiRequest(ctx.baseUrl, '/api/submissions', { method: 'POST', token: user.token, body: {} });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, 'VALIDATION_ERROR');
  assert.deepEqual(
    missing.body.details.map((item) => item.field).sort(),
    ['amount', 'category', 'full_name'],
  );

  const allInvalid = await createSubmission(ctx.baseUrl, user.token, {
    full_name: '<script>alert(1)</script>',
    category: 'hackeo',
    amount: '100',
    notes: 42,
  });
  assert.equal(allInvalid.status, 400);
  assert.deepEqual(
    allInvalid.body.details.map((item) => item.field),
    ['full_name', 'category', 'amount', 'notes'],
  );

  const cases = [
    [{ amount: 0 }, 'amount'],
    [{ amount: -5 }, 'amount'],
    [{ amount: 1.234 }, 'amount'],
    [{ amount: 1000000000 }, 'amount'],
    [{ amount: 999999999.999 }, 'amount'],
    [{ full_name: 'A' }, 'full_name'],
    [{ full_name: 'x'.repeat(121) }, 'full_name'],
    [{ full_name: 'Ana 😀' }, 'full_name'],
    [{ category: 'otra' }, 'category'],
    [{ notes: 'x'.repeat(1001) }, 'notes'],
    [{ notes: ['no', 'texto'] }, 'notes'],
  ];

  for (const [override, field] of cases) {
    const response = await createSubmission(ctx.baseUrl, user.token, override);
    assert.equal(response.status, 400, JSON.stringify(override));
    assert.deepEqual(response.body.details.map((item) => item.field), [field], JSON.stringify(override));
  }

  const listed = await apiRequest(ctx.baseUrl, '/api/submissions', { token: user.token });
  assert.equal(listed.body.pagination.total, 0);
});

test('POST /api/submissions: inserta, sanea XSS y responde 201 con id y timestamp', async () => {
  const user = await registerUser(ctx.baseUrl, 'valid-submission');
  const rawNotes = '  <script>alert("xss")</script> & <b>negrita</b>\n\n\n\nSegunda línea\u0000\u0007  ';

  const response = await createSubmission(ctx.baseUrl, user.token, {
    full_name: '  Ana   María O\'Connor-López. ',
    category: 'FINANCE',
    amount: 1234.5,
    notes: rawNotes,
  });

  assert.equal(response.status, 201, response.text);
  assert.match(response.body.id, UUID_RE);
  assert.equal(response.body.status, 'pending');
  assert.ok(!Number.isNaN(Date.parse(response.body.created_at)));
  assert.deepEqual(Object.keys(response.body).sort(), ['created_at', 'id', 'status']);

  const stored = await ctx.db.query(
    'SELECT id, user_id, full_name, category, amount, notes, status, created_at FROM lltf_submissions WHERE id = $1',
    [response.body.id],
  );
  assert.equal(stored.rows.length, 1);
  const row = stored.rows[0];
  assert.equal(Number(row.user_id), user.user.id);
  assert.equal(row.full_name, 'Ana María O\'Connor-López.');
  assert.equal(row.category, 'finance');
  assert.equal(String(row.amount), '1234.50');
  assert.equal(row.status, 'pending');
  assert.equal(
    row.notes,
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &lt;b&gt;negrita&lt;/b&gt;\n\nSegunda línea',
  );

  const listed = await apiRequest(ctx.baseUrl, '/api/submissions', { token: user.token });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.pagination.total, 1);
  assert.deepEqual(listed.body.data[0], {
    id: response.body.id,
    full_name: 'Ana María O\'Connor-López.',
    category: 'finance',
    amount: '1234.50',
    notes: '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &lt;b&gt;negrita&lt;/b&gt;\n\nSegunda línea',
    status: 'pending',
    created_at: response.body.created_at,
  });
});

test('POST /api/submissions: acepta notas vacías como null y límites exactos', async () => {
  const user = await registerUser(ctx.baseUrl, 'limits');

  const emptyNotes = await createSubmission(ctx.baseUrl, user.token, { notes: '   ' });
  assert.equal(emptyNotes.status, 201, emptyNotes.text);

  const boundaries = await createSubmission(ctx.baseUrl, user.token, {
    full_name: 'A'.repeat(120),
    category: 'other',
    amount: 999999999.99,
    notes: 'n'.repeat(1000),
  });
  assert.equal(boundaries.status, 201, boundaries.text);

  const minimum = await createSubmission(ctx.baseUrl, user.token, {
    full_name: 'Li Wu',
    category: 'support',
    amount: 0.01,
    notes: null,
  });
  assert.equal(minimum.status, 201, minimum.text);

  const listed = await apiRequest(ctx.baseUrl, '/api/submissions', { token: user.token });
  assert.equal(listed.body.pagination.total, 3);
  const byId = new Map(listed.body.data.map((item) => [item.id, item]));
  assert.equal(byId.get(emptyNotes.body.id).notes, null);
  assert.equal(byId.get(boundaries.body.id).amount, '999999999.99');
  assert.equal(byId.get(minimum.body.id).amount, '0.01');
});

test('GET /api/submissions: pagina, ordena y aísla los registros por usuario', async () => {
  const user = await registerUser(ctx.baseUrl, 'pagination');
  const other = await registerUser(ctx.baseUrl, 'pagination-other');
  const amounts = [10, 20, 30];

  for (const amount of amounts) {
    const created = await createSubmission(ctx.baseUrl, user.token, { amount, notes: `monto ${amount}` });
    assert.equal(created.status, 201, created.text);
  }
  const otherCreated = await createSubmission(ctx.baseUrl, other.token, { amount: 999.99, notes: 'ajeno' });
  assert.equal(otherCreated.status, 201, otherCreated.text);

  const defaults = await apiRequest(ctx.baseUrl, '/api/submissions', { token: user.token });
  assert.equal(defaults.status, 200);
  assert.equal(defaults.headers.get('cache-control'), 'no-store');
  assert.equal(defaults.headers.get('etag'), null);
  assert.equal(defaults.body.pagination.page, 1);
  assert.equal(defaults.body.pagination.limit, 20);
  assert.equal(defaults.body.data.length, 3);
  assert.deepEqual(defaults.body.pagination, {
    page: 1,
    limit: 20,
    total: 3,
    total_pages: 1,
    has_next: false,
    has_prev: false,
  });
  assert.deepEqual(new Set(defaults.body.data.map((item) => item.amount)), new Set(['10.00', '20.00', '30.00']));
  assert.equal(defaults.body.data.some((item) => item.amount === '999.99'), false);
  const timestamps = defaults.body.data.map((item) => Date.parse(item.created_at));
  assert.deepEqual(timestamps, [...timestamps].sort((a, b) => b - a));

  const page1 = await apiRequest(ctx.baseUrl, '/api/submissions?page=1&limit=2', { token: user.token });
  assert.equal(page1.status, 200);
  assert.equal(page1.body.data.length, 2);
  assert.deepEqual(page1.body.pagination, {
    page: 1,
    limit: 2,
    total: 3,
    total_pages: 2,
    has_next: true,
    has_prev: false,
  });

  const page2 = await apiRequest(ctx.baseUrl, '/api/submissions?page=2&limit=2', { token: user.token });
  assert.equal(page2.body.data.length, 1);
  assert.equal(page2.body.pagination.has_next, false);
  assert.equal(page2.body.pagination.has_prev, true);
  assert.equal(page2.body.data.some((item) => page1.body.data.some((first) => first.id === item.id)), false);

  const seen = [...page1.body.data, ...page2.body.data].map((item) => item.id);
  assert.equal(new Set(seen).size, 3);
  assert.deepEqual(
    new Set([...page1.body.data, ...page2.body.data].map((item) => item.amount)),
    new Set(['10.00', '20.00', '30.00']),
  );

  const beyond = await apiRequest(ctx.baseUrl, '/api/submissions?page=99&limit=2', { token: user.token });
  assert.equal(beyond.status, 200);
  assert.deepEqual(beyond.body.data, []);
  assert.deepEqual(beyond.body.pagination, {
    page: 99,
    limit: 2,
    total: 3,
    total_pages: 2,
    has_next: false,
    has_prev: true,
  });

  for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=abc', 'page=1000001', 'limit=0', 'limit=101', 'limit=abc', 'page=1&page=2']) {
    const response = await apiRequest(ctx.baseUrl, `/api/submissions?${query}`, { token: user.token });
    assert.equal(response.status, 400, query);
    assert.equal(response.body.code, 'VALIDATION_ERROR', query);
  }

  const otherList = await apiRequest(ctx.baseUrl, '/api/submissions?limit=100', { token: other.token });
  assert.equal(otherList.body.pagination.total, 1);
  assert.deepEqual(new Set(otherList.body.data.map((item) => item.amount)), new Set(['999.99']));
});

test('DELETE /api/submissions/test-cleanup: deshabilitado por defecto y protegido por JWT', async () => {
  const user = await registerUser(ctx.baseUrl, 'cleanup-off');
  const created = await createSubmission(ctx.baseUrl, user.token);
  assert.equal(created.status, 201);

  const noToken = await apiRequest(ctx.baseUrl, '/api/submissions/test-cleanup', { method: 'DELETE' });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.body.code, 'NO_TOKEN');

  const disabled = await apiRequest(ctx.baseUrl, '/api/submissions/test-cleanup', { method: 'DELETE', token: user.token });
  assert.equal(disabled.status, 403);
  assert.equal(disabled.body.code, 'CLEANUP_DISABLED');

  const listed = await apiRequest(ctx.baseUrl, '/api/submissions', { token: user.token });
  assert.equal(listed.body.pagination.total, 1);
});

test('DELETE /api/submissions/test-cleanup: con ENABLE_TEST_CLEANUP=true borra solo los envíos del usuario', async () => {
  const enabled = await startTestServer({ ENABLE_TEST_CLEANUP: 'true' });

  try {
    const userA = await registerUser(enabled.baseUrl, 'cleanup-a');
    const userB = await registerUser(enabled.baseUrl, 'cleanup-b');

    for (let index = 0; index < 3; index += 1) {
      const created = await createSubmission(enabled.baseUrl, userA.token);
      assert.equal(created.status, 201, created.text);
    }
    const keep = await createSubmission(enabled.baseUrl, userB.token);
    assert.equal(keep.status, 201, keep.text);

    const noToken = await apiRequest(enabled.baseUrl, '/api/submissions/test-cleanup', { method: 'DELETE' });
    assert.equal(noToken.status, 401);

    const cleanup = await apiRequest(enabled.baseUrl, '/api/submissions/test-cleanup', { method: 'DELETE', token: userA.token });
    assert.equal(cleanup.status, 200);
    assert.deepEqual(cleanup.body, { deleted: 3 });

    const listA = await apiRequest(enabled.baseUrl, '/api/submissions', { token: userA.token });
    assert.equal(listA.body.pagination.total, 0);
    assert.deepEqual(listA.body.data, []);

    const again = await apiRequest(enabled.baseUrl, '/api/submissions/test-cleanup', { method: 'DELETE', token: userA.token });
    assert.equal(again.status, 200);
    assert.deepEqual(again.body, { deleted: 0 });

    const listB = await apiRequest(enabled.baseUrl, '/api/submissions', { token: userB.token });
    assert.equal(listB.body.pagination.total, 1);
    assert.equal(listB.body.data[0].id, keep.body.id);
  } finally {
    await enabled.close();
  }
});

test('errores HTTP: JSON mal formado, cuerpo demasiado grande y ruta inexistente', async () => {
  const malformed = await apiRequest(ctx.baseUrl, '/api/auth/login', {
    method: 'POST',
    rawBody: '{"email": "a@example.com", ',
  });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.code, 'INVALID_JSON');

  const tooLarge = await apiRequest(ctx.baseUrl, '/api/auth/register', {
    method: 'POST',
    rawBody: JSON.stringify({ email: nextEmail('big'), password: 'Passw0rd!', pad: 'x'.repeat(20000) }),
  });
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.body.code, 'PAYLOAD_TOO_LARGE');

  const missing = await apiRequest(ctx.baseUrl, '/api/no-existe');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'NOT_FOUND');
});

test('seed: crea usuarios reutilizables, es idempotente y sus credenciales sirven para login', async () => {
  const logs = [];
  const first = await seedUsers(ctx.pool, ctx.config, { log: (line) => logs.push(line) });
  const second = await seedUsers(ctx.pool, ctx.config, { log: () => {} });

  assert.equal(first.length, 5);
  assert.deepEqual(first.map((item) => item.email), [
    'loadtest1@example.com',
    'loadtest2@example.com',
    'loadtest3@example.com',
    'loadtest4@example.com',
    'loadtest5@example.com',
  ]);
  assert.deepEqual(second.map((item) => item.id), first.map((item) => item.id));
  assert.equal(logs.length, 4);

  const stored = await ctx.db.query('SELECT email, role FROM lltf_users WHERE email LIKE $1 ORDER BY id', ['loadtest%@example.com']);
  assert.equal(stored.rows.length, 5);
  assert.ok(stored.rows.every((row) => row.role === 'user'));
  assert.ok(stored.rows.some((row) => row.email === 'loadtest1@example.com'));
  assert.ok(stored.rows.some((row) => row.email === 'loadtest5@example.com'));

  const login = await apiRequest(ctx.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'loadtest1@example.com', password: 'LoadTest123!' },
  });
  assert.equal(login.status, 200, login.text);
  assert.equal(login.body.user.email, 'loadtest1@example.com');
});
