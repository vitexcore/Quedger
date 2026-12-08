import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <main id="main-content" className="flex min-h-[65vh] items-center justify-center px-4 py-12">
      <section className="w-full max-w-xl rounded-2xl border border-border bg-white p-8 text-center shadow-card dark:border-slate-700 dark:bg-slate-800 sm:p-12" aria-labelledby="not-found-title">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-8 w-8">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9Z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 10h.01M15 10h.01M9 15c.8-.8 1.8-1.2 3-1.2s2.2.4 3 1.2" />
          </svg>
        </div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-brand-700 dark:text-brand-300">Error 404</p>
        <h1 id="not-found-title" className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">We can’t find that page</h1>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-slate-600 dark:text-slate-300">
          The link may be outdated, or the address may have a typo. Choose a place to continue.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link to="/dashboard" className="btn-primary">Go to dashboard</Link>
          <Link to="/products" className="btn-secondary">View products</Link>
        </div>
      </section>
    </main>
  );
}
