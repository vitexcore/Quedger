import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { LoadingSpinner } from '../components/ui/EmptyState.js';
import { StatusBadge } from '../components/ui/StatusBadge.js';
import type { SettlementBanksResponse, SettlementVerification, Store } from '@quedger/shared';

// ---------------------------------------------------------------------------
// StoreSettingsPage — store profile + post-login settlement verification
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

  const [verification, setVerification] = useState<SettlementVerification | null>(null);
  const [banks, setBanks] = useState<SettlementBanksResponse | null>(null);
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [payoutConsent, setPayoutConsent] = useState(false);
  const [verifyContactEmail, setVerifyContactEmail] = useState('');
  const [verifyAddress, setVerifyAddress] = useState('');
  const [verifySubmitting, setVerifySubmitting] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyFieldErrors, setVerifyFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let mounted = true;
    Promise.all([
      api.store.get(),
      api.settlement.getVerification(),
      api.settlement.banks(),
    ]).then(([storeRes, verificationRes, banksRes]) => {
      if (!mounted) return;
      if (storeRes.ok) {
        const s = storeRes.data;
        setStore(s);
        setName(s.name);
        setDescription(s.description ?? '');
        setContactEmail(s.contactEmail ?? '');
        setAddress(s.address ?? '');
        setDefaultCurrency(s.defaultCurrency);
      } else {
        setLoadError(storeRes.message);
      }
      if (verificationRes.ok) {
        setVerification(verificationRes.data);
        setVerifyContactEmail(verificationRes.data.contactEmail ?? '');
        setVerifyAddress(verificationRes.data.address ?? '');
      }
      if (banksRes.ok) setBanks(banksRes.data);
      setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (window.location.hash !== '#merchant-verification') return;
    const el = document.getElementById('merchant-verification');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [loading]);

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

  function validateVerification(): boolean {
    const errors: Record<string, string> = {};
    if (!banks?.available) errors.payout = 'Settlement setup is temporarily unavailable.';
    if (!bankCode) errors.bankCode = 'Select your bank.';
    if (!/^\d{10}$/.test(accountNumber)) errors.accountNumber = 'Enter a valid 10-digit account number.';
    if (!accountName.trim()) errors.accountName = 'Enter the account holder name shown by your bank.';
    else if (accountName.trim().length > 120) errors.accountName = 'Account holder name must be 120 characters or fewer.';
    if (verifyContactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(verifyContactEmail.trim())) {
      errors.contactEmail = 'Enter a valid contact email address.';
    }
    if (verifyAddress.length > 500) errors.address = 'Address must be at most 500 characters.';
    if (!payoutConsent) errors.payoutConsent = 'Confirm the settlement destination and fee arrangement.';
    setVerifyFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleVerificationSubmit(e: React.FormEvent) {
    e.preventDefault();
    setVerifyError(null);
    if (!validateVerification()) return;

    setVerifySubmitting(true);
    const res = await api.settlement.submitVerification({
      bankCode,
      accountNumber,
      accountName: accountName.trim(),
      payoutConsent: true,
      contactEmail: verifyContactEmail.trim() || null,
      address: verifyAddress.trim() || null,
    });
    setVerifySubmitting(false);

    if (res.ok) {
      setVerification(res.data);
      setVerifyContactEmail(res.data.contactEmail ?? '');
      setVerifyAddress(res.data.address ?? '');
      setAccountNumber('');
      setAccountName('');
      setBankCode('');
      setPayoutConsent(false);
      setVerifyFieldErrors({});
      if (res.data.contactEmail !== undefined) setContactEmail(res.data.contactEmail ?? '');
      if (res.data.address !== undefined) setAddress(res.data.address ?? '');
    } else {
      setVerifyError(res.message);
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
            Manage your store profile, preferences, and merchant verification.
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

      {!loading && verification && (
        <section
          id="merchant-verification"
          className="card space-y-5 scroll-mt-6"
          aria-labelledby="section-verification"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="section-verification" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Merchant verification
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Add business contact details and a settlement bank account after login. Incomplete verification does not block ordinary account access.
              </p>
            </div>
            <StatusBadge
              status={verification.status}
              label={
                verification.status === 'incomplete' ? 'Incomplete'
                  : verification.status === 'pending' ? 'Pending review'
                    : verification.status === 'verified' ? 'Verified'
                      : verification.status === 'failed' ? 'Failed'
                        : undefined
              }
            />
          </div>

          <p className="text-sm leading-5 text-slate-600 dark:text-slate-300">{verification.message}</p>

      {verification.status === 'verified' ? (
            <div className="alert-success" role="status">
              Settlement account is verified. Quedger stores only the Paystack subaccount reference, not your full account number.
            </div>
          ) : (
            <form onSubmit={handleVerificationSubmit} noValidate className="space-y-4">
              {verifyError && (
                <div className="alert-error" role="alert">{verifyError}</div>
              )}
              {verifyFieldErrors.payout && (
                <div className="alert-warning" role="alert">{verifyFieldErrors.payout}</div>
              )}
              {!banks?.available && (
                <div className="alert-warning" role="status">
                  Settlement setup is temporarily unavailable. You can continue using your account and try again later.
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="v-contact">Business contact email</label>
                  <input
                    id="v-contact"
                    className="input"
                    type="email"
                    value={verifyContactEmail}
                    onChange={(e) => setVerifyContactEmail(e.target.value)}
                    maxLength={254}
                    autoComplete="email"
                    disabled={verifySubmitting || !banks?.available}
                    aria-invalid={!!verifyFieldErrors.contactEmail}
                  />
                  {verifyFieldErrors.contactEmail && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">{verifyFieldErrors.contactEmail}</p>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="v-address">Business address</label>
                  <textarea
                    id="v-address"
                    className="input resize-y"
                    rows={3}
                    value={verifyAddress}
                    onChange={(e) => setVerifyAddress(e.target.value)}
                    maxLength={500}
                    disabled={verifySubmitting || !banks?.available}
                    aria-invalid={!!verifyFieldErrors.address}
                  />
                  {verifyFieldErrors.address && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">{verifyFieldErrors.address}</p>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="v-bank">Bank</label>
                  <select
                    id="v-bank"
                    className="input"
                    value={bankCode}
                    onChange={(e) => setBankCode(e.target.value)}
                    required
                    disabled={verifySubmitting || !banks?.available}
                    aria-invalid={!!verifyFieldErrors.bankCode}
                  >
                    <option value="">Select a bank</option>
                    {(banks?.banks ?? []).map((bank) => (
                      <option key={bank.code} value={bank.code}>{bank.name}</option>
                    ))}
                  </select>
                  {verifyFieldErrors.bankCode && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">{verifyFieldErrors.bankCode}</p>
                  )}
                </div>
                <div>
                  <label className="label" htmlFor="v-account-number">10-digit account number</label>
                  <input
                    id="v-account-number"
                    className="input"
                    inputMode="numeric"
                    autoComplete="off"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    maxLength={10}
                    required
                    disabled={verifySubmitting || !banks?.available}
                    aria-invalid={!!verifyFieldErrors.accountNumber}
                  />
                  {verifyFieldErrors.accountNumber && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">{verifyFieldErrors.accountNumber}</p>
                  )}
                </div>
                <div>
                  <label className="label" htmlFor="v-account-name">Account holder name</label>
                  <input
                    id="v-account-name"
                    className="input"
                    autoComplete="name"
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    maxLength={120}
                    required
                    disabled={verifySubmitting || !banks?.available}
                    aria-describedby="v-account-name-help"
                    aria-invalid={!!verifyFieldErrors.accountName}
                  />
                  <p id="v-account-name-help" className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Enter the name exactly as shown by your bank. Paystack checks it before registering the settlement account.
                  </p>
                  {verifyFieldErrors.accountName && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">{verifyFieldErrors.accountName}</p>
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={payoutConsent}
                  onChange={(e) => setPayoutConsent(e.target.checked)}
                  required
                  disabled={verifySubmitting || !banks?.available}
                  aria-invalid={!!verifyFieldErrors.payoutConsent}
                />
                <span>
                  I confirm this account is the intended settlement destination. Paystack receives these bank details and routes settled payments to it. The merchant bears Paystack processing fees. Quedger does not store the full account number.
                </span>
              </label>
              {verifyFieldErrors.payoutConsent && (
                <p className="text-xs text-red-600 dark:text-red-400">{verifyFieldErrors.payoutConsent}</p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {verification.requiredForCheckout
                    ? 'Checkout settlement requires a verified account when enabled for this environment.'
                    : 'You can finish this later. Ordinary dashboard features remain available.'}
                </p>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={verifySubmitting || !banks?.available}
                >
                  {verifySubmitting ? 'Submitting…' : verification.hasSubaccount ? 'Update settlement account' : 'Submit for verification'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* ── Payment Settings link ── */}
      <section className="card space-y-3" aria-labelledby="payment-settings-link-title">
        <h2 id="payment-settings-link-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Payment Settings
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Manage payment environment (Test Mode / Live Mode) and view the environment change history.
        </p>
        <Link to="/settings/payment" className="btn-secondary text-sm inline-flex items-center gap-2">
          <span>Open Payment Settings</span>
          <span aria-hidden="true">→</span>
        </Link>
      </section>
    </div>
  );
}
