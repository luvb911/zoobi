import { sandbox } from './sandbox.mjs';
import { khalti } from './khalti.mjs';
import { esewa } from './esewa.mjs';
import { notIntegrated, ProviderError } from './base.mjs';

/**
 * Providers we can integrate but have not, with the exact reason. This list is
 * public in the developer docs. It is never presented as available.
 */
const pending = {
  fonepay: notIntegrated('fonepay', 'Fonepay',
    'Fonepay requires a signed merchant agreement and per-merchant DV/secret credentials before any request can be signed.',
    ['merchant onboarding with Fonepay', 'DV secret issued by Fonepay', 'signed web-integration agreement']),
  connectips: notIntegrated('connectips', 'ConnectIPS',
    'ConnectIPS merchant access is issued by NCHL to onboarded institutions and banks; the merchant specification is not public.',
    ['NCHL institutional onboarding', 'merchant credentials from your bank or NCHL']),
  imepay: notIntegrated('imepay', 'IME Pay',
    'IME Pay merchant integration requires a direct agreement with IME Digital Solution.',
    ['merchant agreement with IME Pay']),
  card_gateway: notIntegrated('card_gateway', 'Bank card gateway',
    'Card acquiring is provided by Nepali banks. ZOOBI cannot process card data without a PCI-DSS compliant acquiring relationship.',
    ['acquiring agreement with a bank', 'PCI-DSS scope review']),
};

export const providers = { sandbox, khalti, esewa, ...pending };

export function getProvider(id) {
  const provider = providers[id];
  if (!provider) throw new ProviderError('provider_unknown', `Unknown provider "${id}".`, { httpStatus: 400 });
  return provider;
}

export function listProviders() {
  return Object.values(providers).map((p) => ({
    id: p.id,
    displayName: p.displayName,
    status: p.status,
    modes: p.modes,
    methods: p.methods,
    capabilities: p.capabilities,
    reason: p.reason ?? null,
    requires: p.requires ?? null,
  }));
}

/** Only sandbox-capable adapters can be exercised without provider credentials. */
export function assertProviderUsable(provider, mode) {
  if (!provider.modes.includes(mode)) {
    throw new ProviderError('provider_mode_unsupported',
      `${provider.displayName} does not support ${mode} mode.`,
      { httpStatus: 409, details: { reason: provider.reason, requires: provider.requires } });
  }
}
