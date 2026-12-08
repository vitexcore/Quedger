/**
 * Restock recommendations section — merchant-facing read-only draft of
 * suggested restocking priorities.
 *
 * Recommendations are deterministic backend estimates based on current stock
 * plus completed-sales velocity in a lookback window. They are drafts only:
 * suggested quantities are estimates and no purchase orders are created.
 */

import { useEffect, useState } from 'react';
import type { RestockRecommendation } from '@quedger/shared';
import { api } from '../../lib/api.js';
import { EmptyState, LoadingSpinner } from '../ui/EmptyState.js';

const REASON_LABEL: Record<RestockRecommendation['reason'], string> = {
  out_of_stock:           'Out of stock',
  below_threshold:        'Below low-stock threshold',
  low_days_of_stock:      'Low days of stock remaining',
  high_velocity_low_stock:'Selling fast, stock running low',
};

export function RestockRecommendationsSection(): JSX.Element {
  const [data, setData] = useState<{ recommendations: RestockRecommendation[]; dataCoverageNote: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.inventory.restockRecommendations().then((res) => {
      if (cancelled) return;
      if (res.ok) setData(res.data);
      else setError(res.message ?? 'Failed to load restock recommendations.');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const recommendations = data?.recommendations ?? [];
  const coverageNote    = data?.dataCoverageNote ?? '';

  return (
    <section aria-labelledby="restock-recommendations-heading" className="space-y-4">

      {/* ── Section header ── */}
      <div>
        <h2
          id="restock-recommendations-heading"
          className="text-base font-semibold text-slate-900 dark:text-slate-100"
        >
          Restock Recommendations
        </h2>
        <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
          Suggested restocking priorities based on current stock and recent sales velocity.
        </p>
        {coverageNote && (
          <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{coverageNote}</p>
        )}
      </div>

      {/* ── Disclaimer ── */}
      {!loading && !error && (
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide">
          Suggested quantities are estimates only — not purchase orders.
        </p>
      )}

      {/* ── Loading ── */}
      {loading && <LoadingSpinner label="Loading restock recommendations…" />}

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

      {/* ── Empty state ── */}
      {!loading && !error && recommendations.length === 0 && (
        <EmptyState
          title="No restocking needed"
          description="Based on recent sales, no products currently require restocking attention."
          icon={
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-10 w-10 text-emerald-400 dark:text-emerald-500">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
          }
        />
      )}

      {/* ── Recommendations table ── */}
      {!loading && !error && recommendations.length > 0 && (
        <>
          <div className="table-wrapper">
            <table className="table">
              <caption className="sr-only">Restock recommendations</caption>
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="text-right">Stock</th>
                  <th className="text-right">Threshold</th>
                  <th className="text-right">Sold (30d)</th>
                  <th className="text-right">Days left</th>
                  <th className="text-right">Suggested qty</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {recommendations.map((rec) => (
                  <tr key={rec.productId}>
                    <td className="font-medium text-slate-900 dark:text-slate-100">{rec.name}</td>
                    <td className="text-right font-mono">{rec.currentStock}</td>
                    <td className="text-right text-slate-500 dark:text-slate-400">{rec.lowStockThreshold}</td>
                    <td className="text-right text-slate-600 dark:text-slate-300">{rec.unitsSoldRecent.toLocaleString()}</td>
                    <td className="text-right text-slate-600 dark:text-slate-300">
                      {rec.daysOfStock === null
                        ? '—'
                        : rec.daysOfStock.toLocaleString(undefined, { maximumFractionDigits: 1 })}
                    </td>
                    <td className="text-right">
                      {rec.suggestedQuantity === null ? (
                        <span className="text-slate-400 dark:text-slate-500">—</span>
                      ) : (
                        <span>
                          {rec.suggestedQuantity.toLocaleString()}
                          <span className="ml-1 text-2xs text-slate-400 dark:text-slate-500">est.</span>
                        </span>
                      )}
                    </td>
                    <td className="text-slate-600 dark:text-slate-400">
                      {REASON_LABEL[rec.reason]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Reliability note when some estimates lack history */}
          {!recommendations.every((r) => r.dataReliable) && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Some suggestions lack sufficient recent sales history and are threshold-based estimates only.
            </p>
          )}
        </>
      )}
    </section>
  );
}
