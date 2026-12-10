/**
 * VerifyResetCodePage — step 2: enter the 6-digit code sent by email.
 *
 * On success, navigates to the new-password page with a short-lived reset token.
 * On cooldown/expiry, provides a resend link back to the forgot-password page.
 */
import { useState, type FormEvent, useRef, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ThemeToggle } from '../components/ui/ThemeToggle.tsx';
import { Logo } from '../components/ui/Logo.tsx';

export function VerifyResetCodePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const email: string = (location.state as { email?: string })?.email ?? '';

  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // If the user lands here directly without an email, send them back.
  if (!email) {
    return (
      <main id="main-content" className="flex min-h-screen items-center justify-center bg-surface-subtle dark:bg-slate-900 px-4">
        <div className="card max-w-md w-full text-center space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">No email address found. Please start over.</p>
          <Link to="/forgot-password" className="btn-primary block w-full">Request a reset code</Link>
        </div>
      </main>
    );
  }

  function handleCodeChange(value: string) {
    // Only digits, max 6 characters
    const sanitised = value.replace(/\D/g, '').slice(0, 6);
    setCode(sanitised);
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code from your email.');
      return;
    }

    setLoading(true);
    const res = await api.auth.verifyResetCode(email, code);
    setLoading(false);

    if (!res.ok) {
      setError(res.message);
      setCode('');
      inputRef.current?.focus();
      return;
    }

    // Verified — navigate to password reset with the short-lived token
    navigate('/reset-password/new', {
      state: { email, resetToken: res.data.resetToken },
      replace: true,
    });
  }

  // Mask all but last 4 chars of email for display
  const maskedEmail = email.includes('@')
    ? email.replace(/^(.{2})(.+)(@.+)$/, (_, a, _b, c) => `${a}${'•'.repeat(Math.min((_b as string).length, 6))}${c}`)
    : email;

  return (
    <main id="main-content" className="flex min-h-screen items-center justify-center bg-surface-subtle dark:bg-slate-900 px-4 py-8">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo variant="wordmark" className="mx-auto h-12 w-auto" />
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Enter your reset code</p>
        </div>

        <div className="card space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            A 6-digit code was sent to <strong className="text-slate-800 dark:text-slate-100">{maskedEmail}</strong>.
            It expires in 10 minutes.
          </p>

          {error && (
            <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label htmlFor="otp-code" className="label">6-digit code</label>
              <input
                id="otp-code"
                ref={inputRef}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="input text-center tracking-[0.4em] text-xl font-mono"
                value={code}
                onChange={(e) => handleCodeChange(e.target.value)}
                placeholder="000000"
                maxLength={6}
                aria-invalid={!!error}
                aria-describedby={error ? 'otp-error' : 'otp-hint'}
                disabled={loading}
                required
              />
              <p id="otp-hint" className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                Check your inbox — the code is valid for 10 minutes.
              </p>
            </div>

            <button type="submit" className="btn-primary w-full" disabled={loading || code.length < 6}>
              {loading ? 'Verifying…' : 'Verify code'}
            </button>
          </form>

          <div className="flex items-center justify-between pt-1 text-sm text-slate-500 dark:text-slate-400">
            <Link
              to="/forgot-password"
              state={{ email }}
              className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300"
            >
              Resend code
            </Link>
            <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300">
              Back to sign in
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
