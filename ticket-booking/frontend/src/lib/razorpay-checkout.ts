import { api } from '@/lib/api';

interface RazorpayOrder {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
}

interface RazorpayPaymentResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface VerifiedBooking {
  booking: {
    id: string;
    totalAmount: number | string;
    [key: string]: unknown;
  };
  qrImage?: string;
  totalAmount: number;
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: RazorpayPaymentResponse) => void;
  modal: { ondismiss: () => void };
}

interface RazorpayFailure {
  error?: { description?: string };
}

interface RazorpayCheckoutInstance {
  open(): void;
  on(event: 'payment.failed', handler: (response: RazorpayFailure) => void): void;
}

interface RazorpayCheckoutConstructor {
  new(options: RazorpayCheckoutOptions): RazorpayCheckoutInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayCheckoutConstructor;
  }
}

export async function payWithRazorpay(eventId: string, seatIds: string[]): Promise<VerifiedBooking> {
  const Razorpay = window.Razorpay;
  if (!Razorpay) {
    throw new Error('Razorpay Checkout is still loading. Please try again in a moment.');
  }

  const orderResponse = await api.post<{ success: boolean; data: RazorpayOrder }>(
    `/bookings/${eventId}`,
    { seatIds },
    `razorpay-order-${crypto.randomUUID()}`
  );
  const order = orderResponse.data;

  return new Promise<VerifiedBooking>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      callback();
    };

    const checkout = new Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: 'TicketBook',
      description: 'Movie and event tickets',
      order_id: order.orderId,
      handler: (payment) => {
        api.post<{ success: boolean; data: VerifiedBooking }>(
          `/bookings/${eventId}/verify-payment`,
          { seatIds, ...payment }
        ).then((response) => {
          finish(() => resolve(response.data));
        }).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : 'Payment verification failed';
          finish(() => reject(new Error(message)));
        });
      },
      modal: {
        ondismiss: () => finish(() => reject(new Error('Payment cancelled. Your seat hold remains active until it expires.'))),
      },
    });

    checkout.on('payment.failed', (response) => {
      const message = response.error?.description || 'Razorpay could not complete this payment';
      finish(() => reject(new Error(message)));
    });
    checkout.open();
  });
}
