import { Router, Request, Response, IRouter } from 'express';
import rateLimit from 'express-rate-limit';
import type { ApiSuccess, ApiError, PaginatedData, ProductStatus, InventoryAlerts, RestockRecommendations, SettlementBanksResponse, SettlementVerification } from '@quedger/shared';
import type { AssistantQuery, AssistantResponse } from '@quedger/shared';
import { SUPPORTED_CURRENCIES, MAX_LENGTHS } from '@quedger/shared';
import { isUuid, isNonEmptyString, isNonNegativeInt, isOneOf, isValidEmail } from '@quedger/shared';
import {
  requireAuth, loadUser, requireStore,
  checkStoreOwnership, denyResourceAccess,
} from '../auth/middleware.js';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { getStore, updateStore } from '../services/storeService.js';
import { listProducts, getProduct, createProduct, updateProduct, archiveProduct, deleteProduct } from '../services/productService.js';
import { getInventorySummary, adjustStock, getInventoryAnalytics, getInventoryAlerts, getRestockRecommendations } from '../services/inventoryService.js';
import { getDashboardMetrics } from '../services/dashboardService.js';
import { getSalesAnalytics, AnalyticsValidationError } from '../services/analyticsService.js';
import { queryAssistant, isAiConfigured } from '../services/aiService.js';
import {
  getSettlementBanks,
  getSettlementVerification,
  submitSettlementVerification,
} from '../services/settlementService.js';

export const apiRouter: IRouter = Router();

// All /api/* routes require authentication + a store association.
apiRouter.use(requireAuth, loadUser, requireStore);

// Settlement verification calls Paystack — keep abuse-prone POSTs bounded.
const settlementSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many settlement verification attempts. Please try again later.' },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const MAX_PAGE = 10_000; // prevent deep-offset full-table scans

