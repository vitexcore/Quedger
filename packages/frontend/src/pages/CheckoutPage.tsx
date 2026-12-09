import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';

const HOW_IT_WORKS = [
  {
    step: '1',
    title: 'Customer browses your storefront',
    description:
      'Customers visit your store link, browse active products, and add items to their cart.',
  },
  {
    step: '2',
    title: 'Order is created',
    description:
      'At checkout, products and totals are validated and an order is created with a unique payment reference.',
  },
  {
    step: '3',
    title: 'QR code displayed for payment',
    description:
      'A QR code containing the payment URL is shown. The customer scans it or taps "Pay with Paystack".',
  },
  {
    step: '4',
    title: 'Payment is confirmed',
    description:
      'Once the customer completes payment with Paystack, the order and payment status update in your dashboard.',
  },
];

export function CheckoutPage() {
  const { user } = useAuth();
  const [storeSlug, setStoreSlug] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');

  useEffect(() => {
    if (user?.storeSlug) {
      setStoreSlug(user.storeSlug);
    } else {
      api.store.get().then((res) => {
        if (res.ok) setStoreSlug(res.data.slug);
      });
    }
  }, [user]);

  const storefrontUrl = storeSlug
    ? `${window.location.origin}/store/${encodeURIComponent(storeSlug)}?utm_source=store&utm_medium=merchant_dashboard&utm_campaign=storefront`
    : null;

  async function copyStoreLink() {
    if (!storefrontUrl) return;
    try {
      await navigator.clipboard.writeText(storefrontUrl);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
    window.setTimeout(() => setCopyState('idle'), 2500);
  }

  return (
    <div className="space-y-5">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">QR Checkout</h1>
          <p className="page-subtitle">
            Share your store link so customers can browse, order, and pay.
          </p>
        </div>
      </div>

      {/* ── Store link panel ── */}
      <div className="card space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Your Store Link
        </h2>

        {storefrontUrl ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 rounded-ctrl border border-border dark:border-slate-700 bg-surface-subtle dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-700 dark:text-slate-300 break-all select-all">
              {storefrontUrl}
            </code>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={copyStoreLink}
                aria-live="polite"
              >
                {copyState === 'copied' ? (
                  <>
                    <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4 text-emerald-500">
                      <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
                    </svg>
                    Copied
                  </>
                ) : copyState === 'error' ? (
                  'Copy unavailable'
                ) : (
                  <>
                    <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
                      <path d="M7 3.5A1.5 1.5 0 0 1 8.5 2h3.879a1.5 1.5 0 0 1 1.06.44l3.122 3.12A1.5 1.5 0 0 1 17 6.622V12.5a1.5 1.5 0 0 1-1.5 1.5h-1v-3.379a3 3 0 0 0-.879-2.121L10.5 5.379A3 3 0 0 0 8.379 4.5H7v-1Z" />
                      <path d="M4.5 6A1.5 1.5 0 0 0 3 7.5v9A1.5 1.5 0 0 0 4.5 18h7a1.5 1.5 0 0 0 1.5-1.5v-5.879a1.5 1.5 0 0 0-.44-1.06L9.44 6.439A1.5 1.5 0 0 0 8.378 6H4.5Z" />
                    </svg>
                    Copy link
                  </>
                )}
              </button>
              <a
                href={storefrontUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary whitespace-nowrap"
              >
                Open storefront
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
                  <path fillRule="evenodd" d="M4.25 5.5a.75.75 0 0 0-.75.75v8.5c0 .414.336.75.75.75h8.5a.75.75 0 0 0 .75-.75v-4a.75.75 0 0 1 1.5 0v4A2.25 2.25 0 0 1 12.75 17h-8.5A2.25 2.25 0 0 1 2 14.75v-8.5A2.25 2.25 0 0 1 4.25 4h5a.75.75 0 0 1 0 1.5h-5Z" clipRule="evenodd" />
                  <path fillRule="evenodd" d="M6.194 12.753a.75.75 0 0 0 1.06.053L16.5 4.44v2.81a.75.75 0 0 0 1.5 0v-4.5a.75.75 0 0 0-.75-.75h-4.5a.75.75 0 0 0 0 1.5h2.553l-9.056 8.194a.75.75 0 0 0-.053 1.06Z" clipRule="evenodd" />
                </svg>
              </a>
            </div>
          </div>
        ) : (
          <div className="h-10 animate-pulse rounded-ctrl bg-slate-100 dark:bg-slate-700" />
        )}

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Share this link with customers so they can browse your products and place orders.
        </p>
      </div>

      {/* ── How it works ── */}
      <div className="card space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          How QR Checkout Works
        </h2>
        <ol className="space-y-4">
          {HOW_IT_WORKS.map((item) => (
            <li key={item.step} className="flex gap-4">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900/40 text-xs font-bold text-brand-700 dark:text-brand-300"
                aria-hidden="true"
              >
                {item.step}
              </span>
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                  {item.title}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {item.description}
                </p>
              </div>
            </li>
          ))}
        </ol>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed border-t border-border dark:border-slate-700 pt-4">
          Payment status is determined exclusively by Quedger&apos;s backend after Paystack
          verification. A QR scan, checkout visit, or browser redirect is never treated as proof
          of payment. Paystack test mode does not transfer real funds.
        </p>
      </div>

    </div>
  );
}
