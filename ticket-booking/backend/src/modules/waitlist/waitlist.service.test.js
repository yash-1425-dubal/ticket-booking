jest.mock('../../config/prisma', () => ({
  $transaction: jest.fn(),
  event: { findUnique: jest.fn() },
  seat: { findFirst: jest.fn(), updateMany: jest.fn() },
  waitlistEntry: { findFirst: jest.fn(), updateMany: jest.fn() },
  notification: { create: jest.fn() },
  user: { findUnique: jest.fn() },
}));

jest.mock('../../config/redis', () => ({
  isAvailable: false,
}));

jest.mock('../../utils/redisLock', () => ({
  acquireLock: jest.fn().mockResolvedValue('lock-token'),
  releaseLock: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../queues/queues', () => ({
  getQueue: jest.fn().mockReturnValue(null),
}));

jest.mock('../bookings/booking.service', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const prisma = require('../../config/prisma');
const waitlistService = require('./waitlist.service');

describe('waitlist offers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('atomically reserves the seat and records the offer deadline', async () => {
    const seat = { id: 'seat-id', category: 'PREMIUM', status: 'AVAILABLE' };
    const entry = { id: 'entry-id', userId: 'user-id' };
    const tx = {
      seat: {
        findFirst: jest.fn().mockResolvedValue(seat),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      waitlistEntry: {
        findFirst: jest.fn().mockResolvedValue(entry),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction.mockImplementation((callback) => callback(tx));
    prisma.notification.create.mockResolvedValue({});
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'Test User' });
    prisma.event.findUnique.mockResolvedValue({ movie: { id: 'movie-id', title: 'Test Movie' } });

    await expect(waitlistService.promoteWaitlist('event-id', 'seat-id')).resolves.toBe(true);

    expect(tx.seat.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'seat-id', eventId: 'event-id', status: 'AVAILABLE', category: 'PREMIUM' },
      data: expect.objectContaining({
        heldBy: 'user-id',
        heldUntil: expect.any(Date),
      }),
    }));
    expect(tx.waitlistEntry.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'entry-id', status: 'WAITING' },
      data: expect.objectContaining({
        status: 'PROMOTED',
        offeredSeatId: 'seat-id',
        offerExpiresAt: expect.any(Date),
      }),
    }));
    expect(require('../bookings/booking.service').sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining('offerId=entry-id'),
    }));
  });

  test('expires only the promoted customer’s due offer and cascades promotion', async () => {
    const entry = { id: 'entry-id', offerExpiresAt: new Date(Date.now() - 1000) };
    prisma.waitlistEntry.findFirst.mockResolvedValue(entry);
    const expireTx = {
      seat: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      waitlistEntry: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const cascadeTx = {
      seat: { findFirst: jest.fn().mockResolvedValue(null) },
      waitlistEntry: { findFirst: jest.fn() },
    };
    prisma.$transaction
      .mockImplementationOnce((callback) => callback(expireTx))
      .mockImplementationOnce((callback) => callback(cascadeTx));
    prisma.notification.create.mockResolvedValue({});
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com' });

    await expect(waitlistService.expireOffer('event-id', 'seat-id', 'user-id')).resolves.toBe(true);

    expect(expireTx.seat.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'seat-id',
        heldBy: 'user-id',
        heldUntil: expect.objectContaining({ lte: expect.any(Date) }),
      }),
    }));
    expect(expireTx.waitlistEntry.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'entry-id', status: 'PROMOTED' }),
      data: { status: 'EXPIRED' },
    }));
    expect(cascadeTx.seat.findFirst).toHaveBeenCalled();
  });
});
