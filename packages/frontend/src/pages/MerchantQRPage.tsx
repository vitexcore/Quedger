/**
 * MerchantQRPage — direct QR shopping and in-page checkout experience.
 *
 * Customer flow:
 *   1. Scan permanent merchant QR → land on /qr/:qrId
 *   2. Products load immediately — no intermediate landing page
 *   3. Customer adds items to cart, adjusts quantities
 *   4. Customer taps "Proceed to Payment"
 *   5. Backend creates order (server-side price/stock validation)
 *   6. Payment screen appears inline (test confirm or Paystack)
 *   7. Payment confirmed → success state shown inline
 *
 * Security:
 *  - No login required for customers
 *  - Prices and totals are ALWAYS validated on the backend
 *  - isTestMode is determined by the server response, never by the client
 *  - Payment token is 96-char hex generated server-side
 *  - Cart is session-scoped and display-only
 */

import {
  useState,
  useEffect,
  useCallback,
  useRef,
  type FormEvent,
} from 'react';
import { useParams } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../lib/api.js';
import { useCart } from '../lib/cart.js';
import { formatCurrency } from '../lib/currency.js';
import { ThemeToggle } from '../components/ui/ThemeToggle.tsx';
import { LoadingSpinner } from '../components/ui/EmptyState.js';
import type {
  MerchantQRInfo,
  StorefrontProduct,
  PaymentStatusResponse,
} from '@quedger/shared';

// ---------------------------------------------------------------------------
// Poll settings (same as PaymentPage)
// ---------------------------------------------------------------------------
const POLL_INTERVAL_MS = 3_000;
const SLOW_POLL_MS = 15_000;
const STOP_POLL_TIMEOUT_MS = 10 * 60 * 1000;

type Screen = 'shop' | 'checkout' | 'payment' | 'success';

function isTerminal(status: string): boolean {
  return ['paid', 'failed', 'expired', 'cancelled'].includes(status);
}

