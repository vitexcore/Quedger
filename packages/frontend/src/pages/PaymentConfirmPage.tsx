/**
 * PaymentConfirmPage — dedicated mobile payment confirmation screen.
 *
 * Purpose:
 *   This page is the QR destination scanned by a second device (phone) while
 *   the merchant operates the checkout on their computer.
 *
 *   It shows ONLY:
 *     - Quedger branding + TEST MODE badge
 *     - Merchant name
 *     - Transaction reference + amount
 *     - Current status
 *     - Confirm Payment button (test mode only, server-gated)
 *
 *   It does NOT contain:
 *     - Product catalogue
 *     - Shopping cart
 *     - Merchant dashboard
 *     - Paystack checkout button (that belongs on the merchant's computer)
 *     - Login screen
 *
 * URL: /confirm/:token
 *
 * Security:
 *   - Token is the same 96-char hex payment token used by /payment/:token.
 *   - Confirmation calls POST /api/checkout/test-confirm on the backend.
 *   - Backend re-validates state, expiry, test mode, and idempotency before writing.
 *   - Frontend never marks an order as paid — the backend does.
 *   - isTestMode comes from the server response, never from client state.
 *   - In LIVE mode the backend rejects test-confirm requests (403).
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { formatCurrency } from '../lib/currency.js';
import type { PaymentStatusResponse } from '@quedger/shared';

const POLL_INTERVAL_MS = 3_000;
const SLOW_POLL_MS = 15_000;
const STOP_POLL_TIMEOUT_MS = 10 * 60 * 1000;

function isTerminal(status: string): boolean {
  return ['paid', 'failed', 'expired', 'cancelled'].includes(status);
}

export function PaymentConfirmPage() {
  const { token } = useParams<{ token: string }>();

  const [status, setStatus] = useState<PaymentStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startTimeRef = useRef(Date.now());

  // ── Fetch current status ─────────────────────────────────────────────────

  const fetchStatus = useCallback(async () => {
    if (!token) return;
    const res = await api.checkout.getPaymentStatus(token);
    if (res.ok) {
      setStatus(res.data);
      setFetchError(null);
      if (res.data.status === 'paid') setConfirmed(true);
    } else {
      setFetchError(res.message);
    }
    setLoading(false);
  }, [token]);

  // Initial fetch
  useEffect(() => {
    void fetchStatus();
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while awaiting — catches remote confirmation (e.g. merchant confirms on computer)
  useEffect(() => {
    if (!status || isTerminal(status.status)) return;
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    const elapsed = Date.now() - startTimeRef.current;
    if (elapsed > STOP_POLL_TIMEOUT_MS) return;
    const interval = elapsed > 2 * 60 * 1000 ? SLOW_POLL_MS : POLL_INTERVAL_MS;
    pollTimerRef.current = setTimeout(() => { void fetchStatus(); }, interval);
    return () => { if (pollTimerRef.current) clearTimeout(pollTimerRef.current); };
  }, [status, fetchStatus]);

  // ── Confirm payment ───────────────────────────────────────────────────────

  const handleConfirm = useCallback(async () => {
    if (!token || confirming || !status?.isTestMode) return;
    setConfirming(true);
    setConfirmError(null);
    const res = await api.checkout.testConfirmPayment(token);
    if (res.ok) {
      setConfirmed(true);
      await fetchStatus(); // refresh to get paid status + paidAt
    } else {
      setConfirmError(res.message);
    }
    setConfirming(false);
  }, [token, confirming, status?.isTestMode, fetchStatus]);

  // ── Loading ───────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center">
        <div className="text-center space-y-3">
          <Spinner />
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading payment details…</p>
        </div>
      </main>
    );
  }

  // ── Invalid / not found ───────────────────────────────────────────────────

  if (fetchError && !status) {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
        <div className="card max-w-sm w-full text-center space-y-4">
          <XCircleIcon className="mx-auto h-12 w-12 text-red-400" />
          <div>
            <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">Payment not found</h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{fetchError}</p>
          </div>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            This QR code may be invalid or expired. Ask the merchant to generate a new payment.
          </p>
        </div>
      </main>
    );
  }

  if (!status) return null;

  const payStatus = status.status;
  const isAwaiting = payStatus === 'awaiting_payment' || payStatus === 'pending';
  const isPaid = payStatus === 'paid';
  const isExpired = payStatus === 'expired';
  const isCancelled = payStatus === 'cancelled' || payStatus === 'failed';

  // ── Confirmed success ─────────────────────────────────────────────────────

  if (isPaid || confirmed) {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
        <div className="card max-w-sm w-full text-center space-y-5">
          <Brand />
          <div className="rounded-xl bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800/50 p-6 space-y-2">
            <CheckCircleIcon className="mx-auto h-14 w-14 text-green-500 dark:text-green-400" />
            <h1 className="text-xl font-bold text-green-800 dark:text-green-300">Payment Confirmed</h1>
            <p className="text-sm text-green-700 dark:text-green-400">
              Transaction successful. The merchant's screen will update automatically.
            </p>
          </div>
          <div className="text-left space-y-1 text-sm">
            <Row label="Merchant" value={status.storeName} />
            <Row label="Reference" value={status.orderReference} mono />
            <Row label="Amount" value={formatCurrency(status.amountCents, status.currency)} />
            <Row label="Status" value="Paid ✓" highlight="green" />
          </div>
          {status.isTestMode && (
            <TestModeBadge />
          )}
        </div>
      </main>
    );
  }

  // ── Expired / cancelled ───────────────────────────────────────────────────

  if (isExpired || isCancelled) {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
        <div className="card max-w-sm w-full text-center space-y-5">
          <Brand />
          <div className="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/50 p-6 space-y-2">
            <XCircleIcon className="mx-auto h-14 w-14 text-red-400" />
            <h1 className="text-xl font-bold text-red-800 dark:text-red-300">
              {isExpired ? 'Payment Expired' : 'Payment Cancelled'}
            </h1>
            <p className="text-sm text-red-700 dark:text-red-400">
              {isExpired
                ? 'This payment request has expired. Ask the merchant to start a new order.'
                : 'This payment was cancelled. Ask the merchant for a new payment request.'}
            </p>
          </div>
          <div className="text-left space-y-1 text-sm">
            <Row label="Merchant" value={status.storeName} />
            <Row label="Reference" value={status.orderReference} mono />
          </div>
        </div>
      </main>
    );
  }

  // ── Awaiting confirmation ─────────────────────────────────────────────────

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-4">
      <div className="card max-w-sm w-full space-y-5">

        {/* Header */}
        <div className="text-center space-y-2">
          <Brand />
          {status.isTestMode && <TestModeBadge />}
        </div>

        {/* Transaction details */}
        {isAwaiting && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400 text-center">
              Awaiting Confirmation
            </p>
          </div>
        )}

        <div className="space-y-1 text-sm">
          <Row label="Merchant" value={status.storeName} />
          <Row label="Reference" value={status.orderReference} mono />
          <Row label="Amount" value={formatCurrency(status.amountCents, status.currency)} large />
        </div>

        {/* Show order items for cart orders */}
        {status.orderType === 'cart' && status.orderItems.length > 0 && (
          <div className="rounded-xl border border-border dark:border-slate-700 overflow-hidden">
            <div className="px-4 py-2 border-b border-border dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Items</p>
            </div>
            <ul className="divide-y divide-border dark:divide-slate-700">
              {status.orderItems.map((item, idx) => (
                <li key={idx} className="flex items-center justify-between px-4 py-2.5 gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">{item.productName}</p>
                    <p className="text-xs text-slate-400 dark:text-slate-500">× {item.quantity}</p>
                  </div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                    {formatCurrency(item.totalCents, item.currency)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Confirm button — only shown when backend reports isTestMode=true */}
        {isAwaiting && status.isTestMode ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={confirming}
              aria-busy={confirming}
              className="w-full rounded-xl bg-green-600 hover:bg-green-700 disabled:opacity-60 disabled:cursor-wait px-6 py-4 text-base font-bold text-white text-center transition-colors shadow-sm"
            >
              {confirming ? (
                <span className="flex items-center justify-center gap-2">
                  <Spinner small />
                  Confirming…
                </span>
              ) : (
                'Confirm Payment'
              )}
            </button>
            {confirmError && (
              <div
                className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300 text-center"
                role="alert"
              >
                {confirmError}
              </div>
            )}
            <p className="text-xs text-center text-slate-400 dark:text-slate-500">
              Simulates a successful payment. No real money is transferred.
            </p>
          </div>
        ) : isAwaiting && !status.isTestMode ? (
          /* Live mode: test confirmation not available */
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 py-4 text-center space-y-1">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Live payment in progress</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Complete payment on the merchant's checkout using Paystack.
            </p>
          </div>
        ) : null}

        {/* Polling indicator while awaiting */}
        {isAwaiting && (
          <div
            className="flex items-center justify-center gap-2 text-xs text-slate-400 dark:text-slate-500"
            aria-live="polite"
          >
            <span className="flex h-2 w-2 animate-pulse rounded-full bg-brand-400" />
            Checking status…
          </div>
        )}
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function Brand() {
  return (
    <div className="flex flex-col items-center gap-1">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 shadow-sm">
        <QRIcon className="h-5 w-5 text-white" />
      </div>
      <p className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">QUEDGER</p>
      <p className="text-xs text-slate-400 dark:text-slate-500">Payment Confirmation</p>
    </div>
  );
}

function TestModeBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-900/40 border border-amber-300 dark:border-amber-700 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 uppercase tracking-wide">
      ⚠ TEST MODE — No real funds
    </span>
  );
}

interface RowProps {
  label: string;
  value: string;
  mono?: boolean;
  large?: boolean;
  highlight?: 'green';
}
function Row({ label, value, mono, large, highlight }: RowProps) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-700/50 last:border-0">
      <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">{label}</span>
      <span
        className={[
          mono ? 'font-mono' : '',
          large ? 'text-base font-bold' : 'text-sm font-medium',
          highlight === 'green'
            ? 'text-green-700 dark:text-green-400'
            : 'text-slate-900 dark:text-slate-100',
        ].join(' ')}
      >
        {value}
      </span>
    </div>
  );
}

