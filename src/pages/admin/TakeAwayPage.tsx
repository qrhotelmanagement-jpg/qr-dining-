import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  ChefHat,
  Download,
  Minus,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  Smartphone,
  Trash2,
  User,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { Category, MenuItem, OrderRecord, RestaurantSettings } from '../../types';
import { apiFetch, downloadInvoicePdf, formatDateTime, formatINR, statusBadgeLabel } from '../../utils/api';

interface CartLine {
  item: MenuItem;
  quantity: number;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export default function TakeAwayPage() {
  const { socket } = useAuth();
  const { showToast } = useToast();

  const [categories, setCategories] = useState<Category[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [recentTakeAwayOrders, setRecentTakeAwayOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [viewTab, setViewTab] = useState<'pos' | 'recent'>('pos');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'all'>('all');
  const [search, setSearch] = useState('');
  const [showUnavailable, setShowUnavailable] = useState(false);

  // Cart & counter checkout state
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [discountInput, setDiscountInput] = useState('0');
  const [payOption, setPayOption] = useState<'Cash' | 'UPI' | 'Later'>('Cash');
  const [transactionRef, setTransactionRef] = useState('');
  const [sendToKitchen, setSendToKitchen] = useState(false);
  const [upiQrImg, setUpiQrImg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Completed / active printable bill
  const [activeOrder, setActiveOrder] = useState<OrderRecord | null>(null);
  const [layoutMode, setLayoutMode] = useState<'thermal' | 'a4'>('thermal');

  const loadData = useCallback(
    async (silent = false) => {
      try {
        const [catRes, menuRes, setRes, ordRes] = await Promise.all([
          apiFetch<{ categories: Category[] }>('/api/admin/categories'),
          apiFetch<{ items: MenuItem[] }>('/api/admin/menu'),
          apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings'),
          apiFetch<{ orders: OrderRecord[] }>('/api/admin/orders'),
        ]);
        setCategories(catRes.categories.filter((c) => c.is_active === 1));
        setMenuItems(menuRes.items);
        setSettings(setRes.settings);
        setRecentTakeAwayOrders(
          ordRes.orders.filter(
            (o) =>
              o.table_code_snapshot === 'TAKEAWAY' ||
              o.table_name_snapshot.toLowerCase() === 'take away'
          )
        );
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Failed to load Take Away menu.', 'error');
        }
      } finally {
        setLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!socket) return;
    const sync = () => loadData(true);
    socket.on('order:new', sync);
    socket.on('order:updated', sync);
    socket.on('payment:updated', sync);
    return () => {
      socket.off('order:new', sync);
      socket.off('order:updated', sync);
      socket.off('payment:updated', sync);
    };
  }, [socket, loadData]);

  const activeCategoryIds = useMemo(
    () => new Set(categories.map((c) => Number(c.id))),
    [categories]
  );

  const orderableItems = useMemo(
    () =>
      menuItems.filter(
        (m) =>
          m.is_active === 1 &&
          m.is_available === 1 &&
          activeCategoryIds.has(Number(m.category_id))
      ),
    [menuItems, activeCategoryIds]
  );

  const visibleMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((m) => {
      if (m.is_active !== 1 || !activeCategoryIds.has(Number(m.category_id))) return false;
      if (!showUnavailable && m.is_available !== 1) return false;
      if (selectedCategoryId !== 'all' && Number(m.category_id) !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return (
        m.name_en.toLowerCase().includes(q) ||
        m.name_ta.toLowerCase().includes(q) ||
        (m.category_name_en || '').toLowerCase().includes(q)
      );
    });
  }, [menuItems, activeCategoryIds, showUnavailable, selectedCategoryId, search]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const line of cart) {
      map.set(line.item.id, line.quantity);
    }
    return map;
  }, [cart]);

