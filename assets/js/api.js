/**
 * ZOOBI API client.
 *
 * Talks to the real API when one is configured and reachable. Otherwise it
 * falls back to a clearly labelled demo workspace for read-only browsing.
 */
(function () {
  const cfg = window.ZOOBI_CONFIG || {};
  const store = {
    get token() { return localStorage.getItem('zoobi_token'); },
    set token(v) { v ? localStorage.setItem('zoobi_token', v) : localStorage.removeItem('zoobi_token'); },
    get refresh() { return localStorage.getItem('zoobi_refresh'); },
    set refresh(v) { v ? localStorage.setItem('zoobi_refresh', v) : localStorage.removeItem('zoobi_refresh'); },
    get merchant() { return localStorage.getItem('zoobi_merchant'); },
    set merchant(v) { v ? localStorage.setItem('zoobi_merchant', v) : localStorage.removeItem('zoobi_merchant'); },
  };

  const state = { mode: 'unknown', apiBase: cfg.apiBase || '' };

  class ApiError extends Error {
    constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
  }

  async function detect() {
    if (state.mode !== 'unknown') return state.mode;
    if (!state.apiBase) { state.mode = cfg.demoAllowed ? 'demo' : 'offline'; return state.mode; }
    try {
      const res = await fetch(`${state.apiBase}/health`, { signal: AbortSignal.timeout(3500) });
      state.mode = res.ok ? 'live' : (cfg.demoAllowed ? 'demo' : 'offline');
    } catch { state.mode = cfg.demoAllowed ? 'demo' : 'offline'; }
    return state.mode;
  }

  async function raw(path, { method = 'GET', body, headers = {}, auth = true } = {}) {
    const res = await fetch(`${state.apiBase}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(auth && store.token ? { authorization: `Bearer ${store.token}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    if (!res.ok) {
      const err = json?.error || {};
      throw new ApiError(res.status, err.code || 'error', err.message || `Request failed (${res.status})`, err.details);
    }
    return json;
  }

  /* --------------------------------------------------------- demo router --- */
  function demoGet(path) {
    const D = window.ZOOBI_DEMO;
    const p = path.replace(/^\/api\/merchants\/[^/]+/, '').split('?')[0];
    if (p === '/dashboard') return D.summary;
    if (p === '/payments') return { data: D.payments, total: D.payments.length };
    if (p === '/payment-links') return { data: D.links };
    if (p === '/customers') return { data: D.customers };
    if (p === '/payouts') return { data: D.payouts };
    if (p === '/beneficiaries') return { data: D.beneficiaries };
    if (p === '/refunds') return { data: D.refunds };
    if (p === '/settlements') return { data: D.settlements };
    if (p === '/api-keys') return { data: D.apiKeys };
    if (p === '/webhooks') return { data: D.webhooks };
    if (p === '/webhooks/events') return { data: D.webhookEvents };
    if (p === '/team') return D.team;
    if (p === '/audit-logs') return { data: D.auditLogs };
    if (p === '/providers') return { available: D.providers, configured: [{ provider: 'sandbox', mode: 'sandbox', status: 'active' }] };
    if (p === '/balance') return { pending_minor: D.summary.balance_pending_minor, wallet_minor: D.summary.balance_wallet_minor };
    if (p === '/reconciliation') return {
      by_provider: Object.values(D.payments.reduce((acc, x) => {
        acc[x.provider] = acc[x.provider] || { provider: x.provider, count: 0, gross: 0, fee: 0, net: 0, unsettled: 0 };
        acc[x.provider].count += 1; acc[x.provider].gross += x.amount_minor; acc[x.provider].fee += x.fee_minor; acc[x.provider].net += x.net_minor;
        return acc;
      }, {})),
      settlements: { settled: 1803200, in_transit: 940800 },
    };
    if (p === '/ledger') return { data: D.payments.slice(0, 12).map((x) => ({
      id: x.id, kind: 'payment_captured', description: `Payment captured ${x.amount_minor} paisa, fee ${x.fee_minor}`,
      reference_type: 'payment', reference_id: x.id, created_at: x.created_at,
      entries: [{ code: 'provider_receivable', direction: 'debit', amount_minor: x.amount_minor },
        { code: 'merchant_pending', direction: 'credit', amount_minor: x.amount_minor },
        { code: 'merchant_pending', direction: 'debit', amount_minor: x.fee_minor },
        { code: 'platform_fee_revenue', direction: 'credit', amount_minor: x.fee_minor }],
    })) };
    if (p === '/kyc') return { submissions: [], documents: [] };
    if (p === '/orders') return { data: [] };
    return {};
  }

  const api = {
    store,
    state,
    detect,
    get mode() { return state.mode; },
    setApiBase(base) {
      state.apiBase = base;
      state.mode = 'unknown';
      localStorage.setItem('zoobi_api_base', base || '');
      cfg.apiBase = base;
    },

    async get(path) {
      const mode = await detect();
      if (mode === 'live') return raw(path);
      if (mode === 'demo') return demoGet(path);
      throw new ApiError(0, 'offline', 'No API is configured.');
    },

    async post(path, body, opts = {}) {
      const mode = await detect();
      if (mode === 'live') return raw(path, { method: 'POST', body, ...opts });
      throw new ApiError(0, 'demo_readonly', 'Demo workspace: connect the API to make real changes.');
    },

    async patch(path, body) {
      const mode = await detect();
      if (mode === 'live') return raw(path, { method: 'PATCH', body });
      throw new ApiError(0, 'demo_readonly', 'Demo workspace: connect the API to make real changes.');
    },

    async del(path) {
      const mode = await detect();
      if (mode === 'live') return raw(path, { method: 'DELETE' });
      throw new ApiError(0, 'demo_readonly', 'Demo workspace: connect the API to make real changes.');
    },

    async login(email, password, mfaCode) {
      const mode = await detect();
      if (mode !== 'live') throw new ApiError(0, 'demo_readonly', 'Sign-in needs a running ZOOBI API.');
      const res = await raw('/api/auth/login', { method: 'POST', body: { email, password, mfa_code: mfaCode }, auth: false });
      store.token = res.access_token;
      store.refresh = res.refresh_token;
      return res;
    },

    async signup(email, password, name) {
      const mode = await detect();
      if (mode !== 'live') throw new ApiError(0, 'demo_readonly', 'Sign-up needs a running ZOOBI API.');
      const res = await raw('/api/auth/signup', { method: 'POST', body: { email, password, name }, auth: false });
      store.token = res.access_token;
      store.refresh = res.refresh_token;
      return res;
    },

    async me() {
      const mode = await detect();
      if (mode === 'demo') return { user: { email: 'demo@zoobi.test', name: 'Demo workspace' }, merchants: [window.ZOOBI_DEMO.merchant] };
      return raw('/api/auth/me');
    },

    async ensureMerchant() {
      const me = await api.me();
      const list = me.merchants || [];
      if (!list.length) return null;
      const saved = store.merchant;
      const chosen = list.find((m) => m.id === saved) || list[0];
      store.merchant = chosen.id;
      return chosen;
    },

    logout() { store.token = null; store.refresh = null; },
    ApiError,
  };

  window.API = api;
})();
