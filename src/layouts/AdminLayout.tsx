import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowRight,
  BarChart3,
  BellRing,
  Check,
  ChefHat,
  ClipboardList,
  CreditCard,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  QrCode,
  Receipt,
  Search,
  Settings,
  ShoppingBag,
  Smartphone,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { DashboardMetrics, OrderRecord, RestaurantSettings, TableAlert } from '../types';
import { apiFetch, formatTimeOnly } from '../utils/api';
import {
  bindAudioUnlockListeners,
  isOrderSoundEnabled,
  playOrderArrivalChime,
  setOrderSoundEnabled,
} from '../utils/sound';

type BadgeKey = 'orders' | 'kitchen' | 'payments' | 'stock';

interface NavItemConfig {
  to: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  matchPrefixes?: string[];
  badgeKey?: BadgeKey;
}

interface NavGroupConfig {
  id: string;
  label: string;
  items: NavItemConfig[];
}

const NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'live_service',
    label: 'Live service',
    items: [
      { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, exact: true },
      { to: '/admin/orders', label: 'Orders', icon: ClipboardList, badgeKey: 'orders' },
      { to: '/admin/kitchen', label: 'Kitchen', icon: ChefHat, badgeKey: 'kitchen' },
      { to: '/admin/takeaway', label: 'Take away', icon: ShoppingBag },
    ],
  },
  {
    id: 'billing',
    label: 'Billing',
    items: [
      { to: '/admin/cashier', label: 'Cashier', icon: Receipt },
      { to: '/admin/payments', label: 'Payments', icon: CreditCard, badgeKey: 'payments' },
      { to: '/admin/history', label: 'Order history', icon: History },
    ],
  },
  {
    id: 'restaurant',
    label: 'Restaurant',
    items: [
      {
        to: '/admin/menu',
        label: 'Menu and categories',
        icon: UtensilsCrossed,
        matchPrefixes: ['/admin/menu', '/admin/categories'],
      },
      {
        to: '/admin/tables',
        label: 'Tables and QR',
        icon: QrCode,
        matchPrefixes: ['/admin/tables', '/admin/qr'],
      },
      { to: '/admin/stock', label: 'Dish availability', icon: Package, badgeKey: 'stock' },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    items: [{ to: '/admin/reports', label: 'Reports', icon: BarChart3 }],
  },
];

interface QuickJumpDestination {
  to: string;
  label: string;
  section: string;
  keywords: string;
  icon: LucideIcon;
  badgeKey?: BadgeKey;
}

const QUICK_JUMP_ITEMS: QuickJumpDestination[] = [
  { to: '/admin', label: 'Dashboard', section: 'Live service', keywords: 'home metrics kpi overview', icon: LayoutDashboard },
  { to: '/admin/orders', label: 'Orders', section: 'Live service', keywords: 'incoming accept reject triage', icon: ClipboardList, badgeKey: 'orders' },
  { to: '/admin/kitchen', label: 'Kitchen', section: 'Live service', keywords: 'cook prep display kds', icon: ChefHat, badgeKey: 'kitchen' },
  { to: '/admin/takeaway', label: 'Take away', section: 'Live service', keywords: 'parcel counter billing pos', icon: ShoppingBag },
  { to: '/admin/cashier', label: 'Cashier', section: 'Billing', keywords: 'bill invoice print cash upi', icon: Receipt },
  { to: '/admin/payments', label: 'Payments', section: 'Billing', keywords: 'transactions refund cash upi', icon: CreditCard, badgeKey: 'payments' },
  { to: '/admin/history', label: 'Order history', section: 'Billing', keywords: 'past archive completed orders', icon: History },
  { to: '/admin/menu', label: 'Menu and categories', section: 'Restaurant', keywords: 'dishes food prices photos', icon: UtensilsCrossed },
  { to: '/admin/categories', label: 'Categories', section: 'Restaurant', keywords: 'sections food groups', icon: UtensilsCrossed },
  { to: '/admin/tables', label: 'Tables and QR', section: 'Restaurant', keywords: 'dining seats occupancy', icon: QrCode },
  { to: '/admin/qr', label: 'QR code studio', section: 'Restaurant', keywords: 'stand print download qr code', icon: QrCode },
  { to: '/admin/stock', label: 'Dish availability', section: 'Restaurant', keywords: 'availability unavailable out of stock pause', icon: Package, badgeKey: 'stock' },
  { to: '/admin/customer', label: 'Customer Page', section: 'Restaurant', keywords: 'guest preview mobile menu', icon: Smartphone },
  { to: '/admin/reports', label: 'Reports', section: 'Insights', keywords: 'analytics gemini ai forecast sales', icon: BarChart3 },
  { to: '/admin/settings', label: 'Restaurant Settings', section: 'System', keywords: 'tax gst upi name logo language', icon: Settings },
];

