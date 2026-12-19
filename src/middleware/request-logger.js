function createRequestLogger(write = console.log) {
  return function requestLogger(req, res, next) {
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const path = String(req.originalUrl || req.url || '').replace(/[\r\n]/g, '');
      const user = req.user ? ` user=${req.user.id}` : '';
      write(`${new Date().toISOString()} ${req.method} ${path} ${res.statusCode} ${durationMs.toFixed(2)}ms${user}`);
    });

    next();
  };
}

module.exports = { createRequestLogger };
