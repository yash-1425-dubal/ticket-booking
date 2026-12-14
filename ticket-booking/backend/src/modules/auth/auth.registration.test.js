jest.mock('../../config/prisma', () => ({
  user: {
    findUnique: jest.fn(),
  },
}));

const prisma = require('../../config/prisma');
const authService = require('./auth.service');
const { registerSchema } = require('./auth.validation');

describe('registration roles', () => {
  test('allows customer and organizer registration but rejects admin self-assignment', () => {
    const base = { name: 'Test User', email: 'test@example.com', password: 'strongpass' };

    expect(registerSchema.parse(base).role).toBe('CUSTOMER');
    expect(registerSchema.parse({ ...base, role: 'ORGANIZER' }).role).toBe('ORGANIZER');
    expect(registerSchema.safeParse({ ...base, role: 'ADMIN' }).success).toBe(false);
  });

  test('service rejects an admin role even when called without request validation', async () => {
    await expect(authService.register({
      name: 'Test User',
      email: 'test@example.com',
      password: 'strongpass',
      role: 'ADMIN',
    })).rejects.toMatchObject({ statusCode: 400 });

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
