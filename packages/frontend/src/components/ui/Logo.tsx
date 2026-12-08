/**
 * Logo — renders the Quedger wordmark or the icon-only mark.
 *
 * Props
 * -----
 * variant  "wordmark" (default) | "icon"
 *   wordmark  — shows logo-wordmark-light.png in light mode,
 *               logo-wordmark-dark.png in dark mode.
 *   icon      — shows logo-icon.png (works on any background).
 *
 * className  Extra classes forwarded to the <img>.
 *
 * The correct file is chosen with a CSS `dark:` swap so it reacts to the
 * existing ThemeProvider without any JS logic here.
 */

interface LogoProps {
  variant?: 'wordmark' | 'icon';
  className?: string;
}

export function Logo({ variant = 'wordmark', className = '' }: LogoProps) {
  if (variant === 'icon') {
    return (
      <img
        src="/logos/logo-icon.png"
        alt="Quedger"
        className={className}
        draggable={false}
      />
    );
  }

  // Wordmark: swap light ↔ dark via two stacked images + CSS visibility.
  // The dark variant is hidden by default and shown when .dark is on <html>.
  return (
    <>
      {/* Light mode wordmark */}
      <img
        src="/logos/logo-wordmark-light.png"
        alt="Quedger"
        className={['dark:hidden', className].filter(Boolean).join(' ')}
        draggable={false}
      />
      {/* Dark mode wordmark */}
      <img
        src="/logos/logo-wordmark-dark.png"
        alt=""
        aria-hidden="true"
        className={['hidden dark:block', className].filter(Boolean).join(' ')}
        draggable={false}
      />
    </>
  );
}
