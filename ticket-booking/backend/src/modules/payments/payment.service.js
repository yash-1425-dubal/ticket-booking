const crypto = require('crypto');
const prisma = require('../../config/prisma');
const env = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const bookingService = require('../bookings/booking.service');
const { generateQrImage } = require('../qr/qr.service');
const razorpay = require('./razorpay.gateway');

function seatIdsHash(seatIds) {
  return crypto.createHash('sha256').update([...seatIds].sort().join(',')).digest('hex');
}

async function getValidHeldSeats(eventId, seatIds, userId) {
  if (!seatIds?.length || new Set(seatIds).size !== seatIds.length) {
    throw ApiError.badRequest('Select one or more distinct seats');
  }

  const seats = await prisma.seat.findMany({
    where: { id: { in: seatIds }, eventId },
  });
  if (seats.length !== seatIds.length) {
    throw ApiError.badRequest('Some seats were not found');
  }

  const now = new Date();
  const legacyExpiry = new Date(now.getTime() - env.SEAT_HOLD_TTL_MINUTES * 60 * 1000);
  for (const seat of seats) {
    if (seat.status !== 'HELD' || seat.heldBy !== userId) {
      throw ApiError.conflict(`Seat ${seat.seatNumber} is not held by you`);
    }
    if (seat.heldUntil ? seat.heldUntil <= now : !seat.heldAt || seat.heldAt <= legacyExpiry) {
      throw ApiError.conflict(`Seat ${seat.seatNumber} hold has expired`);
    }
  }
  return seats;
}

async function createOrder(eventId, seatIds, userId) {
  razorpay.assertSandboxConfiguration();
  const seats = await getValidHeldSeats(eventId, seatIds, userId);
  const amount = Math.round(seats.reduce((total, seat) => total + Number(seat.price), 0) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw ApiError.badRequest('The selected seats do not have a payable total');
  }

  const order = await razorpay.createOrder({
    amount,
    currency: 'INR',
    receipt: crypto.randomUUID(),
    notes: {
      userId,
      eventId,
      seatIdsHash: seatIdsHash(seatIds),
    },
  });
  if (order.amount !== amount || order.currency !== 'INR') {
    throw ApiError.badGateway('Razorpay returned an unexpected order amount');
  }

  return {
    keyId: env.RAZORPAY_KEY_ID,
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
  };
}

async function existingPaymentBooking(orderId, paymentId, userId) {
  const payment = await prisma.payment.findUnique({
    where: { providerOrderId: orderId },
    include: { booking: true },
  });
  if (!payment) return null;
  if (payment.booking.userId !== userId) {
    throw ApiError.forbidden('This payment does not belong to you');
  }
  if (payment.booking.status !== 'CONFIRMED' || payment.status !== 'PAID') {
    throw ApiError.conflict('This payment does not have an active confirmed booking');
  }
  if (payment.providerPaymentId !== paymentId) {
    throw ApiError.conflict('This order was completed with a different payment');
  }

  const booking = await bookingService.getBookingById(payment.bookingId, userId);
  let qrData = null;
  try {
    qrData = await generateQrImage(booking.id);
  } catch (error) {
    console.error('QR generation failed while returning an existing booking:', error?.message);
  }
  const result = qrData ? { ...booking, qrImage: qrData.qrImage, qrToken: qrData.qrToken } : booking;
  return { booking: result, qrImage: qrData?.qrImage, totalAmount: Number(booking.totalAmount) };
}

async function refundAfterBookingFailure(paymentId, amount, orderId, error) {
  try {
    const refund = await razorpay.refundPayment(paymentId, amount, orderId);
    console.error('Razorpay payment captured but booking failed; refund requested', {
      orderId,
      refundId: refund.id,
      error: error?.message,
    });
    throw ApiError.conflict('Payment was captured, but booking could not be completed. A refund was initiated.');
  } catch (refundError) {
    if (refundError.statusCode === 409) throw refundError;
    console.error('Automatic refund failed after booking error', {
      orderId,
      paymentId,
      bookingError: error?.message,
      refundError: refundError?.message,
    });
    throw ApiError.badGateway(`Payment was captured but booking failed. Contact support with payment ID ${paymentId}.`);
  }
}

async function verifyPayment(eventId, seatIds, userId, paymentDetails) {
  razorpay.assertSandboxConfiguration();
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = paymentDetails;

  if (!razorpay.verifySignature(orderId, paymentId, signature)) {
    throw ApiError.badRequest('Payment signature is invalid');
  }

  const existing = await existingPaymentBooking(orderId, paymentId, userId);
  if (existing) return existing;

  const order = await razorpay.fetchOrder(orderId);
  if (order.notes?.userId !== userId || order.notes?.eventId !== eventId
    || order.notes?.seatIdsHash !== seatIdsHash(seatIds)) {
    throw ApiError.forbidden('Payment order does not match this user, event, or seat selection');
  }
  if (order.currency !== 'INR') {
    throw ApiError.conflict('Only INR payment orders are supported');
  }

  let payment = await razorpay.fetchPayment(paymentId);
  if (payment.order_id !== orderId) {
    throw ApiError.badRequest('Payment details do not match the Razorpay order');
  }
  if (payment.status !== 'captured' && payment.status !== 'authorized') {
    throw ApiError.conflict('Razorpay has not captured this payment');
  }
  if (payment.amount !== order.amount || payment.currency !== order.currency) {
    if (payment.status === 'captured') {
      return refundAfterBookingFailure(paymentId, payment.amount, orderId, new Error('Payment amount mismatch'));
    }
    throw ApiError.badRequest('Payment amount does not match the Razorpay order');
  }

  try {
    const seats = await getValidHeldSeats(eventId, seatIds, userId);
    const expectedAmount = Math.round(seats.reduce((total, seat) => total + Number(seat.price), 0) * 100);
    if (order.amount !== expectedAmount) {
      throw ApiError.conflict('The payment amount does not match the held seats');
    }
  } catch (error) {
    if (payment.status === 'captured') {
      return refundAfterBookingFailure(paymentId, payment.amount, orderId, error);
    }
    throw error;
  }

  if (payment.status === 'authorized') {
    await razorpay.capturePayment(paymentId, payment.amount, payment.currency);
    payment = await razorpay.fetchPayment(paymentId);
  }
  if (payment.status !== 'captured' || payment.order_id !== orderId
    || payment.amount !== order.amount || payment.currency !== order.currency) {
    throw ApiError.conflict('Razorpay has not captured this payment');
  }

  try {
    const booking = await bookingService.createBooking(
      eventId,
      seatIds,
      userId,
      `razorpay-${orderId}`,
      { orderId, paymentId }
    );
    return {
      booking,
      qrImage: booking.qrImage,
      totalAmount: Number(booking.totalAmount),
    };
  } catch (error) {
    const completed = await existingPaymentBooking(orderId, paymentId, userId);
    if (completed) return completed;
    return refundAfterBookingFailure(paymentId, payment.amount, orderId, error);
  }
}

module.exports = { createOrder, verifyPayment };