function parsePage(raw: unknown): number {
  const n = parseInt(String(raw), 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_PAGE) : 1;
}
function parsePageSize(raw: unknown, max = 100): number {
  const n = parseInt(String(raw), 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : 20;
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
apiRouter.get('/dashboard', async (req: Request, res: Response) => {
  try {
    const metrics = await getDashboardMetrics(req.user!.storeId!);
    const body: ApiSuccess<typeof metrics> = { ok: true, data: metrics };
    res.status(200).json(body);
  } catch (err) {
    console.error('[dashboard] error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load dashboard metrics.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Sales analytics
// ---------------------------------------------------------------------------
// The store is always taken from the authenticated session. A storeId query
// parameter is ignored, so merchants cannot request another store's analytics.
apiRouter.get('/analytics/sales', async (req: Request, res: Response) => {
  try {
    // env query parameter lets merchants filter by payment environment.
    // Default: 'all' when test payment is enabled (demo/staging), 'live' otherwise.
    const rawEnv = req.query['env'];
    const envFilter: 'live' | 'test' | 'all' =
      rawEnv === 'live' ? 'live' : rawEnv === 'test' ? 'test' : rawEnv === 'all' ? 'all'
        : config.enableTestPayment ? 'all' : 'live';

    const analytics = await getSalesAnalytics(req.user!.storeId!, {
      preset: req.query['preset'],
      start: req.query['start'],
      end: req.query['end'],
    }, envFilter);
    const body: ApiSuccess<typeof analytics> = { ok: true, data: analytics };
    res.status(200).json(body);
  } catch (err) {
    if (err instanceof AnalyticsValidationError) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: err.message };
      return res.status(400).json(body);
    }
    console.error('[analytics] sales error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load sales analytics.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Store profile
// ---------------------------------------------------------------------------
apiRouter.get('/store', async (req: Request, res: Response) => {
  try {
    const store = await getStore(req.user!.storeId!);
    if (!store) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Store not found.' };
      return res.status(404).json(body);
    }
    const body: ApiSuccess<typeof store> = { ok: true, data: store };
    res.status(200).json(body);
  } catch (err) {
    console.error('[store] get error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load store.' };
    res.status(500).json(body);
  }
});

apiRouter.patch('/store', async (req: Request, res: Response) => {
  const { name, description, contactEmail, address, defaultCurrency } = req.body;
  const storeId = req.user!.storeId!;

  // Validate each provided field
  if (name !== undefined) {
    if (!isNonEmptyString(name, MAX_LENGTHS.storeName)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Store name must be 1–${MAX_LENGTHS.storeName} characters.` };
      return res.status(400).json(body);
    }
  }
  if (description !== undefined && description !== null) {
    if (typeof description !== 'string' || description.length > MAX_LENGTHS.storeDescription) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Description must be at most ${MAX_LENGTHS.storeDescription} characters.` };
      return res.status(400).json(body);
    }
  }
  if (contactEmail !== undefined && contactEmail !== null) {
    if (typeof contactEmail !== 'string' || contactEmail.length > 254) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Contact email must be at most 254 characters.' };
      return res.status(400).json(body);
    }
  }
  if (address !== undefined && address !== null) {
    if (typeof address !== 'string' || address.length > MAX_LENGTHS.storeAddress) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Address must be at most ${MAX_LENGTHS.storeAddress} characters.` };
      return res.status(400).json(body);
    }
  }
  if (defaultCurrency !== undefined) {
    if (!isOneOf(defaultCurrency, SUPPORTED_CURRENCIES)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Currency must be one of: ${SUPPORTED_CURRENCIES.join(', ')}.` };
      return res.status(400).json(body);
    }
    if (config.paystackSubaccountsRequired && defaultCurrency !== 'NGN') {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Merchant settlements currently support NGN stores only.' };
      return res.status(400).json(body);
    }
  }

  try {
    const updated = await updateStore(storeId, { name, description, contactEmail, address, defaultCurrency });
    if (!updated) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Store not found.' };
      return res.status(404).json(body);
    }
    const body: ApiSuccess<typeof updated> = { ok: true, data: updated };
    res.status(200).json(body);
  } catch (err) {
    console.error('[store] patch error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to update store.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Settlement verification (post-login; never required for account creation)
// ---------------------------------------------------------------------------
// Bank account numbers are validated with Paystack and used only to create or
// update a subaccount. Responses never include full account numbers.

apiRouter.get('/settlement/banks', async (_req: Request, res: Response) => {
  try {
    const data = await getSettlementBanks();
    const body: ApiSuccess<SettlementBanksResponse> = { ok: true, data };
    res.status(200).json(body);
  } catch (err) {
    console.error('[settlement] banks error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load settlement banks.' };
    res.status(500).json(body);
  }
});

apiRouter.get('/settlement/verification', async (req: Request, res: Response) => {
  try {
    const verification = await getSettlementVerification(req.user!.storeId!);
    if (!verification) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Store not found.' };
      return res.status(404).json(body);
    }
    const body: ApiSuccess<SettlementVerification> = { ok: true, data: verification };
    res.status(200).json(body);
  } catch (err) {
    console.error('[settlement] verification get error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load settlement verification.' };
    res.status(500).json(body);
  }
});

apiRouter.post('/settlement/verification', settlementSubmitLimiter, async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  const merchantEmail = req.user!.email;
  const { bankCode, accountNumber, accountName, payoutConsent, contactEmail, address } = req.body as Record<string, unknown>;

  const errors: string[] = [];
  // Paystack bank codes are mostly numeric but include alphanumeric values
  // such as "035A", "MFB50094", and "FC40163".
  if (typeof bankCode !== 'string' || !/^[A-Za-z0-9]{2,12}$/.test(bankCode)) {
    errors.push('Select a valid bank.');
  }
  if (typeof accountNumber !== 'string' || !/^\d{10}$/.test(accountNumber)) {
    errors.push('Enter a valid 10-digit bank account number.');
  }
  if (!isNonEmptyString(accountName, 120)) {
    errors.push('Enter the account holder name shown by your bank.');
  }
  if (payoutConsent !== true) {
    errors.push('Confirm that Paystack may settle this store’s payments to the selected account.');
  }
  if (contactEmail !== undefined && contactEmail !== null) {
    if (typeof contactEmail !== 'string' || contactEmail.length > 254 || (contactEmail.trim() && !isValidEmail(contactEmail.trim()))) {
      errors.push('Enter a valid contact email address.');
    }
  }
  if (address !== undefined && address !== null) {
    if (typeof address !== 'string' || address.length > MAX_LENGTHS.storeAddress) {
      errors.push(`Address must be at most ${MAX_LENGTHS.storeAddress} characters.`);
    }
  }

  if (errors.length > 0) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: errors.join(' ') };
    return res.status(400).json(body);
  }

  try {
    const verification = await submitSettlementVerification(storeId, merchantEmail, {
      bankCode: bankCode as string,
      accountNumber: accountNumber as string,
      accountName: (accountName as string).trim(),
      payoutConsent: true,
      contactEmail: typeof contactEmail === 'string' ? contactEmail : contactEmail === null ? null : undefined,
      address: typeof address === 'string' ? address : address === null ? null : undefined,
    });
    const body: ApiSuccess<SettlementVerification> = { ok: true, data: verification };
    res.status(200).json(body);
  } catch (err) {
    const status = typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
    const code = typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
      ? (err as { code: string }).code
      : 'INTERNAL_ERROR';
    const message = err instanceof Error ? err.message : 'Failed to submit settlement verification.';
    if (status >= 500) {
      console.error('[settlement] verification submit error:', message);
    }
    const body: ApiError = {
      ok: false,
      code: code as ApiError['code'],
      message: status >= 500 && code === 'INTERNAL_ERROR'
        ? 'Failed to submit settlement verification.'
        : message,
    };
    res.status(status).json(body);
  }
});

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------
const ALLOWED_STATUSES: ProductStatus[] = ['active', 'draft', 'archived'];
const ALLOWED_CURRENCIES = [...SUPPORTED_CURRENCIES] as string[];

function isSafeImageUrl(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' &&
      parsed.username.length === 0 && parsed.password.length === 0;
  } catch {
    return false;
  }
}

apiRouter.get('/products', async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  try {
    const page = parsePage(req.query['page']);
    const pageSize = parsePageSize(req.query['pageSize']);
    const search = typeof req.query['search'] === 'string' ? req.query['search'] : undefined;
    const statusQ = req.query['status'];
    const status = (isOneOf(statusQ, [...ALLOWED_STATUSES, 'all'] as const) ? statusQ : 'all') as ProductStatus | 'all';

    const result = await listProducts({ storeId, page, pageSize, ...(search !== undefined ? { search } : {}), status });
    const body: ApiSuccess<PaginatedData<typeof result.items[0]>> = { ok: true, data: result };
    res.status(200).json(body);
  } catch (err) {
    console.error('[products] list error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to list products.' };
    res.status(500).json(body);
  }
});