  const totals = useMemo(() => {
    const subtotal = roundMoney(
      cart.reduce((sum, line) => sum + Number(line.item.price) * line.quantity, 0)
    );
    const rawDiscount = Math.max(0, Number(discountInput) || 0);
    const discount = Math.min(roundMoney(rawDiscount), subtotal);
    const discountedSubtotal = roundMoney(subtotal - discount);
    const taxPercent = Number(settings?.tax_percent ?? 0);
    const servicePercent = Number(settings?.service_charge_percent ?? 0);
    const tax = roundMoney((discountedSubtotal * taxPercent) / 100);
    const serviceCharge = roundMoney((discountedSubtotal * servicePercent) / 100);
    const grandTotal = roundMoney(discountedSubtotal + tax + serviceCharge);
    const totalCount = cart.reduce((sum, l) => sum + l.quantity, 0);
    return {
      subtotal,
      discount,
      taxPercent,
      tax,
      servicePercent,
      serviceCharge,
      grandTotal,
      totalCount,
    };
  }, [cart, discountInput, settings]);

  useEffect(() => {
    if (payOption !== 'UPI' || !settings?.upi_id || totals.grandTotal <= 0) {
      setUpiQrImg('');
      return;
    }
    const upiUri = `upi://pay?pa=${encodeURIComponent(settings.upi_id)}&pn=${encodeURIComponent(
      settings.name
    )}&am=${totals.grandTotal.toFixed(2)}&cu=INR&tn=${encodeURIComponent('Take Away Order')}`;
    QRCode.toDataURL(upiUri, { width: 180, margin: 1 })
      .then(setUpiQrImg)
      .catch(() => setUpiQrImg(''));
  }, [payOption, settings, totals.grandTotal]);

  const addToCart = (item: MenuItem) => {
    if (item.is_available !== 1 || item.is_active !== 1) return;
    setCart((prev) => {
      const existing = prev.find((l) => l.item.id === item.id);
      if (existing) {
        return prev.map((l) =>
          l.item.id === item.id ? { ...l, quantity: Math.min(50, l.quantity + 1) } : l
        );
      }
      return [...prev, { item, quantity: 1 }];
    });
  };

