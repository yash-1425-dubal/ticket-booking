process.env.FRONTEND_URL = 'https://tickets.example, https://admin.example';

jest.mock('./config/redis', () => ({
  client: null,
  isAvailable: false,
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue(null),
  del: jest.fn().mockResolvedValue(null),
  incr: jest.fn().mockResolvedValue(null),
  expire: jest.fn().mockResolvedValue(null),
  pexpire: jest.fn().mockResolvedValue(null),
  eval: jest.fn().mockResolvedValue(null),
}));

const request = require('supertest');
const app = require('./app');
const { corsOrigin, allowedOrigins } = require('./config/cors');

describe('HTTP app', () => {
  test('exposes an unauthenticated health endpoint', async () => {
    const response = await request(app)
      .get('/api/health')
      .set('Origin', 'https://admin.example');

    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe('https://admin.example');
    expect(response.body.success).toBe(true);
    expect(response.body.data.uptime).toEqual(expect.any(Number));
  });

  test('shares the comma-separated frontend allowlist with Socket.IO', () => {
    expect(allowedOrigins).toEqual(['https://tickets.example', 'https://admin.example']);
    expect(corsOrigin).toEqual(expect.any(Function));

    const callback = jest.fn();
    corsOrigin('https://admin.example', callback);
    expect(callback).toHaveBeenCalledWith(null, true);

    const deniedCallback = jest.fn();
    corsOrigin('https://untrusted.example', deniedCallback);
    expect(deniedCallback).toHaveBeenCalledWith(expect.any(Error));
  });
});