apiRouter.post('/products', async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  const { name, description, price_cents, currency, status, image_url, stock_quantity, low_stock_threshold, idempotency_key } = req.body;

  if (!isNonEmptyString(name, MAX_LENGTHS.productName)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Product name is required (max ${MAX_LENGTHS.productName} chars).` };
    return res.status(400).json(body);
  }
  if (!isNonNegativeInt(price_cents)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'price_cents must be a non-negative integer.' };
    return res.status(400).json(body);
  }
  if (description !== undefined && (typeof description !== 'string' || description.length > MAX_LENGTHS.productDescription)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `description must be a string of at most ${MAX_LENGTHS.productDescription} characters.` };
    return res.status(400).json(body);
  }
  if (image_url !== undefined && !isSafeImageUrl(image_url)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'image_url must be an HTTPS URL of at most 2048 characters.' };
    return res.status(400).json(body);
  }
  if (idempotency_key !== undefined && !isUuid(idempotency_key)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'idempotency_key must be a valid UUID.' };
    return res.status(400).json(body);
  }
  if (currency !== undefined && !ALLOWED_CURRENCIES.includes(currency)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Currency must be one of: ${SUPPORTED_CURRENCIES.join(', ')}.` };
    return res.status(400).json(body);
  }
  if (status !== undefined && !ALLOWED_STATUSES.includes(status)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Status must be active, draft, or archived.' };
    return res.status(400).json(body);
  }
  if (stock_quantity !== undefined && !isNonNegativeInt(stock_quantity)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'stock_quantity must be a non-negative integer.' };
    return res.status(400).json(body);
  }
  if (low_stock_threshold !== undefined && !isNonNegativeInt(low_stock_threshold)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'low_stock_threshold must be a non-negative integer.' };
    return res.status(400).json(body);
  }

  try {
    const result = await createProduct({
      storeId,
      idempotencyKey: idempotency_key,
      name,
      description,
      priceCents: price_cents,
      currency,
      status,
      imageUrl: image_url ?? null,
      stockQuantity: stock_quantity,
      lowStockThreshold: low_stock_threshold,
    });
    const body: ApiSuccess<typeof result.product> = { ok: true, data: result.product };
    res.status(result.created ? 201 : 200).json(body);
  } catch (err) {
    console.error('[products] create error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to create product.' };
    res.status(500).json(body);
  }
});

