import crypto from 'node:crypto';
import { CAPABILITY, ProviderError, fetchJson } from './base.mjs';

/**
 * eSewa ePay v2, implemented from eSewa's published developer documentation.
 *
 * Flow: the merchant builds a signed form and POSTs the customer's browser to
 *   {base}/api/epay/main/v2/form
 * Signature: base64( HMAC-SHA256( "total_amount=..,transaction_uuid=..,product_code=..", secret ) )
 * with signed_field_names exactly matching the order of the signed message.
 * Confirmation is a separate server-side status call:
 *   GET {base}/api/epay/transaction/status/?product_code=..&total_amount=..&transaction_uuid=..
 *
 * Amounts are sent in rupees with two decimals (eSewa's field format).
 */
const BASES = {
  sandbox: 'https://rc-epay.esewa.com.np',
  live: 'https://epay.esewa.com.np',
};

const STATUS_MAP = {
  COMPLETE: 'captured',
  PENDING: 'pending',
  AMBIGUOUS: 'pending',
  NOT_FOUND: 'failed',
  CANCELED: 'cancelled',
  FULL_REFUND: 'refunded',
};

const rupees = (minor) => (Number(minor) / 100).toFixed(2);

export const esewa = {
  id: 'esewa',
  displayName: 'eSewa',
  modes: ['sandbox', 'live'],
  methods: ['esewa_wallet'],
  status: 'ready',
  capabilities: { ...CAPABILITY, payments: true },

  async initiatePayment({ payment, order, credentials, returnUrl, failureUrl }) {
    const { product_code: productCode, secret_key: secret } = credentials;
    if (!productCode || !secret) {
      throw new ProviderError('provider_not_configured',
        'eSewa product code and secret key are not configured for this account.', { httpStatus: 400 });
    }
    const base = BASES[payment.mode] || BASES.sandbox;
    const total = rupees(payment.amount_minor);
    const uuid = order?.receipt || payment.id;
    const signedFields = 'total_amount,transaction_uuid,product_code';
    const message = `total_amount=${total},transaction_uuid=${uuid},product_code=${productCode}`;
    const signature = crypto.createHmac('sha256', secret).update(message).digest('base64');

    const fields = {
      amount: total,
      tax_amount: '0',
      total_amount: total,
      transaction_uuid: uuid,
      product_code: productCode,
      product_service_charge: '0',
      product_delivery_charge: '0',
      success_url: returnUrl,
      failure_url: failureUrl,
      signed_field_names: signedFields,
      signature,
    };

    return {
      providerReference: uuid,
      redirectUrl: `${base}/api/epay/main/v2/form`,
      method: 'POST',
      fields,
      expiresAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
      raw: { productCode, signedFields },
    };
  },

  async verifyPayment({ providerReference, payment, credentials }) {
    const { product_code: productCode, secret_key: secret } = credentials;
    const base = BASES[payment.mode] || BASES.sandbox;
    const url = `${base}/api/epay/transaction/status/?product_code=${encodeURIComponent(productCode)}`
      + `&total_amount=${encodeURIComponent(rupees(payment.amount_minor))}`
      + `&transaction_uuid=${encodeURIComponent(providerReference)}`;

    const { status, json, text } = await fetchJson(url, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    if (!json?.status) {
      throw new ProviderError('provider_error', `eSewa status check failed (HTTP ${status}).`,
        { retryable: true, details: { response: text?.slice(0, 400) } });
    }
    return {
      status: STATUS_MAP[String(json.status).toUpperCase()] || 'pending',
      providerReference,
      amountMinor: json.total_amount ? Math.round(Number(json.total_amount) * 100) : undefined,
      raw: json,
    };
  },

  async refundPayment() {
    throw new ProviderError('refund_not_supported',
      'eSewa does not expose a public refund API. Refunds are processed in the eSewa merchant portal and recorded in ZOOBI for reconciliation.',
      { httpStatus: 409 });
  },
};