const ROUTE_TITLES: { match: (path: string) => boolean; label: string }[] = [
  { match: (p) => p === '/admin', label: 'Dashboard' },
  { match: (p) => p.startsWith('/admin/orders'), label: 'Orders' },
  { match: (p) => p.startsWith('/admin/kitchen'), label: 'Kitchen' },
  { match: (p) => p.startsWith('/admin/takeaway'), label: 'Take away' },
  { match: (p) => p.startsWith('/admin/cashier'), label: 'Cashier' },
  { match: (p) => p.startsWith('/admin/payments'), label: 'Payments' },
  { match: (p) => p.startsWith('/admin/history'), label: 'Order history' },
  { match: (p) => p.startsWith('/admin/categories'), label: 'Categories' },
  { match: (p) => p.startsWith('/admin/menu'), label: 'Menu and categories' },
  { match: (p) => p.startsWith('/admin/qr'), label: 'QR Codes' },
  { match: (p) => p.startsWith('/admin/tables'), label: 'Tables and QR' },
  { match: (p) => p.startsWith('/admin/stock'), label: 'Dish availability' },
  { match: (p) => p.startsWith('/admin/customer'), label: 'Customer Page' },
  { match: (p) => p.startsWith('/admin/reports'), label: 'Reports' },
  { match: (p) => p.startsWith('/admin/settings'), label: 'Restaurant Settings' },
];

