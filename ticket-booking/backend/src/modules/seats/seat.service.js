const prisma = require('../../config/prisma');
const redis = require('../../config/redis');
const ApiError = require('../../utils/ApiError');
const { acquireLock, releaseLock } = require('../../utils/redisLock');
const env = require('../../config/env');

const HOLD_TTL = env.SEAT_HOLD_TTL_MINUTES ? env.SEAT_HOLD_TTL_MINUTES * 60 * 1000 : 10 * 60 * 1000;

function normalizeSeat(seat) {
  return {
    ...seat,
    price: Number(seat.price),
    category: String(seat.category),
    status: String(seat.status),
    row: Number(seat.row),
    col: Number(seat.col),
  };
}

async function getSeatMap(eventId) {
  await releaseExpiredHolds(eventId);
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: {
      movie: { include: { venue: true } },
    },
  });
  if (!event) throw ApiError.notFound('Event not found');

  const seats = await prisma.seat.findMany({
    where: { eventId },
    orderBy: [{ row: 'asc' }, { col: 'asc' }],
  });

  // Group seats by row for the seat map
  const rows = {};
  for (const seat of seats) {
    const normalized = normalizeSeat(seat);
    if (!rows[normalized.row]) rows[normalized.row] = [];
    rows[normalized.row].push(normalized);
  }

  return {
    event,
    totalSeats: seats.length,
    availableSeats: seats.filter((s) => s.status === 'AVAILABLE').length,
    heldSeats: seats.filter((s) => s.status === 'HELD').length,
    bookedSeats: seats.filter((s) => s.status === 'BOOKED').length,
    rows: Object.values(rows),
  };
}

async function holdSeats(eventId, seatIds, userId) {
  if (!seatIds || seatIds.length === 0) {
    throw ApiError.badRequest('No seats specified');
  }

  if (new Set(seatIds).size !== seatIds.length) {
    throw ApiError.badRequest('Duplicate seats are not allowed');
  }

  if (seatIds.length > 10) {
    throw ApiError.badRequest('Cannot hold more than 10 seats at once');
  }

  // Acquire a global lock on this batch operation
  const lockKey = `hold:${eventId}:${userId}`;
  const lockToken = await acquireLock(lockKey, 30000);
  if (!lockToken) {
    throw ApiError.tooMany('Please wait, another hold operation is in progress');
  }

  const seatLocks = [];
  try {
    for (const seatId of [...seatIds].sort()) {
      const seatLockKey = `seat:lock:${eventId}:${seatId}`;
      const seatLockToken = await acquireLock(seatLockKey, 10000);
      if (!seatLockToken) throw ApiError.conflict(`Seat ${seatId} is temporarily locked`);
      seatLocks.push({ key: seatLockKey, token: seatLockToken });
    }

    const now = new Date();
    const expiresAt = new Date(Date.now() + HOLD_TTL);
    const heldSeats = await prisma.$transaction(async (tx) => {
      for (const seatId of seatIds) {
        const result = await tx.seat.updateMany({
          where: { id: seatId, eventId, status: 'AVAILABLE' },
          data: {
            status: 'HELD',
            heldBy: userId,
            heldAt: now,
            heldUntil: expiresAt,
            version: { increment: 1 },
          },
        });
        if (result.count !== 1) {
          const seat = await tx.seat.findFirst({ where: { id: seatId, eventId } });
          if (!seat) throw ApiError.notFound(`Seat ${seatId} not found in this event`);
          throw ApiError.conflict(`Seat ${seat.seatNumber} is already ${seat.status.toLowerCase()}`);
        }
      }

      return tx.seat.findMany({ where: { id: { in: seatIds }, eventId } });
    });

    if (redis.isAvailable) {
      for (const seatId of seatIds) {
        try {
          await redis.set(`seat:hold:${seatId}`, userId, 'PX', HOLD_TTL);
        } catch (error) {
          console.warn(`Redis hold cache failed for seat ${seatId}:`, error.message);
        }
      }
    }

    try {
      const { getSocketServer } = require('../../sockets');
      const io = getSocketServer();
      if (io) {
        io.to(`event:${eventId}`).emit('seatHeld', {
          eventId,
          seatIds: heldSeats.map((s) => s.id),
          userId,
          expiresAt,
        });
      }
    } catch {}

    // Audit log
    try {
      await prisma.auditLog.create({
        data: {
          userId,
          action: 'SEATS_HELD',
          entityType: 'Seat',
          entityId: heldSeats.map((s) => s.id).join(','),
          metadata: { eventId, seatNumbers: heldSeats.map((s) => s.seatNumber), count: heldSeats.length },
        },
      });
    } catch {}

    return {
      heldSeats: heldSeats.map((s) => ({ id: s.id, seatNumber: s.seatNumber, row: s.row, col: s.col, category: s.category, price: Number(s.price) })),
      expiresAt,
      ttlMs: HOLD_TTL,
    };
  } finally {
    for (const lock of seatLocks) {
      await releaseLock(lock.key, lock.token);
    }
    await releaseLock(lockKey, lockToken);
  }
}

