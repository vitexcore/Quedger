/**
 * PaymentPage — in-page QR checkout experience.
 *
 * Shows:
 *  - Merchant name, order reference, payment amount
 *  - Order items (for cart orders)
 *  - QR code pointing to this same page (so another device can scan it)
 *  - Paystack payment button (live mode or when test mode is off)
 *  - "Confirm Test Payment" button (only when backend reports isTestMode=true)
 *  - Real-time status polling (3s fast → 15s slow → stops at 10 min or terminal)
 *
 * Security:
 *  - Frontend never marks an order as paid.
 *  - Test confirmation goes to the backend which re-validates state, expiry,
 *    and token before writing anything.
 *  - isTestMode comes from the server response, never from a client variable.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../lib/api.js';
import { formatCurrency, formatDateTime } from '../lib/currency.js';
import type { PaymentStatusResponse } from '@quedger/shared';

const POLL_INTERVAL_MS = 3_000;
const SLOW_POLL_MS = 15_000;
const STOP_POLL_TIMEOUT_MS = 10 * 60 * 1000;

type TerminalStatus = 'paid' | 'failed' | 'expired' | 'cancelled';

function isTerminal(status: string): status is TerminalStatus {
  return ['paid', 'failed', 'expired', 'cancelled'].includes(status);
}

export function PaymentPage() {
  const { token } = useParams<{ token: string }>();
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [initializingPayment, setInitializingPayment] = useState(false);
  const [initializationError, setInitializationError] = useState<string | null>(null);
  const [testConfirming, setTestConfirming] = useState(false);
  const [testConfirmError, setTestConfirmError] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startTimeRef = useRef(Date.now());
  const paymentUrl = `${window.location.origin}/confirm/${token ?? ''}`;

  const fetchStatus = useCallback(async () => {
    if (!token) return;
    const res = await api.checkout.getPaymentStatus(token);
    if (res.ok) {
      setPaymentStatus(res.data);
      setError(null);
    } else {
      setError(res.message);
    }
    if (loading) setLoading(false);
  }, [token, loading]);

  const initializePayment = useCallback(async () => {
    if (!token || initializingPayment) return;
    setInitializingPayment(true);
    setInitializationError(null);
    const result = await api.checkout.initializePaystack(token);
    if (result.ok) {
      setPaymentStatus((current) => current
        ? { ...current, paystackAuthorizationUrl: result.data.authorizationUrl }
        : current);
    } else {
      setInitializationError(result.message);
    }
    setInitializingPayment(false);
  }, [token, initializingPayment]);

  const handleTestConfirm = useCallback(async () => {
    if (!token || testConfirming || !paymentStatus?.isTestMode) return;
    setTestConfirming(true);
    setTestConfirmError(null);
    const res = await api.checkout.testConfirmPayment(token);
    if (res.ok) {
      // Immediately re-fetch to get the confirmed status
      await fetchStatus();
    } else {
      setTestConfirmError(res.message);
    }
    setTestConfirming(false);
  }, [token, testConfirming, paymentStatus?.isTestMode, fetchStatus]);

  // Initial fetch on mount
  useEffect(() => {
    void fetchStatus();
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while awaiting payment
  useEffect(() => {
    if (!paymentStatus || isTerminal(paymentStatus.status)) return;
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    const elapsed = Date.now() - startTimeRef.current;
    if (elapsed > STOP_POLL_TIMEOUT_MS) return;
    const interval = elapsed > 2 * 60 * 1000 ? SLOW_POLL_MS : POLL_INTERVAL_MS;
    pollTimerRef.current = setTimeout(() => { void fetchStatus(); }, interval);
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, [paymentStatus, fetchStatus]);

  if (loading) {
    return (
      <main id="main-content" className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center">
        <div className="text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-brand-600 border-t-transparent mb-4" />
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading payment details…</p>
        </div>
      </main>
    );
  }

  if (error && !paymentStatus) {
    return (
      <main id="main-content" className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
        <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm p-8 max-w-md w-full text-center">
          <ErrorIcon className="mx-auto h-12 w-12 text-red-400 mb-4" />
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Payment not found</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-2">{error}</p>
          <Link to="/" className="mt-6 inline-block rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
            Go home
          </Link>
        </div>
      </main>
    );
  }

  const status = paymentStatus?.status ?? 'awaiting_payment';
  const isAwaiting = status === 'awaiting_payment' || status === 'pending';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <header className="bg-white dark:bg-slate-800 border-b border-border dark:border-slate-700 shadow-sm">
        <div className="mx-auto max-w-lg px-4 py-4 flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600">
            <StoreLogo />
          </div>
          <div>
            {paymentStatus && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{paymentStatus.storeName}</p>
            )}
            <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {paymentStatus?.orderType === 'manual' ? 'Payment Request' : 'Order Payment'}
            </h1>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-lg px-4 py-8 space-y-5">

        {/* Test mode banner */}
        {paymentStatus?.isTestMode && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 flex gap-3 items-start">
            <AlertIcon className="h-5 w-5 flex-shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 uppercase tracking-wide">TEST MODE</p>
              <p className="text-xs text-amber-700 dark:text-amber-400 mt-0.5">
                Paystack test mode is active. No real funds will be transferred. Use "Confirm Test Payment" to simulate a successful payment.
              </p>
            </div>
          </div>
        )}
        {paymentStatus && !paymentStatus.isTestMode && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 flex gap-3 items-start">
            <AlertIcon className="h-5 w-5 flex-shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <p className="text-xs text-amber-800 dark:text-amber-300">
              <strong>Paystack test mode.</strong> No real funds will be transferred.
            </p>
          </div>
        )}

        {/* Status banner */}
        <StatusBanner status={status} />

        {paymentStatus && (
          <>
            {/* Amount + merchant card */}
            <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm p-6 text-center">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {paymentStatus.storeName}
              </p>
              <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Total due</p>
              <p className="text-4xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                {formatCurrency(paymentStatus.amountCents, paymentStatus.currency)}
              </p>
              <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
                Merchant and amount are confirmed by the store's server. Verify both before paying.
              </p>
              <div className="mt-3 flex flex-wrap gap-2 justify-center">
                <span className="font-mono text-xs bg-slate-100 dark:bg-slate-700 rounded px-2 py-1 text-slate-600 dark:text-slate-300">
                  Ref: {paymentStatus.orderReference}
                </span>
                <button
                  type="button"
                  onClick={() => { void navigator.clipboard?.writeText(paymentStatus.orderReference); }}
                  className="text-xs text-brand-600 dark:text-brand-400 hover:underline"
                  title="Copy reference"
                >
                  Copy
                </button>
              </div>
              {paymentStatus.expiresAt && isAwaiting && (
                <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                  Expires: {formatDateTime(paymentStatus.expiresAt)}
                </p>
              )}
              {paymentStatus.paidAt && status === 'paid' && (
                <p className="mt-1 text-xs text-green-600 dark:text-green-400">
                  Paid: {formatDateTime(paymentStatus.paidAt)}
                </p>
              )}
            </div>

            {/* Order items (cart orders only) */}
            {paymentStatus.orderType === 'cart' && paymentStatus.orderItems.length > 0 && (
              <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm overflow-hidden">
                <div className="px-5 py-3 border-b border-border dark:border-slate-700">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Items ordered</h2>
                </div>
                <ul className="divide-y divide-border dark:divide-slate-700">
                  {paymentStatus.orderItems.map((item, idx) => (
                    <li key={idx} className="flex items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">{item.productName}</p>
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
                    {formatCurrency(paymentStatus.amountCents, paymentStatus.currency)}
                  </span>
                </div>
              </div>
            )}

            {/* Awaiting payment: QR + payment actions */}
            {isAwaiting && (
              <div className="rounded-xl border border-border dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm p-6 flex flex-col items-center gap-5">

                {/* QR code */}
                <div className="flex flex-col items-center gap-2">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Scan to confirm payment on another device</p>
                  <div className="rounded-xl border-2 border-border dark:border-slate-600 p-3 bg-white" role="img" aria-label="Payment confirmation QR code — scan with a second device">
                    <QRCodeSVG value={paymentUrl} size={192} level="M" includeMargin={false} />
                  </div>
                  <p className="text-xs text-slate-400 dark:text-slate-500 text-center max-w-xs">
                    Scan with a phone to open the dedicated payment confirmation screen.
                  </p>
                </div>

                <div className="w-full border-t border-border dark:border-slate-700" />

                {/* Test payment confirmation — shown ONLY when backend says isTestMode=true */}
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
                      This simulates a payment confirmation. No real money moves.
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
                    <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-3 py-2 space-y-1" role="alert">
                      <p className="text-xs text-red-700 dark:text-red-300 text-center">{initializationError}</p>
                      {paymentStatus.isTestMode && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
                          Use "Confirm Test Payment" above to simulate a successful payment instead.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <PollingIndicator />
              </div>
            )}

            {/* Success */}
            {status === 'paid' && (
              <div className="rounded-xl border border-green-200 dark:border-green-800/50 bg-green-50 dark:bg-green-900/20 p-6 text-center">
                <CheckIcon className="mx-auto h-12 w-12 text-green-500 dark:text-green-400 mb-3" />
                <h2 className="text-lg font-bold text-green-800 dark:text-green-300">Payment Confirmed</h2>
                <p className="text-sm text-green-700 dark:text-green-400 mt-1">
                  Your order <span className="font-mono font-semibold">{paymentStatus.orderReference}</span> has been confirmed.
                </p>
                {paymentStatus.paidAt && (
                  <p className="mt-2 text-xs text-green-600 dark:text-green-500">
                    Paid at {formatDateTime(paymentStatus.paidAt)}
                  </p>
                )}
              </div>
            )}

            {/* Terminal failure states */}
            {(status === 'failed' || status === 'expired' || status === 'cancelled') && (
              <div className="rounded-xl border border-red-200 dark:border-red-800/50 bg-red-50 dark:bg-red-900/20 p-6 text-center">
                <ErrorIcon className="mx-auto h-10 w-10 text-red-400 dark:text-red-500 mb-3" />
                <h2 className="text-lg font-bold text-red-800 dark:text-red-300">
                  {status === 'expired' ? 'Payment Expired' : status === 'cancelled' ? 'Payment Cancelled' : 'Payment Failed'}
                </h2>
                <p className="text-sm text-red-700 dark:text-red-400 mt-1">
                  {status === 'expired'
                    ? 'This payment request has expired. Please start a new order.'
                    : 'This payment was not completed. Please try again.'}
                </p>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function StatusBanner({ status }: { status: string }) {
  const configs: Record<string, { label: string; className: string }> = {
    awaiting_payment: { label: '⏳ Awaiting payment', className: 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300' },
    pending: { label: '⏳ Pending', className: 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300' },
    paid: { label: '✓ Payment confirmed', className: 'bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800/50 text-green-800 dark:text-green-300' },
    failed: { label: '✗ Payment failed', className: 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800/50 text-red-800 dark:text-red-300' },
    expired: { label: '⌛ Expired', className: 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-400' },
    cancelled: { label: '✗ Cancelled', className: 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-400' },
  };
  const c = configs[status] ?? configs['pending']!;
  return (
    <div className={`rounded-lg border px-4 py-2 text-sm font-medium text-center ${c.className}`}>
      {c.label}
    </div>
  );
}

function PollingIndicator() {
  return (
    <div className="flex items-center gap-2 text-xs text-slate-400 dark:text-slate-500" aria-live="polite" aria-label="Checking payment status">
      <span className="flex h-2 w-2 animate-pulse rounded-full bg-brand-400" />
      Checking payment status…
    </div>
  );
}

function StoreLogo() {
  return <svg viewBox="0 0 24 24" fill="white" className="h-5 w-5" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} stroke="white" fill="none" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" /></svg>;
}
function CheckIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
}
function ErrorIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
}
function AlertIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>;
}
