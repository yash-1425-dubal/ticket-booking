const env = require('./env');

const allowedOrigins = env.FRONTEND_URL
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

function corsOrigin(origin, callback) {
  if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
    callback(null, true);
    return;
  }
  callback(new Error('Origin not allowed by CORS'));
}

module.exports = { allowedOrigins, corsOrigin };
