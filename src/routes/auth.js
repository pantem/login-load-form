const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { Router } = require('express');
const { HttpError } = require('../utils/http-error');
const { validateLogin, validateRegistration } = require('../utils/validation');

const SELECT_USER_BY_EMAIL_SQL = `
  SELECT id, email, password_hash, role, created_at
  FROM lltf_users
  WHERE email = $1
`;

const INSERT_USER_SQL = `
  INSERT INTO lltf_users (email, password_hash, role)
  VALUES ($1, $2, 'user')
  RETURNING id, email, role, created_at
`;

function toIsoString(value) {
  if (value instanceof Date) return value.toISOString();
  return value;
}

function mapUser(row) {
  return {
    id: Number(row.id),
    email: row.email,
    role: row.role,
    created_at: toIsoString(row.created_at),
  };
}

function issueToken(user, config) {
  return jwt.sign({ role: user.role, email: user.email }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn,
    issuer: config.jwtIssuer,
    audience: config.jwtAudience,
    subject: String(user.id),
  });
}

function invalidCredentials() {
  return new HttpError(401, 'Credenciales inválidas.', 'INVALID_CREDENTIALS');
}

function createAuthRouter({ pool, config }) {
  const router = Router();
  const dummyHashPromise = bcrypt
    .hash(crypto.randomBytes(24).toString('hex'), config.bcryptRounds)
    .catch(() => null);

  router.post('/register', async (req, res) => {
    const { value, errors } = validateRegistration(req.body);
    if (!value) {
      throw new HttpError(400, 'Datos inválidos.', 'VALIDATION_ERROR', errors);
    }

    const existing = await pool.query('SELECT id FROM lltf_users WHERE email = $1', [value.email]);
    if (existing.rowCount > 0) {
      throw new HttpError(409, 'El email ya está registrado.', 'EMAIL_TAKEN');
    }

    const passwordHash = await bcrypt.hash(value.password, config.bcryptRounds);

    let result;
    try {
      result = await pool.query(INSERT_USER_SQL, [value.email, passwordHash]);
    } catch (error) {
      if (error && error.code === '23505') {
        throw new HttpError(409, 'El email ya está registrado.', 'EMAIL_TAKEN');
      }
      throw error;
    }

    const user = mapUser(result.rows[0]);
    res.status(201).json({ token: issueToken(user, config), user });
  });

  router.post('/login', async (req, res) => {
    const { value, errors } = validateLogin(req.body);
    if (!value) {
      throw new HttpError(400, 'Datos inválidos.', 'VALIDATION_ERROR', errors);
    }

    const result = await pool.query(SELECT_USER_BY_EMAIL_SQL, [value.email]);
    const row = result.rows[0];

    if (!row) {
      const dummyHash = await dummyHashPromise;
      if (dummyHash) await bcrypt.compare(value.password, dummyHash).catch(() => false);
      throw invalidCredentials();
    }

    let matches = false;
    try {
      matches = await bcrypt.compare(value.password, row.password_hash);
    } catch {
      matches = false;
    }

    if (!matches) throw invalidCredentials();

    const user = mapUser(row);
    res.json({ token: issueToken(user, config), user });
  });

  return router;
}

module.exports = { createAuthRouter, issueToken, mapUser, toIsoString };
