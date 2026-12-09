/**
 * ZOOBI merchant dashboard.
 * Hash-routed single page app. Every figure comes from the API; when no API is
 * reachable the workspace runs read-only on clearly labelled demo data.
 */
(function () {
  const { icon, npr, compact, esc, badge, date, toast, copy, modal, barChart, donut, emptyState, notice } = window.ZUI;
  const $ = (id) => document.getElementById(id);
  const view = $('view');

  const state = {
    merchant: null,
    me: null,
    route: 'overview',
    demo: false,
    filters: { days: 30, status: '', q: '', provider: '' },
  };

  /* ------------------------------------------------------------ navigation */
  const NAV = [
    { group: 'Money in' },
    { id: 'overview', label: 'Overview', icon: 'overview' },
    { id: 'payments', label: 'Payments', icon: 'payments' },
    { id: 'transactions', label: 'Transactions', icon: 'transactions' },
    { id: 'links', label: 'Payment links', icon: 'links' },
    { id: 'qr', label: 'QR payments', icon: 'qr' },
    { id: 'customers', label: 'Customers', icon: 'customers' },
    { id: 'invoices', label: 'Invoices', icon: 'invoices' },
    { id: 'subscriptions', label: 'Subscriptions', icon: 'subscriptions' },
    { group: 'Money out' },
    { id: 'payouts', label: 'Payouts', icon: 'payouts' },
    { id: 'beneficiaries', label: 'Beneficiaries', icon: 'beneficiaries' },
    { id: 'refunds', label: 'Refunds', icon: 'refunds' },
    { id: 'settlements', label: 'Settlements', icon: 'settlements' },
    { id: 'reconciliation', label: 'Reconciliation', icon: 'reconciliation' },
    { group: 'Platform' },
    { id: 'reports', label: 'Reports', icon: 'reports' },
    { id: 'ledger', label: 'Ledger', icon: 'shield' },
    { id: 'api-keys', label: 'API keys', icon: 'keys' },
    { id: 'webhooks', label: 'Webhooks', icon: 'webhooks' },
    { id: 'team', label: 'Team', icon: 'team' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
    { id: 'kyc', label: 'Verification', icon: 'users' },
    { id: 'audit', label: 'Audit log', icon: 'clock' },
    { id: 'help', label: 'Help center', icon: 'help' },
  ];

  const TITLES = Object.fromEntries(NAV.filter((n) => n.id).map((n) => [n.id, n.label]));

  function paintNav() {
    $('navList').innerHTML = NAV.map((n) => n.group
      ? `<div class="side-group">${n.group}</div>`
      : `<a href="#/${n.id}" data-route="${n.id}" class="${state.route === n.id ? 'active' : ''}">${icon(n.icon, 17)}<span>${n.label}</span></a>`
    ).join('');
  }

  /* --------------------------------------------------------------- helpers */
  const api = (path, opts) => window.API.get(`/api/merchants/${state.merchant.id}${path}`, opts);
  const post = (path, body, headers) => window.API.post(`/api/merchants/${state.merchant.id}${path}`, body, { headers });

  function setBanner() {
    if (!state.demo) { $('banner').innerHTML = ''; return; }
    $('banner').innerHTML = `<div style="padding:12px clamp(16px,3vw,30px) 0">
      ${notice('<strong>Demo workspace.</strong> These are generated sample records, not real money. No changes are saved and no payment is processed. Point <span class="mono">ZOOBI_CONFIG.apiBase</span> at a running ZOOBI API to use your own data.', 'info')}
    </div>`;
  }

  function stat(label, value, delta, opts = {}) {
    return `<div class="stat">
      <div class="stat-label">${esc(label)}${opts.hint ? `<span title="${esc(opts.hint)}" style="cursor:help;opacity:.6">ⓘ</span>` : ''}</div>
      <div class="stat-value" style="${opts.mono ? 'font-family:var(--mono);font-size:1.15rem' : ''}">${value}</div>
      ${delta ? `<div class="stat-delta ${opts.tone || ''}">${delta}</div>` : ''}
    </div>`;
  }

  function table(headers, rows, opts = {}) {
    if (!rows.length) return emptyState(opts.empty || 'Nothing here yet');
    return `<div class="table-wrap"><table>
      <thead><tr>${headers.map((h) => `<th class="${h.num ? 'num' : ''}">${esc(h.label)}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table></div>`;
  }

  function errorBox(err) {
    return `<div class="card" style="border-color:rgba(255,107,90,.3)">
      <div class="row" style="color:var(--danger)">${icon('alert', 18)}<strong>${esc(err.message || 'Something went wrong')}</strong></div>
      ${err.details ? `<pre class="mono tiny" style="margin-top:12px;color:var(--gray);white-space:pre-wrap">${esc(JSON.stringify(err.details, null, 2))}</pre>` : ''}
      <p class="tiny dim" style="margin:12px 0 0">${err.code === 'demo_readonly' ? 'This workspace is read-only. Connect the API to make changes.' : 'Nothing was changed.'}</p>
    </div>`;
  }

  async function load(fn) {
    view.innerHTML = `<div class="empty">Loading…</div>`;
    try { await fn(); }
    catch (err) { view.innerHTML = errorBox(err); }
  }

  /* -------------------------------------------------------------- overview */
  async function viewOverview() {
    const d = await api(`/dashboard?days=${state.filters.days}`);
    const successRate = d.successful + d.failed > 0 ? Math.round((d.successful / (d.successful + d.failed)) * 100) : null;
    view.innerHTML = `
      <div class="between" style="margin-bottom:18px">
        <div class="row">
          <select id="rangeSel" style="width:auto;padding:8px 12px;font-size:.85rem">
            ${[7, 30, 90].map((n) => `<option value="${n}" ${state.filters.days === n ? 'selected' : ''}>Last ${n} days</option>`).join('')}
          </select>
          <span class="tiny dim">${d.successful} successful · ${d.failed} failed${successRate !== null ? ` · ${successRate}% success` : ''}</span>
        </div>
        <div class="row">
          <button class="btn btn-ghost btn-sm" id="quickLink">${icon('links', 15)} New payment link</button>
          <button class="btn btn-primary btn-sm" id="quickPay">${icon('plus', 15)} Take a test payment</button>
        </div>
      </div>

      <div class="stats" style="margin-bottom:16px">
        ${stat('Collected', npr(d.collected_minor), `last ${d.range_days} days`)}
        ${stat('Available to settle', npr(d.pending_settlement_minor), `${d.pending_settlement_count} settlement${d.pending_settlement_count === 1 ? '' : 's'} pending`, { hint: 'Captured money the provider has not yet paid to your bank.' })}
        ${stat('Fees', npr(d.fees_minor), 'platform fees on captured payments')}
        ${stat('Refunded', npr(d.refunded_minor), `${d.refund_count} refund${d.refund_count === 1 ? '' : 's'}`)}
      </div>

      <div class="grid g2" style="margin-bottom:16px">
        <div class="chart-card">
          <div class="chart-head"><h3>Volume</h3><span class="tiny dim">gross captured per day</span></div>
          ${barChart(d.series)}
        </div>
        <div class="chart-card">
          <div class="chart-head"><h3>Payment methods</h3><span class="tiny dim">share of volume</span></div>
          ${donut(d.methods)}
        </div>
      </div>

      <div class="stats" style="margin-bottom:16px">
        ${stat('Successful', String(d.successful), 'captured payments')}
        ${stat('Failed', String(d.failed), 'declined or errored')}
        ${stat('Payouts sent', npr(d.payouts_minor), `${d.payout_count} completed`)}
        ${stat('Sandbox wallet', npr(d.balance_wallet_minor), 'test funds only', { hint: 'Sandbox wallet is test money. Live payouts need a partner.' })}
      </div>

      <div class="between" style="margin-bottom:12px"><h3 style="font-size:1rem">Recent activity</h3>
        <a class="tiny lime" href="#/payments">View all payments →</a></div>
      ${table([
        { label: 'Payment' }, { label: 'Customer' }, { label: 'Method' }, { label: 'Status' },
        { label: 'Amount', num: true }, { label: 'When' },
      ], d.recent.map((p) => `<tr>
        <td class="mono"><a href="#/payments" style="color:var(--lime)">${esc((p.receipt || p.id).slice(0, 18))}</a></td>
        <td>${esc(p.customer_name || '—')}</td>
        <td class="tiny">${esc((p.method || p.provider || '—').replace(/_/g, ' '))}</td>
        <td>${badge(p.status)}</td>
        <td class="num">${npr(p.amount_minor)}</td>
        <td class="tiny dim">${date(p.created_at)}</td>
      </tr>`), { empty: 'No payments yet. Take a test payment to see the whole flow.' })}`;

    $('rangeSel').onchange = (e) => { state.filters.days = Number(e.target.value); viewOverview(); };
    $('quickPay').onclick = takeTestPayment;
    $('quickLink').onclick = createLinkFlow;
  }

  /* ------------------------------------------------------- take a payment */
  function takeTestPayment() {
    modal(`<h3>Take a test payment</h3>
      <p class="tiny dim" style="margin-bottom:18px">Creates an order, starts a sandbox payment and sends you to the hosted checkout. Use an amount ending in .13 to test a decline.</p>
      <div class="field"><label>Amount (NPR)</label><input id="tpAmount" type="number" step="0.01" min="1" value="1500"></div>
      <div class="field"><label>Description</label><input id="tpDesc" value="Test order" maxlength="120"></div>
      <div class="field"><label>Provider</label><select id="tpProvider">
        <option value="sandbox">ZOOBI Sandbox</option>
        <option value="khalti">Khalti (needs your keys)</option>
        <option value="esewa">eSewa (needs your keys)</option>
      </select></div>
      <p class="error-text" id="tpError"></p>
      <div class="row" style="justify-content:flex-end;margin-top:8px">
        <button class="btn btn-ghost btn-sm" data-close>Cancel</button>
        <button class="btn btn-primary btn-sm" id="tpGo">Create and pay</button>
      </div>`, {
      onMount(el, close) {
        el.querySelector('#tpGo').onclick = async () => {
          const btn = el.querySelector('#tpGo');
          btn.disabled = true; btn.textContent = 'Creating…';
          try {
            const rupees = Number(el.querySelector('#tpAmount').value);
            const order = await post('/orders', {
              amount: rupees, description: el.querySelector('#tpDesc').value,
            });
            const started = await post('/payments', {
              order_id: order.order.id, provider: el.querySelector('#tpProvider').value,
            });
            close();
            if (started.redirect) {
              toast('Payment started');
              location.href = started.redirect;
            } else {
              toast('Payment created');
              viewOverview();
            }
          } catch (err) {
            el.querySelector('#tpError').textContent = err.message;
            btn.disabled = false; btn.textContent = 'Create and pay';
          }
        };
      },
    });
  }

  /* -------------------------------------------------------------- payments */
  async function viewPayments() {
    const q = new URLSearchParams();
    q.set('limit', '50');
    if (state.filters.status) q.set('status', state.filters.status);
    if (state.filters.provider) q.set('provider', state.filters.provider);
    if (state.filters.q) q.set('q', state.filters.q);
    const res = await api(`/payments?${q.toString()}`);

    view.innerHTML = `
      <div class="toolbar">
        <input id="fq" placeholder="Search receipt, customer, id" value="${esc(state.filters.q)}">
        <select id="fstatus">
          <option value="">All statuses</option>
          ${['captured', 'pending', 'failed', 'refunded', 'partially_refunded'].map((s) => `<option value="${s}" ${state.filters.status === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}
        </select>
        <select id="fprovider">
          <option value="">All providers</option>
          ${['sandbox', 'khalti', 'esewa'].map((s) => `<option value="${s}" ${state.filters.provider === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <button class="btn btn-ghost btn-sm" id="exportBtn">${icon('download', 15)} CSV</button>
        <span class="tiny dim" style="margin-left:auto">${res.total ?? res.data.length} payment${(res.total ?? res.data.length) === 1 ? '' : 's'}</span>
      </div>
      ${table([
        { label: 'Payment' }, { label: 'Customer' }, { label: 'Provider' }, { label: 'Status' },
        { label: 'Amount', num: true }, { label: 'Fee', num: true }, { label: 'When' }, { label: '' },
      ], res.data.map((p) => `<tr>
        <td class="mono">${esc((p.receipt || p.id).slice(0, 20))}</td>
        <td>${esc(p.customer_name || '—')}<div class="tiny dim">${esc(p.description || '')}</div></td>
        <td class="tiny">${esc(p.provider)}${p.mode === 'sandbox' ? ' <span class="badge" style="font-size:.6rem">test</span>' : ''}</td>
        <td>${badge(p.status)}</td>
        <td class="num">${npr(p.amount_minor)}</td>
        <td class="num dim">${npr(p.fee_minor)}</td>
        <td class="tiny dim">${date(p.created_at)}</td>
        <td><button class="btn btn-ghost btn-sm" data-open="${p.id}">Open</button></td>
      </tr>`), { empty: 'No payments match this filter.' })}`;

    const reload = () => { state.filters.q = $('fq').value; state.filters.status = $('fstatus').value; state.filters.provider = $('fprovider').value; viewPayments(); };
    let timer;
    $('fq').oninput = () => { clearTimeout(timer); timer = setTimeout(reload, 350); };
    $('fstatus').onchange = reload;
    $('fprovider').onchange = reload;
    $('exportBtn').onclick = async () => {
      try {
        const csv = await window.API.get(`/api/merchants/${state.merchant.id}/reports/transactions.csv`);
        if (typeof csv === 'string' || csv.raw) {
          const blob = new Blob([csv.raw ?? csv], { type: 'text/csv' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = 'zoobi-transactions.csv'; a.click();
        } else toast('Export needs the API', 'err');
      } catch { toast('Export needs a running API', 'err'); }
    };
    view.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => openPayment(b.dataset.open); });
  }

  async function openPayment(id) {
    try {
      const res = await api(`/payments/${id}`);
      const p = res.payment;
      const refundable = p.amount_minor - (res.refunds || []).reduce((a, r) => a + (r.status !== 'failed' ? r.amount_minor : 0), 0);
      modal(`<div class="between" style="margin-bottom:14px">
          <h3 style="font-size:1.1rem">Payment</h3>${badge(p.status)}
        </div>
        <div class="copy-row" style="margin-bottom:16px"><span>${esc(p.id)}</span><button data-copy="${esc(p.id)}">Copy</button></div>
        <div class="grid g2" style="gap:10px;margin-bottom:16px">
          <div class="card-flat"><div class="tiny dim">Amount</div><div style="font-weight:700;margin-top:4px">${npr(p.amount_minor)}</div></div>
          <div class="card-flat"><div class="tiny dim">Fee</div><div style="font-weight:700;margin-top:4px">${npr(p.fee_minor)}</div></div>
          <div class="card-flat"><div class="tiny dim">Net</div><div style="font-weight:700;margin-top:4px">${npr(p.net_minor)}</div></div>
          <div class="card-flat"><div class="tiny dim">Method</div><div style="font-weight:700;margin-top:4px">${esc((p.method || p.provider || '—').replace(/_/g, ' '))}</div></div>
        </div>
        <div class="tiny" style="display:grid;gap:6px;color:var(--gray);margin-bottom:16px">
          <div>Customer: ${esc(p.customer_name || '—')}</div>
          <div>Description: ${esc(p.description || '—')}</div>
          <div>Created: ${date(p.created_at)}</div>
          ${p.captured_at ? `<div>Captured: ${date(p.captured_at)}</div>` : ''}
          ${p.failure_reason ? `<div style="color:var(--danger)">Failure: ${esc(p.failure_reason)}</div>` : ''}
        </div>
        ${(res.attempts || []).length ? `<h4 style="font-size:.85rem;margin-bottom:8px">Attempts</h4>
          <div class="tiny mono" style="display:grid;gap:4px;color:var(--gray);margin-bottom:16px">
          ${res.attempts.map((a) => `<div>${esc(a.status)} · ${esc(a.provider)} · ${a.http_status || '—'} · ${a.latency_ms || '—'}ms</div>`).join('')}</div>` : ''}
        ${(res.refunds || []).length ? `<h4 style="font-size:.85rem;margin-bottom:8px">Refunds</h4>
          <div class="tiny" style="display:grid;gap:4px;color:var(--gray);margin-bottom:16px">
          ${res.refunds.map((r) => `<div>${npr(r.amount_minor)} · ${esc(r.status)} · ${date(r.created_at)}</div>`).join('')}</div>` : ''}
        ${p.status === 'pending' ? `<button class="btn btn-primary btn-sm btn-block" id="verifyBtn" style="margin-bottom:8px">Verify with provider</button>` : ''}
        ${['captured', 'partially_refunded'].includes(p.status) && refundable > 0 ? `
          <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
          <div class="field"><label>Refund amount (NPR)</label><input id="rfAmount" type="number" step="0.01" max="${refundable / 100}" value="${(refundable / 100).toFixed(2)}"></div>
          <div class="field"><label>Reason</label><input id="rfReason" placeholder="Customer cancelled"></div>
          <p class="tiny dim">Refundable: ${npr(refundable)}</p>
          <p class="error-text" id="rfError"></p>
          <button class="btn btn-danger btn-sm btn-block" id="refundBtn">Refund</button>` : ''}
        <button class="btn btn-ghost btn-sm btn-block" data-close style="margin-top:8px">Close</button>`, {
        onMount(el, close) {
          el.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copy(b.dataset.copy, 'Payment ID copied'); });
          const verify = el.querySelector('#verifyBtn');
          if (verify) verify.onclick = async () => {
            verify.disabled = true; verify.textContent = 'Checking…';
            try { await post(`/payments/${p.id}/verify`, {}); toast('Checked with provider'); close(); viewPayments(); }
            catch (err) { toast(err.message, 'err'); verify.disabled = false; verify.textContent = 'Verify with provider'; }
          };
          const refund = el.querySelector('#refundBtn');
          if (refund) refund.onclick = async () => {
            const amount = Number(el.querySelector('#rfAmount').value);
            refund.disabled = true; refund.textContent = 'Refunding…';
            try {
              const res2 = await post(`/payments/${p.id}/refunds`, { amount, reason: el.querySelector('#rfReason').value || null });
              toast(res2.refund.status === 'processed' ? 'Refund processed' : 'Refund recorded, complete it in the provider portal');
              close(); viewPayments();
            } catch (err) {
              el.querySelector('#rfError').textContent = err.message;
              refund.disabled = false; refund.textContent = 'Refund';
            }
          };
        },
      });
    } catch (err) { toast(err.message, 'err'); }
  }

  /* ------------------------------------------------------- payment links */
  function createLinkFlow() {
    modal(`<h3>New payment link</h3>
      <p class="tiny dim" style="margin-bottom:16px">Share it on WhatsApp, Instagram or anywhere else. One-time by default.</p>
      <div class="field"><label>What is it for?</label><input id="lkTitle" placeholder="Pashmina Shawl — Winter Drop" maxlength="120"></div>
      <div class="field"><label>Amount (NPR, leave empty to let the customer choose)</label><input id="lkAmount" type="number" step="0.01" min="1"></div>
      <div class="field-row">
        <div class="field"><label>Max payments</label><input id="lkMax" type="number" min="1" value="1"></div>
        <div class="field"><label>Expires in (days, optional)</label><input id="lkExp" type="number" min="1"></div>
      </div>
      <p class="error-text" id="lkError"></p>
      <div class="row" style="justify-content:flex-end">
        <button class="btn btn-ghost btn-sm" data-close>Cancel</button>
        <button class="btn btn-primary btn-sm" id="lkGo">Create link</button>
      </div>`, {
      onMount(el, close) {
        el.querySelector('#lkGo').onclick = async () => {
          const btn = el.querySelector('#lkGo');
          btn.disabled = true; btn.textContent = 'Creating…';
          try {
            const amount = el.querySelector('#lkAmount').value;
            const exp = el.querySelector('#lkExp').value;
            const res = await post('/payment-links', {
              title: el.querySelector('#lkTitle').value,
              amount: amount ? Number(amount) : null,
              max_payments: Number(el.querySelector('#lkMax').value) || 1,
              expires_at: exp ? new Date(Date.now() + Number(exp) * 864e5).toISOString() : null,
            });
            close();
            const url = res.payment_link.url;
            modal(`<h3>Link ready</h3><p class="tiny dim" style="margin-bottom:14px">Share it anywhere. This link pays once, then closes.</p>
              <div class="copy-row" style="margin-bottom:16px"><span>${esc(url)}</span><button data-copy="${esc(url)}">Copy</button></div>
              <div class="row" style="justify-content:flex-end">
                <a class="btn btn-ghost btn-sm" href="${esc(url)}" target="_blank" rel="noopener">Open</a>
                <button class="btn btn-primary btn-sm" data-close>Done</button>
              </div>`, { onMount: (e2) => { e2.querySelector('[data-copy]').onclick = () => copy(url, 'Link copied'); } });
            if (state.route === 'links') viewLinks();
          } catch (err) {
            el.querySelector('#lkError').textContent = err.message;
            btn.disabled = false; btn.textContent = 'Create link';
          }
        };
      },
    });
  }

  async function viewLinks() {
    const res = await api('/payment-links');
    view.innerHTML = `
      <div class="between" style="margin-bottom:16px">
        <p class="tiny dim" style="margin:0">A link is a checkout with a name. One-time by default, cancellable at any time.</p>
        <button class="btn btn-primary btn-sm" id="newLink">${icon('plus', 15)} New link</button>
      </div>
      ${table([
        { label: 'Title' }, { label: 'Amount', num: true }, { label: 'Used' }, { label: 'Status' }, { label: 'Created' }, { label: '' },
      ], res.data.map((l) => `<tr>
        <td>${esc(l.title)}<div class="tiny dim mono">${esc(l.short_code)}</div></td>
        <td class="num">${l.amount_minor ? npr(l.amount_minor) : '<span class="dim">open</span>'}</td>
        <td class="tiny">${l.payments_count}/${l.max_payments}</td>
        <td>${badge(l.status)}</td>
        <td class="tiny dim">${date(l.created_at)}</td>
        <td><div class="row" style="gap:6px;justify-content:flex-end">
          <button class="btn btn-ghost btn-sm" data-copy="${esc(l.url)}">Copy link</button>
          <a class="btn btn-ghost btn-sm" href="${esc(l.url)}" target="_blank" rel="noopener">Open</a>
        </div></td>
      </tr>`), { empty: 'No links yet. Create one and share it in a DM.' })}`;
    $('newLink').onclick = createLinkFlow;
    view.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copy(b.dataset.copy, 'Link copied'); });
  }

  /* ------------------------------------------------------------------ QR */
  async function viewQr() {
    view.innerHTML = `
      <div class="split">
        <div>
          <h2 style="font-size:1.4rem">QR payments</h2>
          <p style="margin-top:12px">Dynamic QR generation needs a provider that issues merchant QR strings. ZOOBI does not generate a QR that cannot actually be paid.</p>
          <div class="notice" style="margin-top:18px">${icon('alert', 17)}<div><strong>Not available yet.</strong> Fonepay and NEPALPAY QR require a merchant agreement with your bank. Until then this page shows the specification, not a fake QR.</div></div>
          <h4 style="margin-top:26px;font-size:.95rem">What will be here</h4>
          <ul class="tiny" style="padding-left:18px;color:#C9C9CF;line-height:2;margin-top:8px">
            <li>A per-order QR that expires with the order</li>
            <li>Amount, merchant name and reference encoded by the provider</li>
            <li>Server-side confirmation, same as every other rail</li>
            <li>Printable counter QR for fixed-amount sales</li>
          </ul>
        </div>
        <div class="card" style="display:grid;place-items:center;min-height:280px">
          <div style="text-align:center">
            <div style="width:150px;height:150px;border:2px dashed var(--line);border-radius:14px;display:grid;place-items:center;margin:0 auto;color:#3A3A3A">${icon('qr', 46)}</div>
            <p class="tiny dim" style="margin-top:16px;max-width:24ch">No live QR provider connected</p>
          </div>
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------- customers */
  async function viewCustomers() {
    const res = await api('/customers?limit=50');
    view.innerHTML = table([
      { label: 'Customer' }, { label: 'Contact' }, { label: 'Payments', num: true }, { label: 'Lifetime value', num: true }, { label: 'First seen' },
    ], res.data.map((c) => `<tr>
      <td>${esc(c.name || '—')}</td>
      <td class="tiny dim">${esc(c.email || c.phone || '—')}</td>
      <td class="num">${c.payments_count}</td>
      <td class="num">${npr(c.lifetime_minor)}</td>
      <td class="tiny dim">${date(c.created_at, false)}</td>
    </tr>`), { empty: 'No customers yet. They are created automatically with each order that includes customer details.' });
  }

  /* --------------------------------------------------------------- refunds */
  async function viewRefunds() {
    const res = await api('/refunds');
    view.innerHTML = `
      ${notice('Refunds are created from the payment detail view. Providers without a public refund API are recorded as <strong>processing</strong> until you complete them in their portal and mark them done here.', 'info')}
      <div style="margin-top:16px">${table([
        { label: 'Refund' }, { label: 'Payment' }, { label: 'Reason' }, { label: 'Status' }, { label: 'Amount', num: true }, { label: 'Created' }, { label: '' },
      ], res.data.map((r) => `<tr>
        <td class="mono">${esc(r.id.slice(0, 14))}</td>
        <td class="mono tiny">${esc((r.receipt || r.payment_id || '').slice(0, 16))}</td>
        <td class="tiny">${esc(r.reason || '—')}</td>
        <td>${badge(r.status)}</td>
        <td class="num">${npr(r.amount_minor)}</td>
        <td class="tiny dim">${date(r.created_at)}</td>
        <td>${r.status === 'processing' ? `<button class="btn btn-ghost btn-sm" data-process="${r.id}">Mark processed</button>` : ''}</td>
      </tr>`), { empty: 'No refunds. That is a good sign.' })}</div>`;
    view.querySelectorAll('[data-process]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Confirm you completed this refund in the provider dashboard. This posts the ledger entry.')) return;
        try { await post(`/refunds/${b.dataset.process}/process`, {}); toast('Refund marked processed'); viewRefunds(); }
        catch (err) { toast(err.message, 'err'); }
      };
    });
  }

  /* ----------------------------------------------------------- settlements */
  async function viewSettlements() {
    const res = await api('/settlements');
    view.innerHTML = `
      <div class="between" style="margin-bottom:16px">
        <p class="tiny dim" style="margin:0">Money captured sits pending until the provider pays it to your bank. Refunds are netted out before settlement.</p>
        <button class="btn btn-ghost btn-sm" id="runStl">Run settlement now</button>
      </div>
      ${table([
        { label: 'Provider' }, { label: 'Period' }, { label: 'Gross', num: true }, { label: 'Fee', num: true },
        { label: 'Net', num: true }, { label: 'Status' }, { label: 'Expected' }, { label: 'Bank ref' },
      ], res.data.map((s) => `<tr>
        <td>${esc(s.provider)}</td>
        <td class="tiny dim">${date(s.period_start, false)} → ${date(s.period_end, false)}</td>
        <td class="num">${npr(s.gross_minor)}</td>
        <td class="num dim">${npr(s.fee_minor)}</td>
        <td class="num"><strong>${npr(s.net_minor)}</strong></td>
        <td>${badge(s.status)}</td>
        <td class="tiny dim">${s.settled_at ? date(s.settled_at, false) : date(s.expected_at, false)}</td>
        <td class="mono tiny">${esc(s.bank_reference || '—')}</td>
      </tr>`), { empty: 'No settlements yet. Run one after you have captured payments.' })}`;
    $('runStl').onclick = async () => {
      try { const r = await post('/settlements/run', {}); toast(r.created ? `${r.created} settlement(s) created` : 'Nothing to settle'); viewSettlements(); }
      catch (err) { toast(err.message, 'err'); }
    };
  }

  /* -------------------------------------------------------- reconciliation */
  async function viewReconciliation() {
    const d = await api('/reconciliation');
    view.innerHTML = `
      <div class="stats" style="margin-bottom:18px">
        ${stat('Settled', npr(d.settlements.settled), 'paid to your bank')}
        ${stat('In transit', npr(d.settlements.in_transit), 'settlement created, not paid yet')}
      </div>
      <h3 style="font-size:1rem;margin-bottom:12px">By provider</h3>
      ${table([
        { label: 'Provider' }, { label: 'Payments', num: true }, { label: 'Gross', num: true },
        { label: 'Fees', num: true }, { label: 'Net', num: true }, { label: 'Unsettled', num: true },
      ], d.by_provider.map((r) => `<tr>
        <td>${esc(r.provider)}</td>
        <td class="num">${r.count}</td>
        <td class="num">${npr(r.gross)}</td>
        <td class="num dim">${npr(r.fee)}</td>
        <td class="num">${npr(r.net)}</td>
        <td class="num ${Number(r.unsettled) ? '' : 'dim'}">${r.unsettled}</td>
      </tr>`), { empty: 'No captured payments to reconcile yet.' })}
      <p class="tiny dim" style="margin-top:14px">This table is computed from payment records. The ledger view is the authoritative proof that every paisa is accounted for.</p>`;
  }

  /* --------------------------------------------------------------- reports */
  async function viewReports() {
    const d = await api(`/dashboard?days=${state.filters.days}`);
    view.innerHTML = `
      <div class="between" style="margin-bottom:16px">
        <select id="rRange" style="width:auto;padding:8px 12px;font-size:.85rem">
          ${[7, 30, 90].map((n) => `<option value="${n}" ${state.filters.days === n ? 'selected' : ''}>Last ${n} days</option>`).join('')}
        </select>
        <button class="btn btn-ghost btn-sm" id="csvBtn">${icon('download', 15)} Export transactions</button>
      </div>
      <div class="chart-card" style="margin-bottom:16px">
        <div class="chart-head"><h3>Gross volume</h3><span class="tiny dim">${npr(d.collected_minor)} total</span></div>
        ${barChart(d.series, { height: 200 })}
      </div>
      <div class="grid g2">
        <div class="chart-card"><div class="chart-head"><h3>Method mix</h3></div>${donut(d.methods)}</div>
        <div class="card">
          <h3 style="font-size:.98rem;margin-bottom:14px">Summary</h3>
          <div class="tiny" style="display:grid;gap:10px;color:#C9C9CF">
            <div class="between"><span>Collected</span><strong>${npr(d.collected_minor)}</strong></div>
            <div class="between"><span>Platform fees</span><strong>${npr(d.fees_minor)}</strong></div>
            <div class="between"><span>Refunded</span><strong>${npr(d.refunded_minor)}</strong></div>
            <div class="between"><span>Payouts</span><strong>${npr(d.payouts_minor)}</strong></div>
            <div class="between"><span>Pending settlement</span><strong>${npr(d.pending_settlement_minor)}</strong></div>
            <div class="between" style="border-top:1px solid var(--line);padding-top:10px"><span>Net after fees and refunds</span><strong class="lime">${npr(d.collected_minor - d.fees_minor - d.refunded_minor)}</strong></div>
          </div>
        </div>
      </div>`;
    $('rRange').onchange = (e) => { state.filters.days = Number(e.target.value); viewReports(); };
    $('csvBtn').onclick = async () => {
      try {
        const csv = await window.API.get(`/api/merchants/${state.merchant.id}/reports/transactions.csv`);
        if (csv?.raw) {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([csv.raw], { type: 'text/csv' }));
          a.download = 'zoobi-transactions.csv'; a.click();
        } else toast('Export needs a running API', 'err');
      } catch { toast('Export needs a running API', 'err'); }
    };
  }

  /* ---------------------------------------------------------------- ledger */
  async function viewLedger() {
    const res = await api('/ledger');
    view.innerHTML = `
      ${notice('Append-only double-entry. Balances are derived from these rows, never stored. A database trigger refuses updates and deletes.', 'info')}
      <div style="margin-top:16px" class="stack">${res.data.map((t) => `
        <div class="card-flat">
          <div class="between" style="margin-bottom:10px">
            <div><strong class="tiny">${esc(t.kind.replace(/_/g, ' '))}</strong>
              <div class="tiny dim">${esc(t.description || '')}</div></div>
            <span class="tiny dim">${date(t.created_at)}</span>
          </div>
          <div class="table-wrap" style="border:0">
            <table><tbody>${(t.entries || []).map((e) => `<tr>
              <td class="mono tiny">${esc(e.code)}</td>
              <td class="tiny ${e.direction === 'debit' ? '' : 'dim'}">${esc(e.direction)}</td>
              <td class="num tiny">${npr(e.amount_minor)}</td>
            </tr>`).join('')}</tbody></table>
          </div>
        </div>`).join('') || emptyState('No ledger entries yet')}</div>`;
  }

  /* --------------------------------------------------------------- payouts */
  async function viewPayouts() {
    const [res, bal] = await Promise.all([api('/payouts'), api('/balance')]);
    view.innerHTML = `
      <div class="stats" style="margin-bottom:18px">
        ${stat('Sandbox wallet', npr(bal.wallet_minor), 'test funds, not real money')}
        ${stat('Pending settlement', npr(bal.pending_minor), 'captured, awaiting provider payout')}
        <div class="stat" style="grid-column:span 2;display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div><div class="stat-label">Sandbox wallet</div><div class="tiny dim" style="margin-top:6px">Add test funds to exercise the payout workflow.</div></div>
          <button class="btn btn-ghost btn-sm" id="topUp">Add test funds</button>
        </div>
      </div>
      <div class="between" style="margin-bottom:14px">
        <p class="tiny dim" style="margin:0">Payouts above the approval threshold need a second person. Live payouts are refused until a payout partner exists.</p>
        <button class="btn btn-primary btn-sm" id="newPayout">${icon('plus', 15)} New payout</button>
      </div>
      ${table([
        { label: 'Reference' }, { label: 'Beneficiary' }, { label: 'Amount', num: true },
        { label: 'Status' }, { label: 'Mode' }, { label: 'Created' }, { label: '' },
      ], res.data.map((p) => `<tr>
        <td class="mono tiny">${esc(p.reference)}</td>
        <td>${esc(p.beneficiary_name)}<div class="tiny dim mono">${esc(p.account_number || '')}</div></td>
        <td class="num">${npr(p.amount_minor)}</td>
        <td>${badge(p.status)}</td>
        <td class="tiny dim">${esc(p.mode)}</td>
        <td class="tiny dim">${date(p.created_at)}</td>
        <td><div class="row" style="gap:6px;justify-content:flex-end">
          ${p.status === 'pending_approval' ? `<button class="btn btn-ghost btn-sm" data-approve="${p.id}">Approve</button>` : ''}
          ${['processing', 'created'].includes(p.status) ? `<button class="btn btn-primary btn-sm" data-process="${p.id}">Send</button>` : ''}
        </div></td>
      </tr>`), { empty: 'No payouts yet. Add a beneficiary, then send a sandbox payout.' })}`;

    $('topUp').onclick = () => promptAmount('Add sandbox test funds', 'This adds test money to the sandbox wallet. It is not real money and cannot leave the sandbox.', async (amount) => {
      const r = await post('/sandbox/topup', { amount });
      toast(`Sandbox wallet now ${npr(r.balances.wallet_minor)}`);
      viewPayouts();
    });
    $('newPayout').onclick = () => createPayoutFlow();
    view.querySelectorAll('[data-approve]').forEach((b) => {
      b.onclick = async () => {
        try { await post(`/payouts/${b.dataset.approve}/approve`, {}); toast('Approved'); viewPayouts(); }
        catch (err) { toast(err.message, 'err'); }
      };
    });
    view.querySelectorAll('[data-process]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Sending…';
        try { await post(`/payouts/${b.dataset.process}/process`, {}); toast('Payout completed'); viewPayouts(); }
        catch (err) { toast(err.message, 'err'); b.disabled = false; b.textContent = 'Send'; }
      };
    });
  }

  function promptAmount(title, description, onConfirm) {
    modal(`<h3>${esc(title)}</h3><p class="tiny dim" style="margin-bottom:16px">${esc(description)}</p>
      <div class="field"><label>Amount (NPR)</label><input id="paAmount" type="number" step="0.01" min="1" value="5000"></div>
      <p class="error-text" id="paError"></p>
      <div class="row" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-close>Cancel</button>
        <button class="btn btn-primary btn-sm" id="paGo">Confirm</button></div>`, {
      onMount(el, close) {
        el.querySelector('#paGo').onclick = async () => {
          const btn = el.querySelector('#paGo');
          btn.disabled = true;
          try { await onConfirm(Number(el.querySelector('#paAmount').value)); close(); }
          catch (err) { el.querySelector('#paError').textContent = err.message; btn.disabled = false; }
        };
      },
    });
  }

  async function createPayoutFlow() {
    let ben;
    try { ben = await api('/beneficiaries'); } catch (err) { toast(err.message, 'err'); return; }
    const active = ben.data.filter((b) => b.status === 'active');
    if (!active.length) {
      toast('Add a beneficiary first', 'err');
      location.hash = '#/beneficiaries';
      return;
    }
    modal(`<h3>New payout</h3><p class="tiny dim" style="margin-bottom:16px">Sandbox payout from the test wallet. Live transfers are blocked.</p>
      <div class="field"><label>Beneficiary</label><select id="poBen">${active.map((b) => `<option value="${b.id}">${esc(b.name)} · ${esc(b.account_number)}</option>`).join('')}</select></div>
      <div class="field"><label>Amount (NPR)</label><input id="poAmount" type="number" step="0.01" min="1" value="2500"></div>
      <div class="field"><label>Narration</label><input id="poNote" placeholder="Supplier invoice 88"></div>
      <p class="error-text" id="poError"></p>
      <div class="row" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-close>Cancel</button>
        <button class="btn btn-primary btn-sm" id="poGo">Create payout</button></div>`, {
      onMount(el, close) {
        el.querySelector('#poGo').onclick = async () => {
          const btn = el.querySelector('#poGo');
          btn.disabled = true; btn.textContent = 'Creating…';
          try {
            const r = await post('/payouts', {
              beneficiary_id: el.querySelector('#poBen').value,
              amount: Number(el.querySelector('#poAmount').value),
              narration: el.querySelector('#poNote').value || null,
            });
            toast(r.payout.status === 'pending_approval' ? 'Created, awaiting approval' : 'Payout created');
            close(); viewPayouts();
          } catch (err) {
            el.querySelector('#poError').textContent = err.message;
            btn.disabled = false; btn.textContent = 'Create payout';
          }
        };
      },
    });
  }

  /* --------------------------------------------------------- beneficiaries */
  async function viewBeneficiaries() {
    const res = await api('/beneficiaries');
    view.innerHTML = `
      <div class="between" style="margin-bottom:16px">
        <p class="tiny dim" style="margin:0">Where payouts can go. Beneficiaries are archived, never deleted, so history stays readable.</p>
        <button class="btn btn-primary btn-sm" id="newBen">${icon('plus', 15)} Add beneficiary</button>
      </div>
      ${table([
        { label: 'Name' }, { label: 'Type' }, { label: 'Account' }, { label: 'Bank' }, { label: 'Status' }, { label: '' },
      ], res.data.map((b) => `<tr>
        <td>${esc(b.name)}</td>
        <td class="tiny">${esc(b.type)}</td>
        <td class="mono tiny">${esc(b.account_number)}</td>
        <td class="tiny dim">${esc(b.bank_code || b.wallet_provider || '—')}${b.branch ? ' · ' + esc(b.branch) : ''}</td>
        <td>${badge(b.status)}</td>
        <td><button class="btn btn-ghost btn-sm" data-archive="${b.id}">Archive</button></td>
      </tr>`), { empty: 'No beneficiaries yet.' })}`;
    $('newBen').onclick = () => {
      modal(`<h3>Add beneficiary</h3>
        <div class="field"><label>Name</label><input id="bName" placeholder="Supplier — Ramesh Textiles"></div>
        <div class="field"><label>Type</label><select id="bType"><option value="bank">Bank account</option><option value="wallet">Wallet</option></select></div>
        <div class="field"><label>Account number</label><input id="bAcct" placeholder="0112345678901"></div>
        <div class="field"><label>Bank code (or wallet provider)</label><input id="bBank" placeholder="NABIL"></div>
        <div class="field"><label>Branch</label><input id="bBranch" placeholder="Lazimpat"></div>
        <p class="error-text" id="bError"></p>
        <div class="row" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-close>Cancel</button>
          <button class="btn btn-primary btn-sm" id="bGo">Add</button></div>`, {
        onMount(el, close) {
          el.querySelector('#bGo').onclick = async () => {
            const btn = el.querySelector('#bGo');
            btn.disabled = true;
            try {
              const type = el.querySelector('#bType').value;
              await post('/beneficiaries', {
                name: el.querySelector('#bName').value,
                type,
                account_number: el.querySelector('#bAcct').value,
                bank_code: type === 'bank' ? el.querySelector('#bBank').value : null,
                wallet_provider: type === 'wallet' ? el.querySelector('#bBank').value : null,
                branch: el.querySelector('#bBranch').value || null,
              });
              close(); toast('Beneficiary added'); viewBeneficiaries();
            } catch (err) { el.querySelector('#bError').textContent = err.message; btn.disabled = false; }
          };
        },
      });
    };
    view.querySelectorAll('[data-archive]').forEach((b) => {
      b.onclick = async () => {
        try { await window.API.del(`/api/merchants/${state.merchant.id}/beneficiaries/${b.dataset.archive}`); toast('Archived'); viewBeneficiaries(); }
        catch (err) { toast(err.message, 'err'); }
      };
    });
  }

  /* -------------------------------------------------------------- api keys */
  async function viewApiKeys() {
    const res = await api('/api-keys');
    view.innerHTML = `
      ${notice('Secret keys are shown once, at creation, and stored only as a hash. Never put one in a browser or a mobile app.', 'info')}
      <div class="between" style="margin:16px 0">
        <p class="tiny dim" style="margin:0">Test keys work immediately. Live keys need a verified account and the platform live flag.</p>
        <button class="btn btn-primary btn-sm" id="newKey">${icon('plus', 15)} Create key</button>
      </div>
      ${table([
        { label: 'Name' }, { label: 'Prefix' }, { label: 'Mode' }, { label: 'Last used' }, { label: 'Status' }, { label: '' },
      ], res.data.map((k) => `<tr>
        <td>${esc(k.name)}</td>
        <td class="mono tiny">${esc(k.key_prefix)}…</td>
        <td>${badge(k.mode === 'live' ? 'live' : 'sandbox')}</td>
        <td class="tiny dim">${k.last_used_at ? date(k.last_used_at) : 'never'}</td>
        <td>${k.revoked_at ? badge('failed') : badge('active')}</td>
        <td>${k.revoked_at ? '' : `<button class="btn btn-ghost btn-sm" data-revoke="${k.id}">Revoke</button>`}</td>
      </tr>`), { empty: 'No API keys yet.' })}`;
    $('newKey').onclick = () => {
      modal(`<h3>Create API key</h3>
        <div class="field"><label>Name</label><input id="kName" placeholder="Production server"></div>
        <div class="field"><label>Mode</label><select id="kMode"><option value="test">Test (sandbox money)</option><option value="live">Live (real money)</option></select></div>
        <p class="error-text" id="kError"></p>
        <div class="row" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-close>Cancel</button>
          <button class="btn btn-primary btn-sm" id="kGo">Create</button></div>`, {
        onMount(el, close) {
          el.querySelector('#kGo').onclick = async () => {
            const btn = el.querySelector('#kGo');
            btn.disabled = true;
            try {
              const r = await post('/api-keys', { name: el.querySelector('#kName').value, mode: el.querySelector('#kMode').value });
              close();
              modal(`<h3>Copy this key now</h3><p class="tiny dim" style="margin-bottom:14px">It is shown once and cannot be recovered.</p>
                <div class="copy-row" style="margin-bottom:16px"><span>${esc(r.secret)}</span><button data-copy="${esc(r.secret)}">Copy</button></div>
                <div class="row" style="justify-content:flex-end"><button class="btn btn-primary btn-sm" data-close>Done</button></div>`,
                { onMount: (e2) => { e2.querySelector('[data-copy]').onclick = () => copy(r.secret, 'Key copied'); } });
              viewApiKeys();
            } catch (err) { el.querySelector('#kError').textContent = err.message; btn.disabled = false; }
          };
        },
      });
    };
    view.querySelectorAll('[data-revoke]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Revoke this key? Any integration using it will stop working immediately.')) return;
        try { await window.API.del(`/api/merchants/${state.merchant.id}/api-keys/${b.dataset.revoke}`); toast('Key revoked'); viewApiKeys(); }
        catch (err) { toast(err.message, 'err'); }
      };
    });
  }

  /* -------------------------------------------------------------- webhooks */
  async function viewWebhooks() {
    const [hooks, events] = await Promise.all([api('/webhooks'), api('/webhooks/events?limit=25')]);
    view.innerHTML = `
      <div class="between" style="margin-bottom:16px">
        <p class="tiny dim" style="margin:0">Signed with HMAC-SHA256. Verify <span class="mono">t.body</span> and reject anything older than five minutes.</p>
        <button class="btn btn-primary btn-sm" id="newHook">${icon('plus', 15)} Add endpoint</button>
      </div>
      ${table([
        { label: 'Endpoint' }, { label: 'Events' }, { label: 'Status' }, { label: '' },
      ], hooks.data.map((h) => `<tr>
        <td class="mono tiny">${esc(h.url)}<div class="tiny dim">${esc(h.description || '')}</div></td>
        <td class="tiny">${(h.events || []).map((e) => `<span class="badge" style="margin:2px">${esc(e)}</span>`).join('') || '<span class="dim">all</span>'}</td>
        <td>${badge(h.status)}</td>
        <td><button class="btn btn-ghost btn-sm" data-del="${h.id}">Remove</button></td>
      </tr>`), { empty: 'No endpoints. Add one to start receiving events.' })}
      <h3 style="font-size:1rem;margin:26px 0 12px">Recent deliveries</h3>
      ${table([
        { label: 'Event' }, { label: 'Endpoint' }, { label: 'Status' }, { label: 'Attempts', num: true },
        { label: 'Code', num: true }, { label: 'When' },
      ], events.data.map((e) => `<tr>
        <td class="tiny mono">${esc(e.event_type)}</td>
        <td class="tiny dim">${esc((e.url || '').slice(0, 34))}</td>
        <td>${badge(e.status)}</td>
        <td class="num">${e.attempts}</td>
        <td class="num tiny">${e.last_status_code || '—'}</td>
        <td class="tiny dim">${date(e.created_at)}</td>
      </tr>`), { empty: 'No deliveries yet.' })}`;
    $('newHook').onclick = () => {
      modal(`<h3>Add webhook endpoint</h3>
        <div class="field"><label>HTTPS URL</label><input id="hUrl" placeholder="https://your-server.example/zoobi"></div>
        <div class="field"><label>Description</label><input id="hDesc" placeholder="Order fulfilment"></div>
        <div class="field"><label>Events (leave empty for all)</label>
          <select id="hEvents" multiple size="5" style="height:auto">
            ${['payment.captured', 'refund.processed', 'payout.completed', 'settlement.settled'].map((e) => `<option value="${e}">${e}</option>`).join('')}
          </select></div>
        <p class="error-text" id="hError"></p>
        <div class="row" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-close>Cancel</button>
          <button class="btn btn-primary btn-sm" id="hGo">Add</button></div>`, {
        onMount(el, close) {
          el.querySelector('#hGo').onclick = async () => {
            const btn = el.querySelector('#hGo');
            btn.disabled = true;
            try {
              const events2 = Array.from(el.querySelector('#hEvents').selectedOptions).map((o) => o.value);
              const r = await post('/webhooks', { url: el.querySelector('#hUrl').value, description: el.querySelector('#hDesc').value || null, events: events2 });
              close();
              modal(`<h3>Signing secret</h3><p class="tiny dim" style="margin-bottom:14px">Shown once. Store it on your server, not in your front end.</p>
                <div class="copy-row" style="margin-bottom:16px"><span>${esc(r.secret)}</span><button data-copy="${esc(r.secret)}">Copy</button></div>
                <div class="row" style="justify-content:flex-end"><button class="btn btn-primary btn-sm" data-close>Done</button></div>`,
                { onMount: (e2) => { e2.querySelector('[data-copy]').onclick = () => copy(r.secret, 'Secret copied'); } });
              viewWebhooks();
            } catch (err) { el.querySelector('#hError').textContent = err.message; btn.disabled = false; }
          };
        },
      });
    };
    view.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Remove this endpoint?')) return;
        try { await window.API.del(`/api/merchants/${state.merchant.id}/webhooks/${b.dataset.del}`); toast('Removed'); viewWebhooks(); }
        catch (err) { toast(err.message, 'err'); }
      };
    });
  }

  /* ------------------------------------------------------------------ team */
  async function viewTeam() {
    const res = await api('/team');
    const roles = ['owner', 'admin', 'finance', 'developer', 'support', 'viewer'];
    view.innerHTML = `
      <div class="between" style="margin-bottom:16px">
        <p class="tiny dim" style="margin:0">Roles decide who can move money. A viewer can read everything and change nothing.</p>
        <button class="btn btn-primary btn-sm" id="invite">${icon('plus', 15)} Invite</button>
      </div>
      ${table([
        { label: 'Member' }, { label: 'Role' }, { label: 'Status' }, { label: 'Last sign-in' }, { label: '' },
      ], res.members.map((m) => `<tr>
        <td>${esc(m.name || '—')}<div class="tiny dim">${esc(m.email)}</div></td>
        <td><select data-role="${m.id}" style="width:auto;padding:5px 8px;font-size:.8rem" ${m.role === 'owner' ? 'disabled' : ''}>
          ${roles.map((r) => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${r}</option>`).join('')}
        </select></td>
        <td>${badge(m.status)}</td>
        <td class="tiny dim">${m.last_login_at ? date(m.last_login_at) : 'never'}</td>
        <td>${m.role === 'owner' ? '' : `<button class="btn btn-ghost btn-sm" data-remove="${m.id}">Remove</button>`}</td>
      </tr>`), { empty: 'Just you so far.' })}`;
    $('invite').onclick = () => {
      modal(`<h3>Invite a team member</h3>
        <div class="field"><label>Email</label><input id="iEmail" type="email" placeholder="accounts@business.com"></div>
        <div class="field"><label>Role</label><select id="iRole">
          <option value="viewer">Viewer — read only</option>
          <option value="support">Support — read, no money movement</option>
          <option value="developer">Developer — API keys and payments</option>
          <option value="finance">Finance — refunds and payouts</option>
          <option value="admin">Admin — everything except ownership</option>
        </select></div>
        <p class="error-text" id="iError"></p>
        <div class="row" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-close>Cancel</button>
          <button class="btn btn-primary btn-sm" id="iGo">Send invite</button></div>`, {
        onMount(el, close) {
          el.querySelector('#iGo').onclick = async () => {
            const btn = el.querySelector('#iGo');
            btn.disabled = true;
            try {
              const r = await post('/team/invite', { email: el.querySelector('#iEmail').value, role: el.querySelector('#iRole').value });
              close();
              toast(r.invite_token ? 'Invite created. Token: ' + r.invite_token.slice(0, 10) + '…' : 'Invite sent');
              viewTeam();
            } catch (err) { el.querySelector('#iError').textContent = err.message; btn.disabled = false; }
          };
        },
      });
    };
    view.querySelectorAll('[data-role]').forEach((s) => {
      s.onchange = async () => {
        try { await window.API.patch(`/api/merchants/${state.merchant.id}/team/${s.dataset.role}`, { role: s.value }); toast('Role updated'); }
        catch (err) { toast(err.message, 'err'); viewTeam(); }
      };
    });
    view.querySelectorAll('[data-remove]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Remove this person from the workspace?')) return;
        try { await window.API.del(`/api/merchants/${state.merchant.id}/team/${b.dataset.remove}`); toast('Removed'); viewTeam(); }
        catch (err) { toast(err.message, 'err'); }
      };
    });
  }

  /* -------------------------------------------------------------- settings */
  async function viewSettings() {
    const [merchantRes, providers] = await Promise.all([api(''), api('/providers')]);
    const m = merchantRes.merchant;
    view.innerHTML = `
      <div class="grid g2">
        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:16px">Business details</h3>
          <div class="field"><label>Display name</label><input id="sName" value="${esc(m.name)}"></div>
          <div class="field"><label>Support email</label><input id="sEmail" value="${esc(m.support_email || '')}" placeholder="help@business.com"></div>
          <div class="field"><label>Website</label><input id="sSite" value="${esc(m.website || '')}" placeholder="https://business.com"></div>
          <div class="field-row">
            <div class="field"><label>Brand colour</label><input id="sColor" value="${esc(m.brand_color || '#D9FF65')}"></div>
            <div class="field"><label>Currency</label><input value="${esc(m.currency)}" disabled></div>
          </div>
          <p class="error-text" id="sError"></p>
          <button class="btn btn-primary btn-sm" id="sSave">Save changes</button>
        </div>

        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:16px">Providers</h3>
          <div class="stack" style="display:grid;gap:10px">
            ${providers.available.map((p) => `<div class="card-flat">
              <div class="between"><div><strong class="tiny">${esc(p.displayName)}</strong>
                <div class="tiny dim">${esc((p.methods || []).join(' · ') || p.reason || '')}</div></div>
                ${p.status === 'ready' ? '<span class="badge badge-lime">Integrated</span>' : '<span class="badge badge-warn">Not integrated</span>'}
              </div>
              ${p.status === 'ready' && p.id !== 'sandbox' ? `<button class="btn btn-ghost btn-sm" style="margin-top:10px" data-provider="${p.id}">Add credentials</button>` : ''}
            </div>`).join('')}
          </div>
        </div>

        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:8px">Two-factor authentication</h3>
          <p class="tiny dim">Required for any account that can move money. Uses any TOTP app.</p>
          <button class="btn btn-ghost btn-sm" id="mfaBtn" style="margin-top:12px">Set up 2FA</button>
        </div>

        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:8px">Account</h3>
          <div class="tiny" style="display:grid;gap:8px;color:var(--gray)">
            <div class="between"><span>Workspace</span><span class="mono">${esc(m.slug)}</span></div>
            <div class="between"><span>Status</span><span>${esc(m.status)}</span></div>
            <div class="between"><span>Platform fee</span><span>${(m.fee_bps / 100).toFixed(2)}% + ${npr(m.fee_fixed_minor)}</span></div>
            <div class="between"><span>Live payments</span><span>${m.live_enabled ? 'enabled' : 'not enabled'}</span></div>
          </div>
          <button class="btn btn-ghost btn-sm" id="signOut2" style="margin-top:16px">Sign out</button>
        </div>
      </div>`;

    $('sSave').onclick = async () => {
      const btn = $('sSave');
      btn.disabled = true;
      try {
        await window.API.patch(`/api/merchants/${state.merchant.id}`, {
          name: $('sName').value,
          support_email: $('sEmail').value || null,
          website: $('sSite').value || null,
          brand_color: $('sColor').value,
        });
        toast('Saved');
        $('merchantName').textContent = $('sName').value;
      } catch (err) { $('sError').textContent = err.message; }
      btn.disabled = false;
    };

    view.querySelectorAll('[data-provider]').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.provider;
        modal(`<h3>${esc(id)} credentials</h3>
          <p class="tiny dim" style="margin-bottom:16px">Encrypted at rest with AES-256-GCM. Never returned by the API.</p>
          <div class="field"><label>Mode</label><select id="pMode"><option value="sandbox">Sandbox</option><option value="live">Live</option></select></div>
          <div class="field"><label>Secret key</label><input id="pSecret" placeholder="live_secret_key_…"></div>
          <div class="field"><label>Product code (eSewa only)</label><input id="pProduct" placeholder="EPAYTEST"></div>
          <p class="error-text" id="pError"></p>
          <div class="row" style="justify-content:flex-end"><button class="btn btn-ghost btn-sm" data-close>Cancel</button>
            <button class="btn btn-primary btn-sm" id="pGo">Save</button></div>`, {
          onMount(el, close) {
            el.querySelector('#pGo').onclick = async () => {
              const btn = el.querySelector('#pGo');
              btn.disabled = true;
              try {
                await post('/providers', {
                  provider: id,
                  mode: el.querySelector('#pMode').value,
                  credentials: {
                    secret_key: el.querySelector('#pSecret').value,
                    product_code: el.querySelector('#pProduct').value || undefined,
                  },
                });
                close(); toast('Credentials saved'); viewSettings();
              } catch (err) { el.querySelector('#pError').textContent = err.message; btn.disabled = false; }
            };
          },
        });
      };
    });

    $('mfaBtn').onclick = async () => {
      try {
        const r = await window.API.post('/api/auth/mfa/setup', {});
        modal(`<h3>Two-factor setup</h3>
          <p class="tiny dim" style="margin-bottom:14px">Add this secret to your authenticator app, then enter the 6-digit code.</p>
          <div class="copy-row" style="margin-bottom:14px"><span>${esc(r.secret)}</span><button data-copy="${esc(r.secret)}">Copy</button></div>
          <div class="field"><label>Code</label><input id="mfaCode" inputmode="numeric" maxlength="6"></div>
          <p class="error-text" id="mfaError"></p>
          <button class="btn btn-primary btn-sm btn-block" id="mfaGo">Enable</button>`, {
          onMount(el, close) {
            el.querySelector('[data-copy]').onclick = () => copy(r.secret, 'Secret copied');
            el.querySelector('#mfaGo').onclick = async () => {
              try {
                await window.API.post('/api/auth/mfa/enable', { code: el.querySelector('#mfaCode').value });
                close(); toast('Two-factor enabled');
              } catch (err) { el.querySelector('#mfaError').textContent = err.message; }
            };
          },
        });
      } catch (err) { toast(err.message, 'err'); }
    };

    $('signOut2').onclick = () => { window.API.logout(); location.href = 'login.html'; };
  }

  /* ------------------------------------------------------------- kyc / kyb */
  async function viewKyc() {
    const res = await api('/kyc');
    const latest = res.submissions[0];
    view.innerHTML = `
      <div class="grid g2">
        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:6px">Business verification</h3>
          <p class="tiny dim" style="margin-bottom:16px">Required before live payments. Nothing is auto-approved.</p>
          <div class="field"><label>Account type</label><select id="kType">
            <option value="business">Registered business</option><option value="company">Company</option>
            <option value="sole_proprietor">Sole proprietor</option><option value="individual">Individual</option>
            <option value="developer">Developer</option><option value="agency">Agency</option>
          </select></div>
          <div class="field"><label>Legal name</label><input id="kLegal" placeholder="Himalayan Threads Pvt Ltd"></div>
          <div class="field-row">
            <div class="field"><label>PAN / VAT</label><input id="kPan" placeholder="601234567"></div>
            <div class="field"><label>Registration no.</label><input id="kReg" placeholder="2045/2078"></div>
          </div>
          <div class="field-row">
            <div class="field"><label>City</label><input id="kCity" placeholder="Kathmandu"></div>
            <div class="field"><label>Address</label><input id="kAddr" placeholder="Lazimpat, Ward 2"></div>
          </div>
          <p class="error-text" id="kError"></p>
          <button class="btn btn-primary btn-sm" id="kGo">Submit for review</button>
        </div>
        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:14px">Status</h3>
          ${latest ? `<div class="stack tiny" style="display:grid;gap:10px;color:var(--gray)">
            <div class="between"><span>Submitted</span><span>${date(latest.created_at)}</span></div>
            <div class="between"><span>Status</span>${badge(latest.status)}</div>
            <div class="between"><span>Legal name</span><span>${esc(latest.legal_name)}</span></div>
            ${latest.review_notes ? `<div class="between"><span>Reviewer notes</span><span>${esc(latest.review_notes)}</span></div>` : ''}
          </div>` : emptyState('No submission yet')}
          <hr style="border:0;border-top:1px solid var(--line);margin:18px 0">
          <h4 style="font-size:.9rem;margin-bottom:8px">What happens next</h4>
          <ol class="tiny" style="padding-left:18px;color:#C9C9CF;line-height:1.9;margin:0">
            <li>Your submission enters the review queue</li>
            <li>A human checks the legal name against the registration document</li>
            <li>Approved accounts can create live keys; rejected ones get a reason</li>
            <li>Live payments also need the platform live flag switched on</li>
          </ol>
        </div>
      </div>`;
    $('kGo').onclick = async () => {
      const btn = $('kGo');
      btn.disabled = true;
      try {
        await post('/kyc', {
          account_type: $('kType').value, legal_name: $('kLegal').value,
          pan_vat: $('kPan').value || null, registration_number: $('kReg').value || null,
          city: $('kCity').value || null, address: $('kAddr').value || null,
        });
        toast('Submitted for review'); viewKyc();
      } catch (err) { $('kError').textContent = err.message; btn.disabled = false; }
    };
  }

  /* ----------------------------------------------------------------- audit */
  async function viewAudit() {
    const res = await api('/audit-logs?limit=100');
    view.innerHTML = `${table([
      { label: 'Action' }, { label: 'Actor' }, { label: 'Target' }, { label: 'When' },
    ], res.data.map((a) => `<tr>
      <td class="tiny mono">${esc(a.action)}</td>
      <td class="tiny dim">${esc(a.actor_email || a.actor_type || 'system')}</td>
      <td class="tiny dim mono">${esc((a.target_type || '') + (a.target_id ? ' ' + String(a.target_id).slice(0, 8) : ''))}</td>
      <td class="tiny dim">${date(a.created_at)}</td>
    </tr>`), { empty: 'No audit entries yet.' })}`;
  }

  /* ------------------------------------------------------------------ help */
  function viewHelp() {
    view.innerHTML = `
      <div class="grid g2">
        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:14px">Common questions</h3>
          <div class="stack" style="display:grid;gap:0">
            ${[
              ['How do I take my first test payment?', 'Overview → Take a test payment. Use an amount ending in .13 to see a decline.'],
              ['Why is my payment still pending?', 'The provider has not confirmed it yet. Open the payment and press "Verify with provider" to force a server-side check.'],
              ['How do I refund?', 'Open the payment and use the refund field. Providers without a public refund API require you to complete it in their portal, then mark it processed.'],
              ['Where did my money go?', 'Nowhere yet: captured money sits in "available to settle" until the provider pays it to your bank. Settlements nets out refunds.'],
              ['Why can I not create a live key?', 'Live keys need a verified account. Submit verification, then wait for approval.'],
              ['Are webhooks retried?', 'Yes, with exponential backoff. Every attempt and status code is in the delivery log.'],
            ].map(([q, a]) => `<details style="border-bottom:1px solid var(--line-soft);padding:12px 0">
              <summary style="cursor:pointer;font-size:.9rem;font-weight:600">${esc(q)}</summary>
              <p class="tiny" style="margin:8px 0 0">${esc(a)}</p></details>`).join('')}
          </div>
        </div>
        <div class="card">
          <h3 style="font-size:1rem;margin-bottom:14px">Get help</h3>
          <div class="field"><label>Subject</label><input id="hpSubject" placeholder="Payout stuck in processing"></div>
          <div class="field"><label>What is happening?</label><textarea id="hpBody" rows="5" placeholder="Include the payment or payout reference."></textarea></div>
          <p class="error-text" id="hpError"></p>
          <button class="btn btn-primary btn-sm" id="hpGo">Send to support</button>
          <hr style="border:0;border-top:1px solid var(--line);margin:20px 0">
          <div class="tiny" style="display:grid;gap:8px">
            <a class="lime" href="../docs.html">API reference →</a>
            <a class="lime" href="../status.html">Platform status →</a>
            <a class="lime" href="../security.html">Security model →</a>
          </div>
        </div>
      </div>`;
    $('hpGo').onclick = async () => {
      try {
        await window.API.post('/api/public/support', {
          email: 'workspace@zoobi.test', subject: $('hpSubject').value, message: $('hpBody').value,
        });
        toast('Sent. We reply by email.');
      } catch (err) { $('hpError').textContent = err.message; }
    };
  }

  /* ---------------------------------------------------------------- router */
  const ROUTES = {
    overview: viewOverview,
    payments: viewPayments,
    transactions: viewPayments,
    links: viewLinks,
    qr: viewQr,
    customers: viewCustomers,
    invoices: () => notBuilt('Invoices', 'The invoice data model and dashboard table exist in the database schema, but invoice creation and sending are not wired into this build yet. Use payment links for one-off requests.'),
    subscriptions: () => notBuilt('Subscriptions', 'Recurring charging needs a provider that supports merchant-initiated transactions. Khalti and eSewa do not expose that publicly, so this is intentionally not switched on.'),
    payouts: viewPayouts,
    beneficiaries: viewBeneficiaries,
    refunds: viewRefunds,
    settlements: viewSettlements,
    reconciliation: viewReconciliation,
    reports: viewReports,
    ledger: viewLedger,
    'api-keys': viewApiKeys,
    webhooks: viewWebhooks,
    team: viewTeam,
    settings: viewSettings,
    kyc: viewKyc,
    audit: viewAudit,
    help: viewHelp,
  };

  function notBuilt(title, reason) {
    view.innerHTML = `<div class="card" style="max-width:640px">
      <h2 style="font-size:1.3rem">${esc(title)}</h2>
      <p style="margin-top:12px">${esc(reason)}</p>
      <div class="notice" style="margin-top:16px">${icon('alert', 17)}<div>Nothing here pretends to work. When it is built and tested, it will appear with real data.</div></div>
      <a class="btn btn-ghost btn-sm" style="margin-top:18px" href="#/overview">Back to overview</a>
    </div>`;
  }

  function route() {
    const id = (location.hash.replace(/^#\/?/, '') || 'overview').split('?')[0];
    state.route = ROUTES[id] ? id : 'overview';
    $('pageTitle').textContent = TITLES[state.route] || 'Dashboard';
    paintNav();
    $('side').classList.remove('open');
    ROUTES[state.route]();
  }

  window.addEventListener('hashchange', route);

  /* ----------------------------------------------------------------- boot */
  (async function boot() {
    try {
      await window.API.detect();
      state.demo = window.API.mode !== 'live';
      $('demoBadge').style.display = state.demo ? 'inline-flex' : 'none';
      const merchant = await window.API.ensureMerchant();
      if (!merchant) { location.href = 'login.html'; return; }
      state.merchant = merchant;
      $('merchantName').textContent = merchant.name;
      $('envChip').innerHTML = merchant.live_enabled
        ? '<span class="dot" style="color:var(--lime)"></span> Live'
        : '<span class="dot" style="color:var(--warn)"></span> Sandbox';
      if (state.demo) {
        $('envChip').innerHTML = '<span class="dot" style="color:var(--info)"></span> Demo';
      }
      setBanner();
      $('menuBtn').onclick = () => $('side').classList.toggle('open');
      $('accountBtn').onclick = () => {
        modal(`<h3>${esc(state.merchant.name)}</h3>
          <p class="tiny dim" style="margin-bottom:16px">${esc(state.merchant.slug)} · ${state.demo ? 'demo workspace' : esc(state.merchant.status)}</p>
          <div class="stack tiny" style="display:grid;gap:8px;color:var(--gray)">
            <div class="between"><span>Workspace ID</span><span class="mono">${esc(String(state.merchant.id).slice(0, 12))}</span></div>
            <div class="between"><span>Live payments</span><span>${state.merchant.live_enabled ? 'enabled' : 'not enabled'}</span></div>
            <div class="between"><span>API endpoint</span><span class="mono">${esc(window.API.state.apiBase || 'demo')}</span></div>
          </div>
          <div class="row" style="justify-content:flex-end;margin-top:20px">
            <a class="btn btn-ghost btn-sm" href="#/settings" data-close>Settings</a>
            <button class="btn btn-primary btn-sm" id="signOut">Sign out</button>
          </div>`, {
          onMount(el, close) {
            el.querySelector('#signOut').onclick = () => { window.API.logout(); location.href = 'login.html'; };
          },
        });
      };
      route();
    } catch (err) {
      view.innerHTML = errorBox(err);
    }
  })();

  /* ------------------------------------------------- remaining views below */
  window.__zoobiDashboard = { state, api, post, view, table, stat, modal, toast, notBuilt, view, reload: route };
})();
