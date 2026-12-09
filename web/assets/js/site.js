/* Marketing site chrome: nav, footer, reveal animations, mobile menu. */
(function () {
  const { icon } = window.ZUI;

  const NAV = [
    ['Products', 'products.html'],
    ['Payments', 'payments.html'],
    ['Payouts', 'payouts.html'],
    ['Developers', 'developers.html'],
    ['Pricing', 'pricing.html'],
    ['Docs', 'docs.html'],
  ];

  function logo() {
    return `<a class="brand" href="index.html" aria-label="ZOOBI home">
      <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true">
        <rect width="64" height="64" rx="17" fill="#D9FF65"/>
        <g stroke="#101010" stroke-width="7.5" stroke-linecap="round" fill="none">
          <path d="M18.5 21.5h27"/><path d="M45.5 21.5 18.5 42.5"/><path d="M18.5 42.5h27"/>
        </g>
      </svg><span>zoobi</span></a>`;
  }

  function mountNav() {
    const host = document.getElementById('nav');
    if (!host) return;
    const page = location.pathname.split('/').pop() || 'index.html';
    host.className = 'nav';
    host.innerHTML = `<div class="wrap nav-inner">
      ${logo()}
      <nav class="nav-links" aria-label="Main">
        ${NAV.map(([label, href]) => `<a href="${href}" ${page === href ? 'aria-current="page"' : ''}>${label}</a>`).join('')}
      </nav>
      <div class="nav-cta">
        <a class="btn btn-ghost btn-sm" href="app/login.html">Sign in</a>
        <a class="btn btn-primary btn-sm" href="app/login.html?mode=signup">Create account</a>
        <button class="nav-toggle" aria-label="Open menu" aria-expanded="false">${icon('transactions', 18)}</button>
      </div>
    </div>
    <div class="mobile-menu" id="mobileMenu">
      ${NAV.map(([label, href]) => `<a href="${href}">${label}</a>`).join('')}
      <a href="app/login.html">Sign in</a>
      <a href="app/login.html?mode=signup">Create account</a>
    </div>`;

    const toggle = host.querySelector('.nav-toggle');
    const menu = host.querySelector('#mobileMenu');
    toggle.addEventListener('click', () => {
      const open = menu.style.display === 'block';
      menu.style.display = open ? 'none' : 'block';
      toggle.setAttribute('aria-expanded', String(!open));
    });
    window.addEventListener('scroll', () => {
      host.classList.toggle('scrolled', window.scrollY > 8);
    }, { passive: true });
  }

  function mountFooter() {
    const host = document.getElementById('footer');
    if (!host) return;
    host.className = 'footer';
    host.innerHTML = `<div class="wrap">
      <div class="footer-grid">
        <div>
          ${logo()}
          <p class="tiny" style="margin-top:14px;max-width:26ch">Payment infrastructure built in Nepal. Money moves. Brain stays smooth.</p>
          <p class="tiny dim" style="margin-top:12px">Kathmandu, Nepal</p>
        </div>
        <div>
          <h5>Products</h5>
          <a href="payments.html">Payments</a>
          <a href="payouts.html">Payouts</a>
          <a href="payment-links.html">Payment links</a>
          <a href="products.html">Checkout</a>
        </div>
        <div>
          <h5>Developers</h5>
          <a href="developers.html">Overview</a>
          <a href="docs.html">API reference</a>
          <a href="docs.html#webhooks">Webhooks</a>
          <a href="status.html">Status</a>
        </div>
        <div>
          <h5>Company</h5>
          <a href="about.html">About</a>
          <a href="security.html">Security</a>
          <a href="contact.html">Contact</a>
          <a href="pricing.html">Pricing</a>
        </div>
        <div>
          <h5>Legal</h5>
          <a href="terms.html">Terms</a>
          <a href="privacy.html">Privacy</a>
          <a href="security.html#compliance">Compliance</a>
        </div>
      </div>
      <div class="footer-bottom">
        <span>© ${new Date().getFullYear()} ZOOBI. Sandbox software. Live money movement requires provider agreements and regulatory authorisation.</span>
        <span>Built in Nepal · NPR · Asia/Kathmandu</span>
      </div>
    </div>`;
  }

  function reveal() {
    const els = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { threshold: 0.12 });
    els.forEach((e) => io.observe(e));
  }

  document.addEventListener('DOMContentLoaded', () => { mountNav(); mountFooter(); reveal(); });
})();
