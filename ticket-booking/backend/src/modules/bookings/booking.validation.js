const { z } = require('zod');

const createBookingSchema = z.object({
  seatIds: z.array(z.string().uuid()).min(1).max(10)
    .refine((seatIds) => new Set(seatIds).size === seatIds.length, 'Seat IDs must be unique'),
  couponCode: z.string().optional(),
});

const verifyPaymentSchema = z.object({
  seatIds: z.array(z.string().uuid()).min(1).max(10)
    .refine((seatIds) => new Set(seatIds).size === seatIds.length, 'Seat IDs must be unique'),
  razorpay_order_id: z.string().min(1).max(64),
  razorpay_payment_id: z.string().min(1).max(64),
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/i),
});

const cancelBookingSchema = z.object({
  reason: z.string().max(500).optional(),
});

module.exports = { createBookingSchema, verifyPaymentSchema, cancelBookingSchema };
