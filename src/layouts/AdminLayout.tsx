import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3,
  BellRing,
  ChefHat,
  ClipboardList,
  CreditCard,
  FolderKanban,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  Receipt,
  Settings,
  ShoppingBag,
  Smartphone,
  TableProperties,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { DashboardMetrics, OrderRecord, RestaurantSettings } from '../types';
import { apiFetch } from '../utils/api';
import {
  bindAudioUnlockListeners,
  isOrderSoundEnabled,
  playOrderArrivalChime,
  setOrderSoundEnabled,
} from '../utils/sound';

const NAV_ITEMS = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, exact: true },
  { to: '/admin/takeaway', label: 'Take Away Counter', icon: ShoppingBag },
  { to: '/admin/orders', label: 'Orders', icon: ClipboardList, badgeKey: 'newOrders' as const },
  { to: '/admin/kitchen', label: 'Kitchen Management', icon: ChefHat },
  { to: '/admin/cashier', label: 'Cashier & Billing', icon: Receipt },
  { to: '/admin/payments', label: 'Payment Management', icon: CreditCard },
  { to: '/admin/qr', label: 'QR Code Management', icon: QrCode },
  { to: '/admin/tables', label: 'Table Management', icon: TableProperties },
  { to: '/admin/customer', label: 'Customer Page', icon: Smartphone },
  { to: '/admin/categories', label: 'Category Management', icon: FolderKanban },
  { to: '/admin/menu', label: 'Food Menu Management', icon: UtensilsCrossed },
  { to: '/admin/history', label: 'Order History', icon: History },
  { to: '/admin/reports', label: 'Sales Analytics & Reports', icon: BarChart3 },
  { to: '/admin/settings', label: 'Restaurant Settings', icon: Settings },
];

