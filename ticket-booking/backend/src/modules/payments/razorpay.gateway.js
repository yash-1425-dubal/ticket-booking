const axios = require('axios');
const crypto = require('crypto');
const env = require('../../config/env');
const ApiError = require('../../utils/ApiError');

function assertSandboxConfiguration() {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw ApiError.serviceUnavailable('Razorpay sandbox credentials are not configured');
  }
  if (!/^rzp_test_/i.test(env.RAZORPAY_KEY_ID)) {
    throw ApiError.serviceUnavailable('Only Razorpay test keys are enabled');
  }
}

async function request(method, path, data) {
  assertSandboxConfiguration();
  try {
    const response = await axios({
      method,
      url: `https://api.razorpay.com/v1/${path}`,
      data,
      auth: {
        username: env.RAZORPAY_KEY_ID,
        password: env.RAZORPAY_KEY_SECRET,
      },
      timeout: 10000,
    });
    return response.data;
  } catch (error) {
    const providerMessage = error.response?.data?.error?.description || error.message;
    console.error(`Razorpay API request failed: ${providerMessage}`);
    throw ApiError.badGateway('Razorpay payment service is unavailable');
  }
}

function verifySignature(orderId, paymentId, signature) {
  assertSandboxConfiguration();
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

function createOrder(data) {
  return request('post', 'orders', data);
}

function fetchOrder(orderId) {
  return request('get', `orders/${encodeURIComponent(orderId)}`);
}

function fetchPayment(paymentId) {
  return request('get', `payments/${encodeURIComponent(paymentId)}`);
}

function capturePayment(paymentId, amount, currency) {
  return request('post', `payments/${encodeURIComponent(paymentId)}/capture`, { amount, currency });
}

async function refundPayment(paymentId, amount, bookingId) {
  const receipt = `tb-${bookingId}`;
  const result = await request('get', `payments/${encodeURIComponent(paymentId)}/refunds`);
  const existing = result.items?.find((refund) => refund.receipt === receipt);
  if (existing) {
    if (existing.status === 'failed') {
      throw ApiError.badGateway('The existing Razorpay refund failed; contact support');
    }
    return existing;
  }
  const refund = await request('post', `payments/${encodeURIComponent(paymentId)}/refund`, {
    amount,
    receipt,
    notes: { bookingId },
  });
  if (refund.status === 'failed') {
    throw ApiError.badGateway('Razorpay could not process the refund');
  }
  return refund;
}

module.exports = {
  assertSandboxConfiguration,
  capturePayment,
  createOrder,
  fetchOrder,
  fetchPayment,
  refundPayment,
  verifySignature,
};
