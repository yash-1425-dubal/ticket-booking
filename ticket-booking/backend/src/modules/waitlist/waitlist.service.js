const prisma = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const env = require('../../config/env');
const redis = require('../../config/redis');
const { acquireLock, releaseLock } = require('../../utils/redisLock');

const OFFER_TTL = env.WAITLIST_OFFER_TTL_MINUTES * 60 * 1000;

async function trySendEmail(jobData) {
  const { getQueue } = require('../../queues/queues');
  const emailQueue = getQueue('email');
  if (emailQueue) {
    try {
      await emailQueue.add(jobData.type || 'email', jobData);
      return;
    } catch (error) {
      console.error('Failed to queue waitlist email:', error.message);
    }
  }
  const { sendEmail } = require('../bookings/booking.service');
  await sendEmail({
    to: jobData.email,
    subject: jobData.subject,
    html: jobData.html,
  });
}

async function joinWaitlist(eventId, category, userId) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { movie: { select: { title: true } } },
  });
  if (!event) throw ApiError.notFound('Event not found');

  const categorySeats = await prisma.seat.count({ where: { eventId, category } });
  if (categorySeats === 0) throw ApiError.badRequest('This event has no seats in that category');
  const availableSeats = await prisma.seat.count({
    where: { eventId, category, status: 'AVAILABLE' },
  });
  if (availableSeats > 0) throw ApiError.conflict('Seats are still available in this category');

  const queueLockKey = `waitlist:${eventId}:${category}`;
  const queueLockToken = await acquireLock(queueLockKey, 10000);
  if (!queueLockToken) throw ApiError.tooMany('Waitlist update in progress, please try again');

  let entry;
  try {
    entry = await prisma.$transaction(async (tx) => {
      const existing = await tx.waitlistEntry.findUnique({
        where: { userId_eventId_category: { userId, eventId, category } },
      });
      if (existing?.status === 'WAITING') {
        throw ApiError.conflict('You are already on the waitlist for this category');
      }
      if (existing) await tx.waitlistEntry.delete({ where: { id: existing.id } });

      const lastEntry = await tx.waitlistEntry.findFirst({
        where: { eventId, category, status: 'WAITING' },
        orderBy: [{ position: 'desc' }, { createdAt: 'desc' }],
      });

      return tx.waitlistEntry.create({
        data: {
          userId,
          eventId,
          category,
          position: (lastEntry?.position || 0) + 1,
          status: 'WAITING',
        },
      });
    });
  } finally {
    await releaseLock(queueLockKey, queueLockToken);
  }
  const position = entry.position;

  // Create notification
  await prisma.notification.create({
    data: {
      userId,
      type: 'WAITLIST_JOINED',
      title: 'Added to Waitlist',
      message: `You are #${position} on the waitlist for ${category} tickets.`,
    },
  });

  // Notify user via socket
  try {
    const { getSocketServer } = require('../../sockets');
    const io = getSocketServer();
    if (io) {
      io.to(`user:${userId}`).emit('notification', {
        type: 'WAITLIST_JOINED',
        title: 'Added to Waitlist',
        message: `You are #${position} on the waitlist for ${category} tickets.`,
      });
    }
  } catch {}

  // Send email notification (non-blocking)
  setImmediate(async () => {
    try {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
      const movieTitle = event.movie?.title || 'Movie';
      await trySendEmail({
        type: 'waitlist-joined',
        userId,
        email: user?.email || userId,
        subject: `Added to Waitlist - ${movieTitle}`,
        html: `<h2>Waitlist Joined</h2><p>Hi ${user?.name || 'there'},</p><p>You are #${position} on the waitlist for <strong>${category}</strong> tickets at <strong>${movieTitle}</strong>.</p><p>We'll notify you when seats become available.</p>`,
      });
    } catch (error) {
      console.error('Failed to send waitlist confirmation email:', error.message);
    }
  });

  return entry;
}

async function getWaitlistStatus(eventId, userId) {
  return prisma.waitlistEntry.findMany({
    where: { eventId, userId },
    orderBy: { category: 'asc' },
  });
}

async function leaveWaitlist(eventId, category, userId) {
  const entry = await prisma.waitlistEntry.findUnique({
    where: { userId_eventId_category: { userId, eventId, category } },
  });

  if (!entry || entry.status !== 'WAITING') {
    throw ApiError.notFound('Waitlist entry not found');
  }

  await prisma.waitlistEntry.update({
    where: { id: entry.id },
    data: { status: 'CANCELLED' },
  });

  return { message: 'Removed from waitlist' };
}

