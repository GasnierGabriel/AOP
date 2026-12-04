// Limite de débit : `limit` requêtes par fenêtre de `windowMinutes` (par IP, ou selon options.keyGenerator),
// au-delà 429 { error: message }
const { rateLimit } = require('express-rate-limit');

const limiter = (windowMinutes, limit, message, options = {}) =>
  rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...options,
    handler: (req, res) => res.status(429).json({ error: message }),
  });

module.exports = { limiter };
