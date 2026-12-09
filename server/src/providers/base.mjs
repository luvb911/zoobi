/**
 * Provider adapter contract.
 *
 * Every adapter declares what it can actually do. Nothing is assumed to be
 * uniform across providers: a provider that cannot refund says so, and the
 * API refuses the operation instead of pretending.
 */
export class ProviderError extends Error {
  constructor(code, message, { retryable = false, httpStatus = 502, details } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = retryable;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export const CAPABILITY = {
  payments: false,
  refunds: false,
  partialRefunds: false,
  payouts: false,
  qr: false,
  subscriptions: false,
};

export function notIntegrated(id, displayName, reason, requires) {
  const fail = async () => {
    throw new ProviderError('provider_not_integrated',
      `${displayName} is not integrated yet: ${reason}`, { httpStatus: 503, details: { requires } });
  };
  return {
    id, displayName, modes: [], methods: [],
    capabilities: { ...CAPABILITY },
    status: 'not_integrated',
    reason, requires,
    initiatePayment: fail,
    verifyPayment: fail,
    refundPayment: fail,
  };
}

export async function fetchJson(url, { method = 'GET', headers = {}, body, timeoutMs = 15000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new ProviderError('provider_unreachable',
      `Could not reach the provider (${err.name}).`, { retryable: true, httpStatus: 502 });
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }
  return { status: res.status, ok: res.ok, json, text };
}
