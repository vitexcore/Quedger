// ---------------------------------------------------------------------------
// Domain entity shapes shared between backend and frontend.
// These are plain data shapes, NOT ORM models. Keep them free of DB-specific types.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

export type UserRole = 'admin' | 'merchant' | 'staff';

export type ProductStatus = 'active' | 'draft' | 'archived';

export type OrderStatus = 'pending' | 'confirmed' | 'cancelled' | 'refunded';

export type PaymentStatus =
  | 'pending'
  | 'awaiting_payment'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'cancelled';

// ---------------------------------------------------------------------------
// Users / Stores
// ---------------------------------------------------------------------------

export interface Store {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  contactEmail: string | null;
  address: string | null;
  defaultCurrency: string;
  createdAt: string;
  updatedAt: string;
}

/** Coarse merchant settlement verification status. Never includes bank account numbers. */
export type SettlementStatus = 'incomplete' | 'pending' | 'verified' | 'failed';

export interface SettlementVerification {
  status: SettlementStatus;
  /** When true, Paystack checkout requires a verified settlement account. */
  requiredForCheckout: boolean;
  /** False when Paystack test credentials are missing or bank list cannot be loaded. */
  setupAvailable: boolean;
  /** Whether a Paystack subaccount reference exists for this store. */
  hasSubaccount: boolean;
  storeName: string;
  contactEmail: string | null;
  address: string | null;
  message: string;
  updatedAt: string | null;
}

