import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useCart } from '../lib/cart.js';
import { formatCurrency, formatDate } from '../lib/currency.js';
import { LoadingSpinner } from '../components/ui/EmptyState.js';
import { ThemeToggle } from '../components/ui/ThemeToggle.js';
import { Modal } from '../components/ui/Modal.js';
import type { StorefrontProduct, StorefrontInfo } from '@quedger/shared';

export function StorefrontPage() {
  const { storeSlug } = useParams<{ storeSlug: string }>();
  const navigate = useNavigate();
  const { addItem, itemCount, displayTotalCents, state: cartState } = useCart();

  const [store, setStore] = useState<StorefrontInfo | null>(null);
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [meta, setMeta] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [contactOpen, setContactOpen] = useState(false);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState<'idle' | 'ready' | 'unavailable'>('idle');

  const load = useCallback(async () => {
    if (!storeSlug) return;
    setLoading(true);
    setError(null);
    const res = await api.storefront.getProducts(storeSlug, { page, pageSize: 20 });
    if (res.ok) {
      setStore(res.data.store);
      setProducts(res.data.products);
      setMeta(res.data.meta);
    } else {
      setError(res.message);
    }
    setLoading(false);
  }, [storeSlug, page]);

  useEffect(() => { load(); }, [load]);

  const handleAddToCart = useCallback((product: StorefrontProduct) => {
    if (!storeSlug) return;
    addItem(product, storeSlug);
    setAddedIds((prev) => {
      const next = new Set(prev);
      next.add(product.id);
      setTimeout(() => setAddedIds((p) => { const n = new Set(p); n.delete(product.id); return n; }), 1500);
      return next;
    });
  }, [addItem, storeSlug]);

  const cartCurrency = cartState.items[0]?.currency ?? store?.defaultCurrency ?? 'NGN';

  function requestNewsletter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!store?.contactEmail) {
      setNewsletterStatus('unavailable');
      return;
    }
    const subject = `Newsletter signup request for ${store.name}`;
    const body = `Please add ${newsletterEmail.trim()} to the ${store.name} newsletter.`;
    window.location.href = `mailto:${encodeURIComponent(store.contactEmail)}?${new URLSearchParams({ subject, body })}`;
    setNewsletterStatus('ready');
    setNewsletterEmail('');
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="sticky top-0 z-10 bg-white dark:bg-slate-800 border-b border-border dark:border-slate-700 shadow-sm">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 flex items-center justify-between h-16">
          <div>
            {store && (
              <>
                <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">{store.name}</h1>
                {store.description && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 hidden sm:block truncate max-w-xs">{store.description}</p>
                )}
              </>
            )}
            {!store && <div className="h-5 w-32 bg-slate-200 dark:bg-slate-700 rounded animate-pulse" />}
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => navigate(`/store/${storeSlug}/checkout`)}
              disabled={itemCount === 0}
              className="relative flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label={`View cart, ${itemCount} item${itemCount !== 1 ? 's' : ''}`}
            >
              <CartIcon className="h-5 w-5" />
              <span className="hidden sm:inline">Cart</span>
              {itemCount > 0 && (
                <span className="flex items-center gap-1">
                  <span aria-hidden="true">·</span>
                  <span>{formatCurrency(displayTotalCents, cartCurrency)}</span>
                </span>
              )}
              {itemCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-xs font-bold text-slate-900">
                  {itemCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-5xl px-4 sm:px-6 py-8">
        {error && (
          <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 mb-6 text-sm text-red-700 dark:text-red-300" role="alert">
            {error}
            <button onClick={load} className="ml-3 underline font-medium">Retry</button>
          </div>
        )}

        {loading && <LoadingSpinner label="Loading products…" />}

        {!loading && !error && products.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <BoxIcon className="h-12 w-12 text-slate-200 dark:text-slate-700 mb-4" />
            <h2 className="text-lg font-semibold text-slate-700 dark:text-slate-300">No products available</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">This store has no products available for purchase right now.</p>
          </div>
        )}

        {!loading && products.length > 0 && (
          <>
            <div className="mb-4 flex items-center justify-between">
              <p className="text-sm text-slate-500 dark:text-slate-400">{meta.total} product{meta.total !== 1 ? 's' : ''} available</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  justAdded={addedIds.has(product.id)}
                  onAddToCart={() => handleAddToCart(product)}
                />
              ))}
            </div>

            {meta.totalPages > 1 && (
              <div className="mt-8 flex justify-center gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="rounded-lg border border-border dark:border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="flex items-center px-3 text-sm text-slate-500 dark:text-slate-400">
                  Page {meta.page} of {meta.totalPages}
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(meta.totalPages, p + 1))}
                  disabled={page === meta.totalPages}
                  className="rounded-lg border border-border dark:border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}

            <section className="mt-12 border-t border-border pt-8 dark:border-slate-700" aria-labelledby="store-faq-title">
              <h2 id="store-faq-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">Common questions</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <details className="faq-item">
                  <summary>When is an order confirmed?</summary>
                  <p>Your order is confirmed as soon as Paystack confirms your payment.</p>
                </details>
                <details className="faq-item">
                  <summary>Are these real payments?</summary>
                  <p>Paystack test mode is active. No real funds are transferred.</p>
                </details>
                <details className="faq-item">
                  <summary>What if an item becomes unavailable?</summary>
                  <p>Availability is checked when you place the order. If the order cannot be created, review your cart and try again.</p>
                </details>
                <details className="faq-item">
                  <summary>How do I contact this merchant?</summary>
                  <p>{store?.contactEmail ? `Use the Contact button to email ${store.name} about your order or a product.` : 'This store has not published a contact email. Use a contact channel supplied directly by the merchant.'}</p>
                </details>
              </div>
            </section>

          </>
        )}

        {!loading && !error && (
          <section className="mt-12 rounded-xl border border-border bg-white p-5 dark:border-slate-700 dark:bg-slate-800 sm:p-6" aria-labelledby="newsletter-title">
            <div className="max-w-2xl">
              <h2 id="newsletter-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">Get store updates</h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Request occasional product and store news. Your email app will open a draft addressed to this store; nothing is saved by this website.</p>
              <form className="mt-4 flex flex-col gap-3 sm:flex-row" onSubmit={requestNewsletter}>
                <label className="sr-only" htmlFor="newsletter-email">Email address</label>
                <input
                  id="newsletter-email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  className="input"
                  placeholder="you@example.com"
                  value={newsletterEmail}
                  onChange={(event) => { setNewsletterEmail(event.target.value); setNewsletterStatus('idle'); }}
                />
                <button type="submit" className="btn-primary shrink-0">Request updates</button>
              </form>
              {newsletterStatus === 'ready' && <p className="mt-3 text-sm text-emerald-700 dark:text-emerald-300" role="status">Your email app should open with a request. Send it there to complete signup.</p>}
              {newsletterStatus === 'unavailable' && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300" role="status">This store has not configured a public contact address, so newsletter requests are unavailable.</p>}
            </div>
          </section>
        )}
      </main>

      <button
        type="button"
        onClick={() => setContactOpen(true)}
        className="btn-primary fixed bottom-24 right-4 z-20 shadow-card-hover print:hidden sm:bottom-6 sm:right-6"
        aria-label={`Contact ${store?.name ?? 'this store'}`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-4 w-4">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" />
        </svg>
        Contact
      </button>
      <Modal open={contactOpen} onClose={() => setContactOpen(false)} title={`Contact ${store?.name ?? 'this store'}`} size="sm">
        {store?.contactEmail ? (
          <div>
            <p className="text-sm text-slate-600 dark:text-slate-300">For product or order questions, email this store:</p>
            <a className="mt-3 inline-flex break-all font-medium text-brand-700 underline hover:text-brand-800 dark:text-brand-300 dark:hover:text-brand-200" href={`mailto:${encodeURIComponent(store.contactEmail)}`}>
              {store.contactEmail}
            </a>
          </div>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-300">This store has not published a contact email yet. Please use a contact channel provided directly by the merchant.</p>
        )}
      </Modal>

      {itemCount > 0 && (
        <div className="fixed bottom-4 left-0 right-0 flex justify-center px-4 sm:hidden">
          <button
            onClick={() => navigate(`/store/${storeSlug}/checkout`)}
            className="w-full max-w-sm rounded-xl bg-brand-600 px-6 py-3 text-sm font-semibold text-white shadow-lg hover:bg-brand-700 transition-colors"
          >
            Proceed to Checkout · {formatCurrency(displayTotalCents, cartCurrency)} ({itemCount} item{itemCount !== 1 ? 's' : ''})
          </button>
        </div>
      )}
    </div>
  );
}