async function getMyWaitlists(userId) {
  const entries = await prisma.waitlistEntry.findMany({
    where: { userId },
    include: {
      event: {
        include: {
          movie: { select: { id: true, title: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const now = new Date();
  return Promise.all(entries.map(async (entry) => {
    if (entry.status !== 'PROMOTED' || !entry.offeredSeatId || !entry.offerExpiresAt || entry.offerExpiresAt <= now) {
      return { ...entry, offer: null };
    }

    const seat = await prisma.seat.findFirst({
      where: {
        id: entry.offeredSeatId,
        eventId: entry.eventId,
        status: 'HELD',
        heldBy: userId,
        heldUntil: { gt: now },
      },
      select: { id: true, seatNumber: true, category: true },
    });

    return {
      ...entry,
      offer: seat ? {
        seatId: seat.id,
        seatNumber: seat.seatNumber,
        expiresAt: entry.offerExpiresAt,
      } : null,
    };
  }));
}

async function cancelWaitlistEntry(entryId, userId) {
  const entry = await prisma.waitlistEntry.findUnique({ where: { id: entryId } });
  if (!entry || entry.userId !== userId) {
    throw ApiError.notFound('Waitlist entry not found');
  }
  if (entry.status !== 'WAITING') {
    throw ApiError.badRequest('Can only cancel WAITING entries');
  }
  return prisma.waitlistEntry.update({
    where: { id: entryId },
    data: { status: 'CANCELLED' },
  });
}

async function promoteWaitlist(eventId, seatId) {
  const lockKey = `waitlist-offer:${eventId}:${seatId}`;
  const lockToken = await acquireLock(lockKey, 10000);
  if (!lockToken) return false;

  let offer;
  try {
    offer = await prisma.$transaction(async (tx) => {
      const seat = await tx.seat.findFirst({
        where: { id: seatId, eventId, status: 'AVAILABLE' },
      });
      if (!seat) return null;

      const nextEntry = await tx.waitlistEntry.findFirst({
        where: { eventId, category: seat.category, status: 'WAITING' },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      });
      if (!nextEntry) return null;

      const now = new Date();
      const expiresAt = new Date(now.getTime() + OFFER_TTL);
      const held = await tx.seat.updateMany({
        where: { id: seatId, eventId, status: 'AVAILABLE', category: seat.category },
        data: {
          status: 'HELD',
          heldBy: nextEntry.userId,
          heldAt: now,
          heldUntil: expiresAt,
          version: { increment: 1 },
        },
      });
      if (held.count !== 1) throw ApiError.conflict('Seat changed during waitlist promotion');

      const promoted = await tx.waitlistEntry.updateMany({
        where: { id: nextEntry.id, status: 'WAITING' },
        data: {
          status: 'PROMOTED',
          offeredSeatId: seatId,
          offerExpiresAt: expiresAt,
        },
      });
      if (promoted.count !== 1) throw ApiError.conflict('Waitlist entry changed during promotion');

      return { seat, entry: nextEntry, expiresAt };
    });
  } catch (error) {
    if (error.statusCode === 409) return false;
    throw error;
  } finally {
    await releaseLock(lockKey, lockToken);
  }

  if (!offer) return false;
  const { seat, entry, expiresAt } = offer;

  if (redis.isAvailable) {
    try {
      await redis.set(`seat:hold:${seatId}`, entry.userId, 'PX', OFFER_TTL);
    } catch (error) {
      console.warn(`Redis hold cache failed for waitlist seat ${seatId}:`, error.message);
    }
  }

  try {
    const { getQueue } = require('../../queues/queues');
    const waitlistQueue = getQueue('waitlist');
    if (waitlistQueue) {
      await waitlistQueue.add(
        'offer-expiry',
        { eventId, seatId, userId: entry.userId },
        { delay: OFFER_TTL }
      );
    }
  } catch (error) {
    console.error('Failed to queue waitlist offer expiry; database cleanup remains active:', error.message);
  }

  const title = 'Seats Available!';
  const message = `Good news! ${seat.category} seats are now available. You have ${env.WAITLIST_OFFER_TTL_MINUTES} minutes to book.`;
  try {
    await prisma.notification.create({
      data: { userId: entry.userId, type: 'WAITLIST_PROMOTED', title, message },
    });
  } catch (error) {
    console.error('Failed to persist waitlist promotion notification:', error.message);
  }

  try {
    const { getSocketServer } = require('../../sockets');
    const io = getSocketServer();
    if (io) {
      io.to(`user:${entry.userId}`).emit('notification', { type: 'WAITLIST_PROMOTED', title, message });
      io.to(`event:${eventId}`).emit('waitlistPromoted', {
        eventId,
        userId: entry.userId,
        offerId: entry.id,
        category: seat.category,
        seatIds: [seatId],
        expiresAt: expiresAt.toISOString(),
      });
    }
  } catch (error) {
    console.error('Failed to broadcast waitlist promotion:', error.message);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: entry.userId },
      select: { email: true, name: true },
    });
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: { movie: { select: { id: true, title: true } } },
    });
    const movieTitle = event?.movie?.title || 'Event';
    const bookingLink = `${env.FRONTEND_URL}/movies/${event?.movie?.id}/book?eventId=${eventId}&offerId=${entry.id}`;
    await trySendEmail({
      type: 'waitlist-promoted',
      userId: entry.userId,
      email: user?.email || entry.userId,
      subject: `Seats Available - ${movieTitle}`,
      html: `<h2>Seats Now Available!</h2><p>Hi ${user?.name || 'there'},</p><p>A ${seat.category} seat is reserved for you at <strong>${movieTitle}</strong>.</p><p>Complete your booking before ${expiresAt.toLocaleString()}.</p><p><a href="${bookingLink}">Complete booking</a></p>`,
    });
  } catch (error) {
    console.error('Failed to send waitlist promotion email:', error.message);
  }

  return true;
}

async function expireOffer(eventId, seatId, userId) {
  const now = new Date();
  const entry = await prisma.waitlistEntry.findFirst({
    where: {
      eventId,
      offeredSeatId: seatId,
      userId,
      status: 'PROMOTED',
      offerExpiresAt: { lte: now },
    },
  });
  if (!entry) return false;

  let released;
  try {
    released = await prisma.$transaction(async (tx) => {
      const seatUpdate = await tx.seat.updateMany({
        where: {
          id: seatId,
          eventId,
          status: 'HELD',
          heldBy: userId,
          heldUntil: { lte: now },
        },
        data: {
          status: 'AVAILABLE',
          heldBy: null,
          heldAt: null,
          heldUntil: null,
          version: { increment: 1 },
        },
      });
      if (seatUpdate.count !== 1) return false;

      const entryUpdate = await tx.waitlistEntry.updateMany({
        where: { id: entry.id, status: 'PROMOTED', offerExpiresAt: { lte: now } },
        data: { status: 'EXPIRED' },
      });
      if (entryUpdate.count !== 1) throw ApiError.conflict('Waitlist offer changed during expiry');
      return true;
    });
  } catch (error) {
    if (error.statusCode === 409) return false;
    throw error;
  }
  if (!released) return false;

  if (redis.isAvailable) {
    try {
      await redis.del(`seat:hold:${seatId}`);
    } catch (error) {
      console.warn(`Redis hold cache cleanup failed for seat ${seatId}:`, error.message);
    }
  }

  const title = 'Offer Expired';
  const message = 'Your waitlist offer expired. The seat has been offered to the next customer.';
  try {
    await prisma.notification.create({
      data: { userId, type: 'WAITLIST_EXPIRED', title, message },
    });
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (user?.email) {
      await trySendEmail({
        type: 'waitlist-expired',
        userId,
        email: user.email,
        subject: 'Your ticket offer expired',
        html: `<p>${message}</p>`,
      });
    }
  } catch (error) {
    console.error('Failed to notify customer about expired waitlist offer:', error.message);
  }

  try {
    const { getSocketServer } = require('../../sockets');
    const io = getSocketServer();
    if (io) {
      io.to(`user:${userId}`).emit('notification', { type: 'WAITLIST_EXPIRED', title, message });
      io.to(`event:${eventId}`).emit('seatReleased', { eventId, seatIds: [seatId] });
    }
  } catch (error) {
    console.error('Failed to broadcast expired waitlist offer:', error.message);
  }

  await promoteWaitlist(eventId, seatId);
  return true;
}

module.exports = { joinWaitlist, getWaitlistStatus, leaveWaitlist, getMyWaitlists, cancelWaitlistEntry, promoteWaitlist, expireOffer };
