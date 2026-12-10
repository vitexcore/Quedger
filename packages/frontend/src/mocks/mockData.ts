/**
 * Mock data for VITE_USE_MOCKS=true mode.
 *
 * Names are drawn from underrated romance and slice-of-life anime:
 *   Natsume's Book of Friends, Barakamon, Mushishi, Usagi Drop,
 *   Tanaka-kun is Always Listless, Tsuredure Children, Clannad,
 *   Hanasaku Iroha, Ano Hi Mita Hana, Chihayafuru, Spice and Wolf,
 *   The Eccentric Family, Nagi no Asukara, Kids on the Slope.
 *
 * To delete mock mode: remove this entire src/mocks/ folder and revert
 * the two lines added to src/lib/api.ts.
 */

import type {
  AuthUser,
  Store,
  Product,
  DashboardMetrics,
  SalesAnalytics,
  InventoryAlerts,
  RestockRecommendations,
  AssistantResponse,
  StorefrontInfo,
  StorefrontProduct,
  SettlementVerification,
} from '@quedger/shared';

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

// ---------------------------------------------------------------------------
// Seed helpers
// ---------------------------------------------------------------------------
function isoAgo(days: number, hours = 0): string {
  const d = new Date('2026-12-06T18:00:00Z');
  d.setDate(d.getDate() - days);
  d.setHours(d.getHours() - hours);
  return d.toISOString();
}
function dateStr(daysAgo: number): string {
  const d = new Date('2026-12-06');
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Logged-in user (Natsume's Book of Friends)
// ---------------------------------------------------------------------------
export const MOCK_USER: AuthUser = {
  id: 'usr_mock_001',
  email: 'takashi.natsume@bookoffriends.example',
  role: 'merchant',
  storeId: 'store_mock_001',
  storeName: 'Natsume & Co.',
  storeSlug: 'natsume-co',
  createdAt: isoAgo(120),
};

// ---------------------------------------------------------------------------
// Store (Barakamon)
// ---------------------------------------------------------------------------
export const MOCK_STORE: Store = {
  id: 'store_mock_001',
  name: 'Natsume & Co.',
  slug: 'natsume-co',
  description: 'Handcrafted goods inspired by quiet countryside living. Every item tells a story.',
  contactEmail: 'hello@natsume-co.example',
  address: '12 Gotokuji Lane, Shimokitazawa',
  defaultCurrency: 'NGN',
  createdAt: isoAgo(120),
  updatedAt: isoAgo(2),
};

// ---------------------------------------------------------------------------
// Products — names drawn from slice-of-life worlds
// ---------------------------------------------------------------------------
export const MOCK_PRODUCTS: Product[] = [
  {
    id: 'prod_001',
    storeId: 'store_mock_001',
    name: 'Holo Spice Blend',
    description: 'A warming mix of rare spices inspired by the Wise Wolf of Yoitsu. Notes of star anise and long pepper.',
    priceCents: 480000,
    currency: 'NGN',
    status: 'active',
    imageUrl: null,
    stockQuantity: 42,
    lowStockThreshold: 10,
    createdAt: isoAgo(90),
    updatedAt: isoAgo(1),
  },
  {
    id: 'prod_002',
    storeId: 'store_mock_001',
    name: 'Chihaya Karuta Deck',
    description: 'Hand-illustrated competitive karuta cards. 100-poem Hyakunin Isshu set, archival paper.',
    priceCents: 1250000,
    currency: 'NGN',
    status: 'active',
    imageUrl: null,
    stockQuantity: 8,
    lowStockThreshold: 10,
    createdAt: isoAgo(60),
    updatedAt: isoAgo(3),
  },
  {
    id: 'prod_003',
    storeId: 'store_mock_001',
    name: 'Reina Oboe Reed Kit',
    description: 'Professional cane reeds hand-carved for oboe players. Pack of 6, medium-hard resistance.',
    priceCents: 320000,
    currency: 'NGN',
    status: 'active',
    imageUrl: null,
    stockQuantity: 0,
    lowStockThreshold: 5,
    createdAt: isoAgo(45),
    updatedAt: isoAgo(0),
  },
  {
    id: 'prod_004',
    storeId: 'store_mock_001',
    name: 'Handa-sensei Ink Set',
    description: 'Premium calligraphy ink inspired by island life. Six earthy tones in glass vials.',
    priceCents: 760000,
    currency: 'NGN',
    status: 'active',
    imageUrl: null,
    stockQuantity: 24,
    lowStockThreshold: 8,
    createdAt: isoAgo(30),
    updatedAt: isoAgo(5),
  },
  {
    id: 'prod_005',
    storeId: 'store_mock_001',
    name: 'Tanaka Leisure Hammock',
    description: 'Ultra-light cotton hammock for maximum relaxation. Ships with two carabiners and suspension straps.',
    priceCents: 2100000,
    currency: 'NGN',
    status: 'active',
    imageUrl: null,
    stockQuantity: 15,
    lowStockThreshold: 5,
    createdAt: isoAgo(20),
    updatedAt: isoAgo(2),
  },
  {
    id: 'prod_006',
    storeId: 'store_mock_001',
    name: 'Ohana Welcoming Candle',
    description: 'Soy wax candle with hinoki and yuzu. Named for the innkeeper spirit of Kissuiso.',
    priceCents: 395000,
    currency: 'NGN',
    status: 'active',
    imageUrl: null,
    stockQuantity: 3,
    lowStockThreshold: 5,
    createdAt: isoAgo(14),
    updatedAt: isoAgo(1),
  },
  {
    id: 'prod_007',
    storeId: 'store_mock_001',
    name: 'Menma Wind Chime',
    description: 'Hand-blown glass wind chime. Each tone is unique — a small sound that lingers.',
    priceCents: 580000,
    currency: 'NGN',
    status: 'draft',
    imageUrl: null,
    stockQuantity: 10,
    lowStockThreshold: 3,
    createdAt: isoAgo(7),
    updatedAt: isoAgo(1),
  },
  {
    id: 'prod_008',
    storeId: 'store_mock_001',
    name: 'Mushishi Field Journal',
    description: 'Thick-cover notebook with hand-stitched binding. Blank pages for sketches and field notes.',
    priceCents: 290000,
    currency: 'NGN',
    status: 'archived',
    imageUrl: null,
    stockQuantity: 0,
    lowStockThreshold: 5,
    createdAt: isoAgo(100),
    updatedAt: isoAgo(60),
  },
];

// ---------------------------------------------------------------------------
// Orders — customer names from Tsuredure Children & Clannad
// ---------------------------------------------------------------------------
export const MOCK_ORDERS: OrderRow[] = [
  {
    id: 'ord_001', store_id: 'store_mock_001', reference: 'ORD-4821',
    status: 'confirmed', total_cents: 1730000, currency: 'NGN',
    customer_name: 'Chiaki Kogure', customer_email: 'chiaki@tsuredure.example',
    created_at: isoAgo(0, 2), updated_at: isoAgo(0, 1),
  },
  {
    id: 'ord_002', store_id: 'store_mock_001', reference: 'ORD-4820',
    status: 'confirmed', total_cents: 480000, currency: 'NGN',
    customer_name: 'Takeru Sogabe', customer_email: null,
    created_at: isoAgo(1, 3), updated_at: isoAgo(1, 2),
  },
  {
    id: 'ord_003', store_id: 'store_mock_001', reference: 'ORD-4819',
    status: 'pending', total_cents: 2100000, currency: 'NGN',
    customer_name: 'Tomoyo Sakagami', customer_email: 'tomoyo@clannad.example',
    created_at: isoAgo(2, 1), updated_at: isoAgo(2, 1),
  },
  {
    id: 'ord_004', store_id: 'store_mock_001', reference: 'ORD-4818',
    status: 'confirmed', total_cents: 760000, currency: 'NGN',
    customer_name: 'Kyou Fujibayashi', customer_email: 'kyou@clannad.example',
    created_at: isoAgo(3), updated_at: isoAgo(3),
  },
  {
    id: 'ord_005', store_id: 'store_mock_001', reference: 'ORD-4817',
    status: 'cancelled', total_cents: 1250000, currency: 'NGN',
    customer_name: 'Ayase Chihaya', customer_email: null,
    created_at: isoAgo(4), updated_at: isoAgo(4),
  },
  {
    id: 'ord_006', store_id: 'store_mock_001', reference: 'ORD-4816',
    status: 'confirmed', total_cents: 395000, currency: 'NGN',
    customer_name: 'Kanade Otonashi', customer_email: 'kanade@clannad.example',
    created_at: isoAgo(5), updated_at: isoAgo(5),
  },
  {
    id: 'ord_007', store_id: 'store_mock_001', reference: 'ORD-4815',
    status: 'confirmed', total_cents: 320000, currency: 'NGN',
    customer_name: null, customer_email: null,
    created_at: isoAgo(6), updated_at: isoAgo(6),
  },
  {
    id: 'ord_008', store_id: 'store_mock_001', reference: 'ORD-4814',
    status: 'refunded', total_cents: 760000, currency: 'NGN',
    customer_name: 'Nagi Sanzenin', customer_email: null,
    created_at: isoAgo(7), updated_at: isoAgo(6),
  },
];

// ---------------------------------------------------------------------------
// Transactions — customer names from Nagi no Asukara & Kids on the Slope
// ---------------------------------------------------------------------------
export const MOCK_TRANSACTIONS: TransactionRow[] = [
  {
    id: 'txn_001', store_id: 'store_mock_001', order_id: 'ord_001',
    order_reference: 'ORD-4821', status: 'paid',
    amount_cents: 1730000, currency: 'NGN',
    expires_at: null, paid_at: isoAgo(0, 1),
    created_at: isoAgo(0, 2),
  },
  {
    id: 'txn_002', store_id: 'store_mock_001', order_id: 'ord_002',
    order_reference: 'ORD-4820', status: 'paid',
    amount_cents: 480000, currency: 'NGN',
    expires_at: null, paid_at: isoAgo(1, 2),
    created_at: isoAgo(1, 3),
  },
  {
    id: 'txn_003', store_id: 'store_mock_001', order_id: 'ord_003',
    order_reference: 'ORD-4819', status: 'awaiting_payment',
    amount_cents: 2100000, currency: 'NGN',
    expires_at: isoAgo(-1), paid_at: null,
    created_at: isoAgo(2, 1),
  },
  {
    id: 'txn_004', store_id: 'store_mock_001', order_id: 'ord_004',
    order_reference: 'ORD-4818', status: 'paid',
    amount_cents: 760000, currency: 'NGN',
    expires_at: null, paid_at: isoAgo(3),
    created_at: isoAgo(3),
  },
  {
    id: 'txn_005', store_id: 'store_mock_001', order_id: 'ord_005',
    order_reference: 'ORD-4817', status: 'cancelled',
    amount_cents: 1250000, currency: 'NGN',
    expires_at: isoAgo(3), paid_at: null,
    created_at: isoAgo(4),
  },
  {
    id: 'txn_006', store_id: 'store_mock_001', order_id: 'ord_006',
    order_reference: 'ORD-4816', status: 'paid',
    amount_cents: 395000, currency: 'NGN',
    expires_at: null, paid_at: isoAgo(5),
    created_at: isoAgo(5),
  },
  {
    id: 'txn_007', store_id: 'store_mock_001', order_id: 'ord_007',
    order_reference: 'ORD-4815', status: 'paid',
    amount_cents: 320000, currency: 'NGN',
    expires_at: null, paid_at: isoAgo(6),
    created_at: isoAgo(6),
  },
  {
    id: 'txn_008', store_id: 'store_mock_001', order_id: 'ord_008',
    order_reference: 'ORD-4814', status: 'failed',
    amount_cents: 760000, currency: 'NGN',
    expires_at: isoAgo(6), paid_at: null,
    created_at: isoAgo(7),
  },
];

// ---------------------------------------------------------------------------
// Dashboard metrics
// ---------------------------------------------------------------------------
export const MOCK_DASHBOARD: DashboardMetrics = {
  totalRevenueCents: 3685000,
  currency: 'NGN',
  confirmedOrderCount: 5,
  activeProductCount: 6,
  lowStockProductCount: 2,
  recentOrders: MOCK_ORDERS.slice(0, 5).map((o) => ({
    id: o.id,
    reference: o.reference,
    status: o.status as 'pending' | 'confirmed' | 'cancelled' | 'refunded',
    totalCents: o.total_cents,
    currency: o.currency,
    customerName: o.customer_name,
    createdAt: o.created_at,
  })),
};

// ---------------------------------------------------------------------------
// Sales analytics (last 7 days)
// ---------------------------------------------------------------------------
export const MOCK_SALES_ANALYTICS: SalesAnalytics = {
  currency: 'NGN',
  range: {
    start: dateStr(6),
    end: dateStr(0),
    preset: '7d',
    timezone: 'Africa/Lagos',
    days: 7,
  },
  comparison: {
    start: dateStr(13),
    end: dateStr(7),
    revenueCents: 2900000,
    completedOrderCount: 4,
    averageOrderValueCents: 725000,
    revenueChangeCents: 785000,
    revenueChangePercent: 27.1,
    orderCountChange: 1,
    orderCountChangePercent: 25.0,
  },
  revenueCents: 3685000,
  completedOrderCount: 5,
  averageOrderValueCents: 737000,
  daily: [
    { date: dateStr(6), revenueCents: 320000, orderCount: 1 },
    { date: dateStr(5), revenueCents: 395000, orderCount: 1 },
    { date: dateStr(4), revenueCents: 0, orderCount: 0 },
    { date: dateStr(3), revenueCents: 760000, orderCount: 1 },
    { date: dateStr(2), revenueCents: 0, orderCount: 0 },
    { date: dateStr(1), revenueCents: 480000, orderCount: 1 },
    { date: dateStr(0), revenueCents: 1730000, orderCount: 1 },
  ],
  topProducts: [
    { productId: 'prod_005', name: 'Tanaka Leisure Hammock', quantitySold: 1, revenueCents: 2100000, orderCount: 1 },
    { productId: 'prod_004', name: 'Handa-sensei Ink Set', quantitySold: 1, revenueCents: 760000, orderCount: 1 },
    { productId: 'prod_002', name: 'Chihaya Karuta Deck', quantitySold: 1, revenueCents: 480000, orderCount: 1 },
    { productId: 'prod_006', name: 'Ohana Welcoming Candle', quantitySold: 1, revenueCents: 395000, orderCount: 1 },
    { productId: 'prod_003', name: 'Reina Oboe Reed Kit', quantitySold: 1, revenueCents: 320000, orderCount: 1 },
  ],
  slowestProducts: [
    { productId: 'prod_001', name: 'Holo Spice Blend', quantitySold: 0, revenueCents: 0, orderCount: 0 },
  ],
  limitations: ['[MOCK MODE] This is simulated demo data — no real backend is connected.'],
};

// ---------------------------------------------------------------------------
// Inventory alerts
// ---------------------------------------------------------------------------
export const MOCK_INVENTORY_ALERTS: InventoryAlerts = {
  alerts: [
    {
      id: 'alert_prod_003_out_of_stock',
      productId: 'prod_003',
      name: 'Reina Oboe Reed Kit',
      stockQuantity: 0,
      lowStockThreshold: 5,
      status: 'active',
      type: 'out_of_stock',
      reason: 'Stock quantity is zero — product cannot be purchased.',
      severity: 'critical',
      lastUpdated: isoAgo(0),
      unavailable: true,
    },
    {
      id: 'alert_prod_006_low_stock',
      productId: 'prod_006',
      name: 'Ohana Welcoming Candle',
      stockQuantity: 3,
      lowStockThreshold: 5,
      status: 'active',
      type: 'low_stock',
      reason: 'Stock (3) is at or below threshold (5).',
      severity: 'warning',
      lastUpdated: isoAgo(1),
      unavailable: false,
    },
    {
      id: 'alert_prod_002_low_stock',
      productId: 'prod_002',
      name: 'Chihaya Karuta Deck',
      stockQuantity: 8,
      lowStockThreshold: 10,
      status: 'active',
      type: 'low_stock',
      reason: 'Stock (8) is at or below threshold (10).',
      severity: 'warning',
      lastUpdated: isoAgo(3),
      unavailable: false,
    },
    {
      id: 'alert_prod_007_inactive',
      productId: 'prod_007',
      name: 'Menma Wind Chime',
      stockQuantity: 10,
      lowStockThreshold: 3,
      status: 'draft',
      type: 'inactive',
      reason: 'Product is in draft status and not visible to customers.',
      severity: 'info',
      lastUpdated: isoAgo(1),
      unavailable: true,
    },
  ],
  counts: { outOfStock: 1, lowStock: 2, inactive: 1, total: 4, critical: 1 },
};

// ---------------------------------------------------------------------------
// Restock recommendations
// ---------------------------------------------------------------------------
export const MOCK_RESTOCK: RestockRecommendations = {
  recommendations: [
    {
      productId: 'prod_003',
      name: 'Reina Oboe Reed Kit',
      currentStock: 0,
      lowStockThreshold: 5,
      unitsSoldRecent: 3,
      dailyVelocity: 0.1,
      daysOfStock: 0,
      reason: 'out_of_stock',
      suggestedQuantity: 20,
      dataReliable: true,
    },
    {
      productId: 'prod_006',
      name: 'Ohana Welcoming Candle',
      currentStock: 3,
      lowStockThreshold: 5,
      unitsSoldRecent: 2,
      dailyVelocity: 0.07,
      daysOfStock: 43,
      reason: 'below_threshold',
      suggestedQuantity: 15,
      dataReliable: true,
    },
    {
      productId: 'prod_002',
      name: 'Chihaya Karuta Deck',
      currentStock: 8,
      lowStockThreshold: 10,
      unitsSoldRecent: 1,
      dailyVelocity: 0.03,
      daysOfStock: 266,
      reason: 'below_threshold',
      suggestedQuantity: 12,
      dataReliable: false,
    },
  ],
  dataCoverageNote: '[MOCK] Simulated 30-day sales window. Figures are illustrative only.',
};

// ---------------------------------------------------------------------------
// AI assistant response
// ---------------------------------------------------------------------------
export const MOCK_ASSISTANT_RESPONSE: AssistantResponse = {
  reply:
    'Over the last 7 days your store generated **₦36,850** in revenue across 5 confirmed orders. ' +
    'Your best seller was the Tanaka Leisure Hammock (₦21,000). ' +
    'Revenue is up **27.1%** compared to the prior 7-day period. ' +
    'Two products are running low on stock — Reina Oboe Reed Kit is out of stock. ' +
    '\n\n*(This response is simulated demo data — no AI or backend is connected.)*',
  model: 'mock/demo',
  analytics: MOCK_SALES_ANALYTICS,
  aiGenerated: false,
};

// ---------------------------------------------------------------------------
// Storefront (public)
// ---------------------------------------------------------------------------
export const MOCK_STOREFRONT_INFO: StorefrontInfo = {
  name: 'Natsume & Co.',
  slug: 'natsume-co',
  description: 'Handcrafted goods inspired by quiet countryside living.',
  defaultCurrency: 'NGN',
  contactEmail: 'hello@natsume-co.example',
};

export const MOCK_STOREFRONT_PRODUCTS: StorefrontProduct[] = MOCK_PRODUCTS
  .filter((p) => p.status === 'active')
  .map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    priceCents: p.priceCents,
    currency: p.currency,
    imageUrl: p.imageUrl,
    stockQuantity: p.stockQuantity,
    updatedAt: p.updatedAt,
    available: p.stockQuantity > 0,
  }));

// ---------------------------------------------------------------------------
// Banks list (for post-login settlement verification)
// ---------------------------------------------------------------------------
export const MOCK_BANKS = [
  { name: 'Access Bank', code: '044' },
  { name: 'First Bank of Nigeria', code: '011' },
  { name: 'Guaranty Trust Bank', code: '058' },
  { name: 'United Bank for Africa', code: '033' },
  { name: 'Zenith Bank', code: '057' },
  { name: 'Stanbic IBTC Bank', code: '221' },
  { name: 'Fidelity Bank', code: '070' },
  { name: 'Union Bank', code: '032' },
];

// ---------------------------------------------------------------------------
// Settlement verification (post-login; starts incomplete for new merchants)
// ---------------------------------------------------------------------------
export const MOCK_SETTLEMENT: SettlementVerification = {
  status: 'incomplete',
  requiredForCheckout: false,
  setupAvailable: true,
  hasSubaccount: false,
  storeName: 'Natsume\'s Bookshelf',
  contactEmail: null,
  address: null,
  message: 'Add a settlement account under Store Settings → Merchant verification. You can complete this later.',
  updatedAt: null,
};
