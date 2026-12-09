/**
 * Demo workspace dataset.
 *
 * Used only when no API is reachable. Every screen that renders this data shows
 * a "Demo workspace" banner. It is generated locally, never presented as real
 * money, and no write operation is simulated as if it succeeded.
 */
(function () {
  let seed = 20261209;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const int = (a, b) => Math.floor(a + rnd() * (b - a));

  const NAMES = ['Sita Rai', 'Bikash Gurung', 'Prakash Thapa', 'Maya Tamang', 'Sunil Karki', 'Rojina Shrestha',
    'Anil Maharjan', 'Kritika Poudel', 'Dipesh Adhikari', 'Nisha Bhandari', 'Sujan Lama', 'Aayush Basnet'];
  const ITEMS = ['Cotton Kurta — Indigo', 'Pashmina Shawl', 'Dhaka Topi', 'Hemp Tote Bag', 'Handwoven Jacket',
    'Merino Beanie', 'Linen Shirt', 'Silk Scarf', 'Felt Slippers', 'Bamboo Notebook'];
  const METHODS = ['khalti_wallet', 'esewa_wallet', 'sandbox_wallet', 'mobile_banking'];

  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5);
    days.push(d.toISOString().slice(0, 10));
  }

  const payments = [];
  for (let i = 0; i < 58; i++) {
    const day = days[int(0, days.length)];
    const amount = int(9, 420) * 100 + pick([0, 0, 0, 50]);
    const failed = rnd() < 0.11;
    const refunded = !failed && rnd() < 0.07;
    const fee = Math.round(amount * 0.02);
    payments.push({
      id: `pay_demo${String(i).padStart(4, '0')}`,
      amount_minor: amount,
      fee_minor: failed ? 0 : fee,
      net_minor: failed ? 0 : amount - fee,
      currency: 'NPR',
      status: failed ? 'failed' : refunded ? 'refunded' : 'captured',
      method: failed ? null : pick(METHODS),
      provider: pick(['sandbox', 'sandbox', 'khalti', 'esewa']),
      mode: 'sandbox',
      created_at: `${day}T${String(int(7, 20)).padStart(2, '0')}:${String(int(0, 59)).padStart(2, '0')}:00Z`,
      captured_at: failed ? null : `${day}T${String(int(7, 20)).padStart(2, '0')}:30:00Z`,
      failure_reason: failed ? 'Insufficient funds' : null,
      receipt: `rcpt_demo${String(i).padStart(3, '0')}`,
      description: pick(ITEMS),
      customer_name: pick(NAMES),
      customer_email: null,
    });
  }
  payments.sort((a, b) => b.created_at.localeCompare(a.created_at));

  const captured = payments.filter((p) => p.status !== 'failed');
  const series = days.map((d) => {
    const day = payments.filter((p) => p.created_at.startsWith(d) && p.status !== 'failed');
    return { day: d, gross_minor: day.reduce((a, b) => a + b.amount_minor, 0), fee_minor: day.reduce((a, b) => a + b.fee_minor, 0), count: day.length };
  });
  const methodTotals = {};
  for (const p of captured) methodTotals[p.method] = (methodTotals[p.method] || 0) + p.amount_minor;

  const summary = {
    range_days: 30,
    collected_minor: captured.reduce((a, b) => a + b.amount_minor, 0),
    fees_minor: captured.reduce((a, b) => a + b.fee_minor, 0),
    refunded_minor: payments.filter((p) => p.status === 'refunded').reduce((a, b) => a + b.amount_minor, 0),
    refund_count: payments.filter((p) => p.status === 'refunded').length,
    payouts_minor: 1_250_000, payout_count: 1,
    successful: payments.filter((p) => p.status === 'captured').length,
    failed: payments.filter((p) => p.status === 'failed').length,
    pending: 0,
    pending_settlement_minor: captured.filter((p) => p.status === 'captured').reduce((a, b) => a + b.net_minor, 0),
    pending_settlement_count: 1,
    balance_pending_minor: captured.filter((p) => p.status === 'captured').reduce((a, b) => a + b.net_minor, 0),
    balance_wallet_minor: 3_750_000,
    series,
    methods: Object.entries(methodTotals).map(([method, gross_minor]) => ({ method, gross_minor, count: 0 })).sort((a, b) => b.gross_minor - a.gross_minor),
    recent: payments.slice(0, 8),
  };

  const links = [
    { id: 'pl_demo1', short_code: 'kt8m2qpa', title: 'Pashmina Shawl — Winter Drop', amount_minor: 480000, currency: 'NPR', status: 'active', payments_count: 0, max_payments: 1, created_at: days[24] + 'T10:12:00Z' },
    { id: 'pl_demo2', short_code: 'r7xp4nzc', title: 'Custom order deposit', amount_minor: null, currency: 'NPR', status: 'active', payments_count: 3, max_payments: 10, created_at: days[18] + 'T15:40:00Z' },
    { id: 'pl_demo3', short_code: 'b3wq9dte', title: 'Dhaka Topi — preorder', amount_minor: 125000, currency: 'NPR', status: 'paid', payments_count: 1, max_payments: 1, created_at: days[9] + 'T09:02:00Z' },
  ].map((l) => ({ ...l, url: `${location.origin}${location.pathname.replace(/app\/.*$/, '')}app/pay.html?c=${l.short_code}` }));

  const payouts = [
    { id: 'po_demo1', reference: 'po_9f3kd82la', beneficiary_name: 'Himalayan Threads — Nabil Bank', account_number: '0112345678901', bank_code: 'NABIL', amount_minor: 1250000, currency: 'NPR', status: 'completed', mode: 'sandbox', narration: 'Weekly supplier settlement', created_at: days[12] + 'T11:00:00Z' },
    { id: 'po_demo2', reference: 'po_2m8fh31bc', beneficiary_name: 'Himalayan Threads — Nabil Bank', account_number: '0112345678901', bank_code: 'NABIL', amount_minor: 640000, currency: 'NPR', status: 'pending_approval', mode: 'sandbox', narration: 'Fabric supplier', created_at: days[1] + 'T16:20:00Z' },
  ];

  const settlements = [
    { id: 'st_demo1', provider: 'khalti', gross_minor: 1840000, fee_minor: 36800, net_minor: 1803200, status: 'settled', expected_at: days[4], settled_at: days[3] + 'T06:00:00Z', bank_reference: 'STL-4F21A9C3', created_at: days[6] + 'T00:00:00Z' },
    { id: 'st_demo2', provider: 'esewa', gross_minor: 960000, fee_minor: 19200, net_minor: 940800, status: 'in_transit', expected_at: days[28], settled_at: null, bank_reference: null, created_at: days[27] + 'T00:00:00Z' },
  ];

  const customers = NAMES.slice(0, 8).map((n, i) => ({
    id: `cus_demo${i}`, name: n, email: `${n.split(' ')[0].toLowerCase()}@example.com`, phone: `98${int(10000000, 99999999)}`,
    lifetime_minor: int(2, 40) * 10000, payments_count: int(1, 6), created_at: days[int(0, 20)],
  }));

  const beneficiaries = [
    { id: 'ben_demo1', name: 'Himalayan Threads — Nabil Bank', type: 'bank', account_number: '0112345678901', bank_code: 'NABIL', branch: 'Lazimpat', status: 'active' },
    { id: 'ben_demo2', name: 'Supplier — Ramesh Textiles', type: 'bank', account_number: '0298765432101', bank_code: 'NIC', branch: 'Balaju', status: 'active' },
  ];

  const apiKeys = [
    { id: 'key_demo1', name: 'Default test key', key_prefix: 'sk_test_demo', mode: 'test', created_at: days[25], last_used_at: days[0], revoked_at: null },
  ];

  const webhooks = [
    { id: 'wh_demo1', url: 'https://himalayan-threads.example/api/zoobi/webhook', events: ['payment.captured', 'refund.processed'], status: 'active', description: 'Order fulfilment', created_at: days[20] },
  ];

  const webhookEvents = payments.slice(0, 6).map((p, i) => ({
    id: `evt_demo${i}`, event_type: 'payment.captured', status: i === 0 ? 'failed' : 'delivered',
    attempts: i === 0 ? 2 : 1, last_status_code: i === 0 ? 500 : 200, last_error: i === 0 ? 'HTTP 500' : null,
    next_attempt_at: null, delivered_at: i === 0 ? null : p.created_at, created_at: p.created_at,
    url: 'https://himalayan-threads.example/api/zoobi/webhook',
  }));

  const team = {
    members: [
      { id: 'mem_demo1', role: 'owner', status: 'active', email: 'demo@zoobi.test', name: 'Anisha Shrestha', created_at: days[29], last_login_at: days[0] },
      { id: 'mem_demo2', role: 'finance', status: 'active', email: 'accounts@himalayan-threads.example', name: 'Bina Karki', created_at: days[14], last_login_at: days[2] },
    ],
    invites: [],
  };

  const auditLogs = [
    { id: 'a1', action: 'payment.captured', actor_email: 'system', created_at: payments[0].created_at, metadata: { amount_minor: payments[0].amount_minor } },
    { id: 'a2', action: 'refund.created', actor_email: 'demo@zoobi.test', created_at: payments[2].created_at, metadata: { amount_minor: 50000 } },
    { id: 'a3', action: 'api_key.created', actor_email: 'demo@zoobi.test', created_at: days[25], metadata: { mode: 'test' } },
    { id: 'a4', action: 'payout.completed', actor_email: 'demo@zoobi.test', created_at: days[12], metadata: { amount_minor: 1250000 } },
  ];

  const refunds = payments.filter((p) => p.status === 'refunded').map((p, i) => ({
    id: `rf_demo${i}`, payment_id: p.id, amount_minor: p.amount_minor, reason: pick(['Customer cancelled the order', 'Item arrived damaged']),
    status: 'processed', created_at: p.created_at, receipt: p.receipt, method: p.method, provider: p.provider,
  }));

  window.ZOOBI_DEMO = {
    merchant: { id: 'demo', name: 'Himalayan Threads', slug: 'himalayan-threads', status: 'sandbox', live_enabled: false, currency: 'NPR', fee_bps: 200, fee_fixed_minor: 0 },
    summary, payments, links, payouts, settlements, customers, beneficiaries, apiKeys, webhooks, webhookEvents, team, auditLogs, refunds,
    providers: [
      { id: 'sandbox', displayName: 'ZOOBI Sandbox', status: 'ready', modes: ['sandbox'], capabilities: { payments: true, refunds: true } },
      { id: 'khalti', displayName: 'Khalti', status: 'ready', modes: ['sandbox', 'live'], capabilities: { payments: true } },
      { id: 'esewa', displayName: 'eSewa', status: 'ready', modes: ['sandbox', 'live'], capabilities: { payments: true } },
      { id: 'fonepay', displayName: 'Fonepay', status: 'not_integrated', modes: [], capabilities: {}, reason: 'Requires a signed merchant agreement and DV secret from Fonepay.', requires: ['merchant onboarding with Fonepay'] },
      { id: 'connectips', displayName: 'ConnectIPS', status: 'not_integrated', modes: [], capabilities: {}, reason: 'Merchant access is issued by NCHL to onboarded institutions.', requires: ['NCHL institutional onboarding'] },
    ],
  };
})();
