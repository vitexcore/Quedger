/**
 * ForgotPasswordPage — step 1: collect email and request a reset code.
 *
 * Security: never reveals whether an email is registered. The same success
 * message is shown regardless.
 */
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ThemeToggle } from '../components/ui/ThemeToggle.tsx';
import { Logo } from '../components/ui/Logo.tsx';

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  function validate(): boolean {
    const emailRegex = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
    if (!email.trim()) {
      setFieldError('Email is required.');
      return false;
    }
    if (!emailRegex.test(email.trim())) {
      setFieldError('Enter a valid email address.');
      return false;
    }
    setFieldError(null);
    return true;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!validate()) return;

    setLoading(true);
    const res = await api.auth.forgotPassword(email.trim());
    setLoading(false);

    if (!res.ok) {
      if (res.code === 'RESET_COOLDOWN') {
        // Cooldown — show countdown
        const secs = (res as unknown as { data?: { cooldownSeconds?: number } }).data?.cooldownSeconds ?? 60;
        setCooldownSeconds(secs);
        // Start decrementing
        const interval = setInterval(() => {
          setCooldownSeconds((s) => {
            if (s <= 1) { clearInterval(interval); return 0; }
            return s - 1;
          });
        }, 1000);
        setError(res.message);
        return;
      }
      if (res.code === 'RATE_LIMITED') {
        setError(res.message);
        return;
      }
      setError(res.message);
      return;
    }

    // Success — navigate to code verification, passing email in state
    navigate('/reset-password/verify', { state: { email: email.trim() }, replace: true });
  }

  return (
    <main id="main-content" className="flex min-h-screen items-center justify-center bg-surface-subtle dark:bg-slate-900 px-4 py-8">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Logo variant="wordmark" className="mx-auto h-12 w-auto" />
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">Reset your password</p>
        </div>

        <div className="card">
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Enter your account email. If it's registered, we'll send a 6-digit reset code.
              </p>

              {error && (
                <div role="alert" className="rounded-lg bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                  {error}
                  {cooldownSeconds > 0 && (
                    <span className="ml-1 tabular-nums">({cooldownSeconds}s)</span>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="fp-email" className="label">Email</label>
                <input
                  id="fp-email"
                  type="email"
                  autoComplete="email"
                  className="input"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setFieldError(null); setError(null); }}
                  aria-invalid={!!fieldError}
                  aria-describedby={fieldError ? 'fp-email-error' : undefined}
                  disabled={loading || cooldownSeconds > 0}
                  required
                />
                {fieldError && (
                  <p id="fp-email-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldError}</p>
                )}
              </div>

              <button
                type="submit"
                className="btn-primary w-full"
                disabled={loading || cooldownSeconds > 0}
              >
                {loading
                  ? 'Sending code…'
                  : cooldownSeconds > 0
                    ? `Resend available in ${cooldownSeconds}s`
                    : 'Send reset code'}
              </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-500 dark:text-slate-400">
            Remembered your password?{' '}
            <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
