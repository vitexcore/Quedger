import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth.tsx';
import { api } from '../lib/api.js';
import { PasswordInput } from '../components/ui/PasswordInput.tsx';
import { ThemeToggle } from '../components/ui/ThemeToggle.tsx';
import { Logo } from '../components/ui/Logo.tsx';

export function RegisterPage() {
  const { register, loading, error, clearError } = useAuth();
  const navigate = useNavigate();

  const [storeName, setStoreName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [payoutConsent, setPayoutConsent] = useState(false);
  const [payoutSetup, setPayoutSetup] = useState<{
    required: boolean;
    available: boolean;
    banks: Array<{ name: string; code: string }>;
  }>({ required: false, available: false, banks: [] });
  const [payoutSetupLoading, setPayoutSetupLoading] = useState(true);
  const [payoutSetupError, setPayoutSetupError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    api.auth.payoutSetup().then((res) => {
      if (!active) return;
      if (res.ok) {
        setPayoutSetup(res.data);
        if (res.data.required && !res.data.available) {
          setPayoutSetupError('Payout account setup is temporarily unavailable. Please try again later.');
        }
      } else {
        setPayoutSetup({ required: true, available: false, banks: [] });
        setPayoutSetupError(res.message);
      }
    }).catch(() => {
      if (!active) return;
      setPayoutSetup({ required: true, available: false, banks: [] });
      setPayoutSetupError('Payout setup could not be reached. Check your connection and try again.');
    }).finally(() => {
      if (active) setPayoutSetupLoading(false);
    });
    return () => { active = false; };
  }, []);

  function validate(): boolean {
    const errors: Record<string, string> = {};
    if (!storeName.trim()) errors.storeName = 'Store name is required.';
    else if (storeName.length > 120) errors.storeName = 'Store name must be 120 characters or fewer.';

    const emailRegex = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
    if (!email.trim()) errors.email = 'Email is required.';
    else if (!emailRegex.test(email)) errors.email = 'Enter a valid email address.';

    if (!password) errors.password = 'Password is required.';
    else if (password.length < 8) errors.password = 'Password must be at least 8 characters.';
    else if (password.length > 128) errors.password = 'Password must be 128 characters or fewer.';

    if (payoutSetup.required) {
      if (!payoutSetup.available) errors.payout = 'Payout account setup is unavailable.';
      if (!bankCode) errors.bankCode = 'Select your bank.';
      if (!/^\d{10}$/.test(accountNumber)) errors.accountNumber = 'Enter a valid 10-digit account number.';
      if (!accountName.trim()) errors.accountName = 'Enter the account holder name shown by your bank.';
      else if (accountName.trim().length > 120) errors.accountName = 'Account holder name must be 120 characters or fewer.';
      if (!payoutConsent) errors.payoutConsent = 'Confirm the settlement destination and fee arrangement.';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    clearError();
    if (!validate()) return;
    const ok = await register(email.trim(), password, storeName.trim(), payoutSetup.required ? {
      bankCode,
      accountNumber,
      accountName: accountName.trim(),
      consent: payoutConsent,
    } : undefined);
    if (ok) navigate('/dashboard', { replace: true });
  }

  return (
    <main id="main-content" className="flex min-h-screen items-center justify-center bg-surface-subtle dark:bg-slate-900 px-4 py-8">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo variant="wordmark" className="mx-auto h-12 w-auto" />
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Create your merchant account</p>
        </div>

        <div className="card">
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error && (
              <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="storeName" className="label">Store name</label>
              <input
                id="storeName"
                type="text"
                autoComplete="organization"
                className="input"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                aria-invalid={!!fieldErrors.storeName}
                aria-describedby={fieldErrors.storeName ? 'storeName-error' : undefined}
                disabled={loading}
                maxLength={120}
                required
              />
              {fieldErrors.storeName && (
                <p id="storeName-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.storeName}</p>
              )}
            </div>

            <div>
              <label htmlFor="email" className="label">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={!!fieldErrors.email}
                aria-describedby={fieldErrors.email ? 'email-error' : undefined}
                disabled={loading}
                required
              />
              {fieldErrors.email && (
                <p id="email-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.email}</p>
              )}
            </div>

            <div>
              <label htmlFor="password" className="label">Password</label>
              <PasswordInput
                id="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={!!fieldErrors.password}
                aria-describedby={fieldErrors.password ? 'password-error' : 'password-hint'}
                disabled={loading}
                minLength={8}
                required
              />
              {fieldErrors.password ? (
                <p id="password-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.password}</p>
              ) : (
                <p id="password-hint" className="mt-1 text-xs text-slate-400 dark:text-slate-500">Minimum 8 characters.</p>
              )}
            </div>

            {payoutSetup.required && (
              <fieldset className="space-y-4 rounded-xl border border-border p-4" disabled={loading || payoutSetupLoading || !payoutSetup.available}>
                <legend className="px-1 text-sm font-semibold text-slate-900 dark:text-slate-100">Merchant settlement account</legend>
                <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
                  Paystack verifies these details and creates a subaccount for your store. Quedger stores the subaccount reference, not your full account number. Paystack may hold the first settlement until it reviews the new subaccount.
                </p>
                {payoutSetupError && (
                  <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">{payoutSetupError}</p>
                )}
                <div>
                  <label htmlFor="bankCode" className="label">Bank</label>
                  <select id="bankCode" className="input" value={bankCode} onChange={(e) => setBankCode(e.target.value)} required aria-invalid={!!fieldErrors.bankCode}>
                    <option value="">Select a bank</option>
                    {payoutSetup.banks.map((bank) => <option key={bank.code} value={bank.code}>{bank.name}</option>)}
                  </select>
                  {fieldErrors.bankCode && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.bankCode}</p>}
                </div>
                <div>
                  <label htmlFor="accountNumber" className="label">10-digit account number</label>
                  <input id="accountNumber" inputMode="numeric" autoComplete="off" className="input" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))} maxLength={10} required aria-invalid={!!fieldErrors.accountNumber} />
                  {fieldErrors.accountNumber && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.accountNumber}</p>}
                </div>
                <div>
                  <label htmlFor="accountName" className="label">Account holder name</label>
                  <input id="accountName" autoComplete="name" className="input" value={accountName} onChange={(e) => setAccountName(e.target.value)} maxLength={120} required aria-describedby="accountName-help" aria-invalid={!!fieldErrors.accountName} />
                  <p id="accountName-help" className="mt-1 text-xs text-slate-500 dark:text-slate-400">Enter the name exactly as shown by your bank. Paystack checks it before creating the subaccount.</p>
                  {fieldErrors.accountName && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.accountName}</p>}
                </div>
                <label className="flex items-start gap-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
                  <input type="checkbox" className="mt-1" checked={payoutConsent} onChange={(e) => setPayoutConsent(e.target.checked)} required aria-invalid={!!fieldErrors.payoutConsent} />
                  <span>I confirm this account is the intended settlement destination. Paystack receives these bank details and routes settled payments to it. The merchant bears Paystack processing fees.</span>
                </label>
                {fieldErrors.payoutConsent && <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.payoutConsent}</p>}
              </fieldset>
            )}

            <button type="submit" className="btn-primary w-full" disabled={loading || payoutSetupLoading || (payoutSetup.required && !payoutSetup.available)}>
              {loading ? 'Creating account…' : payoutSetupLoading ? 'Loading registration details…' : 'Create account'}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500 dark:text-slate-400">
            Already have an account?{' '}
            <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300">
              Sign in
            </Link>
          </p>
        </div>

      </div>
    </main>
  );
}
