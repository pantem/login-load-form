const crypto = require('node:crypto');
const { Router } = require('express');
const { verifyToken } = require('../middleware/auth');
const { HttpError } = require('../utils/http-error');
const { toIsoString } = require('./auth');
const { validatePagination, validateSubmission } = require('../utils/validation');

const INSERT_SUBMISSION_SQL = `
  INSERT INTO lltf_submissions (id, user_id, full_name, category, amount, notes, status)
  VALUES ($1, $2, $3, $4, $5, $6, 'pending')
  RETURNING id, status, created_at
`;

const LIST_SUBMISSIONS_SQL = `
  SELECT id, full_name, category, amount, notes, status, created_at,
         COUNT(*) OVER() AS total
  FROM lltf_submissions
  WHERE user_id = $1
  ORDER BY created_at DESC, id DESC
  LIMIT $2 OFFSET $3
`;

const COUNT_SUBMISSIONS_SQL = `
  SELECT COUNT(*) AS total
  FROM lltf_submissions
  WHERE user_id = $1
`;

const DELETE_USER_SUBMISSIONS_SQL = `
  DELETE FROM lltf_submissions
  WHERE user_id = $1
`;

function normalizeAmount(value) {
  if (typeof value === 'string') return value;
  return Number(value).toFixed(2);
}

function mapSubmission(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    category: row.category,
    amount: normalizeAmount(row.amount),
    notes: row.notes,
    status: row.status,
    created_at: toIsoString(row.created_at),
  };
}

function createSubmissionsRouter({ pool, config }) {
  const router = Router();
  router.use(verifyToken(config));

  router.post('/', async (req, res) => {
    const { value, errors } = validateSubmission(req.body);
    if (!value) {
      throw new HttpError(400, 'Datos inválidos.', 'VALIDATION_ERROR', errors);
    }

    const id = crypto.randomUUID();
    let result;
    try {
      result = await pool.query(INSERT_SUBMISSION_SQL, [
        id,
        req.user.id,
        value.full_name,
        value.category,
        value.amount,
        value.notes,
      ]);
    } catch (error) {
      if (error && error.code === '23503') {
        throw new HttpError(401, 'El usuario del token ya no existe.', 'USER_NOT_FOUND');
      }
      throw error;
    }

    const row = result.rows[0];
    res.status(201).json({
      id: row.id,
      status: row.status,
      created_at: toIsoString(row.created_at),
    });
  });

  router.get('/', async (req, res) => {
    const { value, errors } = validatePagination(req.query);
    if (!value) {
      throw new HttpError(400, 'Parámetros de paginación inválidos.', 'VALIDATION_ERROR', errors);
    }

    const { page, limit } = value;
    const offset = (page - 1) * limit;
    const result = await pool.query(LIST_SUBMISSIONS_SQL, [req.user.id, limit, offset]);

    let total = 0;
    if (result.rows.length > 0) {
      total = Number(result.rows[0].total);
    } else if (page > 1) {
      const countResult = await pool.query(COUNT_SUBMISSIONS_SQL, [req.user.id]);
      total = Number(countResult.rows[0]?.total ?? 0);
    }

    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    res.json({
      data: result.rows.map(mapSubmission),
      pagination: {
        page,
        limit,
        total,
        total_pages: totalPages,
        has_next: page < totalPages,
        has_prev: page > 1 && totalPages > 0,
      },
    });
  });

  router.delete('/test-cleanup', async (req, res) => {
    if (!config.enableTestCleanup) {
      throw new HttpError(403, 'La limpieza de pruebas está deshabilitada (ENABLE_TEST_CLEANUP=false).', 'CLEANUP_DISABLED');
    }

    const result = await pool.query(DELETE_USER_SUBMISSIONS_SQL, [req.user.id]);
    res.json({ deleted: result.rowCount ?? 0 });
  });

  return router;
}

module.exports = { createSubmissionsRouter, normalizeAmount };
