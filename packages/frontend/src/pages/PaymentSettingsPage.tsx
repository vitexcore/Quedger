/**
 * PaymentSettingsPage — payment environment management.
 *
 * Admin users can switch between Test Mode and Live Mode, see configuration
 * readiness, and review the full audit log of environment changes.
 * Non-admin merchants see a read-only view of the current environment.
 *
 * Security:
 *  - Switch action requires server-side admin role check (403 otherwise).
 *  - Frontend never determines the environment — reads from server only.
 *  - Confirmation dialog + reason required for every switch.
 *  - Audit log recorded server-side before the switch takes effect.
 */

import { useState, useEffect, useCallback } from 'react';
import { api } from '../lib/api.js';
import { usePaymentEnv } from '../lib/paymentEnv.js';
import { formatDateTime } from '../lib/currency.js';
import { Modal } from '../components/ui/Modal.js';
import type {
  PaymentEnvironmentStatus,
  EnvironmentAuditEntry,
  PaymentEnvironment,
} from '@quedger/shared';

export function PaymentSettingsPage() {
  const { environment, isAdmin, refresh } = usePaymentEnv();
  const [status, setStatus] = useState<PaymentEnvironmentStatus | null>(null);
  const [auditLog, setAuditLog] = useState<EnvironmentAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [auditLoading, setAuditLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [targetEnv, setTargetEnv] = useState<PaymentEnvironment>('test');
  const [switchReason, setSwitchReason] = useState('');
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!isAdmin) { setLoading(false); return; }
    setLoading(true);
    setError(null);
    const res = await api.admin.getPaymentEnvironment();
    if (res.ok) setStatus(res.data);
    else setError(res.message);
    setLoading(false);
  }, [isAdmin]);

  const loadAuditLog = useCallback(async () => {
    if (!isAdmin) return;
    setAuditLoading(true);
    const res = await api.admin.getAuditLog();
    if (res.ok) setAuditLog(res.data);
    setAuditLoading(false);
  }, [isAdmin]);

  useEffect(() => { void loadStatus(); void loadAuditLog(); }, [loadStatus, loadAuditLog]);

  const openSwitchModal = (target: PaymentEnvironment) => {
    setTargetEnv(target);
    setSwitchReason('');
    setSwitchError(null);
    setSwitchModalOpen(true);
  };

  const handleSwitch = async () => {
    if (!switchReason.trim()) { setSwitchError('A reason is required.'); return; }
    setSwitching(true);
    setSwitchError(null);
    const res = await api.admin.switchPaymentEnvironment({
      environment: targetEnv,
      reason: switchReason.trim(),
      confirm: true,
    });
    setSwitching(false);
    if (res.ok) {
      setSwitchModalOpen(false);
      await Promise.all([loadStatus(), loadAuditLog(), refresh()]);
    } else {
      setSwitchError(res.message);
    }
  };

  const isLive = environment === 'live';

  return (
    <div className="space-y-6 max-w-2xl">
      <div className="page-header">
        <div>
          <h1 className="page-title">Payment Settings</h1>
          <p className="page-subtitle">Manage payment environment and configuration.</p>
        </div>
      </div>

      {/* Current environment */}
      <section className="card space-y-4" aria-labelledby="env-section-title">
        <h2 id="env-section-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Payment Environment
        </h2>

        <div className={[
          'flex items-center gap-4 rounded-xl border-2 p-5',
          isLive
            ? 'border-green-200 dark:border-green-800/50 bg-green-50 dark:bg-green-900/10'
            : 'border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/10',
        ].join(' ')}>
          <div className={[
            'flex h-12 w-12 shrink-0 items-center justify-center rounded-full',
            isLive ? 'bg-green-100 dark:bg-green-900/40' : 'bg-amber-100 dark:bg-amber-900/40',
          ].join(' ')}>
            {isLive
              ? <LiveIcon className="h-6 w-6 text-green-600 dark:text-green-400" />
              : <TestIcon className="h-6 w-6 text-amber-600 dark:text-amber-400" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-base font-bold text-slate-900 dark:text-slate-100">
                {isLive ? 'Live Mode' : 'Test Mode'}
              </p>
              <span className={[
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide',
                isLive
                  ? 'bg-green-200 text-green-800 dark:bg-green-900/60 dark:text-green-300'
                  : 'bg-amber-200 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300',
              ].join(' ')}>
                <span className={['h-1.5 w-1.5 rounded-full', isLive ? 'bg-green-600' : 'bg-amber-600'].join(' ')} aria-hidden="true" />
                {isLive ? 'Active — Real payments' : 'Active — No real funds'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              {isLive
                ? 'All new payments use live Paystack credentials. Real money is transferred.'
                : 'All new payments use test mode. No real funds are transferred. Test transactions are clearly labelled.'}
            </p>
          </div>
        </div>

        {/* Readiness checks — admin only */}
        {isAdmin && status && (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">
              Configuration
            </p>
            <div className="space-y-1.5">
              <ReadinessRow
                label="Test mode"
                ok={status.readiness.testReady}
                detail={status.readiness.testReady ? 'Ready (simulator available)' : 'No test key — simulator will be used'}
              />
              <ReadinessRow
                label="Live mode"
                ok={status.readiness.liveReady}
                detail={
                  status.readiness.liveReady
                    ? 'Live key configured'
                    : (status.readiness.liveRequirements[0] ?? 'Live credentials missing')
                }
              />
            </div>
          </div>
        )}

        {/* Switch controls — admin only */}
        {isAdmin && (
          <div className="flex flex-wrap gap-2 pt-1 border-t border-border dark:border-slate-700">
            <button
              type="button"
              onClick={() => openSwitchModal('test')}
              disabled={!isLive}
              className="btn-secondary text-sm disabled:opacity-40"
            >
              Switch to Test Mode
            </button>
            <button
              type="button"
              onClick={() => openSwitchModal('live')}
              disabled={isLive || !(status?.readiness.liveReady)}
              className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              Switch to Live Mode
            </button>
            {!status?.readiness.liveReady && !isLive && (
              <p className="w-full text-xs text-amber-600 dark:text-amber-400">
                Live Mode requires: {status?.readiness.liveRequirements.join(' ')}
              </p>
            )}
          </div>
        )}

        {!isAdmin && (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Only platform administrators can change the payment environment.
          </p>
        )}

        {error && <div className="alert-error text-sm" role="alert">{error}</div>}
        {loading && <div className="h-4 w-32 animate-pulse rounded bg-slate-100 dark:bg-slate-700" />}
      </section>

      {/* Environment descriptions */}
      <section className="card space-y-4" aria-labelledby="env-desc-title">
        <h2 id="env-desc-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          About each environment
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/10 p-4 space-y-1.5">
            <div className="flex items-center gap-2">
              <TestIcon className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Test Mode</p>
            </div>
            <ul className="text-xs text-amber-700 dark:text-amber-400 space-y-1 list-disc list-inside">
              <li>No real funds transferred</li>
              <li>Confirm Test Payment button available</li>
              <li>Orders and inventory updated normally</li>
              <li>Test transactions never count as revenue</li>
              <li>Clearly labelled as simulated</li>
            </ul>
          </div>
          <div className="rounded-xl border border-green-200 dark:border-green-800/50 bg-green-50 dark:bg-green-900/10 p-4 space-y-1.5">
            <div className="flex items-center gap-2">
              <LiveIcon className="h-4 w-4 text-green-600 dark:text-green-400" />
              <p className="text-sm font-semibold text-green-800 dark:text-green-300">Live Mode</p>
            </div>
            <ul className="text-xs text-green-700 dark:text-green-400 space-y-1 list-disc list-inside">
              <li>Real Paystack payments</li>
              <li>No test payment simulator</li>
              <li>Webhook-verified payments only</li>
              <li>Contributes to revenue reports</li>
              <li>Requires PAYSTACK_LIVE_SECRET_KEY</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Audit log — admin only */}
      {isAdmin && (
        <section className="card space-y-4" aria-labelledby="audit-title">
          <div className="flex items-center justify-between gap-2">
            <h2 id="audit-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Environment change history
            </h2>
            <button
              type="button"
              onClick={() => void loadAuditLog()}
              className="text-xs text-brand-600 dark:text-brand-400 hover:underline"
            >
              Refresh
            </button>
          </div>

          {auditLoading && <div className="h-16 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-700" />}

          {!auditLoading && auditLog.length === 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No environment changes recorded yet.
            </p>
          )}

          {!auditLoading && auditLog.length > 0 && (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-xs min-w-[480px]">
                <thead>
                  <tr className="border-b border-border dark:border-slate-700">
                    <th className="pb-2 text-left font-semibold text-slate-600 dark:text-slate-300 pr-3">When</th>
                    <th className="pb-2 text-left font-semibold text-slate-600 dark:text-slate-300 pr-3">Change</th>
                    <th className="pb-2 text-left font-semibold text-slate-600 dark:text-slate-300 pr-3">Admin</th>
                    <th className="pb-2 text-left font-semibold text-slate-600 dark:text-slate-300">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border dark:divide-slate-700">
                  {auditLog.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2 pr-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDateTime(entry.createdAt)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span className={entry.previousEnv === 'test'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-green-600 dark:text-green-400'}>
                          {entry.previousEnv === 'test' ? 'Test' : 'Live'}
                        </span>
                        {' → '}
                        <span className={entry.newEnv === 'live'
                          ? 'text-green-600 dark:text-green-400'
                          : 'text-amber-600 dark:text-amber-400'}>
                          {entry.newEnv === 'live' ? 'Live' : 'Test'}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-600 dark:text-slate-300 truncate max-w-[12rem]">
                        {entry.changedByEmail}
                      </td>
                      <td className="py-2 text-slate-500 dark:text-slate-400 max-w-[16rem] truncate">
                        {entry.reason ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Switch confirmation modal */}
      <Modal
        open={switchModalOpen}
        onClose={() => { setSwitchModalOpen(false); setSwitchError(null); }}
        title={`Switch to ${targetEnv === 'live' ? 'Live' : 'Test'} Mode?`}
        size="sm"
      >
        <div className="space-y-4">
          {targetEnv === 'live' ? (
            <div className="rounded-lg border border-green-200 dark:border-green-800/50 bg-green-50 dark:bg-green-900/10 px-4 py-3 text-sm text-green-800 dark:text-green-300">
              <strong>⚠ This will activate real Paystack payments.</strong> All new transactions will
              charge real money. Existing test orders are not affected.
            </div>
          ) : (
            <div className="rounded-lg border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-900/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
              Switching to Test Mode. New payments will use the test simulator. Existing live orders
              are not affected.
            </div>
          )}

          <div>
            <label htmlFor="switch-reason" className="label">
              Reason for change <span className="text-red-500">*</span>
            </label>
            <textarea
              id="switch-reason"
              className="input min-h-[72px] resize-y"
              placeholder="Explain why you are switching environments…"
              value={switchReason}
              onChange={(e) => { setSwitchReason(e.target.value); setSwitchError(null); }}
              maxLength={500}
              disabled={switching}
            />
            <p className="mt-1 text-xs text-slate-400">{switchReason.length}/500</p>
          </div>

          {switchError && <div className="alert-error text-sm" role="alert">{switchError}</div>}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => { setSwitchModalOpen(false); setSwitchError(null); }}
              disabled={switching}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSwitch()}
              disabled={switching || !switchReason.trim()}
              className={[
                'rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors disabled:opacity-60',
                targetEnv === 'live'
                  ? 'bg-green-600 hover:bg-green-700'
                  : 'bg-brand-600 hover:bg-brand-700',
              ].join(' ')}
            >
              {switching
                ? 'Switching…'
                : `Confirm — Switch to ${targetEnv === 'live' ? 'Live' : 'Test'}`}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function ReadinessRow({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <div className="flex items-start gap-2 text-xs">
      <span
        className={[
          'mt-0.5 h-4 w-4 shrink-0 flex items-center justify-center rounded-full',
          ok ? 'bg-green-100 dark:bg-green-900/40' : 'bg-slate-100 dark:bg-slate-700',
        ].join(' ')}
        aria-hidden="true"
      >
        {ok
          ? <span className="text-green-600 dark:text-green-400 text-xs">✓</span>
          : <span className="text-slate-400 text-xs">○</span>}
      </span>
      <div>
        <span className="font-medium text-slate-700 dark:text-slate-300">{label}: </span>
        <span className={ok ? 'text-slate-500 dark:text-slate-400' : 'text-amber-600 dark:text-amber-400'}>
          {detail}
        </span>
      </div>
    </div>
  );
}

function TestIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 0 1-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 0 1 4.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15M14.25 3.104c.251.023.501.05.75.082M19.8 15a2.25 2.25 0 0 1 .217 1.783 2.25 2.25 0 0 1-1.998 1.646l-6.019.447a2.25 2.25 0 0 1-1.998-1.646 2.25 2.25 0 0 1 .217-1.783L5 14.5m14.8.5H4.2" />
    </svg>
  );
}

function LiveIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className={className}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
    </svg>
  );
}
