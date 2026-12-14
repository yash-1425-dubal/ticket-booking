const { validateStartupEnv } = require('./env');

describe('validateStartupEnv', () => {
  test('requires a PostgreSQL connection URL', () => {
    expect(() => validateStartupEnv({})).toThrow('DATABASE_URL');
    expect(() => validateStartupEnv({
      DATABASE_URL: 'mysql://localhost/app',
      JWT_SECRET: 'dev-secret',
      JWT_REFRESH_SECRET: 'dev-refresh-secret',
    }))
      .toThrow('PostgreSQL connection URL');
  });

  test('rejects missing and weak production secrets without revealing them', () => {
    expect(() => validateStartupEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/app',
    })).toThrow('JWT_SECRET, JWT_REFRESH_SECRET, FRONTEND_URL');

    expect(() => validateStartupEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/app',
      FRONTEND_URL: 'https://tickets.example',
    })).toThrow('JWT_SECRET, JWT_REFRESH_SECRET');

    expect(() => validateStartupEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/app',
      FRONTEND_URL: 'https://tickets.example',
      JWT_SECRET: 'change-this-to-a-secure-random-string',
      JWT_REFRESH_SECRET: 'also-not-a-secure-secret',
    })).toThrow('JWT_REFRESH_SECRET');

    expect(() => validateStartupEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/app',
      FRONTEND_URL: 'https://tickets.example',
      JWT_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'a'.repeat(40),
    })).toThrow('distinct JWT_SECRET and JWT_REFRESH_SECRET');
  });

  test('accepts configured production values', () => {
    expect(() => validateStartupEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/app',
      FRONTEND_URL: 'https://tickets.example',
      JWT_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
    })).not.toThrow();
  });

  test('allows short secrets only in explicitly configured development', () => {
    expect(() => validateStartupEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://localhost/app',
      JWT_SECRET: 'local-secret',
      JWT_REFRESH_SECRET: 'local-refresh-secret',
    })).not.toThrow();
  });
});