function getInitials(name?: string): string {
  const parts = (name || 'RO').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'RO';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function AdminLayout() {
  const { admin, authLoading, tempAuthBypass, socket, socketConnected, realtimeSupported, logout } =
    useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kaveri_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [quickJumpQuery, setQuickJumpQuery] = useState('');
  const [quickJumpIndex, setQuickJumpIndex] = useState(0);

  const [badgeCounts, setBadgeCounts] = useState<Record<BadgeKey, number>>({
    orders: 0,
    kitchen: 0,
    payments: 0,
    stock: 0,
  });
  const [restaurantSettings, setRestaurantSettings] = useState<RestaurantSettings | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isOrderSoundEnabled());
  const [tableAlerts, setTableAlerts] = useState<TableAlert[]>([]);

  const knownOrderIdsRef = useRef<Set<number> | null>(null);
  const knownOrderItemCountsRef = useRef<Map<number, number>>(new Map());
  const alertedOrderIdsRef = useRef<Set<number>>(new Set());
  const alertedTableCallIdsRef = useRef<Set<string>>(new Set());
  const quickJumpInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return bindAudioUnlockListeners();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('kaveri_sidebar_collapsed', sidebarCollapsed ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickJumpOpen((open) => !open);
      } else if (e.key === 'Escape') {
        setQuickJumpOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (quickJumpOpen) {
      setQuickJumpQuery('');
      setQuickJumpIndex(0);
      setTimeout(() => quickJumpInputRef.current?.focus(), 20);
    }
  }, [quickJumpOpen]);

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

  const notifyItemsAdded = useCallback(
    (order: OrderRecord & { newlyAddedCount?: number }) => {
      const oid = Number(order.id);
      const countLabel =
        order.newlyAddedCount && order.newlyAddedCount > 0
          ? `${order.newlyAddedCount} more item${order.newlyAddedCount === 1 ? '' : 's'}`
          : 'Additional dishes';
      knownOrderIdsRef.current?.add(oid);
      knownOrderItemCountsRef.current.set(oid, order.items?.length || 0);
      showToast(
        `${countLabel} added to ${order.order_number} (${order.table_name_snapshot})`,
        'info'
      );
      if (soundEnabled) {
        void playOrderArrivalChime();
      }
    },
    [showToast, soundEnabled]
  );

  const notifyTableAlert = useCallback(
    (alert: TableAlert) => {
      if (alertedTableCallIdsRef.current.has(alert.id)) return;
      alertedTableCallIdsRef.current.add(alert.id);
      const guestPart = alert.customerName ? ` (${alert.customerName})` : '';
      showToast(
        alert.type === 'BILL'
          ? `${alert.tableName}${guestPart} requested the bill!`
          : `${alert.tableName}${guestPart} is calling a waiter!`,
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
      apiFetch<{ alerts: TableAlert[] }>('/api/admin/table-alerts')
        .then((res) => {
          const openAlerts = res.alerts || [];
          setTableAlerts(openAlerts);
          if (detectNewOrders) {
            for (const al of openAlerts) {
              if (!alertedTableCallIdsRef.current.has(al.id)) {
                notifyTableAlert(al);
              }
            }
          } else {
            for (const al of openAlerts) {
              alertedTableCallIdsRef.current.add(al.id);
            }
          }
        })
        .catch(() => {});

      apiFetch<{ metrics: DashboardMetrics; recentOrders?: OrderRecord[] }>('/api/admin/dashboard')
        .then((d) => {
          setBadgeCounts({
            orders: d.metrics.newOrders || 0,
            kitchen: (d.metrics.acceptedOrders || 0) + (d.metrics.preparingOrders || 0),
            payments: d.metrics.pendingPaymentsCount || 0,
            stock: d.metrics.outOfStockCount || 0,
          });

          const recent = d.recentOrders || [];
          if (knownOrderIdsRef.current === null) {
            knownOrderIdsRef.current = new Set(recent.map((o) => Number(o.id)));
            for (const o of recent) {
              knownOrderItemCountsRef.current.set(Number(o.id), o.items?.length || 0);
            }
            return;
          }

          const unseenNew = recent.filter(
            (o) => !knownOrderIdsRef.current!.has(Number(o.id)) && o.overall_status === 'NEW'
          );
          const expandedOrders = recent.filter((o) => {
            const oid = Number(o.id);
            const prevCount = knownOrderItemCountsRef.current.get(oid);
            const currCount = o.items?.length || 0;
            return (
              knownOrderIdsRef.current!.has(oid) &&
              prevCount !== undefined &&
              currCount > prevCount &&
              o.overall_status !== 'REJECTED'
            );
          });

          for (const o of recent) {
            const oid = Number(o.id);
            knownOrderIdsRef.current.add(oid);
            knownOrderItemCountsRef.current.set(oid, o.items?.length || 0);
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
          } else if (detectNewOrders && expandedOrders.length > 0) {
            notifyItemsAdded(expandedOrders[0]);
          }
        })
        .catch(() => {});
    },
    [admin, notifyNewOrder, notifyItemsAdded, notifyTableAlert, showToast]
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
    if (!admin) return;
    const onStockUpdated = () => syncDashboardState(false);
    window.addEventListener('kaveri:stock-updated', onStockUpdated);
    return () => window.removeEventListener('kaveri:stock-updated', onStockUpdated);
  }, [admin, syncDashboardState]);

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
        setBadgeCounts((prev) => ({ ...prev, orders: prev.orders + 1 }));
        notifyNewOrder(order);
      } else {
        knownOrderIdsRef.current?.add(Number(order.id));
        syncDashboardState(false);
      }
    };
    const onItemsAdded = (order: OrderRecord & { newlyAddedCount?: number }) => {
      notifyItemsAdded(order);
      syncDashboardState(false);
    };
    const onOrderUpdated = () => syncDashboardState(false);
    const onPaymentUpdated = () => syncDashboardState(false);
    const onSettingsSocket = (nextSettings: RestaurantSettings) => {
      if (nextSettings) setRestaurantSettings(nextSettings);
    };
    const onTableAlert = (alert: TableAlert) => {
      setTableAlerts((prev) => [alert, ...prev.filter((a) => a.id !== alert.id)]);
      notifyTableAlert(alert);
    };
    const onTableAlertResolved = (alert: TableAlert) => {
      setTableAlerts((prev) => prev.filter((a) => a.id !== alert.id));
    };

    socket.on('order:new', onNewOrder);
    socket.on('order:items-added', onItemsAdded);
    socket.on('order:updated', onOrderUpdated);
    socket.on('payment:updated', onPaymentUpdated);
    socket.on('settings:updated', onSettingsSocket);
    socket.on('table:alert', onTableAlert);
    socket.on('table:alert-resolved', onTableAlertResolved);
    return () => {
      socket.off('order:new', onNewOrder);
      socket.off('order:items-added', onItemsAdded);
      socket.off('order:updated', onOrderUpdated);
      socket.off('payment:updated', onPaymentUpdated);
      socket.off('settings:updated', onSettingsSocket);
      socket.off('table:alert', onTableAlert);
      socket.off('table:alert-resolved', onTableAlertResolved);
    };
  }, [socket, notifyNewOrder, notifyItemsAdded, notifyTableAlert, syncDashboardState]);

  const handleAcknowledgeAlert = async (alertId: string) => {
    setTableAlerts((prev) => prev.filter((a) => a.id !== alertId));
    try {
      await apiFetch(`/api/admin/table-alerts/${encodeURIComponent(alertId)}/acknowledge`, {
        method: 'PATCH',
      });
    } catch {
      syncDashboardState(false);
    }
  };

  const filteredQuickJump = useMemo(() => {
    const q = quickJumpQuery.trim().toLowerCase();
    if (!q) return QUICK_JUMP_ITEMS;
    return QUICK_JUMP_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.section.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q)
    );
  }, [quickJumpQuery]);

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

  const pageTitle = ROUTE_TITLES.find((r) => r.match(location.pathname))?.label || 'Dashboard';

  const isNavItemActive = (item: NavItemConfig) => {
    if (item.exact) return location.pathname === item.to;
    if (item.matchPrefixes) {
      return item.matchPrefixes.some((prefix) => location.pathname.startsWith(prefix));
    }
    return location.pathname.startsWith(item.to);
  };

  const renderBadgePill = (badgeKey: BadgeKey, count: number) => {
    if (count <= 0) return null;
    if (badgeKey === 'orders') {
      return (
        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-500 text-white tabular-nums shrink-0">
          {count}
        </span>
      );
    }
    if (badgeKey === 'kitchen') {
      return (
        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sky-500 text-white tabular-nums shrink-0">
          {count}
        </span>
      );
    }
    if (badgeKey === 'payments') {
      return (
        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 tabular-nums shrink-0">
          {count}
        </span>
      );
    }
    return (
      <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 tabular-nums shrink-0">
        {count} off
      </span>
    );
  };

  const renderCollapsedDot = (badgeKey: BadgeKey, count: number) => {
    if (count <= 0) return null;
    const dotColor =
      badgeKey === 'orders'
        ? 'bg-rose-500'
        : badgeKey === 'kitchen'
          ? 'bg-sky-400'
          : 'bg-amber-400';
    return (
      <span
        className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-2 ring-[#0B1220] ${dotColor}`}
        aria-hidden="true"
      />
    );
  };

  const renderSidebar = (collapsed: boolean, isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full bg-[#0B1220] text-slate-200 border-r border-slate-800/80 select-none">
      {/* Brand Header + Collapse Control */}
      <div
        className={`h-16 border-b border-slate-800/70 flex items-center shrink-0 ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4 gap-2'
        }`}
      >
        {!collapsed ? (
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
        ) : null}

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Quick Search / Jump Trigger */}
      <div className={collapsed ? 'px-3 pt-3 pb-1 flex justify-center' : 'px-3.5 pt-3.5 pb-1'}>
        {collapsed ? (
          <button
            type="button"
            onClick={() => setQuickJumpOpen(true)}
            title="Search or jump to... (Ctrl+K)"
            aria-label="Search or jump to page"
            className="w-10 h-10 rounded-xl bg-slate-800/70 border border-slate-700/70 flex items-center justify-center text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <Search className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setSidebarOpen(false);
              setQuickJumpOpen(true);
            }}
            className="w-full px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/70 hover:bg-slate-800 hover:border-slate-600 flex items-center justify-between gap-2 text-xs text-slate-400 transition-colors"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="truncate">Search or jump to...</span>
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-700 text-[10px] font-mono text-slate-300 shrink-0">
              Ctrl K
            </kbd>
          </button>
        )}
      </div>

      {/* Grouped Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-3 no-scrollbar">
        {NAV_GROUPS.map((group, groupIdx) => (
          <div key={group.id} className="space-y-1">
            {collapsed ? (
              groupIdx > 0 ? <div className="border-t border-slate-800/90 my-2 mx-2" /> : null
            ) : (
              <p className="px-2.5 pt-1.5 pb-0.5 text-[11px] font-medium text-slate-400/80 tracking-wide">
                {group.label}
              </p>
            )}

            <div className="space-y-0.5">
              {group.items.map((item) => {
                const active = isNavItemActive(item);
                const Icon = item.icon;
                const count = item.badgeKey ? badgeCounts[item.badgeKey] : 0;

                if (collapsed) {
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      title={
                        item.badgeKey && count > 0
                          ? `${item.label} (${count})`
                          : item.label
                      }
                      aria-label={item.label}
                      className={`relative mx-auto w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${
                        active
                          ? 'bg-[#C84B0A] text-white'
                          : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                      }`}
                    >
                      <Icon className="w-[18px] h-[18px]" />
                      {item.badgeKey ? renderCollapsedDot(item.badgeKey, count) : null}
                    </Link>
                  );
                }

                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setSidebarOpen(false)}
                    className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                      active
                        ? 'bg-[#C84B0A] text-white'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badgeKey ? renderBadgePill(item.badgeKey, count) : null}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom User & Settings Footer */}
      <div className="p-3 border-t border-slate-800/80 shrink-0">
        {collapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            <Link
              to="/admin/settings"
              title="Restaurant Settings"
              aria-label="Restaurant Settings"
              className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${
                location.pathname.startsWith('/admin/settings')
                  ? 'bg-[#C84B0A] text-white'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <Settings className="w-[18px] h-[18px]" />
            </Link>
            {!tempAuthBypass ? (
              <button
                type="button"
                onClick={logout}
                title={`Sign Out (${admin.name})`}
                aria-label="Sign Out"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors"
              >
                <LogOut className="w-[18px] h-[18px]" />
              </button>
            ) : null}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-1 py-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 text-xs font-semibold text-white flex items-center justify-center shrink-0">
                {getInitials(admin.name)}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">{admin.name}</p>
                <p className="text-[11px] text-slate-400 truncate">{admin.email}</p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <Link
                to="/admin/settings"
                onClick={() => setSidebarOpen(false)}
                title="Restaurant Settings"
                aria-label="Restaurant Settings"
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                  location.pathname.startsWith('/admin/settings')
                    ? 'bg-[#C84B0A] text-white'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Settings className="w-4 h-4" />
              </Link>
              {!tempAuthBypass ? (
                <button
                  type="button"
                  onClick={logout}
                  title="Sign Out"
                  aria-label="Sign Out"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen no-print transition-all duration-200 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderSidebar(sidebarCollapsed, false)}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {sidebarOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] h-full z-10">
            {renderSidebar(false, true)}
          </aside>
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
                {pageTitle}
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

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {tableAlerts.length > 0 ? (
            <section
              aria-live="polite"
              className="rounded-xl border border-orange-300 bg-orange-50 px-4 py-3 space-y-2 no-print"
            >
              {tableAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white rounded-lg border border-orange-200 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0">
                      {alert.type === 'BILL' ? (
                        <Receipt className="w-4 h-4" />
                      ) : (
                        <BellRing className="w-4 h-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                        {alert.type === 'BILL'
                          ? `${alert.tableName} requested the bill`
                          : `${alert.tableName} called a waiter`}
                        {alert.customerName ? ` · ${alert.customerName}` : ''}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {alert.tableCode} · {formatTimeOnly(alert.createdAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {alert.type === 'BILL' ? (
                      <Link
                        to="/admin/cashier"
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-800 hover:bg-slate-50"
                      >
                        Open Cashier
                      </Link>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => handleAcknowledgeAlert(alert.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Done
                    </button>
                  </div>
                </div>
              ))}
            </section>
          ) : null}
          <Outlet />
        </main>
      </div>

      {/* Ctrl+K Quick Jump Command Palette */}
      {quickJumpOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-black/55 backdrop-blur-xs p-4 no-print"
          onClick={() => setQuickJumpOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={quickJumpInputRef}
                type="text"
                value={quickJumpQuery}
                onChange={(e) => {
                  setQuickJumpQuery(e.target.value);
                  setQuickJumpIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setQuickJumpIndex((i) =>
                      filteredQuickJump.length ? (i + 1) % filteredQuickJump.length : 0
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setQuickJumpIndex((i) =>
                      filteredQuickJump.length
                        ? (i - 1 + filteredQuickJump.length) % filteredQuickJump.length
                        : 0
                    );
                  } else if (e.key === 'Enter' && filteredQuickJump[quickJumpIndex]) {
                    e.preventDefault();
                    navigate(filteredQuickJump[quickJumpIndex].to);
                    setQuickJumpOpen(false);
                  }
                }}
                placeholder="Jump to orders, kitchen, take away, availability, reports..."
                className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setQuickJumpOpen(false)}
                className="px-2 py-1 rounded-md bg-slate-100 text-[11px] font-mono text-slate-500 hover:bg-slate-200"
              >
                ESC
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
              {filteredQuickJump.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No matching pages found.
                </div>
              ) : (
                filteredQuickJump.map((dest, idx) => {
                  const Icon = dest.icon;
                  const count = dest.badgeKey ? badgeCounts[dest.badgeKey] : 0;
                  const highlighted = idx === quickJumpIndex;
                  return (
                    <button
                      key={dest.to}
                      type="button"
                      onMouseEnter={() => setQuickJumpIndex(idx)}
                      onClick={() => {
                        navigate(dest.to);
                        setQuickJumpOpen(false);
                      }}
                      className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                        highlighted ? 'bg-orange-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            highlighted
                              ? 'bg-orange-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {dest.label}
                          </p>
                          <p className="text-[11px] text-slate-500">{dest.section}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {dest.badgeKey ? renderBadgePill(dest.badgeKey, count) : null}
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