function ProductCard({
  product,
  justAdded,
  onAddToCart,
}: {
  product: StorefrontProduct;
  justAdded: boolean;
  onAddToCart: () => void;
}) {
  const isOutOfStock = !product.available;

  return (
    <article className="flex flex-col rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
      <div className="aspect-square bg-slate-100 dark:bg-slate-700 flex items-center justify-center overflow-hidden">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt={product.name} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <BoxIcon className="h-12 w-12 text-slate-300 dark:text-slate-600" />
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <h3 className="font-semibold text-slate-900 dark:text-slate-100 leading-tight">{product.name}</h3>
        {product.description && (
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{product.description}</p>
        )}
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Updated {formatDate(product.updatedAt)}</p>

        <div className="mt-3 flex items-center justify-between">
          <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {formatCurrency(product.priceCents, product.currency)}
          </span>
          {isOutOfStock ? (
            <span className="rounded-full bg-slate-100 dark:bg-slate-700 px-2.5 py-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              Out of stock
            </span>
          ) : product.stockQuantity <= 5 ? (
            <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
              {product.stockQuantity} left
            </span>
          ) : null}
        </div>

        <div className="mt-4">
          <button
            type="button"
            onClick={onAddToCart}
            disabled={isOutOfStock}
            className={[
              'w-full rounded-lg px-4 py-2 text-sm font-semibold transition-colors',
              justAdded
                ? 'bg-green-600 text-white'
                : isOutOfStock
                ? 'bg-slate-100 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                : 'bg-brand-600 text-white hover:bg-brand-700',
            ].join(' ')}
            aria-label={isOutOfStock ? `${product.name} is out of stock` : `Add ${product.name} to cart`}
          >
            {justAdded ? '✓ Added' : isOutOfStock ? 'Out of stock' : 'Add to cart'}
          </button>
        </div>
      </div>
    </article>
  );
}

function CartIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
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
