const jwt = require('jsonwebtoken');

function unauthorized(res, code, message) {
  res.set('WWW-Authenticate', `Bearer realm="api", error="${code === 'TOKEN_EXPIRED' ? 'invalid_token' : 'invalid_request'}"`);
  return res.status(401).json({ error: message, code });
}

function verifyToken(config) {
  return function verifyTokenMiddleware(req, res, next) {
    const header = req.headers.authorization;
    if (typeof header !== 'string' || header.trim() === '') {
      return unauthorized(res, 'NO_TOKEN', 'Token de autenticación requerido.');
    }

    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    if (!match) {
      return unauthorized(res, 'TOKEN_INVALID', 'La cabecera Authorization debe usar el formato Bearer <token>.');
    }

    try {
      const payload = jwt.verify(match[1], config.jwtSecret, {
        algorithms: ['HS256'],
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
      });

      const userId = Number(payload.sub);
      if (typeof payload !== 'object' || payload === null || !Number.isSafeInteger(userId) || userId < 1) {
        return unauthorized(res, 'TOKEN_INVALID', 'Token inválido.');
      }

      req.user = {
        id: userId,
        email: typeof payload.email === 'string' ? payload.email : null,
        role: typeof payload.role === 'string' ? payload.role : 'user',
      };
      return next();
    } catch (error) {
      if (error && error.name === 'TokenExpiredError') {
        return unauthorized(res, 'TOKEN_EXPIRED', 'La sesión expiró. Inicia sesión de nuevo.');
      }
      return unauthorized(res, 'TOKEN_INVALID', 'Token inválido.');
    }
  };
}

module.exports = { verifyToken };
