/**
 * Mock implementation of the entire `api` surface from src/lib/api.ts.
 *
 * Every method returns an ApiResponse<T> resolved after a small artificial
 * delay so loading spinners behave realistically.
 *
 * SESSION STATE
 * -------------
 * A single in-memory flag (`mockLoggedIn`) tracks whether the fake session
 * is active.  Login/register always succeed; logout clears it.  `api.auth.me`
 * returns the MOCK_USER when logged in and { user: null } otherwise, so
 * ProtectedRoute and AuthProvider behave correctly.
 *
 * MUTATION METHODS
 * ----------------
 * Products can be created, updated, archived, and deleted against the
 * in-memory MOCK_PRODUCTS array so the Products page works interactively.
 * All other mutations (store update, inventory adjust, checkout) return
 * plausible success responses without persisting changes across page reloads.
 *
 * To delete mock mode: remove the entire src/mocks/ folder and revert the
 * two lines added to src/lib/api.ts.
 */

import type { ApiResponse } from '@quedger/shared';

// Inline copies of the row types from api.ts to avoid a circular import when
// the Vite alias redirects api.ts → mockApi.ts.
export interface OrderRow {
  id: string; store_id: string; reference: string; status: string;
  total_cents: number; currency: string; customer_name: string | null;
  customer_email: string | null; created_at: string; updated_at: string;
}
export interface TransactionRow {
  id: string; store_id: string; order_id: string; order_reference: string;
  status: string; amount_cents: number; currency: string;
  expires_at: string | null; paid_at: string | null; created_at: string;
}
export interface StockAdjustResult {
  product: import('@quedger/shared').Product;
  adjustment: import('@quedger/shared').InventoryAdjustment;
}
import {
  MOCK_USER,
  MOCK_STORE,
  MOCK_PRODUCTS,
  MOCK_ORDERS,
  MOCK_TRANSACTIONS,
  MOCK_DASHBOARD,
  MOCK_SALES_ANALYTICS,
  MOCK_INVENTORY_ALERTS,
  MOCK_RESTOCK,
  MOCK_ASSISTANT_RESPONSE,
  MOCK_STOREFRONT_INFO,
  MOCK_STOREFRONT_PRODUCTS,
  MOCK_BANKS,
  MOCK_SETTLEMENT,
} from './mockData.js';
import type {
  AuthSession,
  AuthMeResponse,
  Store,
  Product,
  DashboardMetrics,
  SalesAnalytics,
  PaginatedData,
  InventoryAdjustment,
  CheckoutRequest,
  CheckoutResponse,
  PaymentStatusResponse,
  StorefrontProduct,
  StorefrontInfo,
  AssistantResponse,
  InventoryAlerts,
  RestockRecommendations,
  HealthCheckData,
  SettlementBanksResponse,
  SettlementVerification,
  MerchantQRInfo,
  ManualCheckoutResponse,
} from '@quedger/shared';

// ---------------------------------------------------------------------------
// In-memory session state
// ---------------------------------------------------------------------------
let mockLoggedIn = false;

// Mutable copy of products so create/update/archive/delete work in-session.
const products: Product[] = MOCK_PRODUCTS.map((p) => ({ ...p }));

// Mutable settlement verification state so submitVerification updates the mock.
let mockSettlement: SettlementVerification = { ...MOCK_SETTLEMENT };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const delay = (ms = 220) => new Promise<void>((r) => setTimeout(r, ms));

function ok<T>(data: T): ApiResponse<T> {
  return { ok: true, data } as ApiResponse<T>;
}

function paginate<T>(
  items: T[],
  page = 1,
  pageSize = 20,
): { items: T[]; meta: { page: number; pageSize: number; total: number; totalPages: number } } {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safeePage = Math.min(Math.max(1, page), totalPages);
  const start = (safeePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    meta: { page: safeePage, pageSize, total, totalPages },
  };
}

// ---------------------------------------------------------------------------
// No-op for mock mode — no real CSRF token exists
// ---------------------------------------------------------------------------
export function resetCsrfToken(): void {
  // intentional no-op in mock mode
}

