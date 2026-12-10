import { ThemeToggle } from '../ui/ThemeToggle.tsx';
import { Logo } from '../ui/Logo.js';
import { PaymentEnvironmentBadge } from '../ui/PaymentEnvironmentBadge.js';

interface TopbarProps {
  onMenuClick: () => void;
  sidebarOpen: boolean;
}

export function Topbar({ onMenuClick, sidebarOpen }: TopbarProps) {
  return (
    <header className="app-topbar sticky top-0 z-10 flex h-topbar shrink-0 items-center gap-3 border-b border-border bg-white px-4 lg:px-6 dark:bg-slate-900 dark:border-slate-800">
      {/* Logo icon — visible on mobile only, hidden on desktop where sidebar shows the wordmark */}
      <Logo variant="icon" className="h-8 w-8 lg:hidden" />

      <div className="ml-auto flex items-center gap-1.5">
        <PaymentEnvironmentBadge size="xs" />
        <ThemeToggle />

        {/* Hamburger — right side, mobile/tablet only */}
        <button
          type="button"
          className="btn-ghost p-2 lg:hidden"
          onClick={onMenuClick}
          aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={sidebarOpen}
          aria-controls="sidebar"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-5 w-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
      </div>
    </header>
  );
}