function Spinner({ small }: { small?: boolean }) {
  return (
    <span
      className={[
        'animate-spin rounded-full border-2 border-white border-t-transparent inline-block',
        small ? 'h-4 w-4' : 'h-6 w-6',
      ].join(' ')}
      aria-hidden="true"
    />
  );
}

function CheckCircleIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
    </svg>
  );
}
function XCircleIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="m9.75 9.75 4.5 4.5m0-4.5-4.5 4.5M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
    </svg>
  );
}
function QRIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path fillRule="evenodd" d="M3 4.875C3 3.839 3.84 3 4.875 3h4.5C10.41 3 11.25 3.84 11.25 4.875v4.5c0 1.036-.84 1.875-1.875 1.875h-4.5A1.875 1.875 0 0 1 3 9.375v-4.5ZM4.875 4.5a.375.375 0 0 0-.375.375v4.5c0 .207.168.375.375.375h4.5a.375.375 0 0 0 .375-.375v-4.5a.375.375 0 0 0-.375-.375h-4.5Zm7.875.375c0-1.036.84-1.875 1.875-1.875h4.5C20.16 3 21 3.84 21 4.875v4.5c0 1.036-.84 1.875-1.875 1.875h-4.5a1.875 1.875 0 0 1-1.875-1.875v-4.5Zm1.875-.375a.375.375 0 0 0-.375.375v4.5c0 .207.168.375.375.375h4.5a.375.375 0 0 0 .375-.375v-4.5a.375.375 0 0 0-.375-.375h-4.5ZM6 6.75A.75.75 0 0 1 6.75 6h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75A.75.75 0 0 1 6 7.5v-.75Zm9.75 0A.75.75 0 0 1 16.5 6h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75a.75.75 0 0 1-.75-.75v-.75ZM3 14.625c0-1.036.84-1.875 1.875-1.875h4.5c1.036 0 1.875.84 1.875 1.875v4.5c0 1.035-.84 1.875-1.875 1.875h-4.5A1.875 1.875 0 0 1 3 19.125v-4.5Zm1.875-.375a.375.375 0 0 0-.375.375v4.5c0 .207.168.375.375.375h4.5a.375.375 0 0 0 .375-.375v-4.5a.375.375 0 0 0-.375-.375h-4.5Zm7.875-.75a.75.75 0 0 1 .75-.75h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75a.75.75 0 0 1-.75-.75v-.75Zm6 0a.75.75 0 0 1 .75-.75h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75a.75.75 0 0 1-.75-.75v-.75ZM6 16.5a.75.75 0 0 1 .75-.75h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75a.75.75 0 0 1-.75-.75v-.75Zm9.75 0a.75.75 0 0 1 .75-.75h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75a.75.75 0 0 1-.75-.75v-.75Zm-3 3a.75.75 0 0 1 .75-.75h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75a.75.75 0 0 1-.75-.75v-.75Zm6 0a.75.75 0 0 1 .75-.75h.75a.75.75 0 0 1 .75.75v.75a.75.75 0 0 1-.75.75h-.75a.75.75 0 0 1-.75-.75v-.75Z" clipRule="evenodd" />
    </svg>
  );
}
