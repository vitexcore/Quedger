import type { ProductStatus, OrderStatus, PaymentStatus, SettlementStatus } from '@quedger/shared';

type AnyStatus = ProductStatus | OrderStatus | PaymentStatus | SettlementStatus | 'low_stock' | 'ok_stock' | 'out_of_stock' | 'inactive' | 'critical' | 'warning' | 'info';

const BADGE_CLASSES: Record<string, string> = {
  pending:          'badge-pending',
  confirmed:        'badge-confirmed',
  cancelled:        'badge-cancelled',
  refunded:         'badge-cancelled',
  active:           'badge-active',
  draft:            'badge-draft',
  archived:         'badge-archived',
  awaiting_payment: 'badge-awaiting_payment',
  paid:             'badge-paid',
  failed:           'badge-failed',
  expired:          'badge-expired',
  low_stock:        'badge-low_stock',
  ok_stock:         'badge-active',
  out_of_stock:     'badge-out_of_stock',
  inactive:         'badge-inactive',
  critical:         'badge-critical',
  warning:          'badge-warning',
  info:             'badge-info',
  incomplete:       'badge-info',
  verified:         'badge-confirmed',
};

const LABELS: Record<string, string> = {
  pending:          'Pending',
  confirmed:        'Confirmed',
  cancelled:        'Cancelled',
  refunded:         'Refunded',
  active:           'Active',
  draft:            'Draft',
  archived:         'Archived',
  awaiting_payment: 'Awaiting Payment',
  paid:             'Paid',
  failed:           'Failed',
  expired:          'Expired',
  low_stock:        'Low Stock',
  ok_stock:         'In Stock',
  out_of_stock:     'Out of Stock',
  inactive:         'Inactive',
  critical:         'Critical',
  warning:          'Warning',
  info:             'Info',
  incomplete:       'Incomplete',
  verified:         'Verified',
};

interface StatusBadgeProps {
  status: AnyStatus;
  label?: string;
}

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const cls = BADGE_CLASSES[status] ?? 'badge bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300';
  const text = label ?? LABELS[status] ?? status;
  return <span className={cls}>{text}</span>;
}
