import { useState, useEffect, useCallback, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { StatusBadge } from '../components/ui/StatusBadge.js';
import { Pagination } from '../components/ui/Pagination.js';
import { Modal } from '../components/ui/Modal.js';
import { EmptyState, LoadingSpinner } from '../components/ui/EmptyState.js';
import { formatDate } from '../lib/currency.js';
import type { Product } from '@quedger/shared';

function formatCurrency(cents: number, currency = 'NGN') {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency }).format(cents / 100);
}

const STATUS_OPTIONS = [
  { value: 'all',      label: 'All statuses' },
  { value: 'active',   label: 'Active' },
  { value: 'draft',    label: 'Draft' },
  { value: 'archived', label: 'Archived' },
];

interface ProductFormData {
  name: string;
  description: string;
  price_major: string;
  currency: string;
  status: string;
  stock_quantity: string;
  low_stock_threshold: string;
}

const EMPTY_FORM: ProductFormData = {
  name: '',
  description: '',
  price_major: '',
  currency: 'NGN',
  status: 'draft',
  stock_quantity: '0',
  low_stock_threshold: '5',
};

function productToForm(p: Product): ProductFormData {
  return {
    name: p.name,
    description: p.description,
    price_major: (p.priceCents / 100).toFixed(2),
    currency: p.currency,
    status: p.status,
    stock_quantity: String(p.stockQuantity),
    low_stock_threshold: String(p.lowStockThreshold),
  };
}

