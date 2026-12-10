/**
 * ResetPasswordPage — step 3 & 4: set new password and show success.
 *
 * Requires email + resetToken in location state from the verify step.
 * On success shows a confirmation and redirects to login.
 */
import { useState, type FormEvent, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { PasswordInput } from '../components/ui/PasswordInput.tsx';
import { ThemeToggle } from '../components/ui/ThemeToggle.tsx';
import { Logo } from '../components/ui/Logo.tsx';

type State = { email?: string; resetToken?: string };

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { email = '', resetToken = '' } = (location.state as State) ?? {};

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Auto-redirect to login 4 seconds after success
  useEffect(() => {
    if (!success) return;
    const t = setTimeout(() => navigate('/login', { replace: true }), 4000);
    return () => clearTimeout(t);
  }, [success, navigate]);

  // Guard: if no token, redirect to start
  if (!email || !resetToken) {
    return (
      <main id="main-content" className="flex min-h-screen items-center justify-center bg-surface-subtle dark:bg-slate-900 px-4">
        <div className="card max-w-md w-full text-center space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">Invalid or expired reset session. Please start over.</p>
          <Link to="/forgot-password" className="btn-primary block w-full">Start over</Link>
        </div>
      </main>
    );
  }

  function validate(): boolean {
    const errors: Record<string, string> = {};
    if (!password) errors.password = 'New password is required.';
    else if (password.length < 8) errors.password = 'Password must be at least 8 characters.';
    else if (password.length > 128) errors.password = 'Password must be 128 characters or fewer.';
    if (!confirm) errors.confirm = 'Please confirm your new password.';
    else if (password && confirm !== password) errors.confirm = 'Passwords do not match.';
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!validate()) return;

    setLoading(true);
    const res = await api.auth.resetPassword(email, resetToken, password);
    setLoading(false);

    if (!res.ok) {
      setError(res.message);
      return;
    }

    setSuccess(true);
  }

  if (success) {
    return (
      <main id="main-content" className="flex min-h-screen items-center justify-center bg-surface-subtle dark:bg-slate-900 px-4">
        <div className="absolute top-4 right-4"><ThemeToggle /></div>
        <div className="w-full max-w-md">
          <div className="mb-8 text-center">
            <Logo variant="wordmark" className="mx-auto h-12 w-auto" />
          </div>
          <div className="card space-y-5 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-100 dark:bg-green-900/40">
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="h-7 w-7 text-green-600 dark:text-green-400">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 0 1 0 1.414l-8 8a1 1 0 0 1-1.414 0l-4-4a1 1 0 0 1 1.414-1.414L8 12.586l7.293-7.293a1 1 0 0 1 1.414 0Z" clipRule="evenodd" />
              </svg>
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Password changed</h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                Your password has been updated. All existing sessions have been signed out.
                You'll be taken to the sign-in page in a moment.
              </p>
            </div>
            <Link to="/login" replace className="btn-primary block w-full">
              Sign in now
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main id="main-content" className="flex min-h-screen items-center justify-center bg-surface-subtle dark:bg-slate-900 px-4 py-8">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo variant="wordmark" className="mx-auto h-12 w-auto" />
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Create a new password</p>
        </div>

        <div className="card">
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {error && (
              <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="rp-password" className="label">New password</label>
              <PasswordInput
                id="rp-password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setFieldErrors((f) => ({ ...f, password: '' })); }}
                aria-invalid={!!fieldErrors.password}
                aria-describedby={fieldErrors.password ? 'rp-pw-error' : 'rp-pw-hint'}
                disabled={loading}
                minLength={8}
                required
              />
              {fieldErrors.password ? (
                <p id="rp-pw-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.password}</p>
              ) : (
                <p id="rp-pw-hint" className="mt-1 text-xs text-slate-400 dark:text-slate-500">Minimum 8 characters.</p>
              )}
            </div>

            <div>
              <label htmlFor="rp-confirm" className="label">Confirm new password</label>
              <PasswordInput
                id="rp-confirm"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => { setConfirm(e.target.value); setFieldErrors((f) => ({ ...f, confirm: '' })); }}
                aria-invalid={!!fieldErrors.confirm}
                aria-describedby={fieldErrors.confirm ? 'rp-confirm-error' : undefined}
                disabled={loading}
                required
              />
              {fieldErrors.confirm && (
                <p id="rp-confirm-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.confirm}</p>
              )}
            </div>

            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? 'Saving…' : 'Set new password'}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500 dark:text-slate-400">
            <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300">
              Back to sign in
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
