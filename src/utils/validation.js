const { charLength, escapeHtml, normalizeText } = require('./sanitize');

const CATEGORIES = Object.freeze(['general', 'finance', 'support', 'sales', 'other']);

const LIMITS = Object.freeze({
  EMAIL_MAX: 254,
  EMAIL_LOCAL_MAX: 64,
  PASSWORD_MIN: 8,
  PASSWORD_MAX_BYTES: 72,
  FULL_NAME_MIN: 2,
  FULL_NAME_MAX: 120,
  NOTES_MAX: 1000,
  AMOUNT_MIN: 0.01,
  AMOUNT_MAX: 999999999.99,
  PAGE_DEFAULT: 1,
  PAGE_MAX: 1000000,
  LIMIT_DEFAULT: 20,
  LIMIT_MAX: 100,
});

const EMAIL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const TLD_RE = /^[a-z]{2,63}$/i;
const FULL_NAME_RE = /^\p{L}+(?:[ .'-]\p{L}+)*\.?$/u;
const AMOUNT_RE = /^\d{1,9}(?:\.\d{1,2})?$/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidEmail(email) {
  if (email.length === 0 || email.length > LIMITS.EMAIL_MAX) return false;
  if (!EMAIL_RE.test(email)) return false;

  const atIndex = email.lastIndexOf('@');
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);

  if (local.length > LIMITS.EMAIL_LOCAL_MAX) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;

  const labels = domain.split('.');
  const tld = labels[labels.length - 1];
  return TLD_RE.test(tld);
}

function validateEmail(raw, errors) {
  if (typeof raw !== 'string') {
    errors.push({ field: 'email', message: 'email es obligatorio y debe ser texto.' });
    return null;
  }

  const email = raw.trim().toLowerCase();
  if (!isValidEmail(email)) {
    errors.push({ field: 'email', message: 'email no tiene un formato válido (máximo 254 caracteres).' });
    return null;
  }
  return email;
}

function validateRegistrationPassword(raw, errors) {
  if (typeof raw !== 'string' || raw.length === 0) {
    errors.push({ field: 'password', message: 'password es obligatorio y debe ser texto.' });
    return null;
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    errors.push({ field: 'password', message: 'password no puede contener caracteres de control.' });
    return null;
  }
  if (raw.length < LIMITS.PASSWORD_MIN) {
    errors.push({ field: 'password', message: `password debe tener al menos ${LIMITS.PASSWORD_MIN} caracteres.` });
    return null;
  }
  if (Buffer.byteLength(raw, 'utf8') > LIMITS.PASSWORD_MAX_BYTES) {
    errors.push({ field: 'password', message: `password no puede superar ${LIMITS.PASSWORD_MAX_BYTES} bytes.` });
    return null;
  }
  if (!/[a-z]/i.test(raw) || !/\d/.test(raw)) {
    errors.push({ field: 'password', message: 'password debe incluir al menos una letra y un número.' });
    return null;
  }
  return raw;
}

function validateRegistration(body) {
  const errors = [];
  if (!isPlainObject(body)) {
    return { value: null, errors: [{ field: 'body', message: 'El cuerpo debe ser un objeto JSON.' }] };
  }

  const email = validateEmail(body.email, errors);
  const password = validateRegistrationPassword(body.password, errors);

  return {
    value: errors.length === 0 ? { email, password } : null,
    errors,
  };
}

function validateLogin(body) {
  const errors = [];
  if (!isPlainObject(body)) {
    return { value: null, errors: [{ field: 'body', message: 'El cuerpo debe ser un objeto JSON.' }] };
  }

  const email = validateEmail(body.email, errors);

  let password = null;
  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push({ field: 'password', message: 'password es obligatorio y debe ser texto.' });
  } else if (Buffer.byteLength(body.password, 'utf8') > LIMITS.PASSWORD_MAX_BYTES) {
    errors.push({ field: 'password', message: 'password no puede superar 72 bytes.' });
  } else {
    password = body.password;
  }

  return {
    value: errors.length === 0 ? { email, password } : null,
    errors,
  };
}

