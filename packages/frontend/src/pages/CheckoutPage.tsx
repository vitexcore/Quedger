/**
 * CheckoutPage — merchant dashboard QR checkout section.
 *
 * Shows:
 *  - Permanent merchant QR code (view, download, copy URL, print)
 *  - Checkout URL copy
 *  - QR regeneration with confirmation
 *  - How it works guide
 */

import { useEffect, useState, useRef, useCallback } from 'react';
import { QRCodeSVG, QRCodeCanvas } from 'qrcode.react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';
import { Modal } from '../components/ui/Modal.tsx';
import type { MerchantQRInfo } from '@quedger/shared';

export function CheckoutPage() {
  const { user } = useAuth();
  const [qrInfo, setQrInfo] = useState<MerchantQRInfo | null>(null);
  const [qrLoading, setQrLoading] = useState(true);
  const [qrError, setQrError] = useState<string | null>(null);

  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [copyQrState, setCopyQrState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenLoading, setRegenLoading] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);

  const loadQR = useCallback(async () => {
    setQrLoading(true);
    setQrError(null);
    const res = await api.qr.getMerchantQR();
    if (res.ok) setQrInfo(res.data);
    else setQrError(res.message);
    setQrLoading(false);
  }, []);

  useEffect(() => { loadQR(); }, [loadQR]);

  // Derive checkout URL from qrCheckoutId
  const qrCheckoutUrl = qrInfo
    ? `${window.location.origin}/qr/${qrInfo.qrCheckoutId}`
    : null;

  // Storefront URL (existing product browsing path)
  const storefrontUrl = (qrInfo?.slug ?? user?.storeSlug)
    ? `${window.location.origin}/store/${encodeURIComponent(qrInfo?.slug ?? user?.storeSlug ?? '')}`
    : null;

  async function copyCheckoutUrl() {
    if (!qrCheckoutUrl) return;
    try { await navigator.clipboard.writeText(qrCheckoutUrl); setCopyQrState('copied'); }
    catch { setCopyQrState('error'); }
    window.setTimeout(() => setCopyQrState('idle'), 2500);
  }

  async function copyStoreLink() {
    if (!storefrontUrl) return;
    try { await navigator.clipboard.writeText(storefrontUrl); setCopyState('copied'); }
    catch { setCopyState('error'); }
    window.setTimeout(() => setCopyState('idle'), 2500);
  }

  function downloadQR() {
    if (!canvasRef.current || !qrInfo) return;
    const canvas = canvasRef.current.querySelector('canvas');
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `${qrInfo.slug}-qr-checkout.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  async function handleRegenerate() {
    setRegenLoading(true);
    setRegenError(null);
    const res = await api.qr.regenerateQR();
    setRegenLoading(false);
    if (res.ok) { setQrInfo(res.data); setRegenOpen(false); }
    else setRegenError(res.message);
  }

  return (
    <div className="space-y-6 max-w-2xl">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">QR Checkout</h1>
          <p className="page-subtitle">
            Your permanent QR code — share it so customers can pay you directly.
          </p>
        </div>
      </div>

      {/* ── QR code card ── */}
      <section className="card space-y-5" aria-labelledby="qr-section-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="qr-section-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Your checkout QR code
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Permanent. Display it at your counter or share the URL.
            </p>
          </div>
        </div>

        {qrLoading && <div className="h-56 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-700" />}
        {qrError && <div className="alert-error" role="alert">{qrError}</div>}

        {!qrLoading && qrInfo && qrCheckoutUrl && (
          <>
            {/* QR code display */}
            <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
              {/* SVG for display */}
              <div className="shrink-0 rounded-xl border-2 border-border dark:border-slate-600 p-4 bg-white" role="img" aria-label={`QR code for ${qrInfo.name} checkout`}>
                <QRCodeSVG value={qrCheckoutUrl} size={176} level="M" includeMargin={false} />
              </div>
              {/* Hidden canvas for download */}
              <div ref={canvasRef} className="hidden">
                <QRCodeCanvas value={qrCheckoutUrl} size={512} level="H" includeMargin />
              </div>

              <div className="flex flex-col gap-2 w-full sm:w-auto">
                <button type="button" className="btn-primary text-sm flex items-center gap-2" onClick={downloadQR}>
                  <DownloadIcon className="h-4 w-4" />
                  Download QR (PNG)
                </button>
                <button type="button" className="btn-secondary text-sm flex items-center gap-2" onClick={() => window.print()}>
                  <PrintIcon className="h-4 w-4" />
                  Print
                </button>
                <button
                  type="button"
                  className="btn-secondary text-sm flex items-center gap-2 text-red-600 dark:text-red-400 border-red-200 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-900/20"
                  onClick={() => { setRegenOpen(true); setRegenError(null); }}
                >
                  <RegenIcon className="h-4 w-4" />
                  Regenerate QR
                </button>
              </div>
            </div>

            {/* Checkout URL */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Checkout URL (QR destination)</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <code className="min-w-0 flex-1 rounded-ctrl border border-border dark:border-slate-700 bg-surface-subtle dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300 break-all select-all">
                  {qrCheckoutUrl}
                </code>
                <button type="button" className="btn-secondary shrink-0 text-sm" onClick={copyCheckoutUrl} aria-live="polite">
                  {copyQrState === 'copied' ? '✓ Copied' : copyQrState === 'error' ? 'Copy failed' : 'Copy URL'}
                </button>
              </div>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Customers can scan the QR or visit this URL directly. Products load immediately — no intermediate page or mode selection required.
              </p>
            </div>
          </>
        )}
      </section>

      {/* ── Storefront link (existing) ── */}
      {storefrontUrl && (
        <section className="card space-y-3" aria-labelledby="storefront-section-title">
          <h2 id="storefront-section-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Product storefront URL
          </h2>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 rounded-ctrl border border-border dark:border-slate-700 bg-surface-subtle dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300 break-all select-all">
              {storefrontUrl}
            </code>
            <div className="flex shrink-0 gap-2">
              <button type="button" className="btn-secondary text-sm" onClick={copyStoreLink} aria-live="polite">
                {copyState === 'copied' ? '✓ Copied' : copyState === 'error' ? 'Copy failed' : 'Copy'}
              </button>
              <a href={storefrontUrl} target="_blank" rel="noopener noreferrer" className="btn-primary text-sm whitespace-nowrap">
                Open storefront
              </a>
            </div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Direct link to browse and purchase products from your store.
          </p>
        </section>
      )}

      {/* ── How it works ── */}
      <section className="card space-y-4" aria-labelledby="how-it-works-title">
        <h2 id="how-it-works-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          How QR checkout works
        </h2>
        <ol className="space-y-4">
          {HOW_IT_WORKS.map((item) => (
            <li key={item.step} className="flex gap-4">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 dark:bg-brand-900/40 text-xs font-bold text-brand-700 dark:text-brand-300" aria-hidden="true">
                {item.step}
              </span>
              <div>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">{item.title}</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{item.description}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed border-t border-border dark:border-slate-700 pt-4">
          Payment status is determined exclusively by Quedger's backend after Paystack
          verification. A QR scan, checkout visit, or browser redirect is never treated as proof
          of payment. Paystack test mode does not transfer real funds.
        </p>
      </section>

      {/* ── Regenerate confirmation modal ── */}
      <Modal
        open={regenOpen}
        onClose={() => setRegenOpen(false)}
        title="Regenerate QR code?"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Your current QR code and checkout URL will <strong>stop working immediately</strong>.
            Any printed or shared QR codes will be invalid. This cannot be undone.
          </p>
          {regenError && <div className="alert-error" role="alert">{regenError}</div>}
          <div className="flex justify-end gap-3">
            <button type="button" className="btn-secondary" onClick={() => setRegenOpen(false)} disabled={regenLoading}>
              Cancel
            </button>
            <button
              type="button"
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
              onClick={handleRegenerate}
              disabled={regenLoading}
            >
              {regenLoading ? 'Regenerating…' : 'Yes, regenerate'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

const HOW_IT_WORKS = [
  {
    step: '1',
    title: 'Customer scans or visits your checkout URL',
    description: "They land directly on your storefront — products are visible immediately. No intermediate page or mode selection.",
  },
  {
    step: '2',
    title: 'Customer shops and adds items to cart',
    description: 'Products can be searched, browsed, and added to cart without creating an account or clicking any extra links.',
  },
  {
    step: '3',
    title: 'Customer proceeds to payment',
    description: 'Clicking "Proceed to Payment" creates the order on the backend. Prices and totals are calculated server-side — the customer never controls the amount.',
  },
  {
    step: '4',
    title: 'Payment confirmed in-page',
    description: "The payment screen appears inline. In test mode a Confirm Test Payment button is shown. In live mode, Paystack's checkout is used. Status is confirmed by webhook only.",
  },
];

function DownloadIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}><path d="M10.75 2.75a.75.75 0 0 0-1.5 0v8.614L6.295 8.235a.75.75 0 1 0-1.09 1.03l4.25 4.5a.75.75 0 0 0 1.09 0l4.25-4.5a.75.75 0 0 0-1.09-1.03l-2.955 3.129V2.75Z" /><path d="M3.5 12.75a.75.75 0 0 0-1.5 0v2.5A2.75 2.75 0 0 0 4.75 18h10.5A2.75 2.75 0 0 0 18 15.25v-2.5a.75.75 0 0 0-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5Z" /></svg>;
}
function PrintIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}><path fillRule="evenodd" d="M5 2.75C5 1.784 5.784 1 6.75 1h6.5c.966 0 1.75.784 1.75 1.75v3h.25A2.75 2.75 0 0 1 18 8.5v4.5a2.75 2.75 0 0 1-2.75 2.75H15v1.5A1.75 1.75 0 0 1 13.25 19h-6.5A1.75 1.75 0 0 1 5 17.25V15.75H4.75A2.75 2.75 0 0 1 2 13V8.5a2.75 2.75 0 0 1 2.75-2.75H5v-3ZM6.5 4.25v1.5h7v-1.5a.25.25 0 0 0-.25-.25h-6.5a.25.25 0 0 0-.25.25Zm0 10.5h7v2.5h-7v-2.5Z" clipRule="evenodd" /></svg>;
}
function RegenIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className={className}><path fillRule="evenodd" d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.311h2.433a.75.75 0 0 0 0-1.5H5.498a.75.75 0 0 0-.75.75v3.228a.75.75 0 0 0 1.5 0v-1.605l.308.307a7 7 0 0 0 11.713-3.14.75.75 0 0 0-1.457-.369Zm-1.624-5.848a.75.75 0 0 1 1.045-.175 7 7 0 0 1 2.527 3.33.75.75 0 1 1-1.457.37 5.5 5.5 0 0 0-1.94-2.577.75.75 0 0 1-.175-1.048ZM10 3.5a.75.75 0 0 1 .75.75v1.605l-.308-.307a7 7 0 0 0-11.713 3.14.75.75 0 0 0 1.457.369A5.5 5.5 0 0 1 9.388 6.59l.312.311H7.267a.75.75 0 0 0 0 1.5h3.233a.75.75 0 0 0 .75-.75V4.25A.75.75 0 0 0 10 3.5Z" clipRule="evenodd" /></svg>;
}
