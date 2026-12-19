const { HttpError } = require('../utils/http-error');

function createErrorHandler({ writeError = console.error } = {}) {
  return function errorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);

    if (error instanceof HttpError) {
      const body = { error: error.message, code: error.code };
      if (Array.isArray(error.details)) body.details = error.details;
      return res.status(error.status).json(body);
    }

    if (error && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'El cuerpo de la solicitud no es un JSON válido.', code: 'INVALID_JSON' });
    }
    if (error && error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'El cuerpo de la solicitud supera el límite de 16 KB.', code: 'PAYLOAD_TOO_LARGE' });
    }
    if (error && (error.type === 'charset.unsupported' || error.type === 'encoding.unsupported')) {
      return res.status(415).json({ error: 'Codificación del cuerpo no soportada. Usa application/json en UTF-8.', code: 'UNSUPPORTED_MEDIA_TYPE' });
    }
    if (error && error.code === '23503') {
      return res.status(401).json({ error: 'El usuario del token ya no existe.', code: 'USER_NOT_FOUND' });
    }

    const path = String(req.originalUrl || req.url || '').replace(/[\r\n]/g, '');
    writeError(`${new Date().toISOString()} ERROR ${req.method} ${path} ${error && error.stack ? error.stack : error}`);

    return res.status(500).json({ error: 'Error interno del servidor.', code: 'INTERNAL_ERROR' });
  };
}

module.exports = { createErrorHandler };