async function releaseSeats(eventId, seatIds, userId) {
  if (!seatIds || seatIds.length === 0) {
    throw ApiError.badRequest('No seats specified');
  }

  const releasedSeats = await prisma.$transaction(async (tx) => {
    const seats = [];
    for (const seatId of seatIds) {
      const seat = await tx.seat.findFirst({ where: { id: seatId, eventId } });
      if (!seat) throw ApiError.notFound(`Seat ${seatId} not found`);
      if (seat.heldBy !== userId) throw ApiError.forbidden('You did not hold this seat');
      if (seat.status !== 'HELD') throw ApiError.badRequest(`Seat ${seat.seatNumber} is not held`);

      const released = await tx.seat.updateMany({
        where: { id: seatId, eventId, status: 'HELD', heldBy: userId },
        data: { status: 'AVAILABLE', heldBy: null, heldAt: null, heldUntil: null, version: { increment: 1 } },
      });
      if (released.count !== 1) throw ApiError.conflict(`Seat ${seat.seatNumber} changed before it could be released`);

      await tx.waitlistEntry.updateMany({
        where: { offeredSeatId: seatId, userId, status: 'PROMOTED' },
        data: { status: 'CANCELLED' },
      });
      seats.push(seat);
    }
    return seats;
  });

  if (redis.isAvailable) {
    for (const seat of releasedSeats) {
      try {
        await redis.del(`seat:hold:${seat.id}`);
      } catch (error) {
        console.warn(`Redis hold cache cleanup failed for seat ${seat.id}:`, error.message);
      }
    }
  }

  try {
    const { getSocketServer } = require('../../sockets');
    const io = getSocketServer();
    if (io) {
      io.to(`event:${eventId}`).emit('seatReleased', {
        eventId,
        seatIds: releasedSeats.map((s) => s.id),
      });
    }
  } catch {}

  const { promoteWaitlist } = require('../waitlist/waitlist.service');
  for (const seat of releasedSeats) {
    await promoteWaitlist(eventId, seat.id);
  }

  // Audit log
  try {
    await prisma.auditLog.create({
      data: {
        userId,
        action: 'SEATS_RELEASED',
        entityType: 'Seat',
        entityId: releasedSeats.map((s) => s.id).join(','),
        metadata: { eventId, seatNumbers: releasedSeats.map((s) => s.seatNumber), count: releasedSeats.length },
      },
    });
  } catch {}

  return { releasedSeats: releasedSeats.map((s) => ({ id: s.id, seatNumber: s.seatNumber })) };
}

async function releaseExpiredHolds(eventId) {
  const now = new Date();
  const legacyExpiry = new Date(now.getTime() - HOLD_TTL);
  const expiredWhere = {
    status: 'HELD',
    ...(eventId ? { eventId } : {}),
    OR: [
      { heldUntil: { lte: now } },
      { heldUntil: null, heldAt: { lt: legacyExpiry } },
    ],
  };
  const expiredSeats = await prisma.seat.findMany({
    where: expiredWhere,
    select: { id: true, eventId: true, heldBy: true },
  });

  if (expiredSeats.length === 0) return 0;

  let releasedCount = 0;
  for (const seat of expiredSeats) {
    const offer = await prisma.waitlistEntry.findFirst({
      where: { offeredSeatId: seat.id, status: 'PROMOTED' },
      select: { userId: true },
    });
    if (offer) {
      const { expireOffer } = require('../waitlist/waitlist.service');
      if (await expireOffer(seat.eventId, seat.id, offer.userId)) releasedCount += 1;
      continue;
    }

    const released = await prisma.seat.updateMany({
      where: {
        id: seat.id,
        status: 'HELD',
        OR: [
          { heldUntil: { lte: now } },
          { heldUntil: null, heldAt: { lt: legacyExpiry } },
        ],
      },
      data: {
        status: 'AVAILABLE',
        heldBy: null,
        heldAt: null,
        heldUntil: null,
        version: { increment: 1 },
      },
    });
    if (released.count !== 1) continue;
    releasedCount += 1;

    if (redis.isAvailable) {
      try {
        await redis.del(`seat:hold:${seat.id}`);
      } catch (error) {
        console.warn(`Redis hold cache cleanup failed for seat ${seat.id}:`, error.message);
      }
    }
    try {
      const { getSocketServer } = require('../../sockets');
      const io = getSocketServer();
      if (io) {
        io.to(`event:${seat.eventId}`).emit('seatReleased', {
          eventId: seat.eventId,
          seatIds: [seat.id],
        });
      }
    } catch {}

    const { promoteWaitlist } = require('../waitlist/waitlist.service');
    await promoteWaitlist(seat.eventId, seat.id);
  }

  return releasedCount;
}

module.exports = { getSeatMap, holdSeats, releaseSeats, releaseExpiredHolds };
