/**
 * Front-end configuration.
 *
 * apiBase points at the ZOOBI API. Leave it empty to run the dashboard in
 * Demo workspace mode (sample data, clearly labelled, no writes).
 *
 * Local development:  'http://localhost:4000'
 * Deployed API:       'https://api.your-domain.com'
 */
// `?api=https://api.example.com` sets and remembers the endpoint, so a static
// deployment can be pointed at a running API without a rebuild.
(function () {
  const fromQuery = new URLSearchParams(location.search).get('api');
  if (fromQuery !== null) localStorage.setItem('zoobi_api_base', fromQuery.replace(/\/$/, ''));
})();

window.ZOOBI_CONFIG = {
  apiBase: localStorage.getItem('zoobi_api_base') || '',
  demoAllowed: true,
  brand: { lime: '#D9FF65', black: '#101010' },
};