// ---------------------------------------------------------------------------
// Mock api object — shape must exactly mirror the real `api` in api.ts
// ---------------------------------------------------------------------------
export const api = {
  health: {
    get: async (): Promise<ApiResponse<HealthCheckData>> => {
      await delay(80);
      return ok({ status: 'ok', database: 'ok' } as unknown as HealthCheckData);
    },
  },

  auth: {
    getCsrfToken: async (): Promise<string> => {
      await delay(50);
      return 'mock-csrf-token';
    },

    register: async (
      _email: string,
      _password: string,
      _storeName: string,
    ): Promise<ApiResponse<AuthSession>> => {
      await delay(400);
      mockLoggedIn = true;
      return ok({ user: MOCK_USER });
    },

    login: async (
      _email: string,
      _password: string,
    ): Promise<ApiResponse<AuthSession>> => {
      await delay(350);
      mockLoggedIn = true;
      return ok({ user: MOCK_USER });
    },

    logout: async (): Promise<ApiResponse<null>> => {
      await delay(200);
      mockLoggedIn = false;
      return ok(null);
    },

    me: async (): Promise<ApiResponse<AuthMeResponse>> => {
      await delay(100);
      return ok({ user: mockLoggedIn ? MOCK_USER : null });
    },
  },

  store: {
    get: async (): Promise<ApiResponse<Store>> => {
      await delay(180);
      return ok({ ...MOCK_STORE });
    },

    update: async (data: Partial<Store>): Promise<ApiResponse<Store>> => {
      await delay(300);
      // Reflect changes back without persisting across reloads
      return ok({ ...MOCK_STORE, ...data, updatedAt: new Date().toISOString() });
    },
  },

  settlement: {
    banks: async (): Promise<ApiResponse<SettlementBanksResponse>> => {
      await delay(150);
      return ok({ requiredForCheckout: false, available: true, banks: MOCK_BANKS });
    },

    getVerification: async (): Promise<ApiResponse<SettlementVerification>> => {
      await delay(150);
      return ok({ ...mockSettlement });
    },

    submitVerification: async (data: {
      bankCode: string;
      accountNumber: string;
      accountName: string;
      payoutConsent: true;
      contactEmail?: string | null;
      address?: string | null;
    }): Promise<ApiResponse<SettlementVerification>> => {
      await delay(400);
      mockSettlement = {
        ...mockSettlement,
        status: 'pending',
        hasSubaccount: true,
        contactEmail: data.contactEmail ?? mockSettlement.contactEmail,
        address: data.address ?? mockSettlement.address,
        message: 'Settlement details submitted. Paystack may still be reviewing the account before checkout can settle.',
        updatedAt: new Date().toISOString(),
      };
      return ok({ ...mockSettlement });
    },
  },

  qr: {
    getMerchant: async (_qrId: string): Promise<ApiResponse<MerchantQRInfo>> => {
      await delay(150);
      return ok({
        name: 'Natsume\'s Bookshelf',
        slug: 'natsumesbookshelf',
        description: 'Books and stationery.',
        contactEmail: null,
        defaultCurrency: 'NGN',
        qrCheckoutId: 'a'.repeat(32),
      });
    },
    createManualOrder: async (_qrId: string, data: { amountKobos: number; currency: string; customerName?: string | null; customerEmail?: string | null; idempotencyKey: string }): Promise<ApiResponse<ManualCheckoutResponse>> => {
      await delay(400);
      return ok({
        orderId: 'mock-order-id',
        orderReference: 'ORD-MOCK000001',
        paymentToken: 'a'.repeat(96),
        amountCents: data.amountKobos,
        currency: data.currency,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        orderType: 'manual' as const,
      });
    },
    createCartOrder: async (_qrId: string, _data: CheckoutRequest): Promise<ApiResponse<CheckoutResponse>> => {
      await delay(400);
      return { ok: false, code: 'NETWORK_ERROR', message: 'No server in test' };
    },
    getMerchantQR: async (): Promise<ApiResponse<MerchantQRInfo>> => {
      await delay(150);
      return ok({
        name: 'Natsume\'s Bookshelf',
        slug: 'natsumesbookshelf',
        description: 'Books and stationery.',
        contactEmail: null,
        defaultCurrency: 'NGN',
        qrCheckoutId: 'a'.repeat(32),
      });
    },
    regenerateQR: async (): Promise<ApiResponse<MerchantQRInfo>> => {
      await delay(300);
      return ok({
        name: 'Natsume\'s Bookshelf',
        slug: 'natsumesbookshelf',
        description: 'Books and stationery.',
        contactEmail: null,
        defaultCurrency: 'NGN',
        qrCheckoutId: 'b'.repeat(32),
      });
    },
  },

  dashboard: {
    get: async (): Promise<ApiResponse<DashboardMetrics>> => {
      await delay(250);
      return ok({ ...MOCK_DASHBOARD });
    },
  },

  analytics: {
    sales: async (
      _params: { preset?: 'today' | '7d' | '30d'; start?: string; end?: string } = {},
    ): Promise<ApiResponse<SalesAnalytics>> => {
      await delay(300);
      return ok({ ...MOCK_SALES_ANALYTICS });
    },
  },

  assistant: {
    query: async (_params: {
      question: string;
      preset?: 'today' | '7d' | '30d';
      start?: string;
      end?: string;
    }): Promise<ApiResponse<AssistantResponse>> => {
      await delay(600);
      return ok({ ...MOCK_ASSISTANT_RESPONSE });
    },
  },

  products: {
    list: async (
      params: { page?: number; pageSize?: number; search?: string; status?: string } = {},
    ): Promise<ApiResponse<PaginatedData<Product>>> => {
      await delay(200);
      let filtered = products;
      if (params.status && params.status !== 'all') {
        filtered = filtered.filter((p) => p.status === params.status);
      }
      if (params.search) {
        const q = params.search.toLowerCase();
        filtered = filtered.filter((p) => p.name.toLowerCase().includes(q));
      }
      const result = paginate(filtered, params.page ?? 1, params.pageSize ?? 20);
      return ok(result as unknown as PaginatedData<Product>);
    },

    get: async (id: string): Promise<ApiResponse<Product>> => {
      await delay(150);
      const p = products.find((x) => x.id === id);
      if (!p) return { ok: false, code: 'NOT_FOUND', message: 'Product not found.' } as ApiResponse<Product>;
      return ok({ ...p });
    },

    create: async (data: {
      name: string; description?: string; price_cents: number;
      currency?: string; status?: string; stock_quantity?: number;
      low_stock_threshold?: number; idempotency_key?: string;
    }): Promise<ApiResponse<Product>> => {
      await delay(350);
      const now = new Date().toISOString();
      const newProduct: Product = {
        id: `prod_mock_${Date.now()}`,
        storeId: MOCK_STORE.id,
        name: data.name,
        description: data.description ?? '',
        priceCents: data.price_cents,
        currency: data.currency ?? 'NGN',
        status: (data.status as Product['status']) ?? 'active',
        imageUrl: null,
        stockQuantity: data.stock_quantity ?? 0,
        lowStockThreshold: data.low_stock_threshold ?? 5,
        createdAt: now,
        updatedAt: now,
      };
      products.unshift(newProduct);
      return ok({ ...newProduct });
    },

    update: async (
      id: string,
      data: Partial<{
        name: string; description: string; price_cents: number;
        currency: string; status: string; low_stock_threshold: number;
      }>,
    ): Promise<ApiResponse<Product>> => {
      await delay(300);
      const idx = products.findIndex((x) => x.id === id);
      if (idx === -1) return { ok: false, code: 'NOT_FOUND', message: 'Product not found.' } as ApiResponse<Product>;
      const updated: Product = {
        ...products[idx],
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.price_cents !== undefined && { priceCents: data.price_cents }),
        ...(data.currency !== undefined && { currency: data.currency }),
        ...(data.status !== undefined && { status: data.status as Product['status'] }),
        ...(data.low_stock_threshold !== undefined && { lowStockThreshold: data.low_stock_threshold }),
        updatedAt: new Date().toISOString(),
      };
      products[idx] = updated;
      return ok({ ...updated });
    },

    archive: async (id: string): Promise<ApiResponse<Product>> => {
      await delay(300);
      const idx = products.findIndex((x) => x.id === id);
      if (idx === -1) return { ok: false, code: 'NOT_FOUND', message: 'Product not found.' } as ApiResponse<Product>;
      products[idx] = { ...products[idx], status: 'archived', updatedAt: new Date().toISOString() };
      return ok({ ...products[idx] });
    },

    remove: async (id: string): Promise<ApiResponse<null>> => {
      await delay(300);
      const idx = products.findIndex((x) => x.id === id);
      if (idx !== -1) products.splice(idx, 1);
      return ok(null);
    },
  },

  inventory: {
    summary: async (
      params: { page?: number; pageSize?: number } = {},
    ): Promise<ApiResponse<PaginatedData<Product>>> => {
      await delay(200);
      const result = paginate(products, params.page ?? 1, params.pageSize ?? 20);
      return ok(result as unknown as PaginatedData<Product>);
    },

    adjust: async (
      productId: string,
      delta: number,
      reason: string,
    ): Promise<ApiResponse<StockAdjustResult>> => {
      await delay(300);
      const idx = products.findIndex((x) => x.id === productId);
      if (idx === -1) {
        return { ok: false, code: 'NOT_FOUND', message: 'Product not found.' } as ApiResponse<StockAdjustResult>;
      }
      products[idx] = {
        ...products[idx],
        stockQuantity: Math.max(0, products[idx].stockQuantity + delta),
        updatedAt: new Date().toISOString(),
      };
      const adj: InventoryAdjustment = {
        id: `adj_mock_${Date.now()}`,
        storeId: MOCK_STORE.id,
        productId,
        userId: MOCK_USER.id,
        delta,
        reason,
        createdAt: new Date().toISOString(),
      };
      return ok({ product: { ...products[idx] }, adjustment: adj });
    },

    alerts: async (): Promise<ApiResponse<InventoryAlerts>> => {
      await delay(200);
      return ok({ ...MOCK_INVENTORY_ALERTS });
    },

    restockRecommendations: async (): Promise<ApiResponse<RestockRecommendations>> => {
      await delay(250);
      return ok({ ...MOCK_RESTOCK });
    },
  },

  orders: {
    list: async (
      params: { page?: number; pageSize?: number; search?: string } = {},
    ): Promise<ApiResponse<{ items: OrderRow[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>> => {
      await delay(200);
      let filtered = MOCK_ORDERS;
      if (params.search) {
        const q = params.search.toLowerCase();
        filtered = filtered.filter(
          (o) =>
            o.reference.toLowerCase().includes(q) ||
            (o.customer_name ?? '').toLowerCase().includes(q),
        );
      }
      return ok(paginate(filtered, params.page ?? 1, params.pageSize ?? 20));
    },
  },

  transactions: {
    list: async (
      params: { page?: number; pageSize?: number; search?: string } = {},
    ): Promise<ApiResponse<{ items: TransactionRow[]; meta: { page: number; pageSize: number; total: number; totalPages: number } }>> => {
      await delay(200);
      let filtered = MOCK_TRANSACTIONS;
      if (params.search) {
        const q = params.search.toLowerCase();
        filtered = filtered.filter((t) =>
          t.order_reference.toLowerCase().includes(q),
        );
      }
      return ok(paginate(filtered, params.page ?? 1, params.pageSize ?? 20));
    },
  },

  storefront: {
    getStore: async (_storeSlug: string): Promise<ApiResponse<StorefrontInfo>> => {
      await delay(150);
      return ok({ ...MOCK_STOREFRONT_INFO });
    },

    getProducts: async (
      _storeSlug: string,
      params: { page?: number; pageSize?: number } = {},
    ): Promise<ApiResponse<{
      store: StorefrontInfo;
      products: StorefrontProduct[];
      meta: { page: number; pageSize: number; total: number; totalPages: number };
    }>> => {
      await delay(200);
      const { items, meta } = paginate(MOCK_STOREFRONT_PRODUCTS, params.page ?? 1, params.pageSize ?? 20);
      return ok({ store: { ...MOCK_STOREFRONT_INFO }, products: items, meta });
    },
  },

  checkout: {
    createOrder: async (_data: CheckoutRequest): Promise<ApiResponse<CheckoutResponse>> => {
      await delay(400);
      const token = `mock_tok_${Math.random().toString(36).slice(2, 18)}`;
      return ok({
        orderId: `ord_mock_${Date.now()}`,
        orderReference: `ORD-${Math.floor(1000 + Math.random() * 9000)}`,
        paymentToken: token,
        amountCents: 480000,
        currency: 'NGN',
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      });
    },

    initializePaystack: async (
      _paymentToken: string,
    ): Promise<ApiResponse<{ authorizationUrl: string; reference: string }>> => {
      await delay(300);
      return ok({
        authorizationUrl: 'https://checkout.paystack.com/mock_demo_do_not_use',
        reference: `mock_ref_${Math.random().toString(36).slice(2, 14)}`,
      });
    },

    getPaymentStatus: async (
      token: string,
    ): Promise<ApiResponse<PaymentStatusResponse>> => {
      await delay(150);
      return ok({
        paymentToken: token,
        status: 'awaiting_payment',
        amountCents: 480000,
        currency: 'NGN',
        orderReference: 'ORD-MOCK',
        storeName: MOCK_STORE.name,
        orderType: 'cart',
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        paidAt: null,
        paystackAuthorizationUrl: null,
        orderItems: [],
        isTestMode: true,
      });
    },

    testConfirmPayment: async (
      _paymentToken: string,
    ): Promise<ApiResponse<{ confirmed: boolean; paidAt?: string }>> => {
      await delay(300);
      return ok({ confirmed: true, paidAt: new Date().toISOString() });
    },
  },
};