export default function AdminLayout() {
  const { admin, authLoading, socket, socketConnected, realtimeSupported, logout } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [newOrdersCount, setNewOrdersCount] = useState(0);
  const [restaurantSettings, setRestaurantSettings] = useState<RestaurantSettings | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isOrderSoundEnabled());

  const knownOrderIdsRef = useRef<Set<number> | null>(null);
  const alertedOrderIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    return bindAudioUnlockListeners();
  }, []);

  const notifyNewOrder = useCallback(
    (order: OrderRecord) => {
      const oid = Number(order.id);
      if (alertedOrderIdsRef.current.has(oid)) return;
      alertedOrderIdsRef.current.add(oid);
      knownOrderIdsRef.current?.add(oid);

      const guestSuffix = order.customer_name ? ` (${order.customer_name})` : '';
      showToast(
        `New order ${order.order_number} from ${order.table_name_snapshot}${guestSuffix}`,
        'info'
      );
      if (soundEnabled) {
        void playOrderArrivalChime();
      }
    },
    [showToast, soundEnabled]
  );

  const syncDashboardState = useCallback(
    (detectNewOrders: boolean) => {
      if (!admin) return;
      apiFetch<{ metrics: DashboardMetrics; recentOrders?: OrderRecord[] }>('/api/admin/dashboard')
        .then((d) => {
          setNewOrdersCount(d.metrics.newOrders);
          const recent = d.recentOrders || [];
          if (knownOrderIdsRef.current === null) {
            knownOrderIdsRef.current = new Set(recent.map((o) => Number(o.id)));
            return;
          }

          const unseenNew = recent.filter(
            (o) => !knownOrderIdsRef.current!.has(Number(o.id)) && o.overall_status === 'NEW'
          );
          for (const o of recent) {
            knownOrderIdsRef.current.add(Number(o.id));
          }

          if (detectNewOrders && unseenNew.length > 0) {
            notifyNewOrder(unseenNew[0]);
            for (let i = 1; i < unseenNew.length; i++) {
              const extra = unseenNew[i];
              if (!alertedOrderIdsRef.current.has(Number(extra.id))) {
                alertedOrderIdsRef.current.add(Number(extra.id));
                showToast(
                  `New order ${extra.order_number} from ${extra.table_name_snapshot}`,
                  'info'
                );
              }
            }
          }
        })
        .catch(() => {});
    },
    [admin, notifyNewOrder, showToast]
  );

  useEffect(() => {
    if (!admin) return;
    apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings')
      .then((d) => {
        if (d.settings) setRestaurantSettings(d.settings);
      })
      .catch(() => {});
  }, [admin]);

  useEffect(() => {
    const onSettingsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<RestaurantSettings>).detail;
      if (detail) setRestaurantSettings(detail);
    };
    window.addEventListener('kaveri:settings-updated', onSettingsUpdated);
    return () => window.removeEventListener('kaveri:settings-updated', onSettingsUpdated);
  }, []);

  useEffect(() => {
    if (restaurantSettings?.name) {
      document.title = `${restaurantSettings.name} — Admin Console`;
    }
  }, [restaurantSettings?.name]);

  useEffect(() => {
    if (!admin) return;
    syncDashboardState(true);
  }, [admin, location.pathname, syncDashboardState]);

  useEffect(() => {
    if (!admin || socketConnected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncDashboardState(true);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [admin, socketConnected, syncDashboardState]);

  useEffect(() => {
    if (!socket) return;
    const onNewOrder = (order: OrderRecord) => {
      if (order.overall_status === 'NEW') {
        setNewOrdersCount((c) => c + 1);
        notifyNewOrder(order);
      } else {
        knownOrderIdsRef.current?.add(Number(order.id));
      }
    };
    const onOrderUpdated = () => {
      syncDashboardState(false);
    };
    const onSettingsSocket = (nextSettings: RestaurantSettings) => {
      if (nextSettings) setRestaurantSettings(nextSettings);
    };

    socket.on('order:new', onNewOrder);
    socket.on('order:updated', onOrderUpdated);
    socket.on('settings:updated', onSettingsSocket);
    return () => {
      socket.off('order:new', onNewOrder);
      socket.off('order:updated', onOrderUpdated);
      socket.off('settings:updated', onSettingsSocket);
    };
  }, [socket, notifyNewOrder, syncDashboardState]);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    setOrderSoundEnabled(next);
    if (next) {
      void playOrderArrivalChime(true);
      showToast('Order arrival chime enabled.', 'success');
    } else {
      showToast('Order arrival chime muted.', 'info');
    }
  };

  const handleTestSound = async () => {
    const played = await playOrderArrivalChime(true);
    if (!played) {
      showToast('Browser blocked audio. Tap anywhere on the page and try again.', 'error');
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6 text-sm text-slate-600">
        Opening Admin Console...
      </div>
    );
  }

  if (!admin) {
    return <Navigate to="/admin/login" replace />;
  }

  const currentNav = NAV_ITEMS.find((n) =>
    n.exact ? location.pathname === n.to : location.pathname.startsWith(n.to)
  );

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F172A] text-slate-200">
      <div className="h-16 px-5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <Link to="/admin" className="flex items-center gap-2.5 min-w-0">
          {restaurantSettings?.logo_url ? (
            <img
              src={restaurantSettings.logo_url}
              alt={restaurantSettings.name}
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-lg object-cover border border-slate-700 shrink-0"
            />
          ) : null}
          <span className="font-['Fraunces'] text-lg font-semibold text-white truncate">
            {restaurantSettings?.name || 'Kaveri Kitchen'}
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden text-slate-400 hover:text-white p-1"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const active = item.exact
            ? location.pathname === item.to
            : location.pathname.startsWith(item.to);
          const Icon = item.icon;
          const badge = item.badgeKey === 'newOrders' && newOrdersCount > 0 ? newOrdersCount : null;

          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setSidebarOpen(false)}
              className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                active
                  ? 'bg-orange-700 text-white'
                  : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {badge !== null ? (
                <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md bg-white text-slate-900 tabular-nums shrink-0">
                  {badge}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 space-y-3 shrink-0">
        <div className="text-xs">
          <p className="font-medium text-white truncate">{admin.name}</p>
          <p className="text-slate-400 truncate">{admin.email}</p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-slate-700 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {sidebarOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] h-full z-10">{sidebarContent}</aside>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
              className="lg:hidden w-10 h-10 rounded-xl border border-slate-200 flex items-center justify-center text-slate-700"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-xs text-slate-500">Admin Console /</p>
              <h1 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                {currentNav?.label || 'Dashboard'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-600 mr-1">
              <span
                className={`w-2 h-2 rounded-full ${
                  socketConnected ? 'bg-emerald-600' : realtimeSupported ? 'bg-amber-500' : 'bg-emerald-600'
                }`}
                aria-hidden="true"
              />
              {socketConnected ? 'Live Sync' : realtimeSupported ? 'Reconnecting' : 'Auto-Sync'}
            </span>

            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
              <button
                type="button"
                onClick={handleToggleSound}
                title={soundEnabled ? 'Mute new order sound' : 'Enable new order sound'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  soundEnabled
                    ? 'text-orange-800 bg-orange-50/70 hover:bg-orange-100/70'
                    : 'text-slate-500 hover:bg-slate-50'
                }`}
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-orange-700" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                )}
                <span className="hidden sm:inline">{soundEnabled ? 'Sound On' : 'Muted'}</span>
              </button>
              <button
                type="button"
                onClick={handleTestSound}
                title="Test order arrival chime"
                aria-label="Test order arrival chime"
                className="px-2 py-1.5 border-l border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
              >
                <BellRing className="w-3.5 h-3.5" />
              </button>
            </div>

            <Link
              to="/admin/takeaway"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700 transition-colors whitespace-nowrap"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Take Away</span>
            </Link>
            <Link
              to="/admin/customer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Customer Page</span>
            </Link>
            <Link
              to="/admin/qr"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Table QRs</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