function validateSubmission(body) {
  const errors = [];
  if (!isPlainObject(body)) {
    return { value: null, errors: [{ field: 'body', message: 'El cuerpo debe ser un objeto JSON.' }] };
  }

  let fullName = null;
  if (typeof body.full_name !== 'string') {
    errors.push({ field: 'full_name', message: 'full_name es obligatorio y debe ser texto.' });
  } else {
    const plain = normalizeText(body.full_name);
    const length = charLength(plain);
    if (length < LIMITS.FULL_NAME_MIN || length > LIMITS.FULL_NAME_MAX) {
      errors.push({
        field: 'full_name',
        message: `full_name debe tener entre ${LIMITS.FULL_NAME_MIN} y ${LIMITS.FULL_NAME_MAX} caracteres.`,
      });
    } else if (!FULL_NAME_RE.test(plain)) {
      errors.push({
        field: 'full_name',
        message: 'full_name solo puede contener letras, espacios, punto, apóstrofo y guion.',
      });
    } else {
      fullName = escapeHtml(plain);
    }
  }

  let category = null;
  if (typeof body.category !== 'string') {
    errors.push({ field: 'category', message: 'category es obligatorio y debe ser texto.' });
  } else {
    const normalized = body.category.trim().toLowerCase();
    if (!CATEGORIES.includes(normalized)) {
      errors.push({
        field: 'category',
        message: `category debe ser una de: ${CATEGORIES.join(', ')}.`,
      });
    } else {
      category = normalized;
    }
  }

  let amount = null;
  if (typeof body.amount !== 'number' || !Number.isFinite(body.amount)) {
    errors.push({ field: 'amount', message: 'amount es obligatorio y debe ser un número.' });
  } else if (body.amount < LIMITS.AMOUNT_MIN || body.amount > LIMITS.AMOUNT_MAX) {
    errors.push({
      field: 'amount',
      message: `amount debe estar entre ${LIMITS.AMOUNT_MIN} y ${LIMITS.AMOUNT_MAX}.`,
    });
  } else if (!AMOUNT_RE.test(String(body.amount))) {
    errors.push({ field: 'amount', message: 'amount debe tener como máximo 2 decimales.' });
  } else {
    amount = body.amount.toFixed(2);
  }

  let notes = null;
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== 'string') {
      errors.push({ field: 'notes', message: 'notes debe ser texto.' });
    } else {
      const plain = normalizeText(body.notes, { allowNewlines: true });
      if (charLength(plain) > LIMITS.NOTES_MAX) {
        errors.push({ field: 'notes', message: `notes no puede superar ${LIMITS.NOTES_MAX} caracteres.` });
      } else {
        notes = plain.length > 0 ? escapeHtml(plain) : null;
      }
    }
  }

  return {
    value: errors.length === 0 ? { full_name: fullName, category, amount, notes } : null,
    errors,
  };
}

function parsePositiveInteger(raw, fallback, { min, max }) {
  if (raw === undefined) return { value: fallback, error: false };
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return { value: null, error: true };

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return { value: null, error: true };
  }
  return { value, error: false };
}

function validatePagination(query) {
  const source = isPlainObject(query) ? query : {};
  const errors = [];

  const page = parsePositiveInteger(source.page, LIMITS.PAGE_DEFAULT, { min: 1, max: LIMITS.PAGE_MAX });
  if (page.error) {
    errors.push({ field: 'page', message: `page debe ser un entero entre 1 y ${LIMITS.PAGE_MAX}.` });
  }

  const limit = parsePositiveInteger(source.limit, LIMITS.LIMIT_DEFAULT, { min: 1, max: LIMITS.LIMIT_MAX });
  if (limit.error) {
    errors.push({ field: 'limit', message: `limit debe ser un entero entre 1 y ${LIMITS.LIMIT_MAX}.` });
  }

  return {
    value: errors.length === 0 ? { page: page.value, limit: limit.value } : null,
    errors,
  };
}

module.exports = {
  CATEGORIES,
  LIMITS,
  isValidEmail,
  validateLogin,
  validatePagination,
  validateRegistration,
  validateSubmission,
};
