import { usePaymentEnv } from '../../lib/paymentEnv.js';

export function PaymentEnvironmentBadge({ size = 'sm' }: { size?: 'xs' | 'sm' }) {
  const { environment, loading } = usePaymentEnv();

  if (loading) return null;

  const isLive = environment === 'live';
  const sizeClass = size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs';

  return (
    <span
      className={[
        'inline-flex items-center gap-1 rounded-full font-semibold tracking-wide uppercase',
        sizeClass,
        isLive
          ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
          : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
      ].join(' ')}
      aria-label={isLive ? 'Live mode active' : 'Test mode active'}
    >
      <span
        className={[
          'h-1.5 w-1.5 rounded-full',
          isLive ? 'bg-green-500' : 'bg-amber-500',
        ].join(' ')}
        aria-hidden="true"
      />
      {isLive ? 'Live' : 'Test'}
    </span>
  );
}
