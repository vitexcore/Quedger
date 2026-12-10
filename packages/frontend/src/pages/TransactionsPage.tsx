import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, type TransactionRow } from '../lib/api.js';
import { StatusBadge } from '../components/ui/StatusBadge.js';
import { Pagination } from '../components/ui/Pagination.js';
import { EmptyState, LoadingSpinner } from '../components/ui/EmptyState.js';
import { formatCurrency, formatDateTime } from '../lib/currency.js';

type EnvFilter = 'all' | 'test' | 'live';

export function TransactionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const committedSearch = searchParams.get('search') ?? '';

  const [search, setSearch]             = useState(committedSearch);
  const [envFilter, setEnvFilter]       = useState<EnvFilter>('all');
  const [transactions, setTransactions] = useState<TransactionRow[]>([]);
  const [meta, setMeta]                 = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState<string | null>(null);
  const [page, setPage]                 = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.transactions.list({ page, pageSize: 20, search: committedSearch || undefined });
    if (res.ok) {
      setTransactions(res.data.items);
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

  // Apply env filter client-side (the backend may not support it yet)
  const visibleTransactions = envFilter === 'all'
    ? transactions
    : transactions.filter((t) => (t.payment_env ?? 'test') === envFilter);

  return (
    <div className="space-y-5">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Transactions</h1>
        </div>
      </div>

      {/* ── Search bar + env filter ── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <form className="flex flex-col gap-2 sm:flex-row sm:max-w-md" onSubmit={submitSearch} role="search">
          <label className="sr-only" htmlFor="transactions-search">Search transactions</label>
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
              id="transactions-search"
              className="input pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order reference, payment status, or ID…"
              maxLength={100}
            />
          </div>
          <button type="submit" className="btn-secondary shrink-0">Search</button>
        </form>

        {/* Environment filter */}
        <div className="flex items-center gap-1.5" role="group" aria-label="Filter by payment environment">
          {(['all', 'test', 'live'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => { setEnvFilter(f); }}
              className={[
                'rounded-full px-3 py-1 text-xs font-semibold transition-colors',
                envFilter === f
                  ? f === 'live'
                    ? 'bg-green-600 text-white'
                    : f === 'test'
                      ? 'bg-amber-500 text-white'
                      : 'bg-slate-700 text-white dark:bg-slate-300 dark:text-slate-900'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
              ].join(' ')}
              aria-pressed={envFilter === f}
            >
              {f === 'all' ? 'All' : f === 'test' ? 'Test' : 'Live'}
            </button>
          ))}
        </div>
      </div>

      {/* ── Error ── */}
      {error && <div className="alert-error" role="alert">{error}</div>}

      {/* ── Loading ── */}
      {loading && <LoadingSpinner label="Loading transactions…" />}

      {/* ── Empty state ── */}
      {!loading && visibleTransactions.length === 0 && (
        <EmptyState
          title={committedSearch ? 'No matching transactions' : envFilter !== 'all' ? `No ${envFilter} transactions` : 'No transactions yet'}
          description={
            committedSearch
              ? `No transactions matched "${committedSearch}". Try another search.`
              : envFilter !== 'all'
                ? `No ${envFilter} mode transactions found.`
                : 'Payment records will appear here after customers complete QR checkout flows.'
          }
          icon={
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-10 w-10 text-slate-300 dark:text-slate-600">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
            </svg>
          }
        />
      )}

      {/* ── Transactions table ── */}
      {!loading && visibleTransactions.length > 0 && (
        <div className="table-wrapper">
          <table className="table">
            <thead>
              <tr>
                <th>Order ref</th>
                <th>Payment status</th>
                <th>Env</th>
                <th className="text-right">Amount</th>
                <th>Created</th>
                <th>Paid at</th>
              </tr>
            </thead>
            <tbody>
              {visibleTransactions.map((t) => (
                <tr key={t.id}>
                  <td className="font-mono text-xs">{t.order_reference}</td>
                  <td>
                    <StatusBadge status={t.status as Parameters<typeof StatusBadge>[0]['status']} />
                  </td>
                  <td>
                    <EnvBadge env={t.payment_env} />
                  </td>
                  <td className="text-right font-medium text-slate-900 dark:text-slate-100">
                    {formatCurrency(t.amount_cents, t.currency)}
                  </td>
                  <td className="whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                    {formatDateTime(t.created_at)}
                  </td>
                  <td className="whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                    {t.paid_at
                      ? formatDateTime(t.paid_at)
                      : <span className="text-slate-300 dark:text-slate-600">—</span>}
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

function EnvBadge({ env }: { env?: string }) {
  const isLive = env === 'live';
  return (
    <span
      className={[
        'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
        isLive
          ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
          : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
      ].join(' ')}
      aria-label={isLive ? 'Live payment' : 'Test payment'}
    >
      <span
        className={['h-1.5 w-1.5 rounded-full', isLive ? 'bg-green-500' : 'bg-amber-500'].join(' ')}
        aria-hidden="true"
      />
      {isLive ? 'Live' : 'Test'}
    </span>
  );
}
