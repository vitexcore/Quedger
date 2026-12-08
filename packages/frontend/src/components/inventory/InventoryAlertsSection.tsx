/**
 * Inventory alerts section — merchant-facing read-only view of stock issues.
 *
 * Alerts are computed on the backend from current product state (no persisted
 * alert rows), so they always reflect the latest trusted inventory data and
 * resolve automatically when stock changes.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { InventoryAlert, InventoryAlerts } from '@quedger/shared';
import { api } from '../../lib/api.js';
import { EmptyState, LoadingSpinner } from '../ui/EmptyState.js';

const TYPE_LABEL: Record<InventoryAlert['type'], string> = {
  out_of_stock: 'Out of stock',
  low_stock:    'Low stock',
  inactive:     'Inactive',
};

const SEVERITY_LABEL: Record<InventoryAlert['severity'], string> = {
  critical: 'Critical',
  warning:  'Warning',
  info:     'Info',
};

export function InventoryAlertsSection(): JSX.Element {
  const [data, setData] = useState<InventoryAlerts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.inventory.alerts().then((res) => {
      if (cancelled) return;
      if (res.ok) setData(res.data);
      else setError(res.message ?? 'Failed to load inventory alerts.');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const alerts = data?.alerts ?? [];
  const counts = data?.counts ?? { outOfStock: 0, lowStock: 0, inactive: 0, total: 0, critical: 0 };

  return (
    <section aria-labelledby="inventory-alerts-heading" className="space-y-4">

      {/* ── Section header ── */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="inventory-alerts-heading" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Inventory Alerts
          </h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Products that need your attention, based on current stock and configured thresholds.
          </p>
        </div>
        <Link
          to="/products"
          className="btn-secondary text-xs"
        >
          Review products
        </Link>
      </div>

      {/* ── Loading ── */}
      {loading && <LoadingSpinner label="Loading inventory alerts…" />}

      {/* ── Error ── */}
      {!loading && error && (
        <div className="alert-error flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn-secondary self-start sm:self-auto"
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        </div>
      )}

      {/* ── Summary chips ── */}
      {!loading && !error && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <AlertChip label="Out of stock" value={counts.outOfStock} severity="red" />
          <AlertChip label="Low stock"    value={counts.lowStock}   severity="amber" />
          <AlertChip label="Inactive"     value={counts.inactive}   severity="slate" />
          <AlertChip label="Critical"     value={counts.critical}   severity="red" />
        </div>
      )}

      {/* ── Empty state ── */}
      {!loading && !error && alerts.length === 0 && (
        <EmptyState
          title="No inventory alerts"
          description="All your products are stocked and active. No items need attention right now."
          icon={
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-10 w-10 text-emerald-400 dark:text-emerald-500">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
          }
        />
      )}

      {/* ── Alerts table ── */}
      {!loading && !error && alerts.length > 0 && (
        <div className="table-wrapper">
          <table className="table">
            <caption className="sr-only">Inventory alerts</caption>
            <thead>
              <tr>
                <th>Product</th>
                <th className="text-right">Stock</th>
                <th className="text-right">Threshold</th>
                <th>Alert type</th>
                <th>Severity</th>
                <th>Reason</th>
                <th>Last updated</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((alert) => (
                <tr key={alert.id}>
                  <td className="font-medium text-slate-900 dark:text-slate-100">{alert.name}</td>
                  <td className="text-right font-mono">{alert.stockQuantity}</td>
                  <td className="text-right text-slate-500 dark:text-slate-400">{alert.lowStockThreshold}</td>
                  <td>
                    <span className={`badge-${alert.type}`}>
                      {TYPE_LABEL[alert.type]}
                    </span>
                  </td>
                  <td>
                    <span className={`badge-${alert.severity}`}>
                      {SEVERITY_LABEL[alert.severity]}
                    </span>
                  </td>
                  <td className="text-slate-600 dark:text-slate-400 max-w-xs">{alert.reason}</td>
                  <td className="whitespace-nowrap text-slate-500 dark:text-slate-400">
                    <time dateTime={alert.lastUpdated}>
                      {new Date(alert.lastUpdated).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ── Alert chip ── */
function AlertChip({
  label, value, severity,
}: {
  label: string;
  value: number;
  severity: 'red' | 'amber' | 'slate';
}) {
  const highlight = value > 0;
  const colorMap = {
    red:   highlight ? 'border-red-200   bg-red-50   dark:border-red-800/50   dark:bg-red-900/20'   : '',
    amber: highlight ? 'border-amber-200 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-900/20' : '',
    slate: '',
  };
  const textMap = {
    red:   highlight ? 'text-red-800   dark:text-red-300'   : 'metric-value',
    amber: highlight ? 'text-amber-800 dark:text-amber-300' : 'metric-value',
    slate: 'metric-value',
  };

  return (
    <div className={`metric-card ${colorMap[severity]}`} aria-label={`${label}: ${value}`}>
      <span className="metric-label">{label}</span>
      <p className={`text-2xl font-bold mt-1 ${textMap[severity]}`}>{value.toLocaleString()}</p>
    </div>
  );
}
