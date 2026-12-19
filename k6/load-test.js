import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Trend } from 'k6/metrics';

function envNumber(name, fallback) {
  const raw = __ENV[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const VUS = envNumber('VUS', 10);
const RAMP_UP = __ENV.RAMP_UP || '10s';
const DURATION = __ENV.DURATION || '30s';
const RAMP_DOWN = __ENV.RAMP_DOWN || '5s';

const USER_COUNT = envNumber('USER_COUNT', 10);
const EMAIL_PREFIX = __ENV.EMAIL_PREFIX || 'loadtest';
const EMAIL_DOMAIN = __ENV.EMAIL_DOMAIN || 'example.com';
const PASSWORD = __ENV.PASSWORD || 'LoadTest123!';

const LOGIN_EACH_ITERATION = (__ENV.LOGIN_EACH_ITERATION || 'true') !== 'false';
const LIST_SUBMISSIONS = (__ENV.LIST_SUBMISSIONS || 'false') === 'true';
const CLEANUP = (__ENV.CLEANUP || 'false') === 'true';
const THINK_TIME = envNumber('THINK_TIME', 0);

const CATEGORIES = ['general', 'finance', 'support', 'sales', 'other'];

const loginDuration = new Trend('login_duration', true);
const submissionDuration = new Trend('submission_duration', true);
const listDuration = new Trend('list_duration', true);

const thresholds = {
  http_req_failed: ['rate<0.01'],
  checks: ['rate>0.99'],
  submission_duration: ['p(95)<1000'],
};

if (LOGIN_EACH_ITERATION) {
  thresholds.login_duration = ['p(95)<2000'];
}

export const options = {
  scenarios: {
    login_and_submit: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: RAMP_UP, target: VUS },
        { duration: DURATION, target: VUS },
        { duration: RAMP_DOWN, target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds,
};

const tokenCache = {};

function emailForVu(vu) {
  const index = ((Math.max(1, vu) - 1) % USER_COUNT) + 1;
  return `${EMAIL_PREFIX}${index}@${EMAIL_DOMAIN}`;
}

function nameForVu(vu) {
  let value = Math.max(1, vu);
  let letters = '';
  while (value > 0) {
    value -= 1;
    letters = String.fromCharCode(97 + (value % 26)) + letters;
    value = Math.floor(value / 26);
  }
  return `Carga Usuario ${letters.toUpperCase()}`;
}

function jsonHeaders(token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function login(email, tagName) {
  const response = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email, password: PASSWORD }),
    {
      headers: jsonHeaders(),
      tags: { name: tagName || 'POST /api/auth/login' },
    },
  );

  let data = null;
  try {
    data = response.json();
  } catch (error) {
    data = null;
  }

  const hasToken = Boolean(data && typeof data.token === 'string');
  loginDuration.add(response.timings.duration);

  check(response, {
    'login responde 200': (res) => res.status === 200,
    'login devuelve token': () => hasToken,
  });

  return hasToken ? data.token : null;
}

export function setup() {
  const response = http.get(`${BASE_URL}/api/health`, {
    tags: { name: 'GET /api/health' },
  });

  const healthy = check(response, {
    'health responde 200': (res) => res.status === 200,
  });

  if (!healthy) {
    fail(`La API no está saludable en ${BASE_URL}/api/health (HTTP ${response.status}).`);
  }

  console.log(`k6: ${VUS} VUs durante ${DURATION}; usuarios seed: ${EMAIL_PREFIX}1..${USER_COUNT}@${EMAIL_DOMAIN}`);
}

export default function () {
  const email = emailForVu(__VU);
  let token = LOGIN_EACH_ITERATION ? null : tokenCache[__VU];

  if (!token) {
    token = login(email);
    if (token) tokenCache[__VU] = token;
  }

  if (!token) {
    sleep(THINK_TIME);
    return;
  }

  const payload = {
    full_name: nameForVu(__VU),
    category: CATEGORIES[(__VU + __ITER) % CATEGORIES.length],
    amount: Math.round((10 + Math.random() * 4990) * 100) / 100,
    notes: `k6-load-test vu=${__VU} iter=${__ITER}`,
  };

  const submission = http.post(
    `${BASE_URL}/api/submissions`,
    JSON.stringify(payload),
    {
      headers: jsonHeaders(token),
      tags: { name: 'POST /api/submissions' },
    },
  );

  let submissionData = null;
  try {
    submissionData = submission.json();
  } catch (error) {
    submissionData = null;
  }

  submissionDuration.add(submission.timings.duration);

  check(submission, {
    'envío responde 201': (res) => res.status === 201,
    'envío devuelve id': () => Boolean(submissionData && typeof submissionData.id === 'string'),
  });

  if (submission.status === 401) {
    delete tokenCache[__VU];
  }

  if (LIST_SUBMISSIONS) {
    const list = http.get(`${BASE_URL}/api/submissions?page=1&limit=20`, {
      headers: { Authorization: `Bearer ${token}` },
      tags: { name: 'GET /api/submissions' },
    });
    listDuration.add(list.timings.duration);
    check(list, {
      'listado responde 200': (res) => res.status === 200,
    });
  }

  sleep(THINK_TIME);
}

export function teardown() {
  if (!CLEANUP) return;

  for (let index = 1; index <= USER_COUNT; index += 1) {
    const email = `${EMAIL_PREFIX}${index}@${EMAIL_DOMAIN}`;
    const token = login(email, 'POST /api/auth/login (cleanup)');
    if (!token) {
      console.warn(`Cleanup: no se pudo iniciar sesión con ${email}.`);
      continue;
    }

    const response = http.del(
      `${BASE_URL}/api/submissions/test-cleanup`,
      null,
      {
        headers: { Authorization: `Bearer ${token}` },
        tags: { name: 'DELETE /api/submissions/test-cleanup' },
      },
    );

    console.log(`Cleanup ${email}: HTTP ${response.status}`);
  }
}
