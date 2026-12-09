/* Shared UI helpers: formatting, icons, toasts, modals, charts, small components. */
(function () {
  const ICONS = {
    overview: '<path d="M3 3h7v7H3zM14 3h7v4h-7zM14 10h7v11h-7zM3 13h7v8H3z"/>',
    payments: '<path d="M2 7h20v10H2z"/><path d="M2 11h20"/>',
    transactions: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    links: '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>',
    qr: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 20h1"/>',
    customers: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M17 11a3 3 0 1 0 0-6"/><path d="M18 20a5 5 0 0 0-2-4"/>',
    payouts: '<path d="M12 3v13"/><path d="m7 11 5 5 5-5"/><path d="M4 21h16"/>',
    beneficiaries: '<path d="M4 21V9l8-5 8 5v12"/><path d="M9 21v-6h6v6"/>',
    refunds: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
    invoices: '<path d="M6 2h9l4 4v16H6z"/><path d="M9 9h7M9 13h7M9 17h4"/>',
    subscriptions: '<path d="M4 7a8 8 0 0 1 16 0"/><path d="M4 17a8 8 0 0 0 16 0"/><path d="M4 3v4h4M20 21v-4h-4"/>',
    settlements: '<path d="M3 6h18v12H3z"/><path d="M7 12h10"/><circle cx="12" cy="12" r="2"/>',
    reconciliation: '<path d="M9 3v18M15 3v18"/><path d="M3 9h18M3 15h18"/>',
    reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    keys: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8 3 3-2 2-2-2"/>',
    webhooks: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M6 6l2 2M16 16l2 2M18 6l-2 2M8 16l-2 2"/>',
    team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="18" cy="9" r="2.5"/><path d="M16 20a5 5 0 0 1 6-4.6"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 14a2 2 0 0 1 0-4h.1A1.7 1.7 0 0 0 4.6 7a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.6 1h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.6 1z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.9-.9 1.6v.4"/><path d="M12 17h.01"/>',
    shield: '<path d="M12 2 4 6v6c0 5 3.4 8.5 8 10 4.6-1.5 8-5 8-10V6z"/><path d="m9 12 2 2 4-4"/>',
    bolt: '<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',
    code: '<path d="m8 6-6 6 6 6M16 6l6 6-6 6"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 9v5M12 17h.01"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v6H4V6h6"/>',
    logout: '<path d="M9 21H4V3h5"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    empty: '<path d="M3 7h18v12H3z"/><path d="M3 7l3-4h12l3 4"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/>',
    wallet: '<path d="M3 7h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3z"/><path d="M3 7V5a2 2 0 0 1 2-2h12"/><circle cx="17" cy="13" r="1.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  };

  function icon(name, size = 18, cls = '') {
    const body = ICONS[name] || ICONS.overview;
    return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  }

  const npr = (minor, opts = {}) => {
    const v = Number(minor || 0) / 100;
    const s = new Intl.NumberFormat('en-NP', { minimumFractionDigits: opts.decimals ?? 2, maximumFractionDigits: opts.decimals ?? 2 }).format(Math.abs(v));
    return `${v < 0 ? '−' : ''}Rs ${s}`;
  };
  const compact = (minor) => {
    const v = Math.abs(Number(minor || 0)) / 100;
    if (v >= 1e7) return `Rs ${(v / 1e7).toFixed(2)} Cr`;
    if (v >= 1e5) return `Rs ${(v / 1e5).toFixed(2)} L`;
    if (v >= 1e3) return `Rs ${(v / 1e3).toFixed(1)}k`;
    return `Rs ${v.toFixed(0)}`;
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const STATUS_CLASS = {
    captured: 'badge-success', completed: 'badge-success', settled: 'badge-success', processed: 'badge-success',
    active: 'badge-success', approved: 'badge-success', paid: 'badge-success', delivered: 'badge-success',
    pending: 'badge-warn', pending_approval: 'badge-warn', in_transit: 'badge-warn', processing: 'badge-warn',
    created: 'badge', submitted: 'badge-info', under_review: 'badge-info', authorized: 'badge-info',
    failed: 'badge-danger', rejected: 'badge-danger', cancelled: 'badge-danger', dead: 'badge-danger',
    refunded: 'badge-info', partially_refunded: 'badge-info', reversed: 'badge-danger',
    sandbox: 'badge-lime', live: 'badge-lime', suspended: 'badge-danger', disabled: 'badge',
  };
  const badge = (status) => `<span class="badge ${STATUS_CLASS[status] || 'badge'}">${esc(String(status || '').replace(/_/g, ' '))}</span>`;

  const date = (iso, withTime = true) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleString('en-GB', withTime
      ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: 'short', year: 'numeric' });
  };

  /* ------------------------------------------------------------- toasts --- */
  function toast(message, type = 'ok') {
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toast-wrap'; document.body.appendChild(wrap); }
    const el = document.createElement('div');
    el.className = `toast ${type === 'err' ? 'err' : ''}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function copy(text, label = 'Copied') {
    navigator.clipboard?.writeText(text).then(() => toast(label)).catch(() => toast('Copy failed', 'err'));
  }

  /* -------------------------------------------------------------- modal --- */
  function modal(html, { onMount } = {}) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg open';
    bg.innerHTML = `<div class="modal">${html}</div>`;
    document.body.appendChild(bg);
    const close = () => bg.remove();
    bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
    bg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    onMount?.(bg.querySelector('.modal'), close);
    return { close, el: bg.querySelector('.modal') };
  }

  /* -------------------------------------------------------------- chart --- */
  function barChart(series, { height = 170 } = {}) {
    if (!series?.length) return `<div class="empty">${icon('reports', 30)}<p>No activity in this period</p></div>`;
    const max = Math.max(...series.map((s) => s.gross_minor), 1);
    return `<div class="bars" style="height:${height}px">${series.map((s) => {
      const h = Math.max((s.gross_minor / max) * 100, 1.5);
      return `<div class="bar-col" title="${s.day} — ${npr(s.gross_minor)}">
        <div class="bar ${s.gross_minor ? '' : 'mut'}" style="height:${h}%"></div>
        <div class="bar-x">${s.day.slice(8)}</div>
      </div>`;
    }).join('')}</div>`;
  }

  function donut(items, { size = 132 } = {}) {
    const total = items.reduce((a, b) => a + b.gross_minor, 0) || 1;
    const colors = ['#D9FF65', '#8FBF3A', '#5C8F2A', '#A1A1AA', '#4A4A4A'];
    let offset = 0;
    const r = 54, c = 2 * Math.PI * r;
    const rings = items.map((it, i) => {
      const frac = it.gross_minor / total;
      const seg = `<circle cx="66" cy="66" r="${r}" fill="none" stroke="${colors[i % colors.length]}"
        stroke-width="16" stroke-dasharray="${(frac * c).toFixed(2)} ${c.toFixed(2)}"
        stroke-dashoffset="${(-offset * c).toFixed(2)}" transform="rotate(-90 66 66)"/>`;
      offset += frac;
      return seg;
    }).join('');
    return `<div class="donut">
      <svg viewBox="0 0 132 132" width="${size}" height="${size}">
        <circle cx="66" cy="66" r="54" fill="none" stroke="#232323" stroke-width="16"/>${rings}
      </svg>
      <div class="donut-key">${items.length ? items.map((it, i) => `<div>
        <i style="width:8px;height:8px;border-radius:2px;background:${colors[i % colors.length]};display:inline-block"></i>
        ${esc((it.method || 'other').replace(/_/g, ' '))}
        <b>${((it.gross_minor / total) * 100).toFixed(0)}%</b></div>`).join('') : '<div class="dim">No payments yet</div>'}</div>
    </div>`;
  }

  function emptyState(text, action = '') {
    return `<div class="empty">${icon('empty', 30)}<p>${esc(text)}</p>${action}</div>`;
  }

  function notice(text, kind = 'warn') {
    return `<div class="notice ${kind === 'info' ? 'info' : ''}">${icon(kind === 'info' ? 'shield' : 'alert', 17)}<div>${text}</div></div>`;
  }

  window.ZUI = { icon, npr, compact, esc, badge, date, toast, copy, modal, barChart, donut, emptyState, notice };
})();
