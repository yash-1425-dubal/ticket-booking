jest.mock('../../config/prisma', () => ({
  seat: { findMany: jest.fn() },
  payment: { findUnique: jest.fn() },
}));

jest.mock('../../config/env', () => ({
  SEAT_HOLD_TTL_MINUTES: 10,
  RAZORPAY_KEY_ID: 'rzp_test_sample',
}));

jest.mock('../bookings/booking.service', () => ({
  createBooking: jest.fn(),
  getBookingById: jest.fn(),
}));

jest.mock('../qr/qr.service', () => ({
  generateQrImage: jest.fn(),
}));

jest.mock('./razorpay.gateway', () => ({
  assertSandboxConfiguration: jest.fn(),
  capturePayment: jest.fn(),
  createOrder: jest.fn(),
  fetchOrder: jest.fn(),
  fetchPayment: jest.fn(),
  refundPayment: jest.fn(),
  verifySignature: jest.fn(),
}));

const crypto = require('crypto');
const prisma = require('../../config/prisma');
const bookingService = require('../bookings/booking.service');
const razorpay = require('./razorpay.gateway');
const paymentService = require('./payment.service');

const heldSeat = {
  id: 'seat-id',
  seatNumber: 'A-1',
  price: 250,
  status: 'HELD',
  heldBy: 'user-id',
  heldAt: new Date(),
  heldUntil: new Date(Date.now() + 5 * 60 * 1000),
};

function getSeatIdsHash(seatIds) {
  return crypto.createHash('sha256').update([...seatIds].sort().join(',')).digest('hex');
}

describe('Razorpay payment flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('creates an INR test order only for seats held by the customer', async () => {
    prisma.seat.findMany.mockResolvedValue([heldSeat]);
    razorpay.createOrder.mockResolvedValue({
      id: 'order_test123',
      amount: 25000,
      currency: 'INR',
    });

    await expect(paymentService.createOrder('event-id', ['seat-id'], 'user-id'))
      .resolves.toEqual({
        keyId: 'rzp_test_sample',
        orderId: 'order_test123',
        amount: 25000,
        currency: 'INR',
      });

    expect(razorpay.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      amount: 25000,
      currency: 'INR',
      notes: {
        userId: 'user-id',
        eventId: 'event-id',
        seatIdsHash: getSeatIdsHash(['seat-id']),
      },
    }));
  });

  test('does not create an order after a seat hold expires', async () => {
    prisma.seat.findMany.mockResolvedValue([{ ...heldSeat, heldUntil: new Date(Date.now() - 1000) }]);

    await expect(paymentService.createOrder('event-id', ['seat-id'], 'user-id'))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(razorpay.createOrder).not.toHaveBeenCalled();
  });

  test('confirms the booking only after the provider reports a captured payment', async () => {
    prisma.seat.findMany.mockResolvedValue([heldSeat]);
    prisma.payment.findUnique.mockResolvedValue(null);
    razorpay.verifySignature.mockReturnValue(true);
    razorpay.fetchOrder.mockResolvedValue({
      id: 'order_test123',
      amount: 25000,
      currency: 'INR',
      notes: {
        userId: 'user-id',
        eventId: 'event-id',
        seatIdsHash: getSeatIdsHash(['seat-id']),
      },
    });
    razorpay.fetchPayment.mockResolvedValue({
      id: 'pay_test123',
      order_id: 'order_test123',
      amount: 25000,
      currency: 'INR',
      status: 'captured',
    });
    bookingService.createBooking.mockResolvedValue({
      id: 'booking-id',
      totalAmount: 250,
      qrImage: 'data:image/png;base64,test',
    });

    const result = await paymentService.verifyPayment('event-id', ['seat-id'], 'user-id', {
      razorpay_order_id: 'order_test123',
      razorpay_payment_id: 'pay_test123',
      razorpay_signature: 'a'.repeat(64),
    });

    expect(bookingService.createBooking).toHaveBeenCalledWith(
      'event-id',
      ['seat-id'],
      'user-id',
      'razorpay-order_test123',
      { orderId: 'order_test123', paymentId: 'pay_test123' }
    );
    expect(result).toEqual(expect.objectContaining({
      booking: expect.objectContaining({ id: 'booking-id' }),
      qrImage: 'data:image/png;base64,test',
      totalAmount: 250,
    }));
  });

  test('rejects invalid signatures before contacting Razorpay', async () => {
    razorpay.verifySignature.mockReturnValue(false);

    await expect(paymentService.verifyPayment('event-id', ['seat-id'], 'user-id', {
      razorpay_order_id: 'order_test123',
      razorpay_payment_id: 'pay_test123',
      razorpay_signature: 'a'.repeat(64),
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(razorpay.fetchOrder).not.toHaveBeenCalled();
  });

  test('requests a refund if payment is captured but a booking cannot be completed', async () => {
    prisma.seat.findMany.mockResolvedValue([heldSeat]);
    prisma.payment.findUnique.mockResolvedValue(null);
    razorpay.verifySignature.mockReturnValue(true);
    razorpay.fetchOrder.mockResolvedValue({
      id: 'order_test123',
      amount: 25000,
      currency: 'INR',
      notes: {
        userId: 'user-id',
        eventId: 'event-id',
        seatIdsHash: getSeatIdsHash(['seat-id']),
      },
    });
    razorpay.fetchPayment.mockResolvedValue({
      id: 'pay_test123',
      order_id: 'order_test123',
      amount: 25000,
      currency: 'INR',
      status: 'captured',
    });
    bookingService.createBooking.mockRejectedValue({ statusCode: 409, message: 'Seat hold expired' });
    razorpay.refundPayment.mockResolvedValue({ id: 'refund_test123', status: 'processed' });

    await expect(paymentService.verifyPayment('event-id', ['seat-id'], 'user-id', {
      razorpay_order_id: 'order_test123',
      razorpay_payment_id: 'pay_test123',
      razorpay_signature: 'a'.repeat(64),
    })).rejects.toMatchObject({ statusCode: 409 });
    expect(razorpay.refundPayment).toHaveBeenCalledWith('pay_test123', 25000, 'order_test123');
  });

  test('refunds an already captured payment when the seat hold has expired', async () => {
    prisma.seat.findMany.mockResolvedValue([{ ...heldSeat, heldUntil: new Date(Date.now() - 1000) }]);
    prisma.payment.findUnique.mockResolvedValue(null);
    razorpay.verifySignature.mockReturnValue(true);
    razorpay.fetchOrder.mockResolvedValue({
      id: 'order_test123',
      amount: 25000,
      currency: 'INR',
      notes: {
        userId: 'user-id',
        eventId: 'event-id',
        seatIdsHash: getSeatIdsHash(['seat-id']),
      },
    });
    razorpay.fetchPayment.mockResolvedValue({
      id: 'pay_test123',
      order_id: 'order_test123',
      amount: 25000,
      currency: 'INR',
      status: 'captured',
    });
    razorpay.refundPayment.mockResolvedValue({ id: 'refund_test123', status: 'processed' });

    await expect(paymentService.verifyPayment('event-id', ['seat-id'], 'user-id', {
      razorpay_order_id: 'order_test123',
      razorpay_payment_id: 'pay_test123',
      razorpay_signature: 'a'.repeat(64),
    })).rejects.toMatchObject({ statusCode: 409 });
    expect(bookingService.createBooking).not.toHaveBeenCalled();
    expect(razorpay.refundPayment).toHaveBeenCalledWith('pay_test123', 25000, 'order_test123');
  });
});
