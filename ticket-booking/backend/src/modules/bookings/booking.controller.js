const bookingService = require('./booking.service');
const paymentService = require('../payments/payment.service');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/response');

const create = asyncHandler(async (req, res) => {
  const order = await paymentService.createOrder(
    req.params.eventId,
    req.body.seatIds,
    req.user.id
  );
  sendSuccess(res, 201, order, 'Razorpay test payment order created');
});

const verifyPayment = asyncHandler(async (req, res) => {
  const result = await paymentService.verifyPayment(
    req.params.eventId,
    req.body.seatIds,
    req.user.id,
    req.body
  );
  sendSuccess(res, 200, result, 'Payment verified and booking confirmed');
});

const getAll = asyncHandler(async (req, res) => {
  const bookings = await bookingService.getUserBookings(req.user.id);
  sendSuccess(res, 200, bookings);
});

const getById = asyncHandler(async (req, res) => {
  const booking = await bookingService.getBookingById(req.params.id, req.user.id);
  sendSuccess(res, 200, booking);
});

const cancel = asyncHandler(async (req, res) => {
  const booking = await bookingService.cancelBooking(req.params.id, req.user.id, req.body.reason);
  sendSuccess(res, 200, booking, 'Booking cancelled');
});

module.exports = { create, verifyPayment, getAll, getById, cancel };
