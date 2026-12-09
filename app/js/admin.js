/* ZOOBI platform admin console. Requires a platform-administrator session. */
(function () {
  const { icon, npr, esc, badge, date, toast, modal, table, stat, emptyState, notice } = window.ZUI;
  const $ = (id) => document.getElementById(id);
  const view = $('view');
  const state = { route: 'overview', demo: false, me: null };

  const NAV = [
    ['overview', 'Overview', 'overview'],
    ['merchants', 'Merchants', 'customers'],
    ['kyc', 'KYC queue', 'users'],
    ['payouts', 'Payout approvals', 'payouts'],
    ['risk', 'Risk events', 'alert'],
    ['integrity', 'Ledger integrity', 'shield'],
    ['audit', 'Audit log', 'clock'],
    ['support', 'Support', 'help'],
    ['providers', 'Providers', 'webhooks'],
    ['settings', 'Platform settings', 'settings'],
  ];
  const TITLES = Object.fromEntries(NAV.map(([id, label]) => [id, label]));

  const DEMO = {
    totals: { merchants: 3, live_merchants: 1, under_review: 1, gmv: 12480000, revenue: 249600, payouts_waiting: 1, kyc_waiting: 1, open_risk: 1, open_tickets: 1 },
    integrity: { balanced: true, unbalanced_transactions: 0, total_debits: 12480000, total_credits: 12480000 },
    recent_merchants: [
      { id: 'm1', name: 'Himalayan Threads', status: 'sandbox', account_type: 'business', created_at: new Date(Date.now() - 8.64e7 * 12).toISOString() },
      { id: 'm2', name: 'Kathmandu Coffee Co.', status: 'live', account_type: 'company', created_at: new Date(Date.now() - 8.64e7 * 30).toISOString() },
      { id: 'm3', name: 'Sagarmatha Prints', status: 'under_review', account_type: 'sole_proprietor', created_at: new Date(Date.now() - 8.64e7 * 2).toISOString() },
    ],
    merchants: [
      { id: 'm1', name: 'Himalayan Threads', slug: 'himalayan-threads', status: 'sandbox', live_enabled: false, account_type: 'business', owner_email: 'demo@zoobi.test', gmv: 623000, created_at: new Date(Date.now() - 8.64e7 * 12).toISOString() },
      { id: 'm2', name: 'Kathmandu Coffee Co.', slug: 'ktm-coffee', status: 'live', live_enabled: true, account_type: 'company', owner_email: 'owner@ktmcoffee.test', gmv: 11857000, created_at: new Date(Date.now() - 8.64e7 * 30).toISOString() },
      { id: 'm3', name: 'Sagarmatha Prints', slug: 'sagarmatha-prints', status: 'under_review', live_enabled: false, account_type: 'sole_proprietor', owner_email: 'hello@sagarmatha.test', gmv: 0, created_at: new Date(Date.now() - 8.64e7 * 2).toISOString() },
    ],
    kyc: [{ id: 'k1', merchant_name: 'Sagarmatha Prints', account_type: 'sole_proprietor', legal_name: 'Sagarmatha Prints', pan_vat: '601234567', city: 'Lalitpur', status: 'submitted', created_at: new Date(Date.now() - 8.64e7 * 2).toISOString() }],
    payouts: [{ id: 'p1', merchant_name: 'Kathmandu Coffee Co.', beneficiary_name: 'Coffee Supplier', amount_minor: 6400000, status: 'pending_approval', mode: 'sandbox', created_at: new Date(Date.now() - 8.64e7).toISOString() }],
    risk: [{ id: 'r1', merchant_name: 'Himalayan Threads', kind: 'velocity', severity: 'medium', status: 'open', details: { note: '14 payments from 3 devices within 20 minutes' }, created_at: new Date(Date.now() - 3.6e6).toISOString() }],
    audit: [{ id: 'a1', action: 'merchant.approved', actor_email: 'admin@zoobi.test', merchant_name: 'Kathmandu Coffee Co.', created_at: new Date(Date.now() - 8.64e7 * 5).toISOString() }],
    support: [{ id: 's1', subject: 'How do I add a second team member?', status: 'open', priority: 'normal', created_at: new Date(Date.now() - 8.64e7).toISOString() }],
    settings: [
      { key: 'live_mode_enabled', value: false }, { key: 'default_fee_bps', value: 200 },
      { key: 'settlement_delay_hours', value: 48 }, { key: 'payout_approval_threshold_minor', value: 5000000 },
    ],
  };

  const call = (path, opts) => window.API.get(`/api/admin${path}`, opts);

  function paintNav() {
    $('navList').innerHTML = NAV.map(([id, label, ic]) =>
      `<a href="#/${id}" class="${state.route === id ? 'active' : ''}">${icon(ic, 17)}<span>${label}</span></a>`).join('');
  }

  function guard(err) {
    if (err.status === 403) {
      view.innerHTML = `<div class="card" style="max-width:560px">
        <h2 style="font-size:1.2rem">Administrator access required</h2>
        <p style="margin-top:10px">${esc(err.message)}</p>
        <p class="tiny dim">This console is separate from the merchant dashboard. An ordinary merchant account cannot reach it, and the API enforces that independently of this page.</p>
        <a class="btn btn-ghost btn-sm" style="margin-top:16px" href="login.html">Sign in with an admin account</a>
      </div>`;
      return true;
    }
    return false;
  }

  async function load(fn) {
    view.innerHTML = `<div class="empty">Loading…</div>`;
    try { await fn(); } catch (err) { if (!guard(err)) view.innerHTML = `<div class="card"><h3>${esc(err.message)}</h3></div>`; }
  }

  /* -------------------------------------------------------------- overview */
  const views = {
    overview: () => load(async () => {
      const d = state.demo ? { totals: DEMO.totals, recent_merchants: DEMO.recent_merchants, integrity: DEMO.integrity } : await call('/overview');
      view.innerHTML = `
        <div class="stats" style="margin-bottom:16px">
          ${stat('Gross volume', npr(d.totals.gmv), 'all captured payments')}
          ${stat('Platform revenue', npr(d.totals.revenue), 'fees recognised')}
          ${stat('Merchants', String(d.totals.merchants), `${d.totals.live_merchants} live`)}
          ${stat('Needs attention', String(Number(d.totals.kyc_waiting) + Number(d.totals.payouts_waiting) + Number(d.totals.open_risk)), `${d.totals.kyc_waiting} KYC · ${d.totals.payouts_waiting} payouts · ${d.totals.open_risk} risk`)}
        </div>
        <div class="grid g2">
          <div class="card">
            <h3 style="font-size:1rem;margin-bottom:14px">Ledger integrity</h3>
            <div class="row" style="gap:10px">
              <span class="badge ${d.integrity.balanced ? 'badge-success' : 'badge-danger'}">${d.integrity.balanced ? 'Balanced' : 'Imbalance detected'}</span>
              <span class="tiny dim">${d.integrity.unbalanced_transactions} unbalanced transactions</span>
            </div>
            <div class="tiny" style="display:grid;gap:8px;margin-top:16px;color:var(--gray)">
              <div class="between"><span>Total debits</span><span class="mono">${npr(d.integrity.total_debits)}</span></div>
              <div class="between"><span>Total credits</span><span class="mono">${npr(d.integrity.total_credits)}</span></div>
            </div>
            <a class="btn btn-ghost btn-sm" style="margin-top:16px" href="#/integrity">Open integrity check</a>
          </div>
          <div class="card">
            <h3 style="font-size:1rem;margin-bottom:14px">Newest merchants</h3>
            <div class="stack tiny" style="display:grid;gap:10px">
              ${d.recent_merchants.map((m) => `<div class="between">
                <div><strong>${esc(m.name)}</strong><div class="dim">${esc(m.account_type)} · ${date(m.created_at, false)}</div></div>
                ${badge(m.status)}
              </div>`).join('') || '<span class="dim">None yet</span>'}
            </div>
          </div>
        </div>`;
    }),

    merchants: () => load(async () => {
      const d = state.demo ? { data: DEMO.merchants } : await call('/merchants');
      view.innerHTML = table([
        { label: 'Merchant' }, { label: 'Type' }, { label: 'Owner' }, { label: 'Status' },
        { label: 'GMV', num: true }, { label: '' },
      ], d.data.map((m) => `<tr>
        <td><strong>${esc(m.name)}</strong><div class="tiny dim mono">${esc(m.slug)}</div></td>
        <td class="tiny">${esc(m.account_type)}</td>
        <td class="tiny dim">${esc(m.owner_email || '—')}</td>
        <td>${badge(m.status)}</td>
        <td class="num">${npr(m.gmv)}</td>
        <td><div class="row" style="gap:6px;justify-content:flex-end">
          ${m.status === 'suspended' ? `<button class="btn btn-ghost btn-sm" data-act="reactivate" data-id="${m.id}">Reactivate</button>`
            : `<button class="btn btn-ghost btn-sm" data-act="suspend" data-id="${m.id}">Suspend</button>`}
        </div></td>
      </tr>`), { empty: 'No merchants' });
      view.querySelectorAll('[data-act]').forEach((b) => {
        b.onclick = async () => {
          const action = b.dataset.act;
          if (!confirm(`${action === 'suspend' ? 'Suspend' : 'Reactivate'} this merchant? ${action === 'suspend' ? 'Their API keys will be revoked.' : ''}`)) return;
          try { await window.API.post(`/api/admin/merchants/${b.dataset.id}/${action}`, {}); toast('Done'); views.merchants(); }
          catch (err) { toast(err.message, 'err'); }
        };
      });
    }),

    kyc: () => load(async () => {
      const d = state.demo ? { data: DEMO.kyc } : await call('/kyc');
      view.innerHTML = `${notice('Approving KYC enables live payments. That switch is the only path to real money in the product.', 'info')}
        <div style="margin-top:16px">${table([
          { label: 'Merchant' }, { label: 'Legal name' }, { label: 'PAN/VAT' }, { label: 'Status' }, { label: 'Submitted' }, { label: '' },
        ], d.data.map((k) => `<tr>
          <td><strong>${esc(k.merchant_name)}</strong><div class="tiny dim">${esc(k.account_type)}</div></td>
          <td class="tiny">${esc(k.legal_name)}</td>
          <td class="mono tiny">${esc(k.pan_vat || '—')}</td>
          <td>${badge(k.status)}</td>
          <td class="tiny dim">${date(k.created_at, false)}</td>
          <td><div class="row" style="gap:6px;justify-content:flex-end">
            ${['submitted', 'under_review'].includes(k.status) ? `
              <button class="btn btn-primary btn-sm" data-review="approved" data-id="${k.id}">Approve</button>
              <button class="btn btn-ghost btn-sm" data-review="more_info" data-id="${k.id}">More info</button>
              <button class="btn btn-danger btn-sm" data-review="rejected" data-id="${k.id}">Reject</button>` : ''}
          </div></td>
        </tr>`), { empty: 'Queue is empty' })}</div>`;
      view.querySelectorAll('[data-review]').forEach((b) => {
        b.onclick = async () => {
          const decision = b.dataset.review;
          const notes = decision === 'approved' ? null : prompt('Reason (shown to the merchant):');
          if (decision !== 'approved' && !notes) return;
          try { await window.API.post(`/api/admin/kyc/${b.dataset.id}/review`, { decision, notes }); toast('Recorded'); views.kyc(); }
          catch (err) { toast(err.message, 'err'); }
        };
      });
    }),

    payouts: () => load(async () => {
      const d = state.demo ? { data: DEMO.payouts } : await call('/payouts');
      view.innerHTML = table([
        { label: 'Merchant' }, { label: 'Beneficiary' }, { label: 'Amount', num: true },
        { label: 'Status' }, { label: 'Mode' }, { label: 'Created' }, { label: '' },
      ], d.data.map((p) => `<tr>
        <td>${esc(p.merchant_name)}</td>
        <td class="tiny">${esc(p.beneficiary_name)}</td>
        <td class="num">${npr(p.amount_minor)}</td>
        <td>${badge(p.status)}</td>
        <td class="tiny dim">${esc(p.mode)}</td>
        <td class="tiny dim">${date(p.created_at)}</td>
        <td>${p.status === 'pending_approval' ? `<button class="btn btn-primary btn-sm" data-approve="${p.id}">Approve</button>` : ''}</td>
      </tr>`), { empty: 'No payouts' });
      view.querySelectorAll('[data-approve]').forEach((b) => {
        b.onclick = async () => {
          try { await window.API.post(`/api/admin/payouts/${b.dataset.approve}/approve`, {}); toast('Approved'); views.payouts(); }
          catch (err) { toast(err.message, 'err'); }
        };
      });
    }),

    risk: () => load(async () => {
      const d = state.demo ? { data: DEMO.risk } : await call('/risk-events');
      view.innerHTML = table([
        { label: 'Merchant' }, { label: 'Kind' }, { label: 'Severity' }, { label: 'Status' }, { label: 'Detail' }, { label: 'When' }, { label: '' },
      ], d.data.map((r) => `<tr>
        <td>${esc(r.merchant_name)}</td>
        <td class="tiny mono">${esc(r.kind)}</td>
        <td>${badge(r.severity === 'high' ? 'failed' : r.severity === 'medium' ? 'pending' : 'active')}</td>
        <td>${badge(r.status)}</td>
        <td class="tiny dim">${esc(r.details?.note || JSON.stringify(r.details))}</td>
        <td class="tiny dim">${date(r.created_at)}</td>
        <td>${r.status === 'open' ? `<button class="btn btn-ghost btn-sm" data-resolve="${r.id}">Resolve</button>` : ''}</td>
      </tr>`), { empty: 'No risk events' });
      view.querySelectorAll('[data-resolve]').forEach((b) => {
        b.onclick = async () => {
          try { await window.API.post(`/api/admin/risk-events/${b.dataset.resolve}/resolve`, { status: 'resolved' }); toast('Resolved'); views.risk(); }
          catch (err) { toast(err.message, 'err'); }
        };
      });
    }),

    integrity: () => load(async () => {
      const d = state.demo ? DEMO.integrity : await call('/integrity');
      view.innerHTML = `<div class="card" style="max-width:620px">
        <h2 style="font-size:1.3rem">${d.balanced ? 'The ledger balances' : 'Imbalance detected'}</h2>
        <p style="margin-top:10px">Every transaction is re-summed from the raw entries. A single unbalanced row fails this check, and the test suite asserts it stays clean.</p>
        <div class="tiny" style="display:grid;gap:10px;margin-top:18px;color:var(--gray)">
          <div class="between"><span>Unbalanced transactions</span><strong>${d.unbalanced_transactions}</strong></div>
          <div class="between"><span>Total debits</span><strong class="mono">${npr(d.total_debits)}</strong></div>
          <div class="between"><span>Total credits</span><strong class="mono">${npr(d.total_credits)}</strong></div>
          <div class="between"><span>Difference</span><strong class="mono ${d.balanced ? 'lime' : ''}">${npr(d.total_debits - d.total_credits)}</strong></div>
        </div>
        <span class="badge ${d.balanced ? 'badge-success' : 'badge-danger'}" style="margin-top:18px">${d.balanced ? 'Healthy' : 'Needs investigation'}</span>
      </div>`;
    }),

    audit: () => load(async () => {
      const d = state.demo ? { data: DEMO.audit } : await call('/audit-logs');
      view.innerHTML = table([
        { label: 'Action' }, { label: 'Actor' }, { label: 'Merchant' }, { label: 'When' },
      ], d.data.map((a) => `<tr>
        <td class="mono tiny">${esc(a.action)}</td>
        <td class="tiny dim">${esc(a.actor_email || a.actor_type)}</td>
        <td class="tiny dim">${esc(a.merchant_name || '—')}</td>
        <td class="tiny dim">${date(a.created_at)}</td>
      </tr>`), { empty: 'No audit entries' });
    }),

    support: () => load(async () => {
      const d = state.demo ? { data: DEMO.support } : await call('/support-tickets');
      view.innerHTML = table([
        { label: 'Subject' }, { label: 'Priority' }, { label: 'Status' }, { label: 'When' }, { label: '' },
      ], d.data.map((t) => `<tr>
        <td>${esc(t.subject)}</td>
        <td class="tiny">${esc(t.priority)}</td>
        <td>${badge(t.status)}</td>
        <td class="tiny dim">${date(t.created_at)}</td>
        <td>${t.status !== 'resolved' ? `<button class="btn btn-ghost btn-sm" data-close-ticket="${t.id}">Resolve</button>` : ''}</td>
      </tr>`), { empty: 'No tickets' });
      view.querySelectorAll('[data-close-ticket]').forEach((b) => {
        b.onclick = async () => {
          try { await window.API.patch(`/api/admin/support-tickets/${b.dataset.closeTicket}`, { status: 'resolved' }); toast('Resolved'); views.support(); }
          catch (err) { toast(err.message, 'err'); }
        };
      });
    }),

    providers: () => load(async () => {
      const d = state.demo ? { providers: [
        { id: 'sandbox', displayName: 'ZOOBI Sandbox', status: 'ready', modes: ['sandbox'] },
        { id: 'khalti', displayName: 'Khalti', status: 'ready', modes: ['sandbox', 'live'] },
        { id: 'esewa', displayName: 'eSewa', status: 'ready', modes: ['sandbox', 'live'] },
        { id: 'fonepay', displayName: 'Fonepay', status: 'not_integrated', reason: 'Needs a signed merchant agreement and DV secret.', requires: ['merchant onboarding'] },
        { id: 'connectips', displayName: 'ConnectIPS', status: 'not_integrated', reason: 'Issued by NCHL to onboarded institutions.', requires: ['NCHL onboarding'] },
      ] } : await call('/providers');
      view.innerHTML = table([
        { label: 'Provider' }, { label: 'Status' }, { label: 'Modes' }, { label: 'Requirement' },
      ], d.providers.map((p) => `<tr>
        <td><strong>${esc(p.displayName)}</strong><div class="tiny dim mono">${esc(p.id)}</div></td>
        <td>${p.status === 'ready' ? badge('active') : badge('pending')}</td>
        <td class="tiny">${esc((p.modes || []).join(', ') || '—')}</td>
        <td class="tiny dim">${esc(p.reason || '—')}</td>
      </tr>`), { empty: 'No providers' });
    }),

    settings: () => load(async () => {
      const d = state.demo ? { data: DEMO.settings } : await call('/settings');
      view.innerHTML = `${notice('Live mode is the master switch for real money. It is off, and turning it on requires provider agreements and a legal position first.', 'info')}
        <div style="margin-top:16px" class="stack">${d.data.map((s) => `<div class="card-flat between">
          <div><strong class="tiny mono">${esc(s.key)}</strong>
            <div class="tiny dim">${esc(JSON.stringify(s.value))}</div></div>
          <button class="btn btn-ghost btn-sm" data-set="${esc(s.key)}">Change</button>
        </div>`).join('')}</div>`;
      view.querySelectorAll('[data-set]').forEach((b) => {
        b.onclick = async () => {
          const key = b.dataset.set;
          const raw = prompt(`New value for ${key} (JSON):`, key === 'live_mode_enabled' ? 'false' : '');
          if (raw === null) return;
          let value;
          try { value = JSON.parse(raw); } catch { toast('Enter valid JSON, e.g. true, 200 or "text"', 'err'); return; }
          if (key === 'live_mode_enabled' && value === true && !confirm('Enabling live mode lets verified merchants take real money. Provider agreements and a legal position must exist. Continue?')) return;
          try { await window.API.patch(`/api/admin/settings/${key}`, { value }); toast('Updated'); views.settings(); }
          catch (err) { toast(err.message, 'err'); }
        };
      });
    }),
  };

  function route() {
    const id = (location.hash.replace(/^#\/?/, '') || 'overview').split('?')[0];
    state.route = views[id] ? id : 'overview';
    $('pageTitle').textContent = TITLES[state.route] || 'Admin';
    paintNav();
    $('side').classList.remove('open');
    views[state.route]();
  }
  window.addEventListener('hashchange', route);

  (async function boot() {
    await window.API.detect();
    state.demo = window.API.mode !== 'live';
    $('demoBadge').style.display = state.demo ? 'inline-flex' : 'none';
    if (state.demo) {
      $('banner').innerHTML = `<div style="padding:12px clamp(16px,3vw,30px) 0">${notice('<strong>Demo data.</strong> No API is configured, so this console shows sample records. Actions are disabled.', 'info')}</div>`;
      $('whoami').textContent = 'demo admin';
      route();
      return;
    }
    try {
      const me = await window.API.get('/api/auth/me');
      if (!me.user.is_platform_admin) {
        view.innerHTML = `<div class="card" style="max-width:560px">
          <h2 style="font-size:1.2rem">Administrator access required</h2>
          <p style="margin-top:10px">This account is not a platform administrator.</p>
          <a class="btn btn-ghost btn-sm" style="margin-top:16px" href="dashboard.html">Go to the merchant dashboard</a>
        </div>`;
        return;
      }
      $('whoami').textContent = me.user.email;
      route();
    } catch (err) {
      view.innerHTML = `<div class="card" style="max-width:520px">
        <h2 style="font-size:1.2rem">Sign in required</h2>
        <p style="margin-top:10px">${esc(err.message)}</p>
        <a class="btn btn-primary btn-sm" style="margin-top:16px" href="login.html">Sign in</a>
      </div>`;
    }
  })();

  $('signOut').onclick = () => { window.API.logout(); location.href = 'login.html'; };
  $('menuBtn').onclick = () => $('side').classList.toggle('open');
})();
