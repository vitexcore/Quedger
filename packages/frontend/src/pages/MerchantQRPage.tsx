/**
 * MerchantQRPage — customer-facing QR checkout landing page.
 *
 * Reached by scanning the merchant's permanent QR code at /qr/:qrId.
 * Offers two checkout modes:
 *   A) Enter amount — customer types an amount and pays it.
 *   B) Shop products — browse product catalogue and add to cart.
 *
 * Security: amounts and products are validated on the backend.
 * Totals are never trusted from the frontend.
 */

import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import { api } from '../lib/api.js';
import { useCart } from '../lib/cart.js';
import { formatCurrency } from '../lib/currency.js';
import { ThemeToggle } from '../components/ui/ThemeToggle.tsx';
import { LoadingSpinner } from '../components/ui/EmptyState.js';
import type { MerchantQRInfo, StorefrontProduct } from '@quedger/shared';

type Mode = 'choose' | 'manual' | 'shop';

export function MerchantQRPage() {
  const { qrId } = useParams<{ qrId: string }>();
  const navigate = useNavigate();

  const [merchant, setMerchant] = useState<MerchantQRInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>('choose');

  useEffect(() => {
    if (!qrId) { setLoadError('Invalid QR code.'); setLoading(false); return; }
    api.qr.getMerchant(qrId).then((res) => {
      if (res.ok) setMerchant(res.data);
      else setLoadError(res.message);
      setLoading(false);
    });
  }, [qrId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center">
        <LoadingSpinner label="Loading merchant…" />
      </div>
    );
  }

  if (loadError || !merchant || !qrId) {
    return (
      <main id="main-content" className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
        <div className="card max-w-sm w-full text-center space-y-3">
          <p className="text-sm text-red-600 dark:text-red-400">{loadError ?? 'QR code not found.'}</p>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 border-b border-border dark:border-slate-700 shadow-sm">
        <div className="mx-auto max-w-lg px-4 py-4 flex items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">{merchant.name}</h1>
            {merchant.description && (
              <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">{merchant.description}</p>
            )}
          </div>
          <ThemeToggle />
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-lg px-4 py-8 space-y-6">
        {/* Sandbox disclaimer */}
        <div className="rounded-lg border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          <strong>Paystack test mode.</strong> No real funds will be transferred.
        </div>

        {mode === 'choose' && (
          <ModeSelector
            merchant={merchant}
            onSelectManual={() => setMode('manual')}
            onSelectShop={() => setMode('shop')}
          />
        )}

        {mode === 'manual' && (
          <ManualAmountForm
            qrId={qrId}
            merchant={merchant}
            onBack={() => setMode('choose')}
            onSuccess={(token) => navigate(`/payment/${token}`)}
          />
        )}

        {mode === 'shop' && (
          <ProductShop
            merchant={merchant}
            onBack={() => setMode('choose')}
          />
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mode selector
// ---------------------------------------------------------------------------
function ModeSelector({
  merchant,
  onSelectManual,
  onSelectShop,
}: {
  merchant: MerchantQRInfo;
  onSelectManual: () => void;
  onSelectShop: () => void;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-300 text-center">
        How would you like to pay <strong>{merchant.name}</strong>?
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={onSelectManual}
          className="flex flex-col items-center gap-3 rounded-xl border-2 border-brand-200 dark:border-brand-700 bg-white dark:bg-slate-800 p-6 text-left hover:border-brand-500 dark:hover:border-brand-500 transition-colors"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900/40">
            <AmountIcon className="h-6 w-6 text-brand-600 dark:text-brand-400" />
          </span>
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100 text-sm">Pay an amount</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Enter the amount you want to pay.</p>
          </div>
        </button>

        <button
          type="button"
          onClick={onSelectShop}
          className="flex flex-col items-center gap-3 rounded-xl border-2 border-brand-200 dark:border-brand-700 bg-white dark:bg-slate-800 p-6 text-left hover:border-brand-500 dark:hover:border-brand-500 transition-colors"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900/40">
            <ShopIcon className="h-6 w-6 text-brand-600 dark:text-brand-400" />
          </span>
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100 text-sm">Shop products</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Browse and add items to a cart.</p>
          </div>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Manual amount form
// ---------------------------------------------------------------------------
function ManualAmountForm({
  qrId,
  merchant,
  onBack,
  onSuccess,
}: {
  qrId: string;
  merchant: MerchantQRInfo;
  onBack: () => void;
  onSuccess: (paymentToken: string) => void;
}) {
  const currency = merchant.defaultCurrency;
  // Keep a stable idempotency key for this form session
  const [idempotencyKey] = useState(() => uuidv4());

  const [amountRaw, setAmountRaw] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Convert display amount (₦ whole naira) to kobo
  const amountKobos = parseFloat(amountRaw) * 100;
  const isValidAmount = !isNaN(amountKobos) && amountKobos >= 100 && amountKobos <= 5_000_000_000;

  function validate(): boolean {
    const errors: Record<string, string> = {};
    if (!amountRaw.trim() || isNaN(parseFloat(amountRaw)) || parseFloat(amountRaw) <= 0) {
      errors.amount = 'Enter a valid amount.';
    } else if (amountKobos < 100) {
      errors.amount = 'Minimum amount is ₦1.00.';
    } else if (amountKobos > 5_000_000_000) {
      errors.amount = 'Maximum amount is ₦50,000,000.';
    }
    if (customerEmail && !/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(customerEmail)) {
      errors.customerEmail = 'Enter a valid email address.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!validate()) return;

    setLoading(true);
    const kobos = Math.round(amountKobos);
    const res = await api.qr.createManualOrder(qrId, {
      amountKobos: kobos,
      currency,
      customerName: customerName.trim() || null,
      customerEmail: customerEmail.trim() || null,
      idempotencyKey,
    });
    setLoading(false);

    if (!res.ok) { setError(res.message); return; }
    onSuccess(res.data.paymentToken);
  }

  return (
    <div className="card space-y-5">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="btn-secondary px-2 py-1 text-xs">← Back</button>
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Pay {merchant.name}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Enter the amount to pay.</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}</div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="ma-amount" className="label">Amount ({currency})</label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500 dark:text-slate-400 pointer-events-none">
              {currency === 'NGN' ? '₦' : currency === 'GBP' ? '£' : currency === 'USD' ? '$' : '€'}
            </span>
            <input
              id="ma-amount"
              type="number"
              inputMode="decimal"
              className="input pl-7"
              placeholder="0.00"
              value={amountRaw}
              onChange={(e) => { setAmountRaw(e.target.value); setFieldErrors((f) => ({ ...f, amount: '' })); setError(null); }}
              min="1"
              step="0.01"
              aria-invalid={!!fieldErrors.amount}
              aria-describedby={fieldErrors.amount ? 'ma-amount-error' : 'ma-amount-hint'}
              disabled={loading}
              required
            />
          </div>
          {fieldErrors.amount
            ? <p id="ma-amount-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.amount}</p>
            : <p id="ma-amount-hint" className="mt-1 text-xs text-slate-400 dark:text-slate-500">Minimum ₦1.00.</p>
          }
          {isValidAmount && (
            <p className="mt-1 text-xs font-medium text-brand-600 dark:text-brand-400">
              = {formatCurrency(Math.round(amountKobos), currency)}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="ma-name" className="label">Your name <span className="text-slate-400">(optional)</span></label>
          <input
            id="ma-name"
            type="text"
            className="input"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            maxLength={200}
            autoComplete="name"
            disabled={loading}
          />
        </div>

        <div>
          <label htmlFor="ma-email" className="label">Email for receipt <span className="text-slate-400">(optional)</span></label>
          <input
            id="ma-email"
            type="email"
            className="input"
            value={customerEmail}
            onChange={(e) => { setCustomerEmail(e.target.value); setFieldErrors((f) => ({ ...f, customerEmail: '' })); }}
            maxLength={254}
            autoComplete="email"
            aria-invalid={!!fieldErrors.customerEmail}
            disabled={loading}
          />
          {fieldErrors.customerEmail && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.customerEmail}</p>
          )}
        </div>

        <button type="submit" className="btn-primary w-full" disabled={loading || !amountRaw.trim()}>
          {loading ? 'Creating payment…' : 'Continue to payment'}
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Product shop embedded within the QR landing page
// ---------------------------------------------------------------------------
function ProductShop({
  merchant,
  onBack,
}: {
  merchant: MerchantQRInfo;
  onBack: () => void;
}) {
  const navigate = useNavigate();
  const { addItem, itemCount, displayTotalCents, state: cartState } = useCart();
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());

  const loadProducts = useCallback(async () => {
    setProductsLoading(true);
    setProductsError(null);
    const res = await api.storefront.getProducts(merchant.slug, { pageSize: 50 });
    if (res.ok) setProducts(res.data.products);
    else setProductsError(res.message);
    setProductsLoading(false);
  }, [merchant.slug]);

  useEffect(() => { loadProducts(); }, [loadProducts]);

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

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onBack} className="btn-secondary px-2 py-1 text-xs">← Back</button>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Products</h2>
        </div>
        {itemCount > 0 && (
          <button
            type="button"
            onClick={() => navigate(`/store/${merchant.slug}/checkout`)}
            className="btn-primary text-xs py-1.5 px-3 flex items-center gap-1.5"
          >
            <span>Cart · {formatCurrency(displayTotalCents, currency)}</span>
            <span className="rounded-full bg-white/20 px-1.5 text-xs font-bold">{itemCount}</span>
          </button>
        )}
      </div>

      {productsLoading && <LoadingSpinner label="Loading products…" />}

      {productsError && (
        <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {productsError}
          <button onClick={loadProducts} className="ml-3 underline">Retry</button>
        </div>
      )}

      {!productsLoading && !productsError && products.length === 0 && (
        <div className="card py-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No products available right now.
        </div>
      )}

      {!productsLoading && products.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {products.map((p) => (
              <article
                key={p.id}
                className="flex gap-3 rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 p-4"
              >
                {p.imageUrl ? (
                  <img src={p.imageUrl} alt={p.name} className="h-16 w-16 rounded-lg object-cover shrink-0" loading="lazy" />
                ) : (
                  <div className="h-16 w-16 rounded-lg bg-slate-100 dark:bg-slate-700 shrink-0 flex items-center justify-center">
                    <ShopIcon className="h-6 w-6 text-slate-300 dark:text-slate-600" />
                  </div>
                )}
                <div className="flex flex-1 flex-col justify-between min-w-0">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-tight truncate">{p.name}</p>
                    <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                      {formatCurrency(p.priceCents, p.currency)}
                    </p>
                    {!p.available && (
                      <span className="text-xs text-slate-400 dark:text-slate-500">Out of stock</span>
                    )}
                    {p.available && p.stockQuantity <= 5 && (
                      <span className="text-xs text-amber-600 dark:text-amber-400">{p.stockQuantity} left</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAdd(p)}
                    disabled={!p.available}
                    className={[
                      'mt-2 w-full rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                      addedIds.has(p.id) ? 'bg-green-600 text-white'
                        : !p.available ? 'bg-slate-100 dark:bg-slate-700 text-slate-400 cursor-not-allowed'
                        : 'bg-brand-600 text-white hover:bg-brand-700',
                    ].join(' ')}
                    aria-label={!p.available ? `${p.name} is out of stock` : `Add ${p.name} to cart`}
                  >
                    {addedIds.has(p.id) ? '✓ Added' : !p.available ? 'Out of stock' : 'Add to cart'}
                  </button>
                </div>
              </article>
            ))}
          </div>

          {itemCount > 0 && (
            <div className="sticky bottom-4 left-0 right-0">
              <button
                type="button"
                onClick={() => navigate(`/store/${merchant.slug}/checkout`)}
                className="w-full btn-primary py-3 text-sm font-semibold flex items-center justify-center gap-2"
              >
                <span>Checkout</span>
                <span className="rounded-full bg-white/20 px-2 text-xs font-bold">{itemCount}</span>
                <span>· {formatCurrency(displayTotalCents, currency)}</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------
function AmountIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m-3-2.818.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
    </svg>
  );
}
function ShopIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 21v-7.5a.75.75 0 0 1 .75-.75h3a.75.75 0 0 1 .75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349M3.75 21V9.349m0 0a3.001 3.001 0 0 0 3.75-.615A2.993 2.993 0 0 0 9.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 0 0 2.25 1.016 2.993 2.993 0 0 0 2.25-1.016 3.001 3.001 0 0 0 3.75.614m-16.5 0a3.004 3.004 0 0 1-.621-4.72l1.189-1.19A1.5 1.5 0 0 1 5.378 3h13.243a1.5 1.5 0 0 1 1.06.44l1.19 1.189a3 3 0 0 1-.621 4.72M6.75 18h3.75a.75.75 0 0 0 .75-.75V13.5a.75.75 0 0 0-.75-.75H6.75a.75.75 0 0 0-.75.75v3.75c0 .414.336.75.75.75Z" />
    </svg>
  );
}
