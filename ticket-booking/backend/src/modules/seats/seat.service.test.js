jest.mock('../../config/prisma', () => ({
  $transaction: jest.fn(),
  seat: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    updateMany: jest.fn(),
  },
  waitlistEntry: {
    findFirst: jest.fn(),
  },
  auditLog: {
    create: jest.fn(),
  },
}));

jest.mock('../../config/redis', () => ({
  isAvailable: false,
}));

jest.mock('../../utils/redisLock', () => ({
  acquireLock: jest.fn().mockResolvedValue('lock-token'),
  releaseLock: jest.fn().mockResolvedValue(undefined),
}));

const prisma = require('../../config/prisma');
const seatService = require('./seat.service');

describe('seat hold lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('claims only available seats and persists their expiration time', async () => {
    const eventId = 'event-id';
    const seatId = 'seat-id';
    const heldSeat = {
      id: seatId,
      seatNumber: 'A-1',
      row: 1,
      col: 1,
      category: 'PREMIUM',
      price: 250,
      status: 'HELD',
    };
    const tx = {
      seat: {
        updateMany: prisma.seat.updateMany,
        findFirst: prisma.seat.findFirst,
        findMany: prisma.seat.findMany,
      },
    };
    prisma.$transaction.mockImplementation((callback) => callback(tx));
    prisma.seat.updateMany.mockResolvedValue({ count: 1 });
    prisma.seat.findMany.mockResolvedValue([heldSeat]);
    prisma.auditLog.create.mockResolvedValue({});

    const result = await seatService.holdSeats(eventId, [seatId], 'user-id');

    expect(prisma.seat.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: seatId, eventId, status: 'AVAILABLE' },
      data: expect.objectContaining({
        status: 'HELD',
        heldBy: 'user-id',
        heldUntil: expect.any(Date),
      }),
    }));
    expect(result.heldSeats[0].id).toBe(seatId);
    expect(result.expiresAt).toEqual(expect.any(Date));
  });

  test('rejects a seat claimed by a concurrent request', async () => {
    const tx = {
      seat: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue({ seatNumber: 'A-1', status: 'BOOKED' }),
        findMany: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation((callback) => callback(tx));

    await expect(seatService.holdSeats('event-id', ['seat-id'], 'user-id'))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(tx.seat.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'seat-id', eventId: 'event-id', status: 'AVAILABLE' },
    }));
  });

  test('does not release a seat that changed after the expiry scan', async () => {
    prisma.seat.findMany.mockResolvedValue([{ id: 'seat-id', eventId: 'event-id', heldBy: 'user-id' }]);
    prisma.waitlistEntry.findFirst.mockResolvedValue(null);
    prisma.seat.updateMany.mockResolvedValue({ count: 0 });

    const released = await seatService.releaseExpiredHolds();

    expect(released).toBe(0);
    expect(prisma.seat.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'seat-id',
        status: 'HELD',
        OR: expect.any(Array),
      }),
    }));
  });
});