apiRouter.get('/products/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid product ID.' };
    return res.status(400).json(body);
  }
  try {
    const product = await getProduct(id);
    if (!product) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Product not found.' };
      return res.status(404).json(body);
    }
    if (!checkStoreOwnership(product.storeId, req.user?.storeId)) {
      return denyResourceAccess(res);
    }
    const body: ApiSuccess<typeof product> = { ok: true, data: product };
    res.status(200).json(body);
  } catch (err) {
    console.error('[products] get error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to get product.' };
    res.status(500).json(body);
  }
});

apiRouter.patch('/products/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid product ID.' };
    return res.status(400).json(body);
  }

  // Ownership check
  try {
    const existing = await getProduct(id);
    if (!existing) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Product not found.' };
      return res.status(404).json(body);
    }
    if (!checkStoreOwnership(existing.storeId, req.user?.storeId)) {
      return denyResourceAccess(res);
    }

    const { name, description, price_cents, currency, status, image_url, low_stock_threshold } = req.body;

    if (name !== undefined && !isNonEmptyString(name, MAX_LENGTHS.productName)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Product name must be 1–${MAX_LENGTHS.productName} characters.` };
      return res.status(400).json(body);
    }
    if (description !== undefined && (typeof description !== 'string' || description.length > MAX_LENGTHS.productDescription)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `description must be a string of at most ${MAX_LENGTHS.productDescription} characters.` };
      return res.status(400).json(body);
    }
    if (image_url !== undefined && !isSafeImageUrl(image_url)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'image_url must be an HTTPS URL of at most 2048 characters.' };
      return res.status(400).json(body);
    }
    if (price_cents !== undefined && !isNonNegativeInt(price_cents)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'price_cents must be a non-negative integer.' };
      return res.status(400).json(body);
    }
    if (currency !== undefined && !ALLOWED_CURRENCIES.includes(currency)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: `Currency must be one of: ${SUPPORTED_CURRENCIES.join(', ')}.` };
      return res.status(400).json(body);
    }
    if (status !== undefined && !ALLOWED_STATUSES.includes(status)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Status must be active, draft, or archived.' };
      return res.status(400).json(body);
    }
    if (low_stock_threshold !== undefined && !isNonNegativeInt(low_stock_threshold)) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'low_stock_threshold must be a non-negative integer.' };
      return res.status(400).json(body);
    }

    const updated = await updateProduct(id, {
      name,
      description,
      priceCents: price_cents,
      currency,
      status,
      imageUrl: image_url,
      lowStockThreshold: low_stock_threshold,
    });
    const body: ApiSuccess<typeof updated> = { ok: true, data: updated };
    res.status(200).json(body);
  } catch (err) {
    console.error('[products] patch error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to update product.' };
    res.status(500).json(body);
  }
});

apiRouter.patch('/products/:id/archive', async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid product ID.' };
    return res.status(400).json(body);
  }
  try {
    const existing = await getProduct(id);
    if (!existing) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Product not found.' };
      return res.status(404).json(body);
    }
    if (!checkStoreOwnership(existing.storeId, req.user?.storeId)) {
      return denyResourceAccess(res);
    }
    const archived = await archiveProduct(id);
    const body: ApiSuccess<typeof archived> = { ok: true, data: archived };
    res.status(200).json(body);
  } catch (err) {
    console.error('[products] archive error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to archive product.' };
    res.status(500).json(body);
  }
});

// PUT /products/:id — removed; use PATCH /products/:id instead
apiRouter.put('/products/:id', (_req: Request, res: Response) => {
  const body: ApiError = { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Use PATCH /api/products/:id to update a product.' };
  res.status(405).set('Allow', 'GET, PATCH').json(body);
});

apiRouter.delete('/products/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid product ID.' };
    return res.status(400).json(body);
  }
  try {
    const existing = await getProduct(id);
    if (!existing) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Product not found.' };
      return res.status(404).json(body);
    }
    if (!checkStoreOwnership(existing.storeId, req.user?.storeId)) {
      return denyResourceAccess(res);
    }

    const result = await deleteProduct(id, req.user!.storeId!);
    if (result === 'not_found') {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Product not found.' };
      return res.status(404).json(body);
    }
    if (result === 'has_inventory_records') {
      const body: ApiError = {
        ok: false,
        code: 'PRODUCT_HAS_INVENTORY_RECORDS',
        message: 'This product has stock or inventory history and cannot be permanently deleted. Archive it instead.',
      };
      return res.status(409).json(body);
    }
    const body: ApiSuccess<null> = { ok: true, data: null };
    res.status(200).json(body);
  } catch (err) {
    console.error('[products] delete error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to delete product.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------
apiRouter.get('/inventory', async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  try {
    const page = parsePage(req.query['page']);
    const pageSize = parsePageSize(req.query['pageSize']);
    const result = await getInventorySummary(storeId, { page, pageSize });
    const body: ApiSuccess<typeof result> = { ok: true, data: result };
    res.status(200).json(body);
  } catch (err) {
    console.error('[inventory] summary error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load inventory.' };
    res.status(500).json(body);
  }
});

apiRouter.post('/inventory/:productId/adjust', async (req: Request, res: Response) => {
  const { productId } = req.params;
  if (!isUuid(productId)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid product ID.' };
    return res.status(400).json(body);
  }

  const { delta, reason } = req.body;

  if (typeof delta !== 'number' || !Number.isInteger(delta) || delta === 0) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'delta must be a non-zero integer.' };
    return res.status(400).json(body);
  }
  if (reason !== undefined) {
    if (typeof reason !== 'string') {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'reason must be a string.' };
      return res.status(400).json(body);
    }
    if (reason.length > 500) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'reason must be at most 500 characters.' };
      return res.status(400).json(body);
    }
  }

  const storeId = req.user!.storeId!;
  const userId = req.user!.id;

  // Ownership check before locking
  try {
    const existing = await getProduct(productId);
    if (!existing) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Product not found.' };
      return res.status(404).json(body);
    }
    if (!checkStoreOwnership(existing.storeId, storeId)) {
      return denyResourceAccess(res);
    }

    const result = await adjustStock({
      storeId,
      productId,
      userId,
      delta,
      reason: reason ?? '',
    });

    const body: ApiSuccess<typeof result> = { ok: true, data: result };
    res.status(200).json(body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'INSUFFICIENT_STOCK') {
      const body: ApiError = { ok: false, code: 'INSUFFICIENT_STOCK', message: 'Adjustment would result in negative stock.' };
      return res.status(422).json(body);
    }
    console.error('[inventory] adjust error:', msg);
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to adjust stock.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Inventory alerts — read-only, computed dynamically from current stock.
// ---------------------------------------------------------------------------

apiRouter.get('/inventory/alerts', async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  try {
    const alerts = await getInventoryAlerts(storeId, { limit: 50 });
    const body: ApiSuccess<InventoryAlerts> = { ok: true, data: alerts };
    res.status(200).json(body);
  } catch (err) {
    console.error('[inventory] alerts error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load inventory alerts.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Restock recommendations — read-only draft for merchant review.
// ---------------------------------------------------------------------------

apiRouter.get('/inventory/restock-recommendations', async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  try {
    const recommendations = await getRestockRecommendations(storeId);
    const body: ApiSuccess<RestockRecommendations> = { ok: true, data: recommendations };
    res.status(200).json(body);
  } catch (err) {
    console.error('[inventory] restock recommendations error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to load restock recommendations.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Orders (paginated)
// ---------------------------------------------------------------------------
apiRouter.get('/orders', async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  try {
    const search = typeof req.query['search'] === 'string' ? req.query['search'].trim().slice(0, 100).toLowerCase() : '';
    const page = parsePage(req.query['page']);
    const pageSize = parsePageSize(req.query['pageSize']);
    const offset = (page - 1) * pageSize;

    const countResult = await query<{ total: string }>(
      search
        ? `SELECT COUNT(*) AS total FROM orders WHERE store_id = $1
           AND (POSITION($2 IN LOWER(reference)) > 0
             OR POSITION($2 IN LOWER(COALESCE(customer_name, ''))) > 0
             OR POSITION($2 IN LOWER(COALESCE(customer_email, ''))) > 0
             OR POSITION($2 IN LOWER(status)) > 0)`
        : 'SELECT COUNT(*) AS total FROM orders WHERE store_id = $1',
      search ? [storeId, search] : [storeId],
    );
    const total = parseInt(countResult.rows[0]?.total ?? '0', 10);

    const result = await query(
      `SELECT id, store_id, reference, status, total_cents, currency,
              customer_name, customer_email, created_at, updated_at
       FROM orders WHERE store_id = $1
         AND ($2 = '' OR POSITION($2 IN LOWER(reference)) > 0
           OR POSITION($2 IN LOWER(COALESCE(customer_name, ''))) > 0
           OR POSITION($2 IN LOWER(COALESCE(customer_email, ''))) > 0
           OR POSITION($2 IN LOWER(status)) > 0)
       ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
      [storeId, search, pageSize, offset],
    );

    const body: ApiSuccess<{ items: typeof result.rows; meta: object }> = {
      ok: true,
      data: {
        items: result.rows,
        meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      },
    };
    res.status(200).json(body);
  } catch (err) {
    console.error('[orders] list error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to list orders.' };
    res.status(500).json(body);
  }
});

