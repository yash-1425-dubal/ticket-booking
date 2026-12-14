jest.mock('../../config/env', () => ({
  RAZORPAY_KEY_ID: 'rzp_test_sample',
  RAZORPAY_KEY_SECRET: 'test-secret',
}));

const crypto = require('crypto');
const gateway = require('./razorpay.gateway');

describe('Razorpay signature verification', () => {
  test('accepts a valid checkout signature', () => {
    const orderId = 'order_test123';
    const paymentId = 'pay_test123';
    const signature = crypto
      .createHmac('sha256', 'test-secret')
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    expect(gateway.verifySignature(orderId, paymentId, signature)).toBe(true);
  });

  test('rejects a signature for a different order', () => {
    const signature = crypto
      .createHmac('sha256', 'test-secret')
      .update('order_other|pay_test123')
      .digest('hex');

    expect(gateway.verifySignature('order_test123', 'pay_test123', signature)).toBe(false);
  });
});
