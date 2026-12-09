/* Hosted checkout for a single payment. Sandbox completes here; real rails redirect. */
(function () {
  const { npr, esc, icon, badge } = window.ZUI;
  const host = document.getElementById('co');
  const params = new URLSearchParams(location.search);
  const paymentId = params.get('payment');
  const base = (window.ZOOBI_CONFIG && window.ZOOBI_CONFIG.apiBase) || '';

  const shell = (inner) => `<div class="co-card">${inner}</div>
    <p class="tiny dim center" style="margin-top:16px">Secured by ZOOBI · <a href="../security.html" style="color:var(--gray)">how we handle money</a></p>`;

  function renderError(message, detail) {
    host.innerHTML = shell(`<div class="state">
      ${icon('alert', 34, '')}
      <h2 style="font-size:1.2rem">${esc(message)}</h2>
      ${detail ? `<p class="tiny" style="margin-top:8px">${esc(detail)}</p>` : ''}
      <a class="btn btn-ghost btn-sm" style="margin-top:18px" href="../index.html">Back to ZOOBI</a>
    </div>`);
  }

  if (!paymentId) { renderError('No payment to show', 'This checkout link is incomplete.'); return; }
  if (!base) { renderError('No API configured', 'This static deployment has no ZOOBI API behind it, so a real checkout cannot run.'); return; }

  let payment = null;

  async function load() {
    try {
      const res = await fetch(`${base}/api/public/payments/${paymentId}`);
      if (!res.ok) throw new Error('Payment not found');
      const json = await res.json();
      payment = json.payment;
      draw();
    } catch (err) {
      renderError('We could not load this payment', err.message);
    }
  }

  function draw() {
    const p = payment;
    if (p.status === 'captured') {
      host.innerHTML = shell(`<div class="state">
        <div style="width:56px;height:56px;border-radius:50%;background:rgba(88,224,140,.12);display:grid;place-items:center;margin:0 auto 16px;color:var(--success)">${icon('check', 26)}</div>
        <h2 style="font-size:1.25rem">Payment complete</h2>
        <p class="tiny" style="margin-top:8px">${npr(p.amount_minor)} to ${esc(p.merchant_name)}</p>
        <div class="copy-row" style="margin:18px 0 0"><span>${esc(p.id)}</span><button data-copy="${esc(p.id)}">Copy</button></div>
        <p class="tiny dim" style="margin-top:16px">A receipt is recorded in the merchant's dashboard and posted to their ledger.</p>
      </div>`);
      bindCopy();
      return;
    }
    if (p.status === 'failed' || p.status === 'cancelled') {
      host.innerHTML = shell(`<div class="state">
        <div style="width:56px;height:56px;border-radius:50%;background:rgba(255,107,90,.12);display:grid;place-items:center;margin:0 auto 16px;color:var(--danger)">${icon('alert', 26)}</div>
        <h2 style="font-size:1.25rem">Payment did not go through</h2>
        <p class="tiny" style="margin-top:8px">${esc(p.description || 'No charge was made.')}</p>
        <a class="btn btn-ghost btn-sm" style="margin-top:18px" href="javascript:history.back()">Try again</a>
      </div>`);
      return;
    }

    host.innerHTML = shell(`
      <div class="co-head">
        <div class="between" style="margin-bottom:14px">
          <span class="tiny dim">${esc(p.merchant_name || 'ZOOBI merchant')}</span>
          ${p.mode === 'sandbox' ? '<span class="badge badge-lime">Sandbox</span>' : ''}
        </div>
        <div style="font-size:2rem;font-weight:800;letter-spacing:-.04em">${npr(p.amount_minor)}</div>
        <div class="tiny" style="margin-top:6px">${esc(p.description || 'Payment')}</div>
      </div>
      <div class="co-body">
        <p class="tiny dim" style="margin-bottom:12px">Payment method</p>
        <div class="method on" data-m="sandbox"><span class="rd"></span><div><div style="font-weight:600;font-size:.9rem">ZOOBI Sandbox</div><div class="tiny dim">Test payment, no real money</div></div></div>
        <div class="method" data-m="khalti" style="opacity:.45;cursor:not-allowed"><span class="rd"></span><div><div style="font-weight:600;font-size:.9rem">Khalti</div><div class="tiny dim">Needs the merchant's Khalti keys</div></div></div>
        <div class="method" data-m="esewa" style="opacity:.45;cursor:not-allowed"><span class="rd"></span><div><div style="font-weight:600;font-size:.9rem">eSewa</div><div class="tiny dim">Needs the merchant's eSewa keys</div></div></div>
        <button class="btn btn-primary btn-block" id="payBtn" style="margin-top:18px">Pay ${npr(p.amount_minor)}</button>
        <p class="tiny dim center" style="margin:14px 0 0">Sandbox checkout. No real money moves.</p>
        <p class="error-text center" id="payError"></p>
      </div>`);

    document.getElementById('payBtn').onclick = complete;
  }

  async function complete() {
    const btn = document.getElementById('payBtn');
    btn.disabled = true;
    btn.textContent = 'Processing…';
    try {
      const res = await fetch(`${base}/api/public/payments/${paymentId}/complete`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'Payment failed');
      payment = json.payment || payment;
      draw();
    } catch (err) {
      document.getElementById('payError').textContent = err.message;
      btn.disabled = false;
      btn.textContent = `Pay ${npr(payment.amount_minor)}`;
    }
  }

  function bindCopy() {
    host.querySelectorAll('[data-copy]').forEach((b) => {
      b.onclick = () => window.ZUI.copy(b.dataset.copy, 'Copied');
    });
  }

  load();
})();
