/**
 * CheckoutPage — merchant dashboard point-of-sale interface.
 *
 * Merchant flow:
 *   1. Opens /checkout from dashboard (authenticated)
 *   2. Browses their own products and adds to cart
 *   3. Adjusts quantities, reviews total
 *   4. Clicks "Proceed to Payment"
 *   5. Backend creates pending transaction
 *   6. QR code is displayed (encodes /confirm/:token)
 *   7. Customer scans QR on their phone
 *   8. Customer confirms payment on phone
 *   9. Merchant's screen automatically updates to show success
 *
 * This is NOT the customer-facing QR checkout (/qr/:qrId).
 * That permanent merchant QR remains available as before.
 */

import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';
import { useCart } from '../lib/cart.js';
import { formatCurrency } from '../lib/currency.js';
import { LoadingSpinner } from '../components/ui/EmptyState.js';
import type { Product, PaymentStatusResponse } from '@quedger/shared';

const POLL_INTERVAL_MS = 3_000;
const SLOW_POLL_MS = 15_000;
const STOP_POLL_TIMEOUT_MS = 10 * 60 * 1000;

type Screen = 'build-cart' | 'payment' | 'success';

function isTerminal(status: string): boolean {
  return ['paid', 'failed', 'expired', 'cancelled'].includes(status);
}