apiRouter.get('/orders/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid order ID.' };
    return res.status(400).json(body);
  }
  try {
    const result = await query(
      `SELECT id, store_id, reference, status, total_cents, currency,
              customer_name, customer_email, created_at, updated_at
       FROM orders WHERE id = $1`,
      [id],
    );
    if (result.rows.length === 0) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Order not found.' };
      return res.status(404).json(body);
    }
    const order = result.rows[0]!;
    if (!checkStoreOwnership(order.store_id, req.user?.storeId)) return denyResourceAccess(res);
    const body: ApiSuccess<typeof order> = { ok: true, data: order };
    res.status(200).json(body);
  } catch (err) {
    console.error('[orders] get error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to get order.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// Transactions (paginated, read-only)
// ---------------------------------------------------------------------------
apiRouter.get('/transactions', async (req: Request, res: Response) => {
  const storeId = req.user!.storeId!;
  try {
    const search = typeof req.query['search'] === 'string' ? req.query['search'].trim().slice(0, 100).toLowerCase() : '';
    const page = parsePage(req.query['page']);
    const pageSize = parsePageSize(req.query['pageSize']);
    const offset = (page - 1) * pageSize;

    const countResult = await query<{ total: string }>(
      search
        ? `SELECT COUNT(*) AS total FROM transactions t JOIN orders o ON o.id = t.order_id
           WHERE t.store_id = $1
             AND (POSITION($2 IN LOWER(o.reference)) > 0
               OR POSITION($2 IN LOWER(t.status)) > 0
               OR POSITION($2 IN LOWER(t.id::text)) > 0)`
        : 'SELECT COUNT(*) AS total FROM transactions WHERE store_id = $1',
      search ? [storeId, search] : [storeId],
    );
    const total = parseInt(countResult.rows[0]?.total ?? '0', 10);

    const result = await query(
      `SELECT t.id, t.store_id, t.order_id, o.reference AS order_reference,
              t.status, t.amount_cents, t.currency, t.expires_at, t.paid_at,
              t.created_at, t.updated_at,
              COALESCE(t.payment_env, 'test') AS payment_env
       FROM transactions t
       JOIN orders o ON o.id = t.order_id
       WHERE t.store_id = $1
         AND ($2 = '' OR POSITION($2 IN LOWER(o.reference)) > 0
           OR POSITION($2 IN LOWER(t.status)) > 0
           OR POSITION($2 IN LOWER(t.id::text)) > 0)
       ORDER BY t.created_at DESC LIMIT $3 OFFSET $4`,
      [storeId, search, pageSize, offset],
    );

    const body: ApiSuccess<{ items: typeof result.rows; meta: object }> = {
      ok: true,
      data: {
        items: result.rows,
        meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      },
    };
    res.status(200).json(body);
  } catch (err) {
    console.error('[transactions] list error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to list transactions.' };
    res.status(500).json(body);
  }
});

apiRouter.get('/transactions/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!isUuid(id)) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid transaction ID.' };
    return res.status(400).json(body);
  }
  try {
    const result = await query(
      `SELECT t.id, t.store_id, t.order_id, o.reference AS order_reference,
              t.status, t.amount_cents, t.currency, t.expires_at, t.paid_at, t.created_at
       FROM transactions t
       JOIN orders o ON o.id = t.order_id
       WHERE t.id = $1`,
      [id],
    );
    if (result.rows.length === 0) {
      const body: ApiError = { ok: false, code: 'NOT_FOUND', message: 'Transaction not found.' };
      return res.status(404).json(body);
    }
    const txn = result.rows[0]!;
    if (!checkStoreOwnership(txn.store_id, req.user?.storeId)) return denyResourceAccess(res);
    const body: ApiSuccess<typeof txn> = { ok: true, data: txn };
    res.status(200).json(body);
  } catch (err) {
    console.error('[transactions] get error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to get transaction.' };
    res.status(500).json(body);
  }
});

