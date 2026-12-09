import { CAPABILITY } from './base.mjs';
import { prefixedId } from '../lib.mjs';

/**
 * Sandbox provider.
 *
 * Behaves like a real provider: it issues a reference, sends the customer to a
 * hosted page, and requires a server-side verification call before money is
 * recognised. It never touches real funds and every payment it creates is
 * stamped mode='sandbox'.
 *
 * Deterministic failure injection, so integrators can test unhappy paths:
 *   amount ending in .13  -> declined (insufficient_funds)
 *   amount ending in .77  -> declined (provider_timeout)
 */
export const sandbox = {
  id: 'sandbox',
  displayName: 'ZOOBI Sandbox',
  modes: ['sandbox'],
  methods: ['sandbox_card', 'sandbox_wallet'],
  status: 'ready',
  capabilities: { ...CAPABILITY, payments: true, refunds: true, partialRefunds: true, qr: true },

  async initiatePayment({ payment, order, webUrl }) {
    const reference = prefixedId('sbx', 20);
    return {
      providerReference: reference,
      redirectUrl: `${webUrl}/app/checkout.html?payment=${payment.id}&ref=${reference}`,
      method: 'GET',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      raw: { sandbox: true, reference },
    };
  },

  async verifyPayment({ payment, providerReference }) {
    const paisa = Number(payment.amount_minor);
    const tail = paisa % 100;
    if (tail === 13) return { status: 'failed', failureCode: 'insufficient_funds', failureReason: 'Sandbox decline: insufficient funds' };
    if (tail === 77) return { status: 'failed', failureCode: 'provider_timeout', failureReason: 'Sandbox decline: provider timeout' };
    return { status: 'captured', providerReference, method: 'sandbox_wallet' };
  },

  async refundPayment({ refund }) {
    return { status: 'processed', providerRefundId: prefixedId('sbxrf', 18) };
  },
};
