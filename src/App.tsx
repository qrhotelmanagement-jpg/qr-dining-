import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import AdminLayout from './layouts/AdminLayout';
import AdminLoginPage from './pages/admin/AdminLoginPage';
import CashierPage from './pages/admin/CashierPage';
import CategoriesMenuPage from './pages/admin/CategoriesMenuPage';
import CustomerPreviewPage from './pages/admin/CustomerPreviewPage';
import DashboardPage from './pages/admin/DashboardPage';
import KitchenPage from './pages/admin/KitchenPage';
import OrderHistoryPage from './pages/admin/OrderHistoryPage';
import OrdersPage from './pages/admin/OrdersPage';
import PaymentsPage from './pages/admin/PaymentsPage';
import ReportsPage from './pages/admin/ReportsPage';
import SettingsPage from './pages/admin/SettingsPage';
import StockPage from './pages/admin/StockPage';
import TablesAndQRPage from './pages/admin/TablesAndQRPage';
import TakeAwayPage from './pages/admin/TakeAwayPage';
import CustomerMenuPage from './pages/customer/CustomerMenuPage';
import CustomerTrackPage from './pages/customer/CustomerTrackPage';

function CustomerQrRedirect() {
  const { tableId = '' } = useParams();
  return <Navigate to={`/customer/${tableId}`} replace />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Default entry shows Admin Console only */}
            <Route path="/" element={<Navigate to="/admin" replace />} />

            {/* Dedicated Customer interface — accessible via scanned table QR URL or tracking token */}
            <Route path="/customer/:tableId" element={<CustomerMenuPage />} />
            <Route path="/qr/:tableId" element={<CustomerQrRedirect />} />
            <Route path="/menu/u/:tableId" element={<CustomerQrRedirect />} />
            <Route path="/track/:trackingToken" element={<CustomerTrackPage />} />

            {/* Unified Admin, Kitchen & Cashier Console */}
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<DashboardPage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="takeaway" element={<TakeAwayPage />} />
              <Route path="kitchen" element={<KitchenPage />} />
              <Route path="cashier" element={<CashierPage />} />
              <Route path="payments" element={<PaymentsPage />} />
              <Route path="qr" element={<TablesAndQRPage mode="qr" />} />
              <Route path="tables" element={<TablesAndQRPage mode="tables" />} />
              <Route path="customer" element={<CustomerPreviewPage />} />
              <Route path="categories" element={<CategoriesMenuPage mode="categories" />} />
              <Route path="menu" element={<CategoriesMenuPage mode="menu" />} />
              <Route path="stock" element={<StockPage />} />
              <Route path="history" element={<OrderHistoryPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>

            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  );
}