// ---------------------------------------------------------------------------
// AI Assistant — read-only business analytics query
// ---------------------------------------------------------------------------

// Per-route rate limiter: 20 requests per 15 minutes per IP.
// Skipped in test environment so integration tests can run freely.
const assistantRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skip: () => config.env === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'RATE_LIMITED', message: 'Too many AI assistant requests. Please try again later.' },
});

// Fallback replies indexed by AiResult error code.
const FALLBACK_REPLIES: Record<string, string> = {
  AI_UNAVAILABLE: 'The AI assistant is not available right now. Your analytics data is shown below.',
  AI_TIMEOUT: 'The AI assistant took too long to respond. Your analytics data is shown below.',
  AI_RATE_LIMITED: 'The AI assistant is temporarily busy. Please try again in a moment. Your analytics data is shown below.',
};

// isAiConfigured is imported from aiService and re-exported here for use in tests.
export { isAiConfigured };

apiRouter.post('/assistant/query', assistantRateLimit, async (req: Request, res: Response) => {
  // 1. Validate question
  const { question, preset, start, end } = req.body as Partial<AssistantQuery> & { [key: string]: unknown };

  if (typeof question !== 'string' || question.trim().length === 0) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'question is required and must be a non-empty string.' };
    return res.status(400).json(body);
  }
  if (question.length > 1000) {
    const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: 'question must not exceed 1000 characters.' };
    return res.status(400).json(body);
  }

  try {
    // 2, 3 & 4. Fetch analytics, inventory intelligence and restock
    // recommendations — storeId always from the session, never from the body.
    // getSalesAnalytics validates preset/start/end and throws AnalyticsValidationError on bad input.
    const storeId = req.user!.storeId!;
    const [analytics, inventory, restock] = await Promise.all([
      getSalesAnalytics(storeId, { preset, start, end }),
      getInventoryAnalytics(storeId, { question: question.trim() }),
      getRestockRecommendations(storeId),
    ]);

    // 5. Call AI assistant with inventory and restock context.
    const result = await queryAssistant(storeId, question.trim(), analytics, inventory, restock);

    if (!result.available) {
      // Graceful fallback — still 200 with analytics, inventory and restock data
      const fallbackReply = FALLBACK_REPLIES[result.code] ?? FALLBACK_REPLIES['AI_UNAVAILABLE']!;
      const data: AssistantResponse = {
        reply: fallbackReply,
        model: 'fallback',
        analytics,
        inventory,
        restock,
        aiGenerated: false,
      };
      const body: ApiSuccess<AssistantResponse> = { ok: true, data };
      return res.status(200).json(body);
    }

    const data: AssistantResponse = {
      reply: result.reply,
      model: result.model,
      analytics,
      inventory,
      restock,
      aiGenerated: true,
    };
    const body: ApiSuccess<AssistantResponse> = { ok: true, data };
    return res.status(200).json(body);
  } catch (err) {
    if (err instanceof AnalyticsValidationError) {
      const body: ApiError = { ok: false, code: 'VALIDATION_ERROR', message: err.message };
      return res.status(400).json(body);
    }
    console.error('[assistant] query error:', err instanceof Error ? err.message : String(err));
    const body: ApiError = { ok: false, code: 'INTERNAL_ERROR', message: 'Failed to process assistant query.' };
    return res.status(500).json(body);
  }
});
