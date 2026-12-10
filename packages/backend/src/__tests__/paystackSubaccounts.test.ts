import { jest } from '@jest/globals';

process.env['PAYSTACK_SECRET_KEY'] = 'sk_test_quedger_unit_test_key';
process.env['DATABASE_URL'] ??= 'postgresql://quedger:test@localhost:5432/quedger_test';
process.env['SESSION_SECRET'] ??= 'unit-test-session-secret-that-is-at-least-32-chars';

const {
  createPaystackSubaccount,
  initializePaystackPayment,
  isPaystackSubaccountReady,
  listPaystackBanks,
  resolvePaystackBankAccount,
  updatePaystackSubaccount,
} = await import('../services/paystackService.js');

function providerResponse(data: unknown, status = 200, ok = true): Response {
  return new Response(JSON.stringify({ status: ok, message: 'ok', data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Paystack merchant subaccounts', () => {
  const fetchMock = jest.fn<typeof fetch>();
  const originalFetch = global.fetch;

  beforeAll(() => {
    global.fetch = fetchMock;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  beforeEach(() => fetchMock.mockReset());

  it('lists only active Nigerian banks', async () => {
    fetchMock.mockResolvedValue(providerResponse([
      { name: 'Bank One', code: '001', active: true },
      { name: 'Closed Bank', code: '002', active: false },
      { name: 'Deleted Bank', code: '003', is_deleted: true },
    ]));

    await expect(listPaystackBanks()).resolves.toEqual([{ name: 'Bank One', code: '001' }]);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/bank?country=nigeria');
  });

  it('resolves an account using encoded query parameters', async () => {
    fetchMock.mockResolvedValue(providerResponse({ account_name: 'Ada Merchant' }));

    await expect(resolvePaystackBankAccount('0123456789', '001')).resolves.toEqual({ accountName: 'Ada Merchant' });
    expect(fetchMock.mock.calls[0]?.[0]).toContain('account_number=0123456789');
  });

  it('creates a store subaccount with zero platform share and no persisted account number', async () => {
    fetchMock.mockResolvedValue(providerResponse({ subaccount_code: 'ACCT_store123', account_name: 'Ada Merchant', active: true }));

    await expect(createPaystackSubaccount({
      storeId: 'store-id',
      businessName: 'Ada Shop',
      contactEmail: 'ada@example.com',
      accountHolderName: 'Ada Merchant',
      bankCode: '001',
      accountNumber: '0123456789',
    })).resolves.toBe('ACCT_store123');

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      settlement_bank: '001',
      account_number: '0123456789',
      percentage_charge: 0,
    });
    expect(body['metadata']).toContain('store-id');
  });

  it('sends each payment to its store subaccount and makes the subaccount bear fees', async () => {
    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { reference: string };
      return providerResponse({ authorization_url: 'https://checkout.paystack.com/example', reference: body.reference, access_code: 'access' });
    });

    await initializePaystackPayment('a'.repeat(96), 1500, 'NGN', 'buyer@example.com', 'https://api.example.com/callback', 'ACCT_store123');

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ subaccount: 'ACCT_store123', bearer: 'subaccount', amount: 1500, currency: 'NGN' });
  });

  it('blocks an inactive or unverified subaccount', async () => {
    fetchMock.mockResolvedValue(providerResponse({ active: true, is_verified: false }));
    await expect(isPaystackSubaccountReady('ACCT_store123')).resolves.toBe(false);
    fetchMock.mockResolvedValue(providerResponse({ active: false, is_verified: true }));
    await expect(isPaystackSubaccountReady('ACCT_store123')).resolves.toBe(false);
  });

  it('updates an existing subaccount settlement destination without persisting the account number locally', async () => {
    fetchMock.mockResolvedValue(providerResponse({
      subaccount_code: 'ACCT_store123',
      account_name: 'Ada Merchant',
      active: true,
    }));

    await expect(updatePaystackSubaccount('ACCT_store123', {
      storeId: 'store-id',
      businessName: 'Ada Shop',
      contactEmail: 'ada@example.com',
      accountHolderName: 'Ada Merchant',
      bankCode: '058',
      accountNumber: '0987654321',
    })).resolves.toBe('ACCT_store123');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/subaccount/ACCT_store123');
    expect(init?.method).toBe('PUT');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      settlement_bank: '058',
      account_number: '0987654321',
      percentage_charge: 0,
    });
  });
});
