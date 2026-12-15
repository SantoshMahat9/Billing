import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { ErrorMessage } from './components/ErrorMessage';
import { SlowServerHint } from './components/SlowServerHint';
import { BillingPage } from './pages/BillingPage';
import { BillPage } from './pages/BillPage';
import { BillsPage } from './pages/BillsPage';
import { AdjustStockPage } from './pages/AdjustStockPage';
import { PurchaseFormPage } from './pages/PurchaseFormPage';
import { PurchasePage } from './pages/PurchasePage';
import { ReportsPage } from './pages/ReportsPage';
import { ReturnPage } from './pages/ReturnPage';
import { StockPage } from './pages/StockPage';
import { SupplierPage } from './pages/SupplierPage';
import { CustomerPage } from './pages/CustomerPage';
import { CustomersPage } from './pages/CustomersPage';
import { Layout } from './components/Layout';
import { useAuth, useSession } from './features/auth/AuthContext';
import { useI18n } from './i18n';
import { DevicesPage } from './pages/DevicesPage';
import { HomePage } from './pages/HomePage';
import { LabelsPage } from './pages/LabelsPage';
import { LoginPage } from './pages/LoginPage';
import { ProductFormPage } from './pages/ProductFormPage';
import { ProductsPage } from './pages/ProductsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StaffPage } from './pages/StaffPage';

function SignedInRoutes() {
  // Hiding screens is for convenience only; the server enforces permissions.
  const { can } = useSession();
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        {can('sales:create') && <Route path="billing" element={<BillingPage />} />}
        {can('sales:reprint') && <Route path="bills" element={<BillsPage />} />}
        {can('sales:create') && <Route path="bills/:id" element={<BillPage />} />}
        {can('returns:create') && <Route path="bills/:id/return" element={<ReturnPage />} />}
        {(can('purchases:create') || can('stock:adjust')) && <Route path="stock" element={<StockPage />} />}
        {can('purchases:create') && <Route path="stock/purchases/new" element={<PurchaseFormPage />} />}
        {can('purchases:create') && <Route path="stock/purchases/:id" element={<PurchasePage />} />}
        {can('purchases:create') && <Route path="stock/suppliers/:id" element={<SupplierPage />} />}
        {can('stock:adjust') && <Route path="stock/adjust" element={<AdjustStockPage />} />}
        {can('reports:view') && <Route path="reports" element={<ReportsPage />} />}
        {can('products:view') && <Route path="products" element={<ProductsPage />} />}
        {can('customers:view') && <Route path="customers" element={<CustomersPage />} />}
        {can('customers:view') && <Route path="customers/:id" element={<CustomerPage />} />}
        {can('products:manage') && can('prices:edit') && (
          <Route path="products/new" element={<ProductFormPage key="new" />} />
        )}
        {can('products:manage') && <Route path="products/:id" element={<ProductFormPage />} />}
        {can('products:manage') && <Route path="labels" element={<LabelsPage />} />}
        {can('products:view') && <Route path="devices" element={<DevicesPage />} />}
        {can('users:manage') && <Route path="staff" element={<StaffPage />} />}
        {can('settings:manage') && <Route path="settings" element={<SettingsPage />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  const { state, restore } = useAuth();
  const { t } = useI18n();

  if (state.status === 'loading') {
    return (
      <div className="mx-auto max-w-sm space-y-3 p-6">
        <p>{t('loading')}</p>
        <SlowServerHint waiting />
      </div>
    );
  }
  if (state.status === 'offline') {
    return (
      <div className="mx-auto max-w-sm space-y-3 p-6">
        <ErrorMessage error={state.error} />
        <button type="button" className="btn" onClick={() => void restore()}>
          {t('retry')}
        </button>
      </div>
    );
  }
  if (state.status === 'signedOut') return <LoginPage />;
  return (
    <BrowserRouter>
      <SignedInRoutes />
    </BrowserRouter>
  );
}
