/**
 * Double-entry ledger.
 *
 * Rules this module enforces:
 *  - every transaction balances (sum debits === sum credits)
 *  - entries are append-only (enforced by a database trigger as well)
 *  - balances are derived, never stored
 *  - posting is idempotent: the same key never posts twice
 *  - amounts are positive integers in paisa
 */
import { bad, AppError } from './lib.mjs';

export const ACCOUNTS = {
  // Platform books
  provider_receivable: { type: 'asset', scope: 'platform' },
  platform_bank: { type: 'asset', scope: 'platform' },
  platform_fee_revenue: { type: 'revenue', scope: 'platform' },
  sandbox_cash: { type: 'asset', scope: 'platform' },
  payout_clearing: { type: 'asset', scope: 'platform' },
  // Merchant books
  merchant_pending: { type: 'liability', scope: 'merchant' },
  merchant_wallet: { type: 'liability', scope: 'merchant' },
  merchant_refund_expense: { type: 'expense', scope: 'merchant' },
};

const cache = new Map();

export async function ensureAccount(client, merchantId, code, currency = 'NPR') {
  const spec = ACCOUNTS[code];
  if (!spec) throw new Error(`unknown ledger account code: ${code}`);
  const scopedMerchant = spec.scope === 'merchant' ? merchantId : null;
  const cacheKey = `${scopedMerchant ?? 'platform'}:${code}:${currency}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  const { rows } = await client.query(
    `select id from ledger_accounts
      where code = $1 and currency = $2
        and (($3::uuid is null and merchant_id is null) or merchant_id = $3::uuid)
      limit 1`,
    [code, currency, scopedMerchant],
  );
  if (rows[0]) { cache.set(cacheKey, rows[0].id); return rows[0].id; }

  const inserted = await client.query(
    `insert into ledger_accounts (merchant_id, code, type, currency)
     values ($1, $2, $3, $4) returning id`,
    [scopedMerchant, code, spec.type, currency],
  );
  cache.set(cacheKey, inserted.rows[0].id);
  return inserted.rows[0].id;
}

/**
 * Post a balanced transaction.
 * @param {object} client pg client inside an open transaction
 * @param {{merchantId?:string, kind:string, referenceType?:string, referenceId?:string,
 *          idempotencyKey?:string, description?:string,
 *          lines:{code:string, direction:'debit'|'credit', amountMinor:number}[]}} input
 */
export async function postTransaction(client, input) {
  const { merchantId = null, kind, referenceType = null, referenceId = null,
    idempotencyKey = null, description = null, lines, currency = 'NPR' } = input;

  if (!Array.isArray(lines) || lines.length < 2) throw bad('A ledger transaction needs at least two lines');

  let debits = 0, credits = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.amountMinor) || line.amountMinor <= 0) {
      throw new AppError(500, 'ledger_invalid_amount', `Ledger line amount must be a positive integer (got ${line.amountMinor})`);
    }
    if (line.direction === 'debit') debits += line.amountMinor;
    else if (line.direction === 'credit') credits += line.amountMinor;
    else throw new AppError(500, 'ledger_invalid_direction', `Unknown direction ${line.direction}`);
  }
  if (debits !== credits) {
    throw new AppError(500, 'ledger_unbalanced',
      `Refusing to post unbalanced transaction: debits ${debits} != credits ${credits}`);
  }

  if (idempotencyKey) {
    const existing = await client.query(
      'select id from ledger_transactions where idempotency_key = $1', [idempotencyKey],
    );
    if (existing.rows[0]) return { id: existing.rows[0].id, duplicate: true };
  }

  const txn = await client.query(
    `insert into ledger_transactions
       (merchant_id, kind, reference_type, reference_id, idempotency_key, description)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [merchantId, kind, referenceType, referenceId, idempotencyKey, description],
  );
  const transactionId = txn.rows[0].id;

  for (const line of lines) {
    const accountId = await ensureAccount(client, merchantId, line.code, currency);
    await client.query(
      `insert into ledger_entries (transaction_id, account_id, direction, amount_minor, currency)
       values ($1, $2, $3, $4, $5)`,
      [transactionId, accountId, line.direction, line.amountMinor, currency],
    );
  }
  return { id: transactionId, duplicate: false };
}

/* ------------------------------------------------------------- postings --- */

