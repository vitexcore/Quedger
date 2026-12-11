/**
 * PaymentConfirmPage — minimal one-button payment confirmation screen.
 *
 * URL: /confirm/:token
 *
 * This page contains exactly ONE interactive element: the CONFIRM button.
 * No merchant info, no transaction details, no amount, no test mode banners.
 *
 * States:
 *   loading    — blank screen while the initial token validation resolves
 *   ready      — full-screen CONFIRM button (token is valid and pending)
 *   confirming — button shows spinner, disabled
 *   done       — full-screen ✓ (confirmed successfully)
 *   invalid    — token not found, already paid, expired, or cancelled
 *
 * Security:
 *   - The page never shows any transaction data to the person scanning.
 *   - Confirmation calls POST /api/checkout/test-confirm on the backend.
 *   - Backend validates token, state, expiry, test/live mode, and idempotency.
 *   - In LIVE mode the backend returns 403; the button renders an error state.
 *   - Frontend never marks a transaction paid — the backend does.
 *   - isTestMode is never read by this page; the backend enforces the gate.
 */

import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api.js';

type PageState = 'loading' | 'ready' | 'confirming' | 'done' | 'invalid' | 'unavailable';

export function PaymentConfirmPage() {
  const { token } = useParams<{ token: string }>();
  const [pageState, setPageState] = useState<PageState>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Validate the token on mount — just check it exists and is pending.
  // We deliberately do NOT display any transaction data returned.
  useEffect(() => {
    if (!token) { setPageState('invalid'); return; }

    api.checkout.getPaymentStatus(token).then((res) => {
      if (!res.ok) {
        setPageState('invalid');
        return;
      }
      const { status } = res.data;
      if (status === 'paid') {
        // Already confirmed — go straight to done
        setPageState('done');
      } else if (status === 'awaiting_payment' || status === 'pending') {
        setPageState('ready');
      } else {
        // expired / cancelled / failed
        setPageState('invalid');
      }
    });
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleConfirm = useCallback(async () => {
    if (!token || pageState !== 'ready') return;
    setPageState('confirming');
    setErrorMessage(null);

    const res = await api.checkout.testConfirmPayment(token);

    if (res.ok) {
      setPageState('done');
    } else {
      // Surface error briefly then return to ready so the user can retry
      // (e.g. a transient network error) — but keep terminal states as terminal.
      const code = (res as { code?: string }).code;
      if (code === 'NOT_AVAILABLE') {
        setPageState('unavailable');
      } else if (
        code === 'NOT_FOUND' ||
        code === 'PAYMENT_EXPIRED' ||
        code === 'PAYMENT_NOT_PAYABLE'
      ) {
        setPageState('invalid');
      } else {
        setErrorMessage(res.message);
        setPageState('ready');
      }
    }
  }, [token, pageState]);

  // ── Loading ───────────────────────────────────────────────────────────────
  if (pageState === 'loading') {
    return (
      <main className="min-h-screen bg-white dark:bg-slate-900 flex items-center justify-center">
        <span
          className="h-8 w-8 animate-spin rounded-full border-2 border-brand-600 border-t-transparent"
          aria-label="Loading"
        />
      </main>
    );
  }

  // ── Invalid / expired / not found ─────────────────────────────────────────
  if (pageState === 'invalid') {
    return (
      <main className="min-h-screen bg-white dark:bg-slate-900 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <span className="text-5xl" aria-hidden="true">✕</span>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            This QR code is invalid or has expired.
          </p>
        </div>
      </main>
    );
  }

  // ── Unavailable (live mode / test payment disabled) ───────────────────────
  if (pageState === 'unavailable') {
    return (
      <main className="min-h-screen bg-white dark:bg-slate-900 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <span className="text-5xl" aria-hidden="true">✕</span>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Test payment is not available for this transaction.
          </p>
        </div>
      </main>
    );
  }

  // ── Done (confirmed) ──────────────────────────────────────────────────────
  if (pageState === 'done') {
    return (
      <main className="min-h-screen bg-white dark:bg-slate-900 flex items-center justify-center">
        <span
          className="text-[6rem] leading-none select-none"
          role="img"
          aria-label="Confirmed"
        >
          ✓
        </span>
      </main>
    );
  }

  // ── Ready / confirming — the ONE button ───────────────────────────────────
  return (
    <main className="min-h-screen bg-white dark:bg-slate-900 flex flex-col items-center justify-center gap-4 p-6">
      <button
        type="button"
        onClick={() => void handleConfirm()}
        disabled={pageState === 'confirming'}
        aria-busy={pageState === 'confirming'}
        className="w-full max-w-xs rounded-2xl bg-brand-600 hover:bg-brand-700 active:bg-brand-800 disabled:opacity-60 disabled:cursor-wait px-8 py-6 text-2xl font-bold text-white text-center transition-colors shadow-lg select-none"
      >
        {pageState === 'confirming' ? (
          <span className="flex items-center justify-center gap-3">
            <span
              className="h-6 w-6 animate-spin rounded-full border-2 border-white border-t-transparent"
              aria-hidden="true"
            />
            <span>Confirming…</span>
          </span>
        ) : (
          'CONFIRM'
        )}
      </button>

      {errorMessage && (
        <p
          className="text-sm text-red-600 dark:text-red-400 text-center max-w-xs"
          role="alert"
        >
          {errorMessage}
        </p>
      )}
    </main>
  );
}
