import { CAPABILITY, ProviderError, fetchJson } from './base.mjs';

/**
 * Khalti Payment Gateway (KPG-2), implemented from Khalti's published
 * ePayment documentation:
 *   initiate: POST {base}/epayment/initiate/   Authorization: Key <secret_key>
 *   lookup:   POST {base}/epayment/lookup/     { pidx }
 * Amounts are sent in paisa (integer). Sandbox base: https://dev.khalti.com/api/v2/
 *
 * Refunds: Khalti's public ePayment docs describe a refund API behind merchant
 * enablement. We do not assume it is enabled, so refunds are reported as
 * unsupported by this adapter and must be handled in the Khalti dashboard until
 * the merchant's account has refund access confirmed.
 */
const BASES = {
  sandbox: 'https://dev.khalti.com/api/v2',
  live: 'https://khalti.com/api/v2',
};

const STATUS_MAP = {
  Completed: 'captured',
  Pending: 'pending',
  Initiated: 'pending',
  Refunded: 'refunded',
  Expired: 'failed',
  'User canceled': 'cancelled',
  'User cancelled': 'cancelled',
};

export const khalti = {
  id: 'khalti',
  displayName: 'Khalti',
  modes: ['sandbox', 'live'],
  methods: ['khalti_wallet', 'mobile_banking', 'ebanking', 'connectips'],
  status: 'ready',
  capabilities: { ...CAPABILITY, payments: true, partialRefunds: false },

  async initiatePayment({ payment, order, credentials, returnUrl, webUrl }) {
    const secret = credentials.secret_key;
    if (!secret) throw new ProviderError('provider_not_configured', 'Khalti secret key is not configured for this account.', { httpStatus: 400 });
    const base = BASES[payment.mode] || BASES.sandbox;

    const { status, json, text } = await fetchJson(`${base}/epayment/initiate/`, {
      method: 'POST',
      headers: { Authorization: `key ${secret}`, 'Content-Type': 'application/json' },
      body: {
        return_url: returnUrl,
        website_url: webUrl,
        amount: Number(payment.amount_minor),
        purchase_order_id: order?.receipt || payment.id,
        purchase_order_name: order?.description || 'ZOOBI payment',
        customer_info: {
          name: payment.customer_name || 'ZOOBI customer',
          email: payment.customer_email || 'customer@example.com',
          phone: payment.customer_phone || '9800000000',
        },
      },
    });

    if (!json?.pidx) {
      throw new ProviderError('provider_error',
        `Khalti rejected the payment request (HTTP ${status}).`,
        { httpStatus: 502, details: { response: json ?? text?.slice(0, 400) } });
    }
    return {
      providerReference: json.pidx,
      redirectUrl: json.payment_url,
      method: 'GET',
      expiresAt: json.expires_at,
      raw: json,
    };
  },

  async verifyPayment({ providerReference, payment }) {
    const base = BASES[payment.mode] || BASES.sandbox;
    const secret = payment.credentials?.secret_key;
    const { status, json, text } = await fetchJson(`${base}/epayment/lookup/`, {
      method: 'POST',
      headers: { Authorization: `key ${secret}`, 'Content-Type': 'application/json' },
      body: { pidx: providerReference },
    });
    if (!json?.status) {
      throw new ProviderError('provider_error', `Khalti lookup failed (HTTP ${status}).`,
        { retryable: true, details: { response: text?.slice(0, 400) } });
    }
    return {
      status: STATUS_MAP[json.status] || 'pending',
      providerReference,
      method: json.idx ? 'khalti_wallet' : undefined,
      amountMinor: Number(json.total_amount ?? payment.amount_minor),
      raw: json,
    };
  },

  async refundPayment() {
    throw new ProviderError('refund_not_supported',
      'Khalti refunds are not enabled through this adapter. Process the refund in the Khalti merchant dashboard and record it here.',
      { httpStatus: 409 });
  },
};
