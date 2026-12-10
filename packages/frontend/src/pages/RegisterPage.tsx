import { useState, type FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth.tsx';
import { PasswordInput } from '../components/ui/PasswordInput.tsx';
import { ThemeToggle } from '../components/ui/ThemeToggle.tsx';
import { Logo } from '../components/ui/Logo.tsx';

export function RegisterPage() {
  const { register, loading, error, clearError } = useAuth();
  const navigate = useNavigate();

  const [storeName, setStoreName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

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

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    clearError();
    if (!validate()) return;
    const ok = await register(email.trim(), password, storeName.trim());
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

            <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">
              Settlement bank details are collected after sign-in under Store Settings → Merchant verification. They are not required to create an account.
            </p>

            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? 'Creating account…' : 'Create account'}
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
