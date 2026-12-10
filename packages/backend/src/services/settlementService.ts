/**
 * Post-login merchant settlement verification.
 *
 * Bank account numbers are validated with Paystack and used only to create or
 * update a Paystack subaccount. Quedger stores the subaccount code and a coarse
 * verification status — never the full account number.
 */

import { query } from '../db/pool.js';
import { config } from '../config.js';
import {
  createPaystackSubaccount,
  isPaystackConfigured,
  isPaystackSubaccountReady,
  listPaystackBanks,
  resolvePaystackBankAccount,
  updatePaystackSubaccount,
} from './paystackService.js';
import type { SettlementStatus, SettlementVerification } from '@quedger/shared';

interface StoreSettlementRow {
  id: string;
  name: string;
  contact_email: string | null;
  address: string | null;
  paystack_subaccount_code: string | null;
  settlement_status: SettlementStatus;
  settlement_status_updated_at: Date | null;
}

function normalizeAccountName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('en-NG');
}

function statusMessage(status: SettlementStatus, requiredForCheckout: boolean): string {
  switch (status) {
    case 'verified':
      return 'Settlement account verified. Paystack can settle NGN checkout payments to this store.';
    case 'pending':
      return 'Settlement details submitted. Paystack may still be reviewing the account before checkout can settle.';
    case 'failed':
      return 'Settlement verification failed. Check the bank details and try again.';
    case 'incomplete':
    default:
      return requiredForCheckout
        ? 'Add a settlement account before customers can complete Paystack checkout for this store.'
        : 'Settlement account setup is optional until payment settlement is enabled for this environment.';
  }
}

