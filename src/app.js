const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { createAuthRouter } = require('./routes/auth');
const { createSubmissionsRouter } = require('./routes/submissions');
const { createRequestLogger } = require('./middleware/request-logger');
const { createErrorHandler } = require('./middleware/error-handler');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function buildHelmetOptions(config) {
  const directives = helmet.contentSecurityPolicy.getDefaultDirectives();
  if (!config.isProduction) directives['upgrade-insecure-requests'] = null;

  return {
    contentSecurityPolicy: { directives },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  };
}

function createApp({
  pool,
  config,
  writeLog = console.log,
  writeError = console.error,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.use(helmet(buildHelmetOptions(config)));
  app.use(createRequestLogger(writeLog));
  app.use(express.json({ limit: '16kb', strict: true }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.static(PUBLIC_DIR, {
    etag: true,
    index: 'index.html',
    maxAge: config.isProduction ? '1h' : 0,
  }));

  app.get('/api/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({
        status: 'ok',
        database: 'up',
        schema_prefix: 'lltf_',
        uptime_seconds: Math.round(process.uptime()),
      });
    } catch (error) {
      writeError(`${new Date().toISOString()} ERROR GET /api/health ${error && error.message ? error.message : error}`);
      res.status(503).json({ status: 'error', database: 'down' });
    }
  });

  app.use('/api/auth', createAuthRouter({ pool, config }));
  app.use('/api/submissions', createSubmissionsRouter({ pool, config }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada.', code: 'NOT_FOUND' });
  });

  app.use(createErrorHandler({ writeError }));
  return app;
}

module.exports = { createApp, buildHelmetOptions };
