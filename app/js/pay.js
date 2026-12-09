/* Public payment link page. Mobile-first, branded by the merchant. */
(function () {
  const { npr, esc, icon } = window.ZUI;
  const host = document.getElementById('co');
  const code = new URLSearchParams(location.search).get('c');
  const base = (window.ZOOBI_CONFIG && window.ZOOBI_CONFIG.apiBase) || '';
  let link = null;

  const card = (inner) => `<div class="co-card">${inner}</div>
    <p class="tiny dim center" style="margin-top:16px">Payments by ZOOBI</p>`;

  function fail(message, detail) {
    host.innerHTML = card(`<div style="text-align:center;padding:40px 24px">
      ${icon('alert', 32)}
      <h2 style="font-size:1.15rem;margin-top:12px">${esc(message)}</h2>
      ${detail ? `<p class="tiny" style="margin-top:8px">${esc(detail)}</p>` : ''}
    </div>`);
  }

  if (!code) { fail('No payment link', 'This URL is missing its code.'); return; }
  if (!base) { fail('No API configured', 'This deployment is a static preview. A real payment link needs the ZOOBI API.'); return; }

  (async () => {
    try {
      const res = await fetch(`${base}/api/public/links/${code}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'Link unavailable');
      link = json;
      draw();
    } catch (err) { fail('This link is not available', err.message); }
  })();

  function draw() {
    const l = link.link;
    const m = link.merchant;
    const needsAmount = !l.amount_minor;
    host.innerHTML = card(`
      <div class="co-head">
        <div style="font-weight:600;font-size:.85rem;margin-bottom:10px">${esc(m.name)}</div>
        ${needsAmount
          ? '<div class="tiny dim">Enter the amount below</div>'
          : `<div style="font-size:2rem;font-weight:800;letter-spacing:-.04em">${npr(l.amount_minor)}</div>`}
        <div class="tiny" style="margin-top:6px">${esc(l.title)}</div>
        ${l.description ? `<div class="tiny dim" style="margin-top:4px">${esc(l.description)}</div>` : ''}
      </div>
      <div class="co-body">
        <form id="payForm">
          ${needsAmount ? `<div class="field"><label>Amount (NPR)</label><input id="pAmount" type="number" step="0.01" min="1" required></div>` : ''}
          ${l.customer_fields?.name ? `<div class="field"><label>Full name</label><input id="pName" placeholder="Your name"></div>` : ''}
          ${l.customer_fields?.email ? `<div class="field"><label>Email</label><input id="pEmail" type="email" placeholder="you@example.com"></div>` : ''}
          ${l.customer_fields?.phone ? `<div class="field"><label>Phone</label><input id="pPhone" placeholder="98XXXXXXXX"></div>` : ''}
          <button class="btn btn-primary btn-block" id="pGo" type="submit">${needsAmount ? 'Continue' : `Pay ${npr(l.amount_minor)}`}</button>
          <p class="error-text" id="pError"></p>
        </form>
        <p class="tiny dim center" style="margin-top:14px">Sandbox payment. No real money moves.</p>
      </div>`);

    document.getElementById('payForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('pGo');
      btn.disabled = true; btn.textContent = 'Starting…';
      try {
        const body = {
          customer: {
            name: document.getElementById('pName')?.value || null,
            email: document.getElementById('pEmail')?.value || null,
            phone: document.getElementById('pPhone')?.value || null,
          },
          amount: needsAmount ? Number(document.getElementById('pAmount').value) : undefined,
          provider: 'sandbox',
        };
        const res = await fetch(`${base}/api/public/links/${code}/pay`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || 'Could not start payment');
        if (json.redirect) location.href = json.redirect;
        else throw new Error('No redirect returned');
      } catch (err) {
        document.getElementById('pError').textContent = err.message;
        btn.disabled = false; btn.textContent = 'Try again';
      }
    });
  }
})();