export interface SettlementBanksResponse {
  requiredForCheckout: boolean;
  available: boolean;
  banks: Array<{ name: string; code: string }>;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export interface DashboardMetrics {
  totalRevenueCents: number;
  currency: string;
  confirmedOrderCount: number;
  activeProductCount: number;
  lowStockProductCount: number;
  recentOrders: RecentOrderSummary[];
}

export interface RecentOrderSummary {
  id: string;
  reference: string;
  status: OrderStatus;
  totalCents: number;
  currency: string;
  customerName: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Sales analytics
// ---------------------------------------------------------------------------

export type SalesAnalyticsPreset = 'today' | '7d' | '30d' | 'custom';

export interface SalesAnalyticsRange {
  /** Inclusive first calendar day (YYYY-MM-DD) in the analytics timezone. */
  start: string;
  /** Inclusive last calendar day (YYYY-MM-DD) in the analytics timezone. */
  end: string;
  preset: SalesAnalyticsPreset;
  /** IANA timezone used for every date boundary in this response. */
  timezone: string;
  /** Number of calendar days in the selected range. */
  days: number;
}

export interface SalesAnalyticsComparison {
  /** Inclusive first day of the immediately preceding equivalent period. */
  start: string;
  /** Inclusive last day of the immediately preceding equivalent period. */
  end: string;
  revenueCents: number;
  completedOrderCount: number;
  averageOrderValueCents: number;
  revenueChangeCents: number;
  /** Percentage change rounded to one decimal. Null means there is no prior baseline. */
  revenueChangePercent: number | null;
  orderCountChange: number;
  /** Percentage change rounded to one decimal. Null means there is no prior baseline. */
  orderCountChangePercent: number | null;
}

export interface SalesDailyPoint {
  /** Calendar day (YYYY-MM-DD) in the analytics timezone. */
  date: string;
  revenueCents: number;
  orderCount: number;
}

export interface SalesProductPerformance {
  /** Null when the product record no longer exists; the name is the order snapshot. */
  productId: string | null;
  name: string;
  quantitySold: number;
  revenueCents: number;
  orderCount: number;
}

export interface SalesAnalytics {
  currency: string;
  range: SalesAnalyticsRange;
  comparison: SalesAnalyticsComparison;
  revenueCents: number;
  completedOrderCount: number;
  averageOrderValueCents: number;
  daily: SalesDailyPoint[];
  topProducts: SalesProductPerformance[];
  /** Lowest quantities sold among products that sold at least once in the range. */
  slowestProducts: SalesProductPerformance[];
  limitations: string[];
}

export interface User {
  id: string;
  email: string;
  role: UserRole;
  storeId: string | null;
  createdAt: string;
}

// Password, tokens, and secret fields are NEVER included in these shapes.
// They are stripped server-side before sending to any client.

// ---------------------------------------------------------------------------
// Authentication & Session
// ---------------------------------------------------------------------------

/** Safe user shape returned by auth endpoints — never includes password_hash. */
export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  storeId: string | null;
  storeName: string | null;
  storeSlug: string | null;
  createdAt: string;
}

/** Response from POST /api/auth/register and POST /api/auth/login */
export interface AuthSession {
  user: AuthUser;
}

/** Response from GET /api/auth/me — returns null user when unauthenticated */
export interface AuthMeResponse {
  user: AuthUser | null;
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

export interface Product {
  id: string;
  storeId: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  status: ProductStatus;
  imageUrl: string | null;
  stockQuantity: number;
  lowStockThreshold: number;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

export interface InventoryAdjustment {
  id: string;
  storeId: string;
  productId: string;
  userId: string;
  delta: number;
  reason: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
}

export interface Order {
  id: string;
  storeId: string;
  reference: string;
  status: OrderStatus;
  totalCents: number;
  currency: string;
  customerName: string | null;
  customerEmail: string | null;
  items: OrderItem[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Transactions / Payments
// ---------------------------------------------------------------------------

export interface Transaction {
  id: string;
  storeId: string;
  orderId: string;
  orderReference: string;
  status: PaymentStatus;
  amountCents: number;
  currency: string;
  /** Expiry for the payment request. Never trust as proof of payment on the client. */
  expiresAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Cart (client-side state — NEVER trusted for pricing on the backend)
// ---------------------------------------------------------------------------

/** A single item in the customer cart. Quantities only — prices are resolved server-side. */
export interface CartItem {
  productId: string;
  quantity: number;
  /** Display snapshot only — not sent to backend for total calculation. */
  name: string;
  /** Display snapshot only — authoritative price is fetched from DB on order creation. */
  priceCents: number;
  currency: string;
  imageUrl: string | null;
  maxStock: number;
}

// ---------------------------------------------------------------------------
// Checkout request/response
// ---------------------------------------------------------------------------

/** Payload sent to POST /api/checkout/cart */
export interface CheckoutRequest {
  /** Opaque idempotency key (UUID v4 generated client-side) */
  idempotencyKey: string;
  /** Store slug — validated server-side */
  storeSlug: string;
  /** Items: only productId + quantity; pricing is server-side */
  items: Array<{ productId: string; quantity: number }>;
  customerName?: string;
  customerEmail?: string;
}

/** Response from POST /api/checkout/cart */
export interface CheckoutResponse {
  orderId: string;
  orderReference: string;
  /** Opaque payment token — used to poll status and build QR payload */
  paymentToken: string;
  amountCents: number;
  currency: string;
  expiresAt: string;
}

/** A single item in an order as included in payment status responses. */
export interface PaymentOrderItem {
  productId: string | null;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  currency: string;
}

/** Response from GET /api/checkout/status/:token (public, no auth required) */
export interface PaymentStatusResponse {
  paymentToken: string;
  status: PaymentStatus;
  amountCents: number;
  currency: string;
  orderReference: string;
  storeName: string;
  orderType: 'cart' | 'manual';
  expiresAt: string | null;
  paidAt: string | null;
  /** Authorization URL from Paystack (safe to share; only used to redirect to provider) */
  paystackAuthorizationUrl: string | null;
  /** Order line items — present for cart orders, empty for manual-amount orders. */
  orderItems: PaymentOrderItem[];
  /**
   * True when the backend has test payment simulation enabled
   * (ENABLE_TEST_PAYMENT=true, never true in production).
   * The frontend must only show the "Confirm Test Payment" button when this is true.
   */
  isTestMode: boolean;
}

/** Response from POST /api/checkout/paystack/initialize */
export interface PaystackInitializeResponse {
  authorizationUrl: string;
  reference: string;
}

// ---------------------------------------------------------------------------
// Storefront product (public — subset of Product, no internal fields)
// ---------------------------------------------------------------------------

export interface StorefrontProduct {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  imageUrl: string | null;
  stockQuantity: number;
  updatedAt: string;
  /** True if product is active and in stock */
  available: boolean;
}

export interface StorefrontInfo {
  name: string;
  slug: string;
  description: string | null;
  defaultCurrency: string;
  /** Merchant-published contact address for customer questions. */
  contactEmail: string | null;
}

// ---------------------------------------------------------------------------
// AI Assistant & Inventory Intelligence
// ---------------------------------------------------------------------------

export interface ProductStockItem {
  id: string;
  name: string;
  stockQuantity: number;
  lowStockThreshold: number;
  status: ProductStatus;
  priceCents: number;
  currency: string;
}

export interface InventoryUnavailableItem extends ProductStockItem {
  reason: 'out_of_stock' | 'inactive' | 'inactive_and_out_of_stock';
}

export interface InventoryAttentionItem extends ProductStockItem {
  issue: 'out_of_stock' | 'low_stock';
}

export interface InventoryAnalytics {
  /** Total number of products belonging to the merchant. */
  totalProducts: number;
  /** Number of products currently available for purchase (status = 'active' and stock > 0). */
  availableProductsCount: number;
  /** First 50 currently purchasable products, sorted by name. */
  availableProducts: ProductStockItem[];
  /** True when more than 50 products are currently purchasable. */
  availableProductsTruncated: boolean;
  /** Number of products running low on stock (stock > 0 and stock <= lowStockThreshold). */
  lowStockProductsCount: number;
  /** Number of products with verified stock quantity of zero. */
  outOfStockProductsCount: number;
  /** Number of products that cannot currently be purchased (status != 'active' or stock = 0). */
  unavailableProductsCount: number;
  /** Number of inactive products disabled for sale (status != 'active'). */
  inactiveProductsCount: number;
  /** Total stock units across all merchant products. */
  totalStockUnits: number;
  /** Breakdown of products by catalogue status. */
  statusBreakdown: {
    active: number;
    draft: number;
    archived: number;
  };
  /** Products running low on stock (stock > 0 and stock <= threshold). */
  lowStockProducts: ProductStockItem[];
  /** Products with stock = 0. */
  outOfStockProducts: ProductStockItem[];
  /** Products unavailable for purchase with reason. */
  unavailableProducts: InventoryUnavailableItem[];
  /** Inactive products disabled for sale. */
  inactiveProducts: ProductStockItem[];
  /** Products with the lowest stock quantities. */
  lowestStockProducts: ProductStockItem[];
  /** Products that need attention because of current stock levels (out of stock + low stock). */
  attentionNeededProducts: InventoryAttentionItem[];
  /** Products matched from the question if a specific product was mentioned. */
  matchedProducts?: ProductStockItem[] | undefined;
  /** Complete catalogue list if store has <= 100 products. */
  allProducts?: ProductStockItem[] | undefined;
}

// ---------------------------------------------------------------------------
// Inventory alerts — computed dynamically from current product state.
// No persisted alert rows are kept, so re-querying always reflects the latest
// trusted inventory state and can never produce duplicate alert records.
// ---------------------------------------------------------------------------

export type InventoryAlertType = 'out_of_stock' | 'low_stock' | 'inactive';

export type InventoryAlertSeverity = 'critical' | 'warning' | 'info';

export interface InventoryAlert {
  /** Stable, opaque alert id — derived from product id + alert type so the
   *  same condition never produces duplicate rows on re-query. */
  id: string;
  productId: string;
  name: string;
  /** Current verified stock quantity (never inferred or guessed). */
  stockQuantity: number;
  /** Merchant-configured low-stock threshold. */
  lowStockThreshold: number;
  status: ProductStatus;
  /** Primary alert condition for this product. */
  type: InventoryAlertType;
  /** Human-readable reason for the alert. */
  reason: string;
  severity: InventoryAlertSeverity;
  /** When the product record was last updated (stock change). */
  lastUpdated: string;
  /** True when this product cannot currently be purchased. */
  unavailable: boolean;
}

export interface InventoryAlerts {
  /** All active alerts for the store, ordered by severity then stock asc. */
  alerts: InventoryAlert[];
  counts: {
    outOfStock: number;
    lowStock: number;
    inactive: number;
    total: number;
    critical: number;
  };
}

export interface RestockRecommendation {
  productId: string;
  name: string;
  currentStock: number;
  lowStockThreshold: number;
  /** Units sold in the lookback window (from completed sales). */
  unitsSoldRecent: number;
  /** Estimated daily sales velocity (units per day). */
  dailyVelocity: number;
  /** Days of stock remaining at current velocity. Null when velocity is 0. */
  daysOfStock: number | null;
  /** Primary driver for the recommendation. */
  reason: 'out_of_stock' | 'below_threshold' | 'low_days_of_stock' | 'high_velocity_low_stock';
  /** Suggested restock quantity — an estimate, clearly labelled as such. */
  suggestedQuantity: number | null;
  /** True when the suggestion is backed by sufficient recent sales data. */
  dataReliable: boolean;
}

export interface RestockRecommendations {
  recommendations: RestockRecommendation[];
  /** Human-readable summary of the data coverage / uncertainty. */
  dataCoverageNote: string;
}

// ---------------------------------------------------------------------------
// QR Checkout
// ---------------------------------------------------------------------------

/** Public merchant info returned when a customer scans a QR code. */
export interface MerchantQRInfo {
  name: string;
  slug: string;
  description: string | null;
  contactEmail: string | null;
  defaultCurrency: string;
  /** The opaque 32-char hex identifier embedded in the QR code URL. */
  qrCheckoutId: string;
}

/** Response from a manual-amount QR checkout order creation. */
export interface ManualCheckoutResponse {
  orderId: string;
  orderReference: string;
  paymentToken: string;
  amountCents: number;
  currency: string;
  expiresAt: string;
  orderType: 'manual' | 'cart';
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------

export interface PasswordResetRequestResult {
  /** Whether the reset email dispatch was attempted. Always true for non-existent emails. */
  sent: boolean;
  /** Resend cooldown in seconds — present when sent=false due to cooldown. */
  cooldownSeconds?: number;
}

export interface PasswordResetVerifyResult {
  valid: boolean;
  /** Short-lived opaque token to present when calling reset-password. */
  resetToken?: string;
  /** Internal reason code — never sent verbatim to the browser. */
  reason?: 'not_found' | 'expired' | 'invalid' | 'too_many_attempts';
}

// ---------------------------------------------------------------------------
// Payment Environment
// ---------------------------------------------------------------------------

export type PaymentEnvironment = 'test' | 'live';

export interface PaymentEnvironmentStatus {
  environment: PaymentEnvironment;
  readiness: {
    testReady: boolean;
    liveReady: boolean;
    liveRequirements: string[];
  };
}

export interface EnvironmentSwitchResult {
  previous: PaymentEnvironment;
  current: PaymentEnvironment;
  switchedAt: string;
}

export interface EnvironmentAuditEntry {
  id: string;
  changedByEmail: string;
  previousEnv: PaymentEnvironment;
  newEnv: PaymentEnvironment;
  reason: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// AI Assistant
// ---------------------------------------------------------------------------

export interface AssistantQuery {
  /** The merchant's natural-language question. Max 1000 characters. */
  question: string;
  /** Optional: analytics date range preset for context */
  preset?: 'today' | '7d' | '30d' | undefined;
  /** Optional: custom range start (YYYY-MM-DD) */
  start?: string | undefined;
  /** Optional: custom range end (YYYY-MM-DD) */
  end?: string | undefined;
}

export interface AssistantResponse {
  /** AI-generated explanation. Safe to display as plain text — never render as HTML. */
  reply: string;
  /** The model slug that produced this reply. */
  model: string;
  /** The deterministic analytics data that was used to generate the reply. */
  analytics: SalesAnalytics;
  /** Deterministic product & inventory data. */
  inventory?: InventoryAnalytics | undefined;
  /** Deterministic restock recommendations. */
  restock?: RestockRecommendations | undefined;
  /** True when the reply was generated by AI; false when it is a fallback message. */
  aiGenerated: boolean;
}
