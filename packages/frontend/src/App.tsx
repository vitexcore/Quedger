import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout.tsx';
import { ProtectedRoute } from './components/ProtectedRoute.tsx';
import { CartProvider } from './lib/cart.js';
import { useAuth } from './lib/auth.js';
import { PaymentEnvProvider } from './lib/paymentEnv.js';
import { LoginPage } from './pages/LoginPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.tsx';
import { VerifyResetCodePage } from './pages/VerifyResetCodePage.tsx';
import { ResetPasswordPage } from './pages/ResetPasswordPage.tsx';
import { MerchantQRPage } from './pages/MerchantQRPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { ProductsPage } from './pages/ProductsPage.tsx';
import { OrdersPage } from './pages/OrdersPage.tsx';
import { TransactionsPage } from './pages/TransactionsPage.tsx';
import { CheckoutPage } from './pages/CheckoutPage.tsx';
import { AssistantPage } from './pages/AssistantPage.tsx';
import { StoreSettingsPage } from './pages/StoreSettingsPage.tsx';
import { PaymentSettingsPage } from './pages/PaymentSettingsPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { StorefrontPage } from './pages/StorefrontPage.tsx';
import { CheckoutFormPage } from './pages/CheckoutFormPage.tsx';
import { PaymentPage } from './pages/PaymentPage.tsx';
import { PaymentConfirmPage } from './pages/PaymentConfirmPage.tsx';
import { CookieNotice } from './components/ui/CookieNotice.tsx';

function AuthenticatedApp() {
  const { user } = useAuth();
  return (
    <PaymentEnvProvider isAdmin={user?.role === 'admin'}>
      <AppLayout />
    </PaymentEnvProvider>
  );
}

export default function App() {
  return (
    <CartProvider>
      <>
      <a href="#main-content" className="skip-link sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-brand-700 focus:px-4 focus:py-3 focus:text-white">
        Skip to content
      </a>
      <Routes>
        {/* Auth routes — public, no auth required */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password/verify" element={<VerifyResetCodePage />} />
        <Route path="/reset-password/new" element={<ResetPasswordPage />} />

        {/* Redirect root to dashboard */}
        <Route path="/" element={<Navigate to="/dashboard" replace />} />

        {/* -----------------------------------------------------------
            Public customer routes — no auth, no AppLayout
        ----------------------------------------------------------- */}

        {/** Permanent merchant QR checkout landing page */}
        <Route path="/qr/:qrId" element={<MerchantQRPage />} />

        {/* -----------------------------------------------------------
            Public customer routes — no auth, no AppLayout
        ----------------------------------------------------------- */}

        {/** Customer storefront: browse products for a store */}
        <Route path="/store/:storeSlug" element={<StorefrontPage />} />

        {/** Customer checkout form: review cart + customer info */}
        <Route path="/store/:storeSlug/checkout" element={<CheckoutFormPage />} />

        {/** Payment status / QR code page */}
        <Route path="/payment/:token" element={<PaymentPage />} />

        {/** Dedicated mobile payment confirmation page — QR destination for second-device confirmation */}
        <Route path="/confirm/:token" element={<PaymentConfirmPage />} />

        {/** Paystack callback redirect — handled here too */}
        <Route path="/payment/callback" element={<PaymentPage />} />

        {/* -----------------------------------------------------------
            Merchant application shell — protected routes
        ----------------------------------------------------------- */}
        <Route
          element={
            <ProtectedRoute>
              <AuthenticatedApp />
            </ProtectedRoute>
          }
          handle={{ title: 'Quedger' }}
        >
          <Route path="/dashboard" element={<DashboardPage />} handle={{ title: 'Dashboard' }} />
          <Route path="/products" element={<ProductsPage />} handle={{ title: 'Products' }} />
          <Route path="/orders" element={<OrdersPage />} handle={{ title: 'Orders' }} />
          <Route path="/transactions" element={<TransactionsPage />} handle={{ title: 'Transactions' }} />
          <Route path="/checkout" element={<CheckoutPage />} handle={{ title: 'Checkout' }} />
          <Route path="/assistant" element={<AssistantPage />} handle={{ title: 'AI Assistant' }} />
          <Route path="/settings" element={<StoreSettingsPage />} handle={{ title: 'Store Settings' }} />
          <Route path="/settings/payment" element={<PaymentSettingsPage />} handle={{ title: 'Payment Settings' }} />
        </Route>

        {/* Catch-all */}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <CookieNotice />
      </>
    </CartProvider>
  );
}
