import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, type OrderRow } from '../lib/api.js';
import { StatusBadge } from '../components/ui/StatusBadge.js';
import { Pagination } from '../components/ui/Pagination.js';
import { EmptyState, LoadingSpinner } from '../components/ui/EmptyState.js';
import { formatCurrency, formatDateTime } from '../lib/currency.js';

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const committedSearch = searchParams.get('search') ?? '';

  const [search, setSearch]   = useState(committedSearch);
  const [orders, setOrders]   = useState<OrderRow[]>([]);
  const [meta, setMeta]       = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [page, setPage]       = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.orders.list({ page, pageSize: 20, search: committedSearch || undefined });
    if (res.ok) {
      setOrders(res.data.items);
      setMeta(res.data.meta);
    } else {
      setError(res.message);
    }
    setLoading(false);
  }, [page, committedSearch]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setSearch(committedSearch); setPage(1); }, [committedSearch]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = search.trim();
    setSearchParams(value ? { search: value } : {});
  }

  return (
    <div className="space-y-5">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Orders</h1>
        </div>
      </div>

      {/* ── Search bar ── */}
      <form className="flex flex-col gap-2 sm:flex-row sm:max-w-md" onSubmit={submitSearch} role="search">
        <label className="sr-only" htmlFor="orders-search">Search orders</label>
        <div className="relative flex-1">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
          >
            <circle cx="11" cy="11" r="7" />
            <path strokeLinecap="round" d="m16 16 4 4" />
          </svg>
          <input
            id="orders-search"
            className="input pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reference, customer, or status…"
            maxLength={100}
          />
        </div>
        <button type="submit" className="btn-secondary shrink-0">Search</button>
      </form>

      {/* ── Error ── */}
      {error && <div className="alert-error" role="alert">{error}</div>}

      {/* ── Loading ── */}
      {loading && <LoadingSpinner label="Loading orders…" />}

      {/* ── Empty state ── */}
      {!loading && orders.length === 0 && (
        <EmptyState
          title={committedSearch ? 'No matching orders' : 'No orders yet'}
          description={
            committedSearch
              ? `No orders matched "${committedSearch}". Try another search.`
              : 'Customer orders will appear here once someone completes a QR checkout payment.'
          }
          icon={
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-10 w-10 text-slate-300 dark:text-slate-600">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
            </svg>
          }
        />
      )}

      {/* ── Orders table ── */}
      {!loading && orders.length > 0 && (
        <div className="table-wrapper">
          <table className="table">
            <thead>
              <tr>
                <th>Reference</th>
                <th>Customer</th>
                <th>Order status</th>
                <th className="text-right">Total</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="font-mono text-xs">{o.reference}</td>
                  <td>
                    <p className="font-medium text-slate-900 dark:text-slate-100 leading-snug">
                      {o.customer_name ?? <span className="text-slate-400 dark:text-slate-500">—</span>}
                    </p>
                    {o.customer_email && (
                      <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{o.customer_email}</p>
                    )}
                  </td>
                  <td>
                    <StatusBadge status={o.status as Parameters<typeof StatusBadge>[0]['status']} />
                  </td>
                  <td className="text-right font-medium text-slate-900 dark:text-slate-100">
                    {formatCurrency(o.total_cents, o.currency)}
                  </td>
                  <td className="whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                    {formatDateTime(o.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-6">
            <Pagination
              page={meta.page}
              totalPages={meta.totalPages}
              total={meta.total}
              pageSize={meta.pageSize}
              onPage={setPage}
            />
          </div>
        </div>
      )}
    </div>
  );
}