export function ProductsPage() {
  const [searchParams] = useSearchParams();
  const routeSearch = searchParams.get('search') ?? '';

  const [products, setProducts]       = useState<Product[]>([]);
  const [meta, setMeta]               = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [loading, setLoading]         = useState(true);
  const [error, setError]             = useState<string | null>(null);
  const [search, setSearch]           = useState(routeSearch);
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage]               = useState(1);

  const [modalOpen, setModalOpen]         = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm]                   = useState<ProductFormData>(EMPTY_FORM);
  const [formError, setFormError]         = useState<string | null>(null);
  const [saving, setSaving]               = useState(false);
  const savingRef                         = useRef(false);
  const createRequestRef                  = useRef<{ fingerprint: string; key: string } | null>(null);

  const [archiveTarget, setArchiveTarget] = useState<Product | null>(null);
  const [archiving, setArchiving]         = useState(false);
  const [deleteTarget, setDeleteTarget]   = useState<Product | null>(null);
  const [deleteError, setDeleteError]     = useState<string | null>(null);
  const [deleting, setDeleting]           = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.products.list({ page, pageSize: 20, search: search || undefined, status: statusFilter });
    if (res.ok) {
      setProducts(res.data.items);
      setMeta(res.data.meta);
    } else {
      setError(res.message);
    }
    setLoading(false);
  }, [page, search, statusFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [search, statusFilter]);
  useEffect(() => { setSearch(routeSearch); }, [routeSearch]);

  function openCreate() {
    setEditingProduct(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    createRequestRef.current = null;
    setModalOpen(true);
  }

  function openEdit(p: Product) {
    setEditingProduct(p);
    setForm(productToForm(p));
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSave() {
    if (savingRef.current) return;
    setFormError(null);
    const priceCents = Math.round(parseFloat(form.price_major) * 100);
    if (!form.name.trim())                            { setFormError('Product name is required.');              return; }
    if (isNaN(priceCents) || priceCents < 0)          { setFormError('Enter a valid price (e.g. 1500.00).');    return; }
    const stockQty  = parseInt(form.stock_quantity, 10);
    if (isNaN(stockQty) || stockQty < 0)              { setFormError('Stock quantity must be 0 or more.');      return; }
    const threshold = parseInt(form.low_stock_threshold, 10);
    if (isNaN(threshold) || threshold < 0)            { setFormError('Low stock threshold must be 0 or more.'); return; }

    setSaving(true);
    savingRef.current = true;
    let res;
    try {
      if (editingProduct) {
        res = await api.products.update(editingProduct.id, {
          name: form.name.trim(),
          description: form.description,
          price_cents: priceCents,
          currency: form.currency,
          status: form.status,
          low_stock_threshold: threshold,
        });
      } else {
        const payload = {
          name: form.name.trim(),
          description: form.description,
          price_cents: priceCents,
          currency: form.currency,
          status: form.status,
          stock_quantity: stockQty,
          low_stock_threshold: threshold,
        };
        const fingerprint = JSON.stringify(payload);
        const previous    = createRequestRef.current;
        const idempotencyKey = previous?.fingerprint === fingerprint ? previous.key : uuidv4();
        createRequestRef.current = { fingerprint, key: idempotencyKey };
        res = await api.products.create({ ...payload, idempotency_key: idempotencyKey });
      }
    } catch {
      setFormError('Could not reach the server. Your request may still have been saved; retrying will not create a duplicate.');
      return;
    } finally {
      setSaving(false);
      savingRef.current = false;
    }

    if (res.ok) {
      if (!editingProduct) createRequestRef.current = null;
      setModalOpen(false);
      load();
    } else if (!editingProduct && res.code === 'NETWORK_ERROR') {
      setFormError('We could not confirm whether the product was saved. Retry with this form open; duplicate prevention is enabled.');
    } else if (res.code === 'CSRF_ERROR' || res.code === 'CSRF_TOKEN_UNAVAILABLE') {
      setFormError('The security check could not be completed. No product was created; please try again.');
    } else {
      setFormError(res.message);
    }
  }

  async function handleArchive() {
    if (!archiveTarget) return;
    setArchiving(true);
    const res = await api.products.archive(archiveTarget.id);
    setArchiving(false);
    setArchiveTarget(null);
    if (res.ok) load();
  }

  async function handleDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const res = await api.products.remove(deleteTarget.id);
    setDeleting(false);
    if (res.ok) {
      setDeleteTarget(null);
      load();
    } else {
      setDeleteError(res.message);
    }
  }

  /* ─── Summary counts from loaded products ─── */
  const lowStockCount  = products.filter((p) => p.stockQuantity > 0 && p.stockQuantity <= p.lowStockThreshold).length;
  const outOfStockCount = products.filter((p) => p.stockQuantity === 0).length;

  return (
    <div className="space-y-5">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Products</h1>
          <p className="page-subtitle">Manage your store's product catalogue.</p>
        </div>
        <button type="button" className="btn-primary" onClick={openCreate}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          Add product
        </button>
      </div>

      {/* ── Summary chips ── */}
      {!loading && products.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <SummaryChip label="Total shown" value={meta.total} />
          <SummaryChip label="Low stock"   value={lowStockCount}   warn={lowStockCount > 0} />
          <SummaryChip label="Out of stock" value={outOfStockCount} warn={outOfStockCount > 0} />
        </div>
      )}

      {/* ── Search + filter bar ── */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-xs">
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
            type="search"
            className="input pl-9"
            placeholder="Search products…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search products"
          />
        </div>
        <select
          className="select sm:w-44"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
        >
          {STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>

      {/* ── Error ── */}
      {error && (
        <div className="alert-error" role="alert">{error}</div>
      )}

      {/* ── Loading ── */}
      {loading && <LoadingSpinner label="Loading products…" />}

      {/* ── Empty state ── */}
      {!loading && products.length === 0 && (
        <EmptyState
          title="No products found"
          description={
            search || statusFilter !== 'all'
              ? 'Try adjusting your search or filter.'
              : 'Add your first product to start building your catalogue.'
          }
          action={
            !search && statusFilter === 'all' ? (
              <button type="button" className="btn-primary" onClick={openCreate}>
                Add product
              </button>
            ) : undefined
          }
        />
      )}

      {/* ── Products table ── */}
      {!loading && products.length > 0 && (
        <div className="table-wrapper">
          <table className="table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Status</th>
                <th className="text-right">Price</th>
                <th className="text-right">Stock</th>
                <th>Last updated</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => {
                const isLow     = p.stockQuantity > 0 && p.stockQuantity <= p.lowStockThreshold;
                const isOut     = p.stockQuantity === 0;
                return (
                  <tr key={p.id}>
                    <td>
                      <p className="font-medium text-slate-900 dark:text-slate-100 leading-snug">{p.name}</p>
                      {p.description && (
                        <p className="mt-0.5 max-w-xs truncate text-xs text-slate-400 dark:text-slate-500">
                          {p.description}
                        </p>
                      )}
                    </td>
                    <td><StatusBadge status={p.status} /></td>
                    <td className="text-right font-medium text-slate-900 dark:text-slate-100">
                      {formatCurrency(p.priceCents, p.currency)}
                    </td>
                    <td className="text-right">
                      <span className={
                        isOut ? 'font-mono text-sm font-semibold text-red-700 dark:text-red-400'
                              : isLow ? 'font-mono text-sm font-semibold text-amber-700 dark:text-amber-400'
                              : 'font-mono text-sm text-slate-700 dark:text-slate-300'
                      }>
                        {p.stockQuantity}
                      </span>
                      {isLow && !isOut && (
                        <span className="ml-1.5 badge-low_stock text-2xs">low</span>
                      )}
                      {isOut && (
                        <span className="ml-1.5 badge-out_of_stock text-2xs">out</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap">
                      <time dateTime={p.updatedAt} className="text-slate-500 dark:text-slate-400">
                        {formatDate(p.updatedAt)}
                      </time>
                    </td>
                    <td className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          className="btn-ghost px-2.5 py-1 text-xs"
                          onClick={() => openEdit(p)}
                          aria-label={`Edit ${p.name}`}
                        >
                          Edit
                        </button>
                        {p.status !== 'archived' && (
                          <button
                            type="button"
                            className="btn-ghost px-2.5 py-1 text-xs text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                            onClick={() => setArchiveTarget(p)}
                            aria-label={`Archive ${p.name}`}
                          >
                            Archive
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-ghost px-2.5 py-1 text-xs text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                          onClick={() => { setDeleteTarget(p); setDeleteError(null); }}
                          aria-label={`Delete ${p.name}`}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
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

      {/* ── Add / Edit modal ── */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingProduct ? 'Edit product' : 'Add product'}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : editingProduct ? 'Save changes' : 'Create product'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && (
            <div className="alert-error" role="alert">{formError}</div>
          )}

          <div>
            <label className="label" htmlFor="prod-name">Name <span aria-hidden="true">*</span></label>
            <input
              id="prod-name"
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              maxLength={200}
              required
            />
          </div>

          <div>
            <label className="label" htmlFor="prod-desc">Description</label>
            <textarea
              id="prod-desc"
              className="input"
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              maxLength={2000}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label" htmlFor="prod-price">Price <span aria-hidden="true">*</span></label>
              <input
                id="prod-price"
                className="input"
                type="number"
                min="0"
                step="0.01"
                value={form.price_major}
                onChange={(e) => setForm({ ...form, price_major: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="prod-currency">Currency</label>
              <select
                id="prod-currency"
                className="select"
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
              >
                <option value="NGN">NGN</option>
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </div>
          </div>

          <div>
            <label className="label" htmlFor="prod-status">Status</label>
            <select
              id="prod-status"
              className="select"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
            >
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
            </select>
          </div>

          {!editingProduct && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label" htmlFor="prod-stock">Initial stock</label>
                <input
                  id="prod-stock"
                  className="input"
                  type="number"
                  min="0"
                  step="1"
                  value={form.stock_quantity}
                  onChange={(e) => setForm({ ...form, stock_quantity: e.target.value })}
                />
              </div>
              <div>
                <label className="label" htmlFor="prod-threshold">Low stock alert at</label>
                <input
                  id="prod-threshold"
                  className="input"
                  type="number"
                  min="0"
                  step="1"
                  value={form.low_stock_threshold}
                  onChange={(e) => setForm({ ...form, low_stock_threshold: e.target.value })}
                />
              </div>
            </div>
          )}

          {editingProduct && (
            <div>
              <label className="label" htmlFor="prod-threshold2">Low stock alert at</label>
              <input
                id="prod-threshold2"
                className="input"
                type="number"
                min="0"
                step="1"
                value={form.low_stock_threshold}
                onChange={(e) => setForm({ ...form, low_stock_threshold: e.target.value })}
              />
            </div>
          )}
        </div>
      </Modal>

      {/* ── Archive confirmation modal ── */}
      <Modal
        open={archiveTarget !== null}
        onClose={() => setArchiveTarget(null)}
        title="Archive product"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setArchiveTarget(null)}>
              Cancel
            </button>
            <button type="button" className="btn-danger" onClick={handleArchive} disabled={archiving}>
              {archiving ? 'Archiving…' : 'Archive product'}
            </button>
          </>
        }
      >
        <p className="text-sm text-slate-700 dark:text-slate-300">
          Archive <strong className="text-slate-900 dark:text-slate-100">{archiveTarget?.name}</strong>?
          It will be hidden from your catalogue but not deleted.
          You can restore it by editing and changing the status back to active.
        </p>
      </Modal>

      {/* ── Delete confirmation modal ── */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => { if (!deleting) { setDeleteTarget(null); setDeleteError(null); } }}
        title="Delete product"
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => { setDeleteTarget(null); setDeleteError(null); }}
              disabled={deleting}
            >
              Cancel
            </button>
            <button type="button" className="btn-danger" onClick={handleDelete} disabled={deleting}>
              {deleting ? 'Deleting…' : 'Delete permanently'}
            </button>
          </>
        }
      >
        {deleteError && (
          <div className="alert-error mb-3" role="alert">{deleteError}</div>
        )}
        <p className="text-sm text-slate-700 dark:text-slate-300">
          Permanently delete{' '}
          <strong className="text-slate-900 dark:text-slate-100">{deleteTarget?.name}</strong>?
          Existing order records keep their saved item details. Products with remaining stock or
          inventory adjustment history cannot be deleted; archive those instead.
        </p>
      </Modal>
    </div>
  );
}

/* ── Summary chip ── */
function SummaryChip({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div
      className={`metric-card ${warn ? 'border-amber-200 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-900/20' : ''}`}
      aria-label={`${label}: ${value}`}
    >
      <span className="metric-label">{label}</span>
      <p className={`text-2xl font-bold mt-1 ${warn ? 'text-amber-800 dark:text-amber-300' : 'metric-value'}`}>
        {value.toLocaleString()}
      </p>
    </div>
  );
}