export function CheckoutPage() {
  const { user } = useAuth();
  const { addItem, removeItem, increment, decrement, state: cartState, clearCart, itemCount, displayTotalCents } = useCart();

  const [screen, setScreen] = useState<Screen>('build-cart');

  // Product browsing
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());

  // Payment state
  const [paymentToken, setPaymentToken] = useState<string | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatusResponse | null>(null);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startTimeRef = useRef(Date.now());

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Load merchant's own products (authenticated)
  const loadProducts = useCallback(async () => {
    setProductsLoading(true);
    setProductsError(null);
    const res = await api.products.list({
      page,
      pageSize: 20,
      search: debouncedSearch || undefined,
      status: 'active', // only show active products for checkout
    });
    if (res.ok) {
      setProducts(res.data.items);
      setTotalPages(res.data.meta.totalPages);
      setTotalProducts(res.data.meta.total);
    } else {
      setProductsError(res.message);
    }
    setProductsLoading(false);
  }, [page, debouncedSearch]);

  useEffect(() => { void loadProducts(); }, [loadProducts]);

  // Add product to cart (convert Product -> StorefrontProduct for cart)
  const handleAdd = useCallback((product: Product) => {
    if (!user?.storeSlug) return;
    const storefrontProduct = {
      id: product.id,
      name: product.name,
      description: product.description,
      priceCents: product.priceCents,
      currency: product.currency,
      imageUrl: product.imageUrl,
      stockQuantity: product.stockQuantity,
      updatedAt: product.updatedAt,
      available: product.status === 'active' && product.stockQuantity > 0,
    };
    addItem(storefrontProduct, user.storeSlug);
    setAddedIds((prev) => {
      const next = new Set(prev);
      next.add(product.id);
      setTimeout(() => setAddedIds((p) => { const n = new Set(p); n.delete(product.id); return n; }), 1500);
      return next;
    });
  }, [addItem, user?.storeSlug]);

  // Create order and proceed to payment
  const handleProceedToPayment = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || cartState.items.length === 0 || !user?.storeSlug) return;

    setSubmitting(true);
    setSubmitError(null);

    const orderPayload = {
      storeSlug: user.storeSlug,
      items: cartState.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
    };
    const fingerprint = JSON.stringify(orderPayload);
    if (idempotencyKeyRef.current?.fingerprint !== fingerprint) {
      idempotencyKeyRef.current = { fingerprint, key: uuidv4() };
    }

    const res = await api.checkout.createOrder({
      idempotencyKey: idempotencyKeyRef.current.key,
      ...orderPayload,
    });

    if (res.ok) {
      setPaymentToken(res.data.paymentToken);
      setScreen('payment');
      startTimeRef.current = Date.now();
    } else {
      setSubmitError(res.message);
    }
    setSubmitting(false);
  }, [submitting, cartState.items, user?.storeSlug]);

  // Poll payment status
  const fetchPaymentStatus = useCallback(async () => {
    if (!paymentToken) return;
    const res = await api.checkout.getPaymentStatus(paymentToken);
    if (res.ok) {
      setPaymentStatus(res.data);
      setPaymentError(null);
      if (res.data.status === 'paid') {
        setScreen('success');
      }
    } else {
      setPaymentError(res.message);
    }
    setPaymentLoading(false);
  }, [paymentToken]);

  // Initial fetch when entering payment screen
  useEffect(() => {
    if (screen === 'payment' && paymentToken) {
      setPaymentLoading(true);
      void fetchPaymentStatus();
    }
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, [screen, paymentToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while awaiting payment
  useEffect(() => {
    if (screen !== 'payment' || !paymentStatus || isTerminal(paymentStatus.status)) return;
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    const elapsed = Date.now() - startTimeRef.current;
    if (elapsed > STOP_POLL_TIMEOUT_MS) return;
    const interval = elapsed > 2 * 60 * 1000 ? SLOW_POLL_MS : POLL_INTERVAL_MS;
    pollTimerRef.current = setTimeout(() => { void fetchPaymentStatus(); }, interval);
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, [screen, paymentStatus, fetchPaymentStatus]);

  // Start over
  const handleStartOver = useCallback(() => {
    clearCart();
    setPaymentToken(null);
    setPaymentStatus(null);
    setSubmitError(null);
    setPaymentError(null);
    setScreen('build-cart');
  }, [clearCart]);

  const currency = cartState.items[0]?.currency ?? user?.storeSlug ? 'NGN' : 'NGN';

  // ── Build cart screen ─────────────────────────────────────────────────────

  if (screen === 'build-cart') {
    return (
      <div className="space-y-6">

        {/* Page header */}
        <div className="page-header">
          <div>
            <h1 className="page-title">Checkout</h1>
            <p className="page-subtitle">
              Add products to the cart and proceed to payment.
            </p>
          </div>
        </div>

        <div className="lg:grid lg:grid-cols-[1fr_320px] lg:gap-6 lg:items-start">

          {/* Product catalogue */}
          <div className="space-y-5">
            {/* Search bar */}
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 dark:text-slate-500" />
              <input
                type="search"
                placeholder="Search products…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="input pl-9 w-full"
                aria-label="Search products"
              />
            </div>

            {productsError && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300"
              >
                {productsError}
                <button onClick={loadProducts} className="ml-3 underline">Retry</button>
              </div>
            )}

            {productsLoading && <LoadingSpinner label="Loading products…" />}

            {!productsLoading && !productsError && products.length === 0 && (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <BoxIcon className="h-12 w-12 text-slate-200 dark:text-slate-700 mb-3" />
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  {debouncedSearch ? `No products match "${debouncedSearch}"` : 'No active products available'}
                </p>
                {debouncedSearch && (
                  <button
                    onClick={() => setSearch('')}
                    className="mt-2 text-xs text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    Clear search
                  </button>
                )}
              </div>
            )}

            {!productsLoading && products.length > 0 && (
              <>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {debouncedSearch
                    ? `${totalProducts} result${totalProducts !== 1 ? 's' : ''} for "${debouncedSearch}"`
                    : `${totalProducts} active product${totalProducts !== 1 ? 's' : ''}`}
                </p>

                <div className="grid gap-3 sm:grid-cols-2">
                  {products.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      justAdded={addedIds.has(product.id)}
                      quantityInCart={cartState.items.find((i) => i.productId === product.id)?.quantity ?? 0}
                      onAdd={() => handleAdd(product)}
                      onDecrement={() => decrement(product.id)}
                    />
                  ))}
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-center gap-2 pt-2">
                    <button
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page === 1}
                      className="rounded-lg border border-border dark:border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span className="text-sm text-slate-500 dark:text-slate-400">
                      {page} / {totalPages}
                    </span>
                    <button
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={page === totalPages}
                      className="rounded-lg border border-border dark:border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Desktop cart sidebar */}
          <aside className="hidden lg:block">
            <CartPanel
              items={cartState.items}
              currency={currency}
              displayTotalCents={displayTotalCents}
              onRemove={removeItem}
              onIncrement={increment}
              onDecrement={decrement}
              onProceedToPayment={handleProceedToPayment}
              submitting={submitting}
              submitError={submitError}
            />
          </aside>

          {/* Mobile sticky cart bar */}
          <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white dark:bg-slate-800 border-t border-border dark:border-slate-700 px-4 py-3 z-20 shadow-lg">
            {itemCount > 0 ? (
              <form onSubmit={handleProceedToPayment}>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary w-full flex items-center justify-between py-3"
                >
                  <span className="flex items-center gap-2">
                    <CartIcon className="h-5 w-5" />
                    <span>Proceed to Payment ({itemCount} item{itemCount !== 1 ? 's' : ''})</span>
                  </span>
                  <span className="font-bold">{formatCurrency(displayTotalCents, currency)}</span>
                </button>
                {submitError && (
                  <p className="mt-2 text-xs text-red-600 dark:text-red-400 text-center" role="alert">
                    {submitError}
                  </p>
                )}
              </form>
            ) : (
              <div className="flex items-center justify-center gap-2 py-2 text-sm text-slate-400 dark:text-slate-500">
                <CartIcon className="h-4 w-4" />
                <span>Add items to your cart to proceed</span>
              </div>
            )}
          </div>
          <div className="lg:hidden h-20" aria-hidden="true" />
        </div>
      </div>
    );
  }

  // ── Payment screen ────────────────────────────────────────────────────────

  if (screen === 'payment' && paymentToken) {
    const confirmUrl = `${window.location.origin}/confirm/${paymentToken}`;
    const isAwaiting = paymentStatus?.status === 'awaiting_payment' || paymentStatus?.status === 'pending';

    return (
      <div className="space-y-6 max-w-2xl mx-auto">
        <div className="page-header">
          <div>
            <h1 className="page-title">Awaiting Payment</h1>
            <p className="page-subtitle">
              Customer scans QR to confirm payment on their device.
            </p>
          </div>
        </div>

        {paymentLoading && <LoadingSpinner label="Loading payment…" />}

        {paymentError && !paymentStatus && (
          <div className="alert-error" role="alert">{paymentError}</div>
        )}

        {paymentStatus && (
          <>
            {/* Amount card */}
            <div className="card p-6 text-center space-y-3">
              <p className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {paymentStatus.storeName}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Total due</p>
              <p className="text-4xl font-bold text-slate-900 dark:text-slate-100">
                {formatCurrency(paymentStatus.amountCents, paymentStatus.currency)}
              </p>
              <div className="flex flex-wrap gap-2 justify-center">
                <span className="font-mono text-xs bg-slate-100 dark:bg-slate-700 rounded px-2 py-1 text-slate-600 dark:text-slate-300">
                  Ref: {paymentStatus.orderReference}
                </span>
              </div>
            </div>

            {/* Order items */}
            {paymentStatus.orderType === 'cart' && paymentStatus.orderItems.length > 0 && (
              <div className="card overflow-hidden">
                <div className="px-5 py-3 border-b border-border dark:border-slate-700">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Items</h2>
                </div>
                <ul className="divide-y divide-border dark:divide-slate-700">
                  {paymentStatus.orderItems.map((item, idx) => (
                    <li key={idx} className="flex items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                          {item.productName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {formatCurrency(item.unitPriceCents, item.currency)} × {item.quantity}
                        </p>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                        {formatCurrency(item.totalCents, item.currency)}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* QR code — customer confirms on another device */}
            {isAwaiting && (
              <div className="card p-6 flex flex-col items-center gap-4">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300 text-center">
                  Scan to confirm payment on another device
                </p>
                <div
                  className="rounded-xl border-2 border-border dark:border-slate-600 p-4 bg-white"
                  role="img"
                  aria-label="Payment confirmation QR code"
                >
                  <QRCodeSVG value={confirmUrl} size={224} level="M" includeMargin={false} />
                </div>
                <p className="text-xs text-slate-400 dark:text-slate-500 text-center max-w-sm">
                  Customer scans this QR with their phone. The dedicated confirmation screen will open automatically.
                </p>
                {paymentStatus.isTestMode && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-900/40 border border-amber-300 dark:border-amber-700 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 uppercase tracking-wide">
                    ⚠ TEST MODE
                  </span>
                )}
                <div
                  className="flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500"
                  aria-live="polite"
                >
                  <span className="flex h-2 w-2 animate-pulse rounded-full bg-brand-400" />
                  Checking payment status…
                </div>
              </div>
            )}

            {/* Terminal states */}
            {paymentStatus.status === 'expired' && (
              <div className="card p-6 text-center space-y-3 border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20">
                <XCircleIcon className="mx-auto h-10 w-10 text-red-400" />
                <h2 className="text-lg font-bold text-red-800 dark:text-red-300">Payment Expired</h2>
                <p className="text-sm text-red-700 dark:text-red-400">
                  This payment request has expired. Start a new transaction.
                </p>
                <button onClick={handleStartOver} className="btn-secondary mt-4">
                  Start over
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // ── Success screen ────────────────────────────────────────────────────────

  if (screen === 'success' && paymentStatus) {
    return (
      <div className="space-y-6 max-w-2xl mx-auto">
        <div className="card p-8 text-center space-y-4">
          <CheckCircleIcon className="mx-auto h-16 w-16 text-green-500 dark:text-green-400" />
          <h1 className="text-2xl font-bold text-green-800 dark:text-green-300">Payment Confirmed</h1>
          <p className="text-sm text-green-700 dark:text-green-400">
            Transaction <span className="font-mono font-semibold">{paymentStatus.orderReference}</span> successful.
          </p>
          <div className="pt-4 space-y-2 text-left max-w-sm mx-auto">
            <Row label="Amount" value={formatCurrency(paymentStatus.amountCents, paymentStatus.currency)} />
            <Row label="Paid at" value={paymentStatus.paidAt ? new Date(paymentStatus.paidAt).toLocaleString() : '—'} />
          </div>
          <button onClick={handleStartOver} className="btn-primary mt-6">
            Start new transaction
          </button>
        </div>
      </div>
    );
  }

  return null;
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface ProductCardProps {
  product: Product;
  justAdded: boolean;
  quantityInCart: number;
  onAdd: () => void;
  onDecrement: () => void;
}

function ProductCard({ product, justAdded, quantityInCart, onAdd, onDecrement }: ProductCardProps) {
  const isOutOfStock = product.stockQuantity === 0;
  const inCart = quantityInCart > 0;

  return (
    <article className="flex flex-col rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
      <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-700 flex items-center justify-center overflow-hidden">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt={product.name} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <BoxIcon className="h-10 w-10 text-slate-300 dark:text-slate-600" />
        )}
      </div>
      <div className="flex flex-1 flex-col p-3.5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight line-clamp-2">
          {product.name}
        </h3>
        {product.description && (
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
            {product.description}
          </p>
        )}
        <div className="mt-2 flex items-center gap-2">
          <span className="text-base font-bold text-slate-900 dark:text-slate-100">
            {formatCurrency(product.priceCents, product.currency)}
          </span>
          {isOutOfStock ? (
            <span className="text-xs text-slate-400 dark:text-slate-500 ml-auto">Out of stock</span>
          ) : product.stockQuantity <= 5 ? (
            <span className="text-xs text-amber-600 dark:text-amber-400 ml-auto font-medium">
              {product.stockQuantity} left
            </span>
          ) : null}
        </div>
        <div className="mt-3">
          {isOutOfStock ? (
            <div className="w-full rounded-lg bg-slate-100 dark:bg-slate-700 py-2 text-center text-xs font-medium text-slate-400 dark:text-slate-500">
              Out of stock
            </div>
          ) : inCart ? (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onDecrement}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-sm font-bold"
                aria-label={`Remove one ${product.name}`}
              >−</button>
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 w-8 text-center">
                {quantityInCart}
              </span>
              <button
                type="button"
                onClick={onAdd}
                disabled={quantityInCart >= product.stockQuantity}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-sm font-bold disabled:opacity-30"
                aria-label={`Add one more ${product.name}`}
              >+</button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onAdd}
              className={[
                'w-full rounded-lg px-4 py-2 text-sm font-semibold transition-colors',
                justAdded ? 'bg-green-600 text-white' : 'bg-brand-600 text-white hover:bg-brand-700',
              ].join(' ')}
              aria-label={`Add ${product.name} to cart`}
            >
              {justAdded ? '✓ Added' : 'Add to cart'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

interface CartPanelProps {
  items: Array<{ productId: string; name: string; priceCents: number; currency: string; quantity: number; imageUrl: string | null; maxStock: number }>;
  currency: string;
  displayTotalCents: number;
  onRemove: (id: string) => void;
  onIncrement: (id: string) => void;
  onDecrement: (id: string) => void;
  onProceedToPayment: (e: FormEvent) => void;
  submitting: boolean;
  submitError: string | null;
}

function CartPanel({ items, currency, displayTotalCents, onRemove, onIncrement, onDecrement, onProceedToPayment, submitting, submitError }: CartPanelProps) {
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);

  return (
    <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden sticky top-20">
      <div className="px-4 py-3 border-b border-border dark:border-slate-700">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Cart {itemCount > 0 ? `(${itemCount})` : ''}
        </h2>
      </div>

      {items.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <CartIcon className="mx-auto h-8 w-8 text-slate-200 dark:text-slate-700 mb-2" />
          <p className="text-xs text-slate-500 dark:text-slate-400">Add products to your cart.</p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border dark:divide-slate-700 max-h-80 overflow-y-auto">
            {items.map((item) => (
              <li key={item.productId} className="flex items-center gap-2 px-4 py-3">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{item.name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {formatCurrency(item.priceCents, item.currency)}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onDecrement(item.productId)}
                    className="flex h-6 w-6 items-center justify-center rounded border border-border dark:border-slate-600 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                    aria-label={`Decrease ${item.name}`}
                  >−</button>
                  <span className="w-5 text-center text-xs font-medium text-slate-900 dark:text-slate-100">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => onIncrement(item.productId)}
                    disabled={item.quantity >= item.maxStock}
                    className="flex h-6 w-6 items-center justify-center rounded border border-border dark:border-slate-600 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
                    aria-label={`Increase ${item.name}`}
                  >+</button>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(item.productId)}
                  className="text-slate-300 hover:text-red-500 dark:text-slate-600 dark:hover:text-red-400 transition-colors ml-1"
                  aria-label={`Remove ${item.name}`}
                >
                  <RemoveIcon className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={onProceedToPayment} className="px-4 py-3 border-t border-border dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Subtotal</span>
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {formatCurrency(displayTotalCents, currency)}
              </span>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full btn-primary text-sm py-2.5"
            >
              {submitting ? 'Creating order…' : 'Proceed to Payment'}
            </button>
            {submitError && (
              <p className="text-xs text-red-600 dark:text-red-400 text-center" role="alert">
                {submitError}
              </p>
            )}
          </form>
        </>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-700/50 last:border-0">
      <span className="text-xs text-slate-500 dark:text-slate-400">{label}</span>
      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{value}</span>
    </div>
  );
}

// Icons
function SearchIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}><path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z" clipRule="evenodd" /></svg>;
}
function BoxIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}><path strokeLinecap="round" strokeLinejoin="round" d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" /></svg>;
}
function CartIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.835l.383 1.437M7.5 14.25a3 3 0 0 0-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 0 0-16.536-1.84M7.5 14.25 5.106 5.272M6 20.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Zm12.75 0a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z" /></svg>;
}
function RemoveIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}><path fillRule="evenodd" d="M8.75 1A2.75 2.75 0 0 0 6 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 1 0 .23 1.482l.149-.022.841 10.518A2.75 2.75 0 0 0 7.596 19h4.807a2.75 2.75 0 0 0 2.742-2.53l.841-10.52.149.023a.75.75 0 0 0 .23-1.482A41.03 41.03 0 0 0 14 4.193V3.75A2.75 2.75 0 0 0 11.25 1h-2.5ZM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4ZM8.58 7.72a.75.75 0 0 0-1.5.06l.3 7.5a.75.75 0 1 0 1.5-.06l-.3-7.5Zm4.34.06a.75.75 0 1 0-1.5-.06l-.3 7.5a.75.75 0 1 0 1.5.06l.3-7.5Z" clipRule="evenodd" /></svg>;
}
function CheckCircleIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>;
}
function XCircleIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}><path strokeLinecap="round" strokeLinejoin="round" d="m9.75 9.75 4.5 4.5m0-4.5-4.5 4.5M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>;
}