// ---------------------------------------------------------------------------
// Root page component
// ---------------------------------------------------------------------------
export function MerchantQRPage() {
  const { qrId } = useParams<{ qrId: string }>();

  // Merchant info loaded from /api/qr/:qrId
  const [merchant, setMerchant] = useState<MerchantQRInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Active payment environment (server-authoritative)
  const [isTestMode, setIsTestMode] = useState<boolean | null>(null);

  // Top-level screen flow
  const [screen, setScreen] = useState<Screen>('shop');

  // Order / payment state (populated after order creation)
  const [paymentToken, setPaymentToken] = useState<string | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatusResponse | null>(null);

  // Load merchant info and environment on mount
  useEffect(() => {
    if (!qrId) { setLoadError('Invalid QR code.'); setLoading(false); return; }
    Promise.all([
      api.qr.getMerchant(qrId),
      api.checkout.getEnvironment(),
    ]).then(([merchantRes, envRes]) => {
      if (merchantRes.ok) setMerchant(merchantRes.data);
      else setLoadError(merchantRes.message);
      if (envRes.ok) setIsTestMode(envRes.data.isTest);
      setLoading(false);
    });
  }, [qrId]);

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleOrderCreated = useCallback((token: string) => {
    setPaymentToken(token);
    setScreen('payment');
  }, []);

  const handlePaymentConfirmed = useCallback((status: PaymentStatusResponse) => {
    setPaymentStatus(status);
    setScreen('success');
  }, []);

  const handleStartOver = useCallback(() => {
    setPaymentToken(null);
    setPaymentStatus(null);
    setScreen('shop');
  }, []);

  // ── Loading / error states ────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center">
        <LoadingSpinner label="Loading store…" />
      </div>
    );
  }

  if (loadError || !merchant || !qrId) {
    return (
      <main
        id="main-content"
        className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4"
      >
        <div className="card max-w-sm w-full text-center space-y-3">
          <QRErrorIcon className="mx-auto h-12 w-12 text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">QR code not found</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {loadError ?? 'This QR code is no longer valid or could not be loaded.'}
          </p>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      {/* ── Sticky header ── */}
      <header className="sticky top-0 z-30 bg-white dark:bg-slate-800 border-b border-border dark:border-slate-700 shadow-sm">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 flex items-center justify-between h-14">
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
              {merchant.name}
            </h1>
            {merchant.description && (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:block">
                {merchant.description}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-4xl px-4 sm:px-6 py-6">
        {/* TEST/LIVE MODE banner — server-driven */}
        <TestModeBanner isTest={isTestMode} />

        {screen === 'shop' && (
          <ShopScreen
            merchant={merchant}
            qrId={qrId}
            onOrderCreated={handleOrderCreated}
          />
        )}

        {screen === 'payment' && paymentToken && (
          <PaymentScreen
            paymentToken={paymentToken}
            onConfirmed={handlePaymentConfirmed}
            onStartOver={handleStartOver}
          />
        )}

        {screen === 'success' && paymentStatus && (
          <SuccessScreen
            paymentStatus={paymentStatus}
            merchantName={merchant.name}
            onStartOver={handleStartOver}
          />
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TEST MODE banner — server-driven
// ---------------------------------------------------------------------------
function TestModeBanner({ isTest }: { isTest: boolean | null }) {
  if (isTest === null) return null; // Loading — don't flash incorrect banner
  if (isTest) {
    return (
      <div className="mb-5 rounded-lg border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/20 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
        <strong>TEST MODE — Paystack sandbox.</strong> No real funds will be transferred.
      </div>
    );
  }
  return (
    <div className="mb-5 rounded-lg border border-green-200 dark:border-green-800/50 bg-green-50 dark:bg-green-900/20 px-4 py-2.5 text-xs text-green-800 dark:text-green-300">
      <strong>LIVE MODE — Real Paystack payments.</strong> Funds will be transferred to the merchant on confirmed payment.
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shop screen — products, cart, checkout form, all in one page
// ---------------------------------------------------------------------------
interface ShopScreenProps {
  merchant: MerchantQRInfo;
  qrId: string;
  onOrderCreated: (paymentToken: string) => void;
}

type ShopPhase = 'browse' | 'cart';

function ShopScreen({ merchant, qrId, onOrderCreated }: ShopScreenProps) {
  const { addItem, removeItem, increment, decrement, state: cartState, clearCart, itemCount, displayTotalCents } = useCart();

  const [phase, setPhase] = useState<ShopPhase>('browse');
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());

  // Checkout form state
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const idempotencyKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadProducts = useCallback(async () => {
    setProductsLoading(true);
    setProductsError(null);
    const res = await api.storefront.getProducts(merchant.slug, {
      page,
      pageSize: 20,
      search: debouncedSearch || undefined,
    });
    if (res.ok) {
      setProducts(res.data.products);
      setTotalPages(res.data.meta.totalPages);
      setTotalProducts(res.data.meta.total);
    } else {
      setProductsError(res.message);
    }
    setProductsLoading(false);
  }, [merchant.slug, page, debouncedSearch]);

  useEffect(() => { void loadProducts(); }, [loadProducts]);

  const handleAdd = useCallback((product: StorefrontProduct) => {
    addItem(product, merchant.slug);
    setAddedIds((prev) => {
      const next = new Set(prev);
      next.add(product.id);
      setTimeout(() => setAddedIds((p) => { const n = new Set(p); n.delete(product.id); return n; }), 1500);
      return next;
    });
  }, [addItem, merchant.slug]);

  const currency = cartState.items[0]?.currency ?? merchant.defaultCurrency;

  // Validate checkout form
  const validate = useCallback((): boolean => {
    const errors: Record<string, string> = {};
    if (customerName.trim().length > 200) {
      errors['customerName'] = 'Name must be at most 200 characters.';
    }
    if (customerEmail.trim() && !/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(customerEmail.trim())) {
      errors['customerEmail'] = 'Please enter a valid email address.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }, [customerName, customerEmail]);

  const handleProceedToPayment = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || cartState.items.length === 0) return;
    if (!validate()) return;

    setSubmitting(true);
    setCheckoutError(null);

    const orderPayload = {
      storeSlug: merchant.slug,
      items: cartState.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      customerName: customerName.trim() || undefined,
      customerEmail: customerEmail.trim() || undefined,
    };
    const fingerprint = JSON.stringify(orderPayload);
    if (idempotencyKeyRef.current?.fingerprint !== fingerprint) {
      idempotencyKeyRef.current = { fingerprint, key: uuidv4() };
    }

    const res = await api.qr.createCartOrder(qrId, {
      idempotencyKey: idempotencyKeyRef.current.key,
      ...orderPayload,
    });

    if (res.ok) {
      clearCart();
      onOrderCreated(res.data.paymentToken);
    } else {
      setCheckoutError(res.message);
      setSubmitting(false);
    }
  }, [submitting, cartState.items, validate, customerName, customerEmail, merchant.slug, qrId, clearCart, onOrderCreated]);

  // ── Browse phase ──
  if (phase === 'browse') {
    return (
      <div className="lg:grid lg:grid-cols-[1fr_320px] lg:gap-6 lg:items-start">
        {/* Product catalogue */}
        <div className="space-y-5">
          {/* Search bar */}
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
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
                {debouncedSearch ? `No products match "${debouncedSearch}"` : 'No products available'}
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
                  : `${totalProducts} product${totalProducts !== 1 ? 's' : ''} available`}
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                {products.map((product) => (
                  <QRProductCard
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
            onCheckout={() => setPhase('cart')}
          />
        </aside>

        {/* Mobile sticky cart bar — always visible so users know where the cart is */}
        <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white dark:bg-slate-800 border-t border-border dark:border-slate-700 px-4 py-3 z-20 shadow-lg">
          {itemCount > 0 ? (
            <button
              type="button"
              onClick={() => setPhase('cart')}
              className="btn-primary w-full flex items-center justify-between py-3"
            >
              <span className="flex items-center gap-2">
                <CartIcon className="h-5 w-5" />
                <span>View Cart ({itemCount} item{itemCount !== 1 ? 's' : ''})</span>
              </span>
              <span className="font-bold">{formatCurrency(displayTotalCents, currency)}</span>
            </button>
          ) : (
            <div className="flex items-center justify-center gap-2 py-2 text-sm text-slate-400 dark:text-slate-500">
              <CartIcon className="h-4 w-4" />
              <span>Add items to your cart to proceed to payment</span>
            </div>
          )}
        </div>
        {/* Bottom padding so the sticky bar doesn't cover the last product card on mobile */}
        <div className="lg:hidden h-20" aria-hidden="true" />
      </div>
    );
  }

  // ── Cart + checkout form phase ──
  return (
    <div className="max-w-2xl mx-auto space-y-5">
      {/* Back button */}
      <button
        type="button"
        onClick={() => { setPhase('browse'); setCheckoutError(null); setFieldErrors({}); }}
        className="flex items-center gap-1.5 text-sm text-brand-600 dark:text-brand-400 hover:underline"
      >
        <BackIcon className="h-4 w-4" />
        Continue shopping
      </button>

      {/* Cart summary */}
      <section
        aria-label="Cart"
        className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-border dark:border-slate-700 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Your cart ({itemCount} item{itemCount !== 1 ? 's' : ''})
          </h2>
        </div>

        {cartState.items.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-sm text-slate-500 dark:text-slate-400">Your cart is empty.</p>
            <button
              type="button"
              onClick={() => setPhase('browse')}
              className="mt-3 text-sm text-brand-600 dark:text-brand-400 hover:underline"
            >
              Browse products
            </button>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-border dark:divide-slate-700">
              {cartState.items.map((item) => (
                <li key={item.productId} className="flex items-center gap-3 px-5 py-4">
                  <div className="flex-shrink-0 h-12 w-12 rounded-lg bg-slate-100 dark:bg-slate-700 flex items-center justify-center overflow-hidden">
                    {item.imageUrl ? (
                      <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
                    ) : (
                      <BoxIcon className="h-6 w-6 text-slate-300 dark:text-slate-500" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{item.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {formatCurrency(item.priceCents, item.currency)} each
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => decrement(item.productId)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-border dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-sm font-bold"
                      aria-label={`Decrease quantity of ${item.name}`}
                    >−</button>
                    <span className="w-6 text-center text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => increment(item.productId)}
                      disabled={item.quantity >= item.maxStock}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-border dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 text-sm font-bold disabled:opacity-30"
                      aria-label={`Increase quantity of ${item.name}`}
                    >+</button>
                  </div>
                  <div className="text-right min-w-[5rem]">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {formatCurrency(item.priceCents * item.quantity, item.currency)}
                    </p>
                    <button
                      type="button"
                      onClick={() => removeItem(item.productId)}
                      className="text-xs text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
                      aria-label={`Remove ${item.name}`}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="px-5 py-4 bg-slate-50 dark:bg-slate-900/50 flex justify-between items-center border-t border-border dark:border-slate-700">
              <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Estimated total</span>
              <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {formatCurrency(displayTotalCents, currency)}
              </span>
            </div>
            <p className="px-5 pb-3 text-xs text-slate-400 dark:text-slate-500">
              Final total is confirmed by the server and may differ if prices changed.
            </p>
          </>
        )}
      </section>

      {/* Customer info + submit */}
      {cartState.items.length > 0 && (
        <section
          aria-label="Your information"
          className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-border dark:border-slate-700">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Your information <span className="text-slate-400 font-normal">(optional)</span>
            </h2>
          </div>
          <form onSubmit={handleProceedToPayment} noValidate className="px-5 py-5 space-y-4">
            <div>
              <label htmlFor="qr-name" className="label">Name</label>
              <input
                id="qr-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                maxLength={200}
                placeholder="Your name (optional)"
                className="input"
                disabled={submitting}
                aria-describedby={fieldErrors['customerName'] ? 'qr-name-error' : undefined}
              />
              {fieldErrors['customerName'] && (
                <p id="qr-name-error" className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
                  {fieldErrors['customerName']}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="qr-email" className="label">Email for receipt</label>
              <input
                id="qr-email"
                type="email"
                value={customerEmail}
                onChange={(e) => { setCustomerEmail(e.target.value); setFieldErrors((f) => ({ ...f, customerEmail: '' })); }}
                maxLength={254}
                placeholder="you@email.com (optional, required for Paystack)"
                className="input"
                disabled={submitting}
                aria-describedby={fieldErrors['customerEmail'] ? 'qr-email-error' : undefined}
              />
              {fieldErrors['customerEmail'] && (
                <p id="qr-email-error" className="mt-1 text-xs text-red-600 dark:text-red-400" role="alert">
                  {fieldErrors['customerEmail']}
                </p>
              )}
            </div>

            {checkoutError && (
              <div
                className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300"
                role="alert"
              >
                {checkoutError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || cartState.items.length === 0}
              className="w-full rounded-lg bg-brand-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed"
              aria-busy={submitting}
            >
              {submitting
                ? 'Creating order…'
                : `Proceed to Payment · ${formatCurrency(displayTotalCents, currency)}`}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Desktop cart sidebar panel (always visible alongside product grid)
// ---------------------------------------------------------------------------
interface CartPanelProps {
  items: Array<{ productId: string; name: string; priceCents: number; currency: string; quantity: number; imageUrl: string | null; maxStock: number }>;
  currency: string;
  displayTotalCents: number;
  onRemove: (id: string) => void;
  onIncrement: (id: string) => void;
  onDecrement: (id: string) => void;
  onCheckout: () => void;
}

function CartPanel({ items, currency, displayTotalCents, onRemove, onIncrement, onDecrement, onCheckout }: CartPanelProps) {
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
          <div className="px-4 py-3 border-t border-border dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Subtotal</span>
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {formatCurrency(displayTotalCents, currency)}
              </span>
            </div>
            <button
              type="button"
              onClick={onCheckout}
              className="w-full btn-primary text-sm py-2.5"
            >
              Proceed to Payment
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Product card for QR checkout
// ---------------------------------------------------------------------------
interface QRProductCardProps {
  product: StorefrontProduct;
  justAdded: boolean;
  quantityInCart: number;
  onAdd: () => void;
  onDecrement: () => void;
}

function QRProductCard({ product, justAdded, quantityInCart, onAdd, onDecrement }: QRProductCardProps) {
  const isOutOfStock = !product.available;
  const inCart = quantityInCart > 0;

  return (
    <article className="flex flex-col rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
      {/* Product image */}
      <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-700 flex items-center justify-center overflow-hidden">
        {product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt={product.name}
            className="h-full w-full object-cover"
            loading="lazy"
          />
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

        {/* Stock info */}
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

        {/* Add / quantity controls */}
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
                justAdded
                  ? 'bg-green-600 text-white'
                  : 'bg-brand-600 text-white hover:bg-brand-700',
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

// ---------------------------------------------------------------------------
// Payment screen (inline — no navigation to /payment/:token)
// ---------------------------------------------------------------------------
interface PaymentScreenProps {
  paymentToken: string;
  onConfirmed: (status: PaymentStatusResponse) => void;
  onStartOver: () => void;
}

function PaymentScreen({ paymentToken, onConfirmed, onStartOver }: PaymentScreenProps) {
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [testConfirming, setTestConfirming] = useState(false);
  const [testConfirmError, setTestConfirmError] = useState<string | null>(null);
  const [initializingPayment, setInitializingPayment] = useState(false);
  const [initializationError, setInitializationError] = useState<string | null>(null);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startTimeRef = useRef(Date.now());

  const paymentUrl = `${window.location.origin}/payment/${paymentToken}`;

  const fetchStatus = useCallback(async () => {
    const res = await api.checkout.getPaymentStatus(paymentToken);
    if (res.ok) {
      setPaymentStatus(res.data);
      setFetchError(null);
      if (res.data.status === 'paid') {
        onConfirmed(res.data);
      }
    } else {
      setFetchError(res.message);
    }
    setLoading(false);
  }, [paymentToken, onConfirmed]);

  // Initial fetch
  useEffect(() => {
    void fetchStatus();
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while awaiting
  useEffect(() => {
    if (!paymentStatus || isTerminal(paymentStatus.status)) return;
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    const elapsed = Date.now() - startTimeRef.current;
    if (elapsed > STOP_POLL_TIMEOUT_MS) return;
    const interval = elapsed > 2 * 60 * 1000 ? SLOW_POLL_MS : POLL_INTERVAL_MS;
    pollTimerRef.current = setTimeout(() => { void fetchStatus(); }, interval);
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, [paymentStatus, fetchStatus]);

  const handleTestConfirm = useCallback(async () => {
    if (!paymentStatus?.isTestMode || testConfirming) return;
    setTestConfirming(true);
    setTestConfirmError(null);
    const res = await api.checkout.testConfirmPayment(paymentToken);
    if (res.ok) {
      await fetchStatus();
    } else {
      setTestConfirmError(res.message);
    }
    setTestConfirming(false);
  }, [paymentToken, paymentStatus?.isTestMode, testConfirming, fetchStatus]);

  const initializePayment = useCallback(async () => {
    if (initializingPayment) return;
    setInitializingPayment(true);
    setInitializationError(null);
    const result = await api.checkout.initializePaystack(paymentToken);
    if (result.ok) {
      setPaymentStatus((current) =>
        current ? { ...current, paystackAuthorizationUrl: result.data.authorizationUrl } : current,
      );
    } else {
      setInitializationError(result.message);
    }
    setInitializingPayment(false);
  }, [paymentToken, initializingPayment]);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner label="Loading payment details…" />
      </div>
    );
  }

  if (fetchError && !paymentStatus) {
    return (
      <div className="max-w-md mx-auto space-y-4">
        <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-6 text-center">
          <ErrorIcon className="mx-auto h-10 w-10 text-red-400 mb-3" />
          <p className="text-sm font-semibold text-red-800 dark:text-red-300">Could not load payment</p>
          <p className="text-xs text-red-700 dark:text-red-400 mt-1">{fetchError}</p>
        </div>
        <button type="button" onClick={onStartOver} className="btn-secondary w-full text-sm">
          Start over
        </button>
      </div>
    );
  }

  if (!paymentStatus) return null;

  const status = paymentStatus.status;
  const isAwaiting = status === 'awaiting_payment' || status === 'pending';
  const currency = paymentStatus.currency;

  return (
    <div className="max-w-lg mx-auto space-y-5">
      {/* Status banner */}
      <PaymentStatusBanner status={status} />

      {/* Amount card */}
      <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm p-5 text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {paymentStatus.storeName}
        </p>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Total due</p>
        <p className="text-4xl font-bold text-slate-900 dark:text-slate-100 mt-1">
          {formatCurrency(paymentStatus.amountCents, currency)}
        </p>
        <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
          Merchant and amount confirmed by the store's server.
        </p>
        <div className="mt-2 flex flex-wrap gap-2 justify-center">
          <span className="font-mono text-xs bg-slate-100 dark:bg-slate-700 rounded px-2 py-1 text-slate-600 dark:text-slate-300">
            Ref: {paymentStatus.orderReference}
          </span>
        </div>
      </div>

      {/* Order items */}
      {paymentStatus.orderType === 'cart' && paymentStatus.orderItems.length > 0 && (
        <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-border dark:border-slate-700">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Items ordered</h2>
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
          <div className="flex items-center justify-between px-5 py-3 bg-slate-50 dark:bg-slate-900/50 border-t border-border dark:border-slate-700">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Total</span>
            <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {formatCurrency(paymentStatus.amountCents, currency)}
            </span>
          </div>
        </div>
      )}

      {/* Awaiting: QR + payment actions */}
      {isAwaiting && (
        <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm p-5 flex flex-col items-center gap-5">

          {/* QR code pointing to this payment (for second-device scanning) */}
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300 text-center">
              Scan to open this payment on another device
            </p>
            <div
              className="rounded-xl border-2 border-border dark:border-slate-600 p-3 bg-white"
              role="img"
              aria-label="Payment QR code — scan to open on another device"
            >
              <QRCodeSVG value={paymentUrl} size={176} level="M" includeMargin={false} />
            </div>
            <p className="text-xs text-slate-400 dark:text-slate-500 text-center max-w-xs">
              The other device will also show a Confirm Test Payment button when test mode is active.
            </p>
          </div>

          <div className="w-full border-t border-border dark:border-slate-700" />

          {/* Test payment confirmation */}
          {paymentStatus.isTestMode && (
            <div className="w-full space-y-2">
              <p className="text-xs text-center font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                Test Mode — Simulated Payment
              </p>
              <button
                type="button"
                onClick={() => void handleTestConfirm()}
                disabled={testConfirming}
                aria-busy={testConfirming}
                className="w-full rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-60 disabled:cursor-wait px-6 py-3 text-sm font-semibold text-white text-center transition-colors"
              >
                {testConfirming ? 'Confirming test payment…' : 'Confirm Test Payment'}
              </button>
              {testConfirmError && (
                <p className="text-xs text-red-600 dark:text-red-400 text-center" role="alert">
                  {testConfirmError}
                </p>
              )}
              <p className="text-xs text-center text-slate-400 dark:text-slate-500">
                Simulates a payment confirmation. No real money moves.
              </p>
            </div>
          )}

          {/* Paystack payment button */}
          <div className="w-full space-y-2">
            <p className="text-xs text-center text-slate-500 dark:text-slate-400">
              {paymentStatus.isTestMode ? 'Or pay via Paystack test checkout:' : 'Pay via Paystack:'}
            </p>
            {paymentStatus.paystackAuthorizationUrl ? (
              <a
                href={paymentStatus.paystackAuthorizationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full block rounded-lg bg-brand-600 px-6 py-3 text-sm font-semibold text-white text-center hover:bg-brand-700 transition-colors"
              >
                Pay with Paystack →
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void initializePayment()}
                disabled={initializingPayment}
                aria-busy={initializingPayment}
                className="w-full rounded-lg bg-brand-600 px-6 py-3 text-sm font-semibold text-white text-center hover:bg-brand-700 transition-colors disabled:opacity-60 disabled:cursor-wait"
              >
                {initializingPayment ? 'Preparing Paystack checkout…' : 'Pay with Paystack'}
              </button>
            )}
            {initializationError && (
              <p className="text-xs text-red-600 dark:text-red-400 text-center" role="alert">
                {initializationError}
              </p>
            )}
          </div>

          {/* Polling indicator */}
          <div
            className="flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500"
            aria-live="polite"
            aria-label="Checking payment status"
          >
            <span className="flex h-2 w-2 animate-pulse rounded-full bg-brand-400" />
            Checking payment status…
          </div>
        </div>
      )}

      {/* Terminal failure states */}
      {(status === 'failed' || status === 'expired' || status === 'cancelled') && (
        <div className="space-y-3">
          <div className="rounded-xl border border-red-200 dark:border-red-800/50 bg-red-50 dark:bg-red-900/20 p-5 text-center">
            <ErrorIcon className="mx-auto h-10 w-10 text-red-400 dark:text-red-500 mb-2" />
            <p className="text-sm font-semibold text-red-800 dark:text-red-300">
              {status === 'expired' ? 'Payment Expired' : status === 'cancelled' ? 'Cancelled' : 'Payment Failed'}
            </p>
            <p className="text-xs text-red-700 dark:text-red-400 mt-1">
              {status === 'expired'
                ? 'This payment request has expired. Please start a new order.'
                : 'This payment was not completed. Please try again.'}
            </p>
          </div>
          <button type="button" onClick={onStartOver} className="btn-secondary w-full text-sm">
            Start over
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Success screen
// ---------------------------------------------------------------------------
interface SuccessScreenProps {
  paymentStatus: PaymentStatusResponse;
  merchantName: string;
  onStartOver: () => void;
}

function SuccessScreen({ paymentStatus, merchantName, onStartOver }: SuccessScreenProps) {
  return (
    <div className="max-w-lg mx-auto space-y-5">
      <div className="rounded-xl border border-green-200 dark:border-green-800/50 bg-green-50 dark:bg-green-900/20 p-8 text-center space-y-3">
        <CheckIcon className="mx-auto h-14 w-14 text-green-500 dark:text-green-400" />
        <h2 className="text-xl font-bold text-green-800 dark:text-green-300">Payment Confirmed</h2>
        <p className="text-sm text-green-700 dark:text-green-400">
          Thank you for your purchase from <strong>{merchantName}</strong>.
        </p>
        <p className="font-mono text-xs text-green-600 dark:text-green-500">
          Order: {paymentStatus.orderReference}
        </p>
        <p className="text-2xl font-bold text-green-800 dark:text-green-300">
          {formatCurrency(paymentStatus.amountCents, paymentStatus.currency)}
        </p>
        <p className="text-xs text-green-600 dark:text-green-500">
          {paymentStatus.isTestMode && 'Test mode — no real funds transferred.'}
        </p>
      </div>

      {/* Order items recap */}
      {paymentStatus.orderType === 'cart' && paymentStatus.orderItems.length > 0 && (
        <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-border dark:border-slate-700">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Items purchased</h2>
          </div>
          <ul className="divide-y divide-border dark:divide-slate-700">
            {paymentStatus.orderItems.map((item, idx) => (
              <li key={idx} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                    {item.productName}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    × {item.quantity}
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

      <button type="button" onClick={onStartOver} className="btn-secondary w-full text-sm">
        Shop again
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status banner
// ---------------------------------------------------------------------------
function PaymentStatusBanner({ status }: { status: string }) {
  const configs: Record<string, { label: string; className: string }> = {
    awaiting_payment: {
      label: '⏳ Awaiting payment',
      className: 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300',
    },
    pending: {
      label: '⏳ Pending',
      className: 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300',
    },
    paid: {
      label: '✓ Payment confirmed',
      className: 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800/50 text-green-800 dark:text-green-300',
    },
    failed: {
      label: '✗ Payment failed',
      className: 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800/50 text-red-800 dark:text-red-300',
    },
    expired: {
      label: '⌛ Expired',
      className: 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-400',
    },
    cancelled: {
      label: '✗ Cancelled',
      className: 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-400',
    },
  };
  const c = configs[status] ?? configs['pending']!;
  return (
    <div className={`rounded-lg border px-4 py-2 text-sm font-medium text-center ${c.className}`}>
      {c.label}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------
function SearchIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}>
      <path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z" clipRule="evenodd" />
    </svg>
  );
}
function BoxIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
    </svg>
  );
}
function CartIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
    </svg>
  );
}
function RemoveIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}>
      <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
    </svg>
  );
}
function BackIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}>
      <path fillRule="evenodd" d="M17 10a.75.75 0 0 1-.75.75H5.612l4.158 3.96a.75.75 0 1 1-1.04 1.08l-5.5-5.25a.75.75 0 0 1 0-1.08l5.5-5.25a.75.75 0 1 1 1.04 1.08L5.612 9.25H16.25A.75.75 0 0 1 17 10Z" clipRule="evenodd" />
    </svg>
  );
}
function CheckIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
    </svg>
  );
}
function ErrorIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}
function QRErrorIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 3.75 9.375v-4.5ZM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 0 1-1.125-1.125v-4.5ZM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 13.5 9.375v-4.5Z" />
    </svg>
  );
}
