import express from 'express';
import { createMerchant, merchantsForUser, slugify } from '../services.mjs';
import { requireFields, str, oneOf } from '../lib.mjs';

/** Merchant collection: listing and creation. */
export const merchantsRouter = express.Router();

merchantsRouter.get('/', async (req, res) => {
  res.json({ data: await merchantsForUser(req.user.id) });
});

merchantsRouter.post('/', async (req, res) => {
  const { name, account_type: accountType, slug, website, support_email: supportEmail, currency } = req.body ?? {};
  requireFields(req.body, ['name']);
  const type = accountType ? oneOf(accountType, ['individual', 'sole_proprietor', 'business', 'company', 'developer', 'agency'], 'account_type') : 'business';
  const merchant = await createMerchant({
    userId: req.user.id,
    name: str(name, 'name', { min: 2, max: 120 }),
    accountType: type,
    slug: slug ? str(slug, 'slug', { min: 3, max: 40 }) : slugify(name),
    website: website ?? null,
    supportEmail: supportEmail ?? null,
    currency: currency ?? 'NPR',
  });
  res.status(201).json({ merchant, role: 'owner' });
});
