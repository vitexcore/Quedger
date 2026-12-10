import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.js';
import { StatusBadge } from '../components/ui/StatusBadge.js';
import { LoadingSpinner } from '../components/ui/EmptyState.js';
import { SalesAnalyticsPanel } from '../components/analytics/SalesAnalyticsPanel.js';
import { InventoryAlertsSection } from '../components/inventory/InventoryAlertsSection.js';
import { RestockRecommendationsSection } from '../components/inventory/RestockRecommendationsSection.js';
import { formatCurrency, formatDate } from '../lib/currency.js';
import type { DashboardMetrics, SettlementVerification } from '@quedger/shared';

export function DashboardPage() {
  const { user } = useAuth();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [settlement, setSettlement] = useState<SettlementVerification | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    Promise.all([
      api.dashboard.get(),
      api.settlement.getVerification(),
    ]).then(([dashboardRes, settlementRes]) => {
      if (!mounted) return;
      if (dashboardRes.ok) setMetrics(dashboardRes.data);
      else setError(dashboardRes.message);
      if (settlementRes.ok) setSettlement(settlementRes.data);
      setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  const showSettlementCta = settlement && settlement.status !== 'verified';

  return (
    <div className="space-y-6">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">
            Welcome back{user?.storeName ? `, ${user.storeName}` : ''}. Here's your store overview.
          </p>
        </div>
        <Link to="/products" className="btn-primary">
          <PlusIcon />
          Add product
        </Link>
      </div>

      {loading && <LoadingSpinner label="Loading dashboard…" />}

      {error && (
        <div className="alert-error" role="alert">{error}</div>
      )}

      {showSettlementCta && (
        <div
          className={settlement.status === 'failed' ? 'alert-error' : 'alert-warning'}
          role="status"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">Merchant verification</span>
                <StatusBadge
                  status={settlement.status}
                  label={
                    settlement.status === 'incomplete' ? 'Incomplete'
                      : settlement.status === 'pending' ? 'Pending review'
                        : settlement.status === 'failed' ? 'Failed'
                          : undefined
                  }
                />
              </div>
              <p className="text-sm leading-5">{settlement.message}</p>
            </div>
            <Link to="/settings#merchant-verification" className="btn-secondary shrink-0 self-start sm:self-center">
              Complete verification
            </Link>
          </div>
        </div>
      )}

      {/* ── Sales analytics ── */}
      <SalesAnalyticsPanel />

      {!loading && metrics && (
        <>
          {/* ── Metric cards ── */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <MetricCard
              label="Active Products"
              value={metrics.activeProductCount.toString()}
              note="In your catalogue"
              icon={<ProductIcon />}
            />
            <MetricCard
              label="Low Stock"
              value={metrics.lowStockProductCount.toString()}
              note={metrics.lowStockProductCount > 0 ? 'Needs attention' : 'All stocked'}
              highlight={metrics.lowStockProductCount > 0}
              highlightColor="amber"
              icon={<StockIcon />}
            />
            <MetricCard
              label="Recent Orders"
              value={metrics.recentOrders.length.toString()}
              note="Last 10 orders"
              icon={<OrderIcon />}
            />
            <MetricCard
              label="Store Status"
              value="Active"
              note="Accepting orders"
              icon={<CheckIcon />}
            />
          </div>

          {/* ── Quick actions ── */}
          <div className="grid gap-3 sm:grid-cols-3">
            <QuickAction
              href="/products"
              label="Manage Products"
              description="Add, edit, or archive products"
              icon={<ProductIcon />}
            />
            <QuickAction
              href="/checkout"
              label="QR Checkout"
              description="Share your store link"
              icon={<QrIcon />}
            />
            <QuickAction
              href="/assistant"
              label="AI Assistant"
              description="Ask about sales and inventory"
              icon={<BotIcon />}
            />
          </div>

          {/* ── Inventory alerts ── */}
          <InventoryAlertsSection />

          {/* ── Restock recommendations ── */}
          <RestockRecommendationsSection />

          {/* ── Recent orders ── */}
          <div className="card-flush">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Recent Orders</h2>
              <Link
                to="/orders"
                className="text-xs font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300"
              >
                View all →
              </Link>
            </div>

            {metrics.recentOrders.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400">No orders yet</p>
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Orders will appear here once customers place them via QR checkout.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Customer</th>
                      <th>Status</th>
                      <th className="text-right">Total</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {metrics.recentOrders.map((order) => (
                      <tr key={order.id}>
                        <td className="font-mono text-xs">{order.reference}</td>
                        <td>{order.customerName ?? <span className="text-slate-400 dark:text-slate-500">—</span>}</td>
                        <td><StatusBadge status={order.status} /></td>
                        <td className="text-right font-medium text-slate-900 dark:text-slate-100">
                          {formatCurrency(order.totalCents, order.currency)}
                        </td>
                        <td className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatDate(order.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ─────────────────────────── Sub-components ─────────────────────────── */

function MetricCard({
  label, value, note, icon, highlight, highlightColor = 'amber',
}: {
  label: string;
  value: string;
  note: string;
  icon: React.ReactNode;
  highlight?: boolean;
  highlightColor?: 'amber' | 'red';
}) {
  const isAmber = highlight && highlightColor === 'amber';
  const isRed   = highlight && highlightColor === 'red';

  return (
    <div
      className={[
        'metric-card',
        isAmber ? 'border-amber-200 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-900/20' : '',
        isRed   ? 'border-red-200   bg-red-50   dark:border-red-800/50   dark:bg-red-900/20'   : '',
      ].join(' ')}
      aria-label={`${label}: ${value}`}
    >
      <div className="flex items-start justify-between">
        <span className="metric-label">{label}</span>
        <span className={
          isAmber ? 'text-amber-500 dark:text-amber-400'
          : isRed ? 'text-red-500   dark:text-red-400'
          : 'text-brand-500 dark:text-brand-400'
        }>
          {icon}
        </span>
      </div>
      <p className={[
        'metric-value',
        isAmber ? 'text-amber-800 dark:text-amber-300' : '',
        isRed   ? 'text-red-800   dark:text-red-300'   : '',
      ].join(' ')}>
        {value}
      </p>
      <p className="metric-note">{note}</p>
    </div>
  );
}

function QuickAction({ href, label, description, icon }: {
  href: string; label: string; description: string; icon: React.ReactNode;
}) {
  return (
    <Link
      to={href}
      className="card flex items-center gap-4 hover:shadow-card-hover transition-shadow group"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-100 dark:bg-brand-900/40 text-brand-600 dark:text-brand-400 group-hover:bg-brand-600 group-hover:text-white dark:group-hover:bg-brand-600 transition-colors">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{label}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{description}</p>
      </div>
    </Link>
  );
}

/* ─────────────────────────── Icons ─────────────────────────── */

function PlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
    </svg>
  );
}
function OrderIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
    </svg>
  );
}
function ProductIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
    </svg>
  );
}
function StockIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}
function QrIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
    </svg>
  );
}
function BotIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-5 w-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1 1-1 3-2 2L18 18M5 14.5l-1.4 1.4c-1 1 1 3 2 2L7 17" />
    </svg>
  );
}
