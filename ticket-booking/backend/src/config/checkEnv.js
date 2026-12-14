const env = require('./env');

env.validateStartupEnv({
  ...process.env,
  NODE_ENV: process.env.NODE_ENV || 'production',
});