  const updateCartQty = (menuItemId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) =>
          l.item.id === menuItemId ? { ...l, quantity: Math.min(50, l.quantity + delta) } : l
        )
        .filter((l) => l.quantity > 0)
    );
  };

  const removeFromCart = (menuItemId: number) => {
    setCart((prev) => prev.filter((l) => l.item.id !== menuItemId));
  };

  const applyDiscountPreset = (type: 'none' | '5pct' | '10pct' | 'flat50') => {
    if (type === 'none') {
      setDiscountInput('0');
    } else if (type === '5pct') {
      setDiscountInput(String(Math.round((totals.subtotal * 5) / 100)));
    } else if (type === '10pct') {
      setDiscountInput(String(Math.round((totals.subtotal * 10) / 100)));
    } else if (type === 'flat50') {
      setDiscountInput(String(Math.min(50, totals.subtotal)));
    }
  };

  const resetBuilder = () => {
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setSpecialInstructions('');
    setDiscountInput('0');
    setTransactionRef('');
    setActiveOrder(null);
  };

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const payNow = payOption !== 'Later';
      const res = await apiFetch<{ order: OrderRecord }>('/api/admin/takeaway/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: cart.map((l) => ({
            menuItemId: l.item.id,
            quantity: l.quantity,
          })),
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          specialInstructions: specialInstructions.trim(),
          discountAmount: totals.discount,
          payNow,
          paymentMethod: payOption === 'UPI' ? 'UPI' : 'Cash',
          transactionRef: transactionRef.trim(),
          sendToKitchen,
        }),
      });

      setActiveOrder(res.order);
      setCart([]);
      setCustomerName('');
      setCustomerPhone('');
      setSpecialInstructions('');
      setDiscountInput('0');
      setTransactionRef('');
      loadData(true);

      showToast(
        payNow
          ? `Take Away bill ${res.order.invoice?.invoice_number || res.order.order_number} settled via ${payOption}!`
          : `Take Away order ${res.order.order_number} created (Pay Later).`,
        'success'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to create Take Away bill.',
        'error'
      );
      loadData(true);
    } finally {
      setSubmitting(false);
    }
  };

  const activeInvoice = activeOrder?.invoice || null;
  const invRestaurant = activeInvoice
    ? (JSON.parse(activeInvoice.restaurant_snapshot_json || '{}') as Partial<RestaurantSettings>)
    : settings;
  const invItems = activeInvoice
    ? (JSON.parse(activeInvoice.items_snapshot_json || '[]') as {
        name_en: string;
        quantity: number;
        unit_price: number;
        line_total: number;
      }[])
    : (activeOrder?.items.map((i) => ({
        name_en: i.name_en_snapshot,
        quantity: i.quantity,
        unit_price: i.unit_price_snapshot,
        line_total: i.unit_price_snapshot * i.quantity,
      })) || []);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-12 rounded-xl bg-slate-200/70 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-96 rounded-2xl bg-slate-200/70 animate-pulse" />
          <div className="lg:col-span-5 h-96 rounded-2xl bg-slate-200/70 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-orange-600 text-white flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
                Take Away Counter &amp; Billing
              </h2>
              <p className="text-sm text-slate-600">
                Add available dishes, take Cash or UPI payment, and print the customer bill immediately.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <div className="inline-flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setViewTab('pos')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                viewTab === 'pos' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Counter POS
            </button>
            <button
              type="button"
              onClick={() => setViewTab('recent')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                viewTab === 'recent'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>Recent Take Away</span>
              <span
                className={`font-mono px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                  viewTab === 'recent' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {recentTakeAwayOrders.length}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Printable Bill View (shows right after checkout OR when inspecting a recent bill) */}
      {activeOrder ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
            <div className="flex items-start sm:items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5 sm:mt-0" />
              <div className="text-sm text-emerald-950">
                <p className="font-semibold">
                  Take Away {activeOrder.payment_status === 'Paid' ? 'Paid & Billed' : 'Order Created'} —{' '}
                  <span className="font-mono">{activeInvoice?.invoice_number || activeOrder.order_number}</span>
                </p>
                <p className="text-xs text-emerald-800 mt-0.5">
                  Order {activeOrder.order_number} · {formatINR(activeInvoice?.grand_total ?? activeOrder.grand_total)} ·{' '}
                  {activeOrder.payment_status === 'Paid'
                    ? `Paid via ${activeInvoice?.payment_method || 'Cash/UPI'}`
                    : 'Payment Pending (also visible in Cashier)'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-white border border-emerald-200 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setLayoutMode('thermal')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium ${
                    layoutMode === 'thermal' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  80mm Receipt
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('a4')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium ${
                    layoutMode === 'a4' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  A4 Bill
                </button>
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Bill
              </button>

              {activeInvoice ? (
                <button
                  type="button"
                  onClick={() => downloadInvoicePdf(activeInvoice, layoutMode)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  setActiveOrder(null);
                  setViewTab('pos');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" />
                New Take Away Order
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-100 p-5 sm:p-6 flex justify-center">
            <div
              className={`bg-white border border-slate-200 shadow-sm text-slate-900 ${
                layoutMode === 'thermal' ? 'w-[320px] p-5 font-mono text-xs' : 'w-full max-w-2xl p-8 text-sm'
              }`}
            >
              <div
                className={
                  layoutMode === 'thermal'
                    ? 'text-center space-y-1 pb-3 border-b border-dashed border-slate-300'
                    : 'flex justify-between items-start pb-5 border-b border-slate-200'
                }
              >
                <div>
                  <h4 className={layoutMode === 'thermal' ? 'text-sm font-bold' : 'text-xl font-bold'}>
                    {invRestaurant?.name || settings?.name || 'Restaurant'}
                  </h4>
                  <p className="text-[11px] text-slate-500">{invRestaurant?.address}</p>
                  <p className="text-[11px] text-slate-500">
                    {invRestaurant?.phone} {invRestaurant?.email ? `· ${invRestaurant.email}` : ''}
                  </p>
                </div>
                <div className={layoutMode === 'thermal' ? 'pt-2 text-[11px]' : 'text-right text-xs'}>
                  <p className="font-semibold">
                    {activeInvoice ? activeInvoice.invoice_number : 'TAKE AWAY BILL'}
                  </p>
                  <p>Order: {activeOrder.order_number}</p>
                  <p className="font-semibold">TAKE AWAY (COUNTER)</p>
                  {activeOrder.customer_name || activeOrder.customer_phone ? (
                    <p>
                      Guest: {activeOrder.customer_name}
                      {activeOrder.customer_phone ? ` (${activeOrder.customer_phone})` : ''}
                    </p>
                  ) : null}
                  <p>{formatDateTime(activeInvoice?.created_at || activeOrder.created_at)}</p>
                </div>
              </div>

              <div className="py-4 space-y-2 border-b border-dashed border-slate-300">
                {invItems.map((item, idx) => (
                  <div key={idx} className="flex justify-between gap-3">
                    <span className="flex-1">
                      {item.name_en} × {item.quantity}{' '}
                      <span className="text-slate-400">(@{formatINR(item.unit_price)})</span>
                    </span>
                    <span className="font-mono tabular-nums shrink-0">{formatINR(item.line_total)}</span>
                  </div>
                ))}
              </div>

              <div className="py-3 space-y-1">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatINR(activeOrder.subtotal)}</span>
                </div>
                {activeOrder.discount_amount > 0 ? (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">-{formatINR(activeOrder.discount_amount)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between">
                  <span>Tax ({activeOrder.tax_percent_snapshot}%)</span>
                  <span className="font-mono tabular-nums">{formatINR(activeOrder.tax_amount)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Service Charge ({activeOrder.service_charge_percent_snapshot}%)</span>
                  <span className="font-mono tabular-nums">
                    {formatINR(activeOrder.service_charge_amount)}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-base pt-2 border-t border-slate-200">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">{formatINR(activeOrder.grand_total)}</span>
                </div>
              </div>

              <div className="pt-3 border-t border-dashed border-slate-300 text-center space-y-1 text-[11px] text-slate-600">
                <p>
                  Payment: {activeInvoice?.payment_method || 'Unpaid'} ({activeOrder.payment_status})
                </p>
                <p>{invRestaurant?.invoice_footer || 'Thank you for your visit!'}</p>
              </div>
            </div>
          </div>
        </div>
      ) : viewTab === 'recent' ? (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden no-print">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Recent Take Away Bills</h3>
              <p className="text-xs text-slate-500">Click any order to view, print, or download its bill.</p>
            </div>
            <button
              type="button"
              onClick={() => setViewTab('pos')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
            >
              <Plus className="w-3.5 h-3.5" />
              New Take Away
            </button>
          </div>

          {recentTakeAwayOrders.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No Take Away orders yet. Switch to Counter POS to create your first Take Away bill.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Order / Bill #</th>
                    <th className="py-3 px-4 font-medium">Customer</th>
                    <th className="py-3 px-4 font-medium">Dishes</th>
                    <th className="py-3 px-4 font-medium">Time</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Payment</th>
                    <th className="py-3 px-4 font-medium text-right">Total</th>
                    <th className="py-3 px-4 font-medium text-right">Bill</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentTakeAwayOrders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-mono text-xs font-semibold text-slate-900">{o.order_number}</p>
                        {o.invoice ? (
                          <p className="font-mono text-[11px] text-slate-500">{o.invoice.invoice_number}</p>
                        ) : null}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {o.customer_name || o.customer_phone ? (
                          <>
                            <p className="font-medium text-slate-900">{o.customer_name || 'Walk-in'}</p>
                            {o.customer_phone ? <p className="text-slate-500">{o.customer_phone}</p> : null}
                          </>
                        ) : (
                          <span className="text-slate-400">Walk-in</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                        {o.items.map((i) => `${i.name_en_snapshot} ×${i.quantity}`).join(', ')}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                        {formatDateTime(o.created_at)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-700">
                        {statusBadgeLabel(o.overall_status)}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded font-semibold ${
                            o.payment_status === 'Paid'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {o.payment_status}
                          {o.invoice?.payment_method && o.payment_status === 'Paid'
                            ? ` · ${o.invoice.payment_method}`
                            : ''}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-right font-semibold text-slate-900 tabular-nums">
                        {formatINR(o.grand_total)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setActiveOrder(o)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          View / Print
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Main Counter POS View */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start no-print">
          {/* Left Pane: Available Dishes Picker */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search available dishes..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showUnavailable}
                    onChange={(e) => setShowUnavailable(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  Show out-of-stock
                </label>
              </div>

              {/* Category Filter Bar */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                    selectedCategoryId === 'all'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  All Available ({orderableItems.length})
                </button>
                {categories.map((cat) => {
                  const availCount = orderableItems.filter(
                    (i) => Number(i.category_id) === Number(cat.id)
                  ).length;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategoryId(Number(cat.id))}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                        selectedCategoryId === Number(cat.id)
                          ? 'bg-orange-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {cat.name_en} ({availCount})
                    </button>
                  );
                })}
              </div>
            </div>

            {visibleMenu.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                No matching dishes available. Try clearing the search or checking Menu Management.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {visibleMenu.map((item) => {
                  const qtyInCart = cartQtyMap.get(item.id) || 0;
                  const available = item.is_available === 1;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl border bg-white p-3.5 flex flex-col justify-between gap-3 transition-shadow ${
                        qtyInCart > 0
                          ? 'border-orange-500 ring-1 ring-orange-500/20 shadow-xs'
                          : available
                            ? 'border-slate-200 hover:border-slate-300'
                            : 'border-slate-200 opacity-60 bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        {item.image_url ? (
                          <img
                            src={item.image_url}
                            alt={item.name_en}
                            referrerPolicy="no-referrer"
                            className="w-14 h-14 rounded-xl object-cover border border-slate-100 shrink-0"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-xl bg-orange-50 text-orange-700 flex items-center justify-center shrink-0 text-xs font-bold">
                            {item.name_en.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <h4 className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                            {item.name_en}
                          </h4>
                          {item.name_ta ? (
                            <p className="text-[11px] text-slate-500 truncate">{item.name_ta}</p>
                          ) : null}
                          <p className="font-mono text-sm font-bold text-slate-950 mt-1 tabular-nums">
                            {formatINR(item.price)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span className="text-[11px] text-slate-500 truncate">
                          {item.category_name_en || 'Dish'}
                        </span>

                        {!available ? (
                          <span className="px-2 py-1 rounded-lg bg-slate-200 text-slate-600 text-[11px] font-semibold">
                            Unavailable
                          </span>
                        ) : qtyInCart > 0 ? (
                          <div className="inline-flex items-center gap-1.5 bg-orange-50 border border-orange-200 rounded-xl px-1.5 py-1">
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.id, -1)}
                              aria-label={`Remove one ${item.name_en}`}
                              className="w-6 h-6 rounded-lg bg-white text-slate-800 hover:bg-slate-100 flex items-center justify-center border border-orange-200"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="font-mono text-xs font-bold text-orange-950 w-5 text-center tabular-nums">
                              {qtyInCart}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(item.id, 1)}
                              aria-label={`Add one ${item.name_en}`}
                              className="w-6 h-6 rounded-lg bg-orange-600 text-white hover:bg-orange-700 flex items-center justify-center"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => addToCart(item)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Pane: Bill Builder & Payment */}
          <form
            onSubmit={handleCheckout}
            className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white overflow-hidden lg:sticky lg:top-20"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-orange-600" />
                <h3 className="text-sm font-bold text-slate-900">Take Away Bill</h3>
              </div>
              {cart.length > 0 ? (
                <button
                  type="button"
                  onClick={resetBuilder}
                  className="text-xs font-medium text-red-600 hover:underline"
                >
                  Clear All
                </button>
              ) : (
                <span className="font-mono text-xs text-slate-500">0 items</span>
              )}
            </div>

            <div className="p-5 space-y-4">
              {/* Optional Customer Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Customer Name (optional)
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Walk-in Guest"
                      maxLength={80}
                      className="w-full pl-8 pr-2.5 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Phone Number (optional)
                  </label>
                  <input
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                    maxLength={24}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              {/* Cart Items */}
              {cart.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center text-xs text-slate-500">
                  Select available dishes from the left to build this Take Away bill.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto pr-1">
                  {cart.map(({ item, quantity }) => (
                    <div key={item.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 truncate">{item.name_en}</p>
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {formatINR(item.price)} × {quantity} ={' '}
                          <span className="font-semibold text-slate-800">
                            {formatINR(Number(item.price) * quantity)}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.id, -1)}
                          className="w-6 h-6 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 flex items-center justify-center"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="font-mono text-xs font-semibold w-5 text-center tabular-nums">
                          {quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.id, 1)}
                          className="w-6 h-6 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 flex items-center justify-center"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFromCart(item.id)}
                          aria-label={`Remove ${item.name_en}`}
                          className="w-6 h-6 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center ml-0.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Packing Note */}
              <input
                type="text"
                value={specialInstructions}
                onChange={(e) => setSpecialInstructions(e.target.value)}
                placeholder="Packing note (e.g. Extra raita, less spicy)..."
                maxLength={200}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
              />

              {/* Discount & Totals */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <span className="font-medium text-slate-700">Discount (₹)</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={totals.subtotal}
                      step="1"
                      value={discountInput}
                      onChange={(e) => setDiscountInput(e.target.value)}
                      className="w-20 px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs text-right tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => applyDiscountPreset('none')}
                      className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] hover:bg-slate-100"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDiscountPreset('5pct')}
                      className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] hover:bg-slate-100"
                    >
                      5%
                    </button>
                    <button
                      type="button"
                      onClick={() => applyDiscountPreset('10pct')}
                      className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] hover:bg-slate-100"
                    >
                      10%
                    </button>
                  </div>
                </div>

                <div className="flex justify-between text-slate-600">
                  <span>Subtotal ({totals.totalCount} items)</span>
                  <span className="font-mono tabular-nums">{formatINR(totals.subtotal)}</span>
                </div>
                {totals.discount > 0 ? (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">-{formatINR(totals.discount)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between text-slate-600">
                  <span>Tax ({totals.taxPercent}%)</span>
                  <span className="font-mono tabular-nums">{formatINR(totals.tax)}</span>
                </div>
                {totals.servicePercent > 0 ? (
                  <div className="flex justify-between text-slate-600">
                    <span>Service Charge ({totals.servicePercent}%)</span>
                    <span className="font-mono tabular-nums">{formatINR(totals.serviceCharge)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between items-center font-bold text-base text-slate-950 pt-2 border-t border-slate-200">
                  <span>Total Payable</span>
                  <span className="font-mono tabular-nums">{formatINR(totals.grandTotal)}</span>
                </div>
              </div>

              {/* Payment Method Selector */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-800">Payment Method</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPayOption('Cash')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                      payOption === 'Cash'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayOption('UPI')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                      payOption === 'UPI'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    UPI / QR
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayOption('Later')}
                    className={`inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                      payOption === 'Later'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Pay Later
                  </button>
                </div>

                {payOption === 'UPI' ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                    {totals.grandTotal > 0 ? (
                      <div className="flex items-center gap-3">
                        <div className="w-20 h-20 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 p-1">
                          {settings?.upi_qr_url ? (
                            <img
                              src={settings.upi_qr_url}
                              alt="UPI QR"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain"
                            />
                          ) : upiQrImg ? (
                            <img src={upiQrImg} alt="Dynamic UPI QR" className="w-full h-full" />
                          ) : (
                            <QrCode className="w-8 h-8 text-slate-400" />
                          )}
                        </div>
                        <div className="text-xs space-y-1 min-w-0">
                          <p className="font-semibold text-slate-900">
                            Scan to Pay {formatINR(totals.grandTotal)}
                          </p>
                          <p className="font-mono text-[11px] text-slate-600 truncate">
                            {settings?.upi_id || 'Configure UPI ID in Settings'}
                          </p>
                        </div>
                      </div>
                    ) : null}
                    <input
                      type="text"
                      value={transactionRef}
                      onChange={(e) => setTransactionRef(e.target.value)}
                      placeholder="UPI UTR / Reference (optional)"
                      maxLength={100}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                    />
                  </div>
                ) : null}

                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={sendToKitchen}
                    onChange={(e) => setSendToKitchen(e.target.checked)}
                    className="rounded border-slate-300 text-orange-600 focus:ring-orange-600"
                  />
                  <ChefHat className="w-3.5 h-3.5 text-slate-500" />
                  <span>Also send dishes to Kitchen display for prep</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={cart.length === 0 || submitting}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 transition-colors"
              >
                <Printer className="w-4 h-4" />
                {submitting
                  ? 'Creating Bill...'
                  : payOption === 'Later'
                    ? `Create Bill — Pay Later (${formatINR(totals.grandTotal)})`
                    : `Pay via ${payOption} & Print Bill (${formatINR(totals.grandTotal)})`}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
