/**
 * PaymentEnvironmentContext — provides the active payment environment
 * to all dashboard components.
 *
 * Fetched once on mount (admin-only endpoint). Falls back to 'test' when
 * the user is not an admin or the endpoint is unavailable.
 * Never uses a client-side environment variable — environment comes from server.
 */

import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { api } from './api.js';
import type { PaymentEnvironment } from '@quedger/shared';

interface PaymentEnvContextValue {
  environment: PaymentEnvironment;
  isAdmin: boolean;
  loading: boolean;
  refresh: () => Promise<void>;
}

const PaymentEnvContext = createContext<PaymentEnvContextValue>({
  environment: 'test',
  isAdmin: false,
  loading: false,
  refresh: async () => {},
});

export function PaymentEnvProvider({ isAdmin, children }: { isAdmin: boolean; children: ReactNode }) {
  const [environment, setEnvironment] = useState<PaymentEnvironment>('test');
  const [loading, setLoading] = useState(isAdmin);

  const fetch = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    const res = await api.admin.getPaymentEnvironment();
    if (res.ok) setEnvironment(res.data.environment);
    setLoading(false);
  }, [isAdmin]);

  useEffect(() => { void fetch(); }, [fetch]);

  return (
    <PaymentEnvContext.Provider value={{ environment, isAdmin, loading, refresh: fetch }}>
      {children}
    </PaymentEnvContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePaymentEnv() {
  return useContext(PaymentEnvContext);
}