async function setSettlementStatus(
  storeId: string,
  status: SettlementStatus,
  subaccountCode?: string | null,
): Promise<void> {
  if (subaccountCode !== undefined) {
    await query(
      `UPDATE stores
       SET settlement_status = $2,
           settlement_status_updated_at = NOW(),
           paystack_subaccount_code = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [storeId, status, subaccountCode],
    );
    return;
  }
  await query(
    `UPDATE stores
     SET settlement_status = $2,
         settlement_status_updated_at = NOW(),
         updated_at = NOW()
     WHERE id = $1`,
    [storeId, status],
  );
}

async function loadStoreSettlement(storeId: string): Promise<StoreSettlementRow | null> {
  const result = await query<StoreSettlementRow>(
    `SELECT id, name, contact_email, address, paystack_subaccount_code,
            settlement_status, settlement_status_updated_at
     FROM stores
     WHERE id = $1`,
    [storeId],
  );
  return result.rows[0] ?? null;
}

async function refreshStatusFromPaystack(store: StoreSettlementRow): Promise<SettlementStatus> {
  if (!store.paystack_subaccount_code) {
    return store.settlement_status === 'failed' ? 'failed' : 'incomplete';
  }
  if (!isPaystackConfigured()) {
    // Paystack is not configured — keep verified/failed as-is; treat others as pending.
    if (store.settlement_status === 'verified' || store.settlement_status === 'failed') {
      return store.settlement_status;
    }
    return 'pending';
  }
  try {
    const ready = await isPaystackSubaccountReady(store.paystack_subaccount_code);
    const next: SettlementStatus = ready ? 'verified' : 'pending';
    // Never downgrade a verified status to pending during a background refresh.
    // A merchant must explicitly re-submit to trigger a new verification attempt.
    if (next !== store.settlement_status && store.settlement_status !== 'verified') {
      await setSettlementStatus(store.id, next);
    }
    return store.settlement_status === 'verified' ? 'verified' : next;
  } catch {
    // Keep the last known status if Paystack is temporarily unreachable.
    // Do not downgrade verified → pending on a transient failure.
    return store.settlement_status === 'incomplete' ? 'pending' : store.settlement_status;
  }
}

export async function getSettlementBanks(): Promise<{
  requiredForCheckout: boolean;
  available: boolean;
  banks: Array<{ name: string; code: string }>;
}> {
  const requiredForCheckout = config.paystackSubaccountsRequired;
  if (!isPaystackConfigured()) {
    return { requiredForCheckout, available: false, banks: [] };
  }
  try {
    const banks = await listPaystackBanks();
    return { requiredForCheckout, available: true, banks };
  } catch {
    return { requiredForCheckout, available: false, banks: [] };
  }
}

export async function getSettlementVerification(storeId: string): Promise<SettlementVerification | null> {
  const store = await loadStoreSettlement(storeId);
  if (!store) return null;

  const status = await refreshStatusFromPaystack(store);
  const refreshed = status === store.settlement_status
    ? store
    : await loadStoreSettlement(storeId);
  if (!refreshed) return null;

  return {
    status,
    requiredForCheckout: config.paystackSubaccountsRequired,
    setupAvailable: isPaystackConfigured(),
    hasSubaccount: Boolean(refreshed.paystack_subaccount_code),
    storeName: refreshed.name,
    contactEmail: refreshed.contact_email,
    address: refreshed.address,
    message: statusMessage(status, config.paystackSubaccountsRequired),
    updatedAt: refreshed.settlement_status_updated_at
      ? refreshed.settlement_status_updated_at.toISOString()
      : null,
  };
}

export interface SubmitSettlementInput {
  bankCode: string;
  accountNumber: string;
  accountName: string;
  payoutConsent: true;
  contactEmail?: string | null | undefined;
  address?: string | null | undefined;
}

export async function submitSettlementVerification(
  storeId: string,
  merchantEmail: string,
  input: SubmitSettlementInput,
): Promise<SettlementVerification> {
  const store = await loadStoreSettlement(storeId);
  if (!store) {
    throw Object.assign(new Error('Store not found.'), { status: 404, code: 'NOT_FOUND' });
  }

  if (!isPaystackConfigured()) {
    await setSettlementStatus(storeId, 'failed');
    throw Object.assign(
      new Error('Payout account setup is temporarily unavailable. Please try again later.'),
      { status: 503, code: 'PAYOUT_SETUP_UNAVAILABLE' },
    );
  }

  let resolvedName: string;
  try {
    const resolved = await resolvePaystackBankAccount(input.accountNumber, input.bankCode);
    resolvedName = resolved.accountName;
  } catch {
    await setSettlementStatus(storeId, 'failed');
    throw Object.assign(
      new Error('We could not verify this bank account. Check the details or try again later.'),
      { status: 503, code: 'PAYOUT_SETUP_UNAVAILABLE' },
    );
  }

  if (normalizeAccountName(resolvedName) !== normalizeAccountName(input.accountName)) {
    await setSettlementStatus(storeId, 'failed');
    throw Object.assign(
      new Error('The account name does not match the bank’s verified name. Check the details and try again.'),
      { status: 400, code: 'PAYOUT_ACCOUNT_NAME_MISMATCH' },
    );
  }

  const contactEmail = (input.contactEmail?.trim() || store.contact_email || merchantEmail).toLowerCase();
  const payoutInput = {
    storeId,
    businessName: store.name,
    contactEmail,
    accountHolderName: resolvedName,
    bankCode: input.bankCode,
    accountNumber: input.accountNumber,
  };

  let subaccountCode: string;
  try {
    if (store.paystack_subaccount_code) {
      subaccountCode = await updatePaystackSubaccount(store.paystack_subaccount_code, payoutInput);
    } else {
      subaccountCode = await createPaystackSubaccount(payoutInput);
    }
  } catch {
    await setSettlementStatus(storeId, 'failed');
    throw Object.assign(
      new Error('We could not connect this payout account. Check the details or try again later.'),
      { status: 503, code: 'PAYOUT_SETUP_UNAVAILABLE' },
    );
  }

  // Persist identity fields requested during verification without storing bank numbers.
  const address = input.address !== undefined
    ? (input.address?.trim() ? input.address.trim().slice(0, 500) : null)
    : store.address;

  await query(
    `UPDATE stores
     SET contact_email = $2,
         address = $3,
         paystack_subaccount_code = $4,
         settlement_status = 'pending',
         settlement_status_updated_at = NOW(),
         updated_at = NOW()
     WHERE id = $1`,
    [storeId, contactEmail, address, subaccountCode],
  );

  let status: SettlementStatus = 'pending';
  try {
    if (await isPaystackSubaccountReady(subaccountCode)) {
      status = 'verified';
      await setSettlementStatus(storeId, 'verified');
    }
  } catch {
    // Leave as pending when readiness cannot be confirmed yet.
  }

  const verification = await getSettlementVerification(storeId);
  if (!verification) {
    throw Object.assign(new Error('Store not found.'), { status: 404, code: 'NOT_FOUND' });
  }
  return { ...verification, status };
}
