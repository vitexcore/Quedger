import { useState, useEffect } from 'react';
import { api } from '../lib/api.js';
import { LoadingSpinner } from '../components/ui/EmptyState.js';
import type { Store } from '@quedger/shared';

// ---------------------------------------------------------------------------
// StoreSettingsPage — Stage 5 redesign
// Uses the shared design token classes (page-header, card, input, label,
// btn-primary) consistent with every other redesigned merchant page.
// All form fields, validation rules, API calls, and existing behaviour are
// preserved exactly.  No backend contract has been changed.
// ---------------------------------------------------------------------------

export function StoreSettingsPage() {
  const [store, setStore]                 = useState<Store | null>(null);
  const [loading, setLoading]             = useState(true);
  const [loadError, setLoadError]         = useState<string | null>(null);

  const [name, setName]                   = useState('');
  const [description, setDescription]     = useState('');
  const [contactEmail, setContactEmail]   = useState('');
  const [address, setAddress]             = useState('');
  const [defaultCurrency, setDefaultCurrency] = useState('NGN');

  const [saving, setSaving]       = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved]         = useState(false);

  useEffect(() => {
    let mounted = true;
    api.store.get().then((res) => {
      if (!mounted) return;
      if (res.ok) {
        const s = res.data;
        setStore(s);
        setName(s.name);
        setDescription(s.description ?? '');
        setContactEmail(s.contactEmail ?? '');
        setAddress(s.address ?? '');
        setDefaultCurrency(s.defaultCurrency);
      } else {
        setLoadError(res.message);
      }
      setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    setSaved(false);

    if (!name.trim()) {
      setSaveError('Store name is required.');
      return;
    }
    if (name.trim().length > 120) {
      setSaveError('Store name must be at most 120 characters.');
      return;
    }
    if (description.length > 1000) {
      setSaveError('Description must be at most 1000 characters.');
      return;
    }
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      setSaveError('Enter a valid contact email address.');
      return;
    }

    setSaving(true);
    const res = await api.store.update({
      name: name.trim(),
      description: description.trim() || null,
      contactEmail: contactEmail.trim() || null,
      address: address.trim() || null,
      defaultCurrency,
    });
    setSaving(false);

    if (res.ok) {
      setStore(res.data);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 3000);
    } else {
      setSaveError(res.message);
    }
  }

  // ── Storefront URL preview ────────────────────────────────────────────────
  const storefrontUrl = store?.slug
    ? `${window.location.origin}/store/${encodeURIComponent(store.slug)}`
    : null;

  return (
    <div className="space-y-6 max-w-2xl">

      {/* ── Page header ── */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Store Settings</h1>
          <p className="page-subtitle">
            Manage your store profile, contact details, and preferences.
          </p>
        </div>
      </div>

      {/* ── Loading ── */}
      {loading && <LoadingSpinner label="Loading settings…" />}

      {/* ── Load error ── */}
      {loadError && (
        <div className="alert-error" role="alert">{loadError}</div>
      )}

      {!loading && store && (
        <form onSubmit={handleSave} noValidate className="space-y-6">

          {/* ─── Store identity ─── */}
          <section className="card space-y-5" aria-labelledby="section-identity">
            <div>
              <h2 id="section-identity" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Store identity
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Your public display name and storefront URL.
              </p>
            </div>

            {/* Inline feedback */}
            {saveError && (
              <div className="alert-error" role="alert">{saveError}</div>
            )}
            {saved && (
              <div className="alert-success" role="status">
                Settings saved.
              </div>
            )}

            <div>
              <label className="label" htmlFor="s-name">
                Store name <span className="text-red-500" aria-hidden="true">*</span>
              </label>
              <input
                id="s-name"
                className="input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
                aria-describedby="s-name-hint"
                aria-required="true"
              />
              <p id="s-name-hint" className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                Shown to customers on your storefront and invoices.
              </p>
            </div>

            <div>
              <label className="label" htmlFor="s-slug">Store URL slug</label>
              <input
                id="s-slug"
                className="input cursor-not-allowed opacity-70"
                type="text"
                value={store.slug}
                readOnly
                disabled
                aria-describedby="s-slug-hint"
              />
              <p id="s-slug-hint" className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                Your permanent URL identifier — cannot be changed after registration.
              </p>
            </div>

            {storefrontUrl && (
              <div>
                <label className="label">Storefront URL</label>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 rounded-ctrl border border-border dark:border-slate-700 bg-surface-subtle dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-700 dark:text-slate-300 break-all select-all">
                    {storefrontUrl}
                  </code>
                  <a
                    href={storefrontUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary shrink-0"
                  >
                    <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
                      <path fillRule="evenodd" d="M4.25 5.5a.75.75 0 0 0-.75.75v8.5c0 .414.336.75.75.75h8.5a.75.75 0 0 0 .75-.75v-4a.75.75 0 0 1 1.5 0v4A2.25 2.25 0 0 1 12.75 17h-8.5A2.25 2.25 0 0 1 2 14.75v-8.5A2.25 2.25 0 0 1 4.25 4h5a.75.75 0 0 1 0 1.5h-5Z" clipRule="evenodd" />
                      <path fillRule="evenodd" d="M6.194 12.753a.75.75 0 0 0 1.06.053L16.5 4.44v2.81a.75.75 0 0 0 1.5 0v-4.5a.75.75 0 0 0-.75-.75h-4.5a.75.75 0 0 0 0 1.5h2.553l-9.056 8.194a.75.75 0 0 0-.053 1.06Z" clipRule="evenodd" />
                    </svg>
                    Open
                  </a>
                </div>
              </div>
            )}
          </section>

          {/* ─── Store description ─── */}
          <section className="card space-y-5" aria-labelledby="section-description">
            <div>
              <h2 id="section-description" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Description
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Visible to customers on your storefront.
              </p>
            </div>

            <div>
              <label className="label" htmlFor="s-desc">Store description</label>
              <textarea
                id="s-desc"
                className="input resize-y"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={1000}
                placeholder="Tell customers about your store…"
              />
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                {description.length} / 1000
              </p>
            </div>
          </section>

          {/* ─── Contact & address ─── */}
          <section className="card space-y-5" aria-labelledby="section-contact">
            <div>
              <h2 id="section-contact" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Contact &amp; address
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Used for customer communications and store information.
              </p>
            </div>

            <div>
              <label className="label" htmlFor="s-email">Contact email</label>
              <input
                id="s-email"
                className="input"
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                maxLength={254}
                placeholder="contact@yourstore.com"
                autoComplete="email"
              />
            </div>

            <div>
              <label className="label" htmlFor="s-address">Business address</label>
              <textarea
                id="s-address"
                className="input resize-y"
                rows={3}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                maxLength={500}
                placeholder="123 High Street, Lagos…"
              />
            </div>
          </section>

          {/* ─── Preferences ─── */}
          <section className="card space-y-5" aria-labelledby="section-prefs">
            <div>
              <h2 id="section-prefs" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Preferences
              </h2>
            </div>

            <div>
              <label className="label" htmlFor="s-currency">Default currency</label>
              <select
                id="s-currency"
                className="select max-w-xs"
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value)}
              >
                <option value="NGN">NGN — Nigerian Naira</option>
                <option value="GBP">GBP — British Pound</option>
                <option value="USD">USD — US Dollar</option>
                <option value="EUR">EUR — Euro</option>
              </select>
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                Applied to new products and checkout totals. Changing this does not convert existing
                product prices.
              </p>
            </div>
          </section>

          {/* ─── Account info + save ─── */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-border dark:border-slate-800 bg-surface-subtle dark:bg-slate-900/60 px-5 py-4">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Store ID:{' '}
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {store.id.substring(0, 8)}…
              </span>
            </p>
            <button
              type="submit"
              className="btn-primary"
              disabled={saving}
              aria-label={saving ? 'Saving changes…' : 'Save changes'}
            >
              {saving ? (
                <>
                  <svg aria-hidden="true" className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                  Saving…
                </>
              ) : (
                'Save changes'
              )}
            </button>
          </div>

        </form>
      )}
    </div>
  );
}