/** Money captured from a customer. Gross in, fee recognised, net owed to merchant. */
export function captureLines({ grossMinor, feeMinor }) {
  const lines = [
    { code: 'provider_receivable', direction: 'debit', amountMinor: grossMinor },
    { code: 'merchant_pending', direction: 'credit', amountMinor: grossMinor },
  ];
  if (feeMinor > 0) {
    lines.push(
      { code: 'merchant_pending', direction: 'debit', amountMinor: feeMinor },
      { code: 'platform_fee_revenue', direction: 'credit', amountMinor: feeMinor },
    );
  }
  return lines;
}

/** Refund reverses the merchant's claim and reduces what the provider owes us. */
export function refundLines({ amountMinor }) {
  return [
    { code: 'merchant_pending', direction: 'debit', amountMinor },
    { code: 'provider_receivable', direction: 'credit', amountMinor },
  ];
}

/**
 * Provider settles: merchant is paid directly, ZOOBI keeps only its fee.
 * Extinguishes the receivable, discharges the merchant liability, records fee cash.
 */
export function settlementLines({ grossMinor, feeMinor }) {
  const net = grossMinor - feeMinor;
  const lines = [];
  if (net > 0) {
    lines.push(
      { code: 'provider_receivable', direction: 'credit', amountMinor: net },
      { code: 'merchant_pending', direction: 'debit', amountMinor: net },
    );
  }
  if (feeMinor > 0) {
    lines.push(
      { code: 'provider_receivable', direction: 'credit', amountMinor: feeMinor },
      { code: 'platform_bank', direction: 'debit', amountMinor: feeMinor },
    );
  }
  return lines;
}

/** Sandbox wallet top-up (test funds only, never real money). */
export function sandboxTopUpLines({ amountMinor }) {
  return [
    { code: 'sandbox_cash', direction: 'debit', amountMinor },
    { code: 'merchant_wallet', direction: 'credit', amountMinor },
  ];
}

/** Sandbox payout out of the test wallet. */
export function payoutLines({ amountMinor }) {
  return [
    { code: 'merchant_wallet', direction: 'debit', amountMinor },
    { code: 'sandbox_cash', direction: 'credit', amountMinor },
  ];
}

/* -------------------------------------------------------------- reading --- */

/** Natural-sign balance for one account code, per accounting convention. */
export async function accountBalance(client, merchantId, code, currency = 'NPR') {
  const { rows } = await client.query(
    `select
        coalesce(sum(case when e.direction = 'debit' then e.amount_minor else 0 end), 0) as debit_minor,
        coalesce(sum(case when e.direction = 'credit' then e.amount_minor else 0 end), 0) as credit_minor
       from ledger_entries e
       join ledger_accounts a on a.id = e.account_id
      where a.code = $1 and a.currency = $2
        and (($3::uuid is null and a.merchant_id is null) or a.merchant_id = $3::uuid)`,
    [code, currency, merchantId],
  );
  const debit = Number(rows[0].debit_minor);
  const credit = Number(rows[0].credit_minor);
  const type = ACCOUNTS[code]?.type;
  const normalDebit = type === 'asset' || type === 'expense';
  return normalDebit ? debit - credit : credit - debit;
}

export async function merchantBalances(client, merchantId, currency = 'NPR') {
  return {
    pending_minor: await accountBalance(client, merchantId, 'merchant_pending', currency),
    wallet_minor: await accountBalance(client, merchantId, 'merchant_wallet', currency),
    refund_expense_minor: await accountBalance(client, merchantId, 'merchant_refund_expense', currency),
  };
}

/** Platform-wide invariant check. Used by tests and the admin console. */
export async function platformIntegrity(client) {
  const { rows } = await client.query(
    `select t.id,
            sum(case when e.direction = 'debit' then e.amount_minor else 0 end) as d,
            sum(case when e.direction = 'credit' then e.amount_minor else 0 end) as c
       from ledger_transactions t
       join ledger_entries e on e.transaction_id = t.id
      group by t.id
      having sum(case when e.direction = 'debit' then e.amount_minor else 0 end)
          <> sum(case when e.direction = 'credit' then e.amount_minor else 0 end)`,
  );
  const totals = await client.query(
    `select coalesce(sum(case when direction='debit' then amount_minor else 0 end),0) as d,
            coalesce(sum(case when direction='credit' then amount_minor else 0 end),0) as c
       from ledger_entries`,
  );
  return {
    unbalanced_transactions: rows.length,
    total_debits: Number(totals.rows[0].d),
    total_credits: Number(totals.rows[0].c),
    balanced: rows.length === 0 && Number(totals.rows[0].d) === Number(totals.rows[0].c),
  };
}

export function clearAccountCache() { cache.clear(); }
