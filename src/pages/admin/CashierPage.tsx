import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Download,
  Printer,
  QrCode,
  Receipt,
  Search,
  Smartphone,
  Wallet,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { InvoiceRecord, OrderRecord, RestaurantSettings } from '../../types';
import {
  apiFetch,
  downloadInvoicePdf,
  formatDateTime,
  formatINR,
  statusBadgeLabel,
} from '../../utils/api';

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export default function CashierPage() {
  const { socket, socketConnected } = useAuth();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [filter, setFilter] = useState<'ready_unpaid' | 'all_unpaid' | 'paid'>('ready_unpaid');
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [discountInput, setDiscountInput] = useState('0');
  const [layoutMode, setLayoutMode] = useState<'thermal' | 'a4'>('thermal');

  // Payment confirmation state
  const [payMethod, setPayMethod] = useState<'Cash' | 'UPI'>('Cash');
  const [txRef, setTxRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [upiQrImg, setUpiQrImg] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      try {
        const [ordRes, setRes] = await Promise.all([
          apiFetch<{ orders: OrderRecord[] }>('/api/admin/orders'),
          apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings'),
        ]);
        const valid = ordRes.orders.filter(
          (o) => o.overall_status !== 'NEW' && o.overall_status !== 'REJECTED'
        );
        setOrders(valid);
        setSettings(setRes.settings);

        setSelectedOrder((prev) => {
          if (!prev) {
            return (
              valid.find(
                (o) =>
                  o.payment_status === 'Pending' &&
                  (o.overall_status === 'READY' || o.overall_status === 'COMPLETED' || Boolean(o.invoice))
              ) ||
              valid.find((o) => o.payment_status === 'Pending') ||
              valid[0] ||
              null
            );
          }
          return valid.find((o) => o.id === prev.id) || valid[0] || null;
        });
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Failed to load billing data.', 'error');
        }
      }
    },
    [showToast]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (socketConnected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadData(true);
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [socketConnected, loadData]);

  useEffect(() => {
    if (!socket) return;
    const sync = () => loadData(true);
    socket.on('order:items-added', sync);
    socket.on('order:updated', sync);
    socket.on('payment:updated', sync);
    return () => {
      socket.off('order:items-added', sync);
      socket.off('order:updated', sync);
      socket.off('payment:updated', sync);
    };
  }, [socket, loadData]);

  useEffect(() => {
    if (selectedOrder) {
      setDiscountInput(String(selectedOrder.discount_amount || 0));
    }
  }, [selectedOrder?.id]);

  const tabCounts = useMemo(() => {
    const readyUnpaid = orders.filter(
      (o) =>
        o.payment_status === 'Pending' &&
        (o.overall_status === 'READY' || o.overall_status === 'COMPLETED' || Boolean(o.invoice))
    ).length;
    const allUnpaid = orders.filter((o) => o.payment_status === 'Pending').length;
    const paid = orders.filter((o) => o.payment_status === 'Paid').length;
    return { readyUnpaid, allUnpaid, paid };
  }, [orders]);

  const visibleOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter === 'ready_unpaid') {
        if (
          !(
            o.payment_status === 'Pending' &&
            (o.overall_status === 'READY' || o.overall_status === 'COMPLETED' || Boolean(o.invoice))
          )
        ) {
          return false;
        }
      } else if (filter === 'all_unpaid') {
        if (o.payment_status !== 'Pending') return false;
      } else if (o.payment_status !== 'Paid') {
        return false;
      }

      if (!q) return true;
      return (
        o.table_name_snapshot.toLowerCase().includes(q) ||
        o.order_number.toLowerCase().includes(q) ||
        (o.table_unique_id || '').toLowerCase().includes(q) ||
        (o.customer_name || '').toLowerCase().includes(q) ||
        (o.customer_phone || '').toLowerCase().includes(q) ||
        (o.invoice?.invoice_number || '').toLowerCase().includes(q)
      );
    });
  }, [orders, filter, search]);

  const activeInvoice = selectedOrder?.invoice || null;

  // Live preview totals before invoice is locked
  const previewCalc = useMemo(() => {
    if (!selectedOrder) return null;
    if (activeInvoice) {
      return {
        subtotal: activeInvoice.subtotal,
        discount: activeInvoice.discount_amount,
        tax: activeInvoice.tax_amount,
        serviceCharge: activeInvoice.service_charge_amount,
        grandTotal: activeInvoice.grand_total,
      };
    }
    const rawDiscount = Math.max(0, Number(discountInput) || 0);
    const discount = Math.min(rawDiscount, selectedOrder.subtotal);
    const discountedSubtotal = Math.max(0, selectedOrder.subtotal - discount);
    const tax = roundMoney(
      (discountedSubtotal * Number(selectedOrder.tax_percent_snapshot)) / 100
    );
    const serviceCharge = roundMoney(
      (discountedSubtotal * Number(selectedOrder.service_charge_percent_snapshot)) / 100
    );
    const grandTotal = roundMoney(discountedSubtotal + tax + serviceCharge);
    return {
      subtotal: selectedOrder.subtotal,
      discount,
      tax,
      serviceCharge,
      grandTotal,
    };
  }, [selectedOrder, activeInvoice, discountInput]);

  useEffect(() => {
    if (!selectedOrder || !settings?.upi_id) {
      setUpiQrImg('');
      return;
    }
    const amount = previewCalc?.grandTotal ?? selectedOrder.grand_total;
    const upiUri = `upi://pay?pa=${encodeURIComponent(settings.upi_id)}&pn=${encodeURIComponent(
      settings.name
    )}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(selectedOrder.order_number)}`;
    QRCode.toDataURL(upiUri, { width: 200, margin: 1 })
      .then(setUpiQrImg)
      .catch(() => setUpiQrImg(''));
  }, [selectedOrder, settings, previewCalc?.grandTotal]);

  const handleGenerateInvoice = async () => {
    if (!selectedOrder || busy) return;
    setBusy(true);
    try {
      const discount = Math.max(0, Number(discountInput) || 0);
      const res = await apiFetch<{ invoice: InvoiceRecord; order: OrderRecord; reused: boolean }>(
        '/api/admin/invoices/generate',
        {
          method: 'POST',
          body: JSON.stringify({ orderId: selectedOrder.id, discountAmount: discount }),
        }
      );
      setSelectedOrder(res.order);
      loadData(true);
      showToast(
        res.reused
          ? `Bill ${res.invoice.invoice_number} is ready.`
          : `Bill ${res.invoice.invoice_number} created.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create bill.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder || busy) return;
    setBusy(true);
    try {
      // Auto-create the invoice if the cashier wants 1-step payment settlement
      if (!selectedOrder.invoice) {
        const discount = Math.max(0, Number(discountInput) || 0);
        await apiFetch<{ invoice: InvoiceRecord; order: OrderRecord }>('/api/admin/invoices/generate', {
          method: 'POST',
          body: JSON.stringify({ orderId: selectedOrder.id, discountAmount: discount }),
        });
      }

      const res = await apiFetch<{ order: OrderRecord }>('/api/admin/payments/confirm', {
        method: 'POST',
        body: JSON.stringify({
          orderId: selectedOrder.id,
          method: payMethod,
          transactionRef: txRef,
          notes: payNotes,
        }),
      });
      setSelectedOrder(res.order);
      setTxRef('');
      setPayNotes('');
      loadData(true);
      showToast(
        `${payMethod} payment confirmed! ${res.order.table_name_snapshot} is now Available.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to confirm payment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const applyPercentDiscount = (percent: number) => {
    if (!selectedOrder) return;
    if (percent === 0) {
      setDiscountInput('0');
      return;
    }
    const amt = Math.round((selectedOrder.subtotal * percent) / 100);
    setDiscountInput(String(amt));
  };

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
    : (selectedOrder?.items.map((i) => ({
        name_en: i.name_en_snapshot,
        quantity: i.quantity,
        unit_price: i.unit_price_snapshot,
        line_total: i.unit_price_snapshot * i.quantity,
      })) || []);

  return (
    <div className="space-y-5">
      {/* Page Header & Queue Filter Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Cashier &amp; Billing</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Select a table, apply any discount, and settle payment by Cash or UPI in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 p-1 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setFilter('ready_unpaid')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              filter === 'ready_unpaid' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Ready to Bill</span>
            <span
              className={`font-mono px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                filter === 'ready_unpaid' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {tabCounts.readyUnpaid}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setFilter('all_unpaid')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              filter === 'all_unpaid' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>All Unpaid</span>
            <span
              className={`font-mono px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                filter === 'all_unpaid' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {tabCounts.allUnpaid}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setFilter('paid')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              filter === 'paid' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Paid Bills</span>
            <span
              className={`font-mono px-1.5 py-0.5 rounded text-[11px] tabular-nums ${
                filter === 'paid' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {tabCounts.paid}
            </span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List: Table & Order Picker */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white overflow-hidden no-print">
          <div className="p-3 border-b border-slate-200 bg-slate-50 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-slate-800">Select Table to Bill</span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {visibleOrders.length} {visibleOrders.length === 1 ? 'order' : 'orders'}
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search table or order #..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {visibleOrders.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <p>No orders in this billing tab.</p>
              {filter === 'ready_unpaid' && tabCounts.allUnpaid > 0 ? (
                <button
                  type="button"
                  onClick={() => setFilter('all_unpaid')}
                  className="text-orange-700 font-semibold hover:underline"
                >
                  View {tabCounts.allUnpaid} in-progress unpaid {tabCounts.allUnpaid === 1 ? 'order' : 'orders'}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[650px] overflow-y-auto">
              {visibleOrders.map((o) => {
                const isSelected = selectedOrder?.id === o.id;
                const totalQty = o.items.reduce((sum, i) => sum + i.quantity, 0);
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => {
                      setSelectedOrder(o);
                      setDiscountInput(String(o.discount_amount || 0));
                    }}
                    className={`w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 border-l-4 ${
                      isSelected ? 'bg-orange-50/70 border-l-orange-600' : 'border-l-transparent'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-950 truncate">
                          {o.table_name_snapshot}
                        </span>
                        {o.table_unique_id ? (
                          <span className="font-mono text-[11px] text-orange-800">
                            {o.table_unique_id}
                          </span>
                        ) : null}
                      </div>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {o.order_number} · {totalQty} {totalQty === 1 ? 'dish' : 'dishes'}
                      </p>
                      {o.customer_name || o.customer_phone ? (
                        <p className="text-[11px] text-slate-600 truncate">
                          {o.customer_name}
                          {o.customer_phone ? ` · ${o.customer_phone}` : ''}
                        </p>
                      ) : null}
                      <p className="text-[11px] text-slate-500">
                        {statusBadgeLabel(o.overall_status)} ·{' '}
                        <span className={o.invoice ? 'text-slate-700 font-medium' : ''}>
                          {o.invoice ? o.invoice.invoice_number : 'Bill not printed yet'}
                        </span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {formatINR(o.invoice?.grand_total ?? o.grand_total)}
                      </p>
                      <span
                        className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                          o.payment_status === 'Paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {o.payment_status}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Workspace: Easy Bill & Payment Settlement */}
        <div className="lg:col-span-8 space-y-5">
          {!selectedOrder || !previewCalc ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              Select a table from the left list to create a bill or confirm payment.
            </div>
          ) : (
            <>
              {/* Top Summary Card + Print / Discount Controls */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 no-print">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold text-slate-950">
                        {selectedOrder.table_name_snapshot}
                      </h3>
                      {selectedOrder.table_unique_id ? (
                        <span className="font-mono text-xs font-semibold text-orange-800 bg-orange-50 px-2 py-0.5 rounded-md">
                          {selectedOrder.table_unique_id}
                        </span>
                      ) : null}
                      <span
                        className={`px-2 py-0.5 rounded-md text-xs font-semibold ${
                          selectedOrder.payment_status === 'Paid'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {selectedOrder.payment_status === 'Paid' ? 'Paid & Settled' : 'Payment Pending'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Order <span className="font-mono text-slate-700">{selectedOrder.order_number}</span>
                      {selectedOrder.customer_name ? ` · ${selectedOrder.customer_name}` : ''}
                      {selectedOrder.customer_phone ? ` (${selectedOrder.customer_phone})` : ''}
                      {' · '}
                      {activeInvoice
                        ? `Bill ${activeInvoice.invoice_number} created ${formatDateTime(activeInvoice.created_at)}`
                        : 'Preview ready — print bill or collect payment below'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setLayoutMode('thermal')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                          layoutMode === 'thermal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        80mm Receipt
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayoutMode('a4')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                          layoutMode === 'a4' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        A4 Bill
                      </button>
                    </div>

                    {activeInvoice ? (
                      <>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadInvoicePdf(activeInvoice, layoutMode)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download PDF
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>

                {/* Discount & Optional "Generate Bill First" row */}
                {!activeInvoice ? (
                  <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Discount (₹)
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={selectedOrder.subtotal}
                          step="1"
                          value={discountInput}
                          onChange={(e) => setDiscountInput(e.target.value)}
                          className="w-28 px-3 py-2 rounded-xl border border-slate-200 text-sm font-mono tabular-nums"
                        />
                        {[0, 5, 10].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() => applyPercentDiscount(pct)}
                            className="px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            {pct === 0 ? 'No Discount' : `${pct}% Off`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleGenerateInvoice}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-orange-300 bg-orange-50 text-orange-900 text-xs font-semibold hover:bg-orange-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Receipt className="w-4 h-4" />
                      Create Bill to Print First
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Payment Confirmation Panel — Always accessible for Pending orders (1-step settle!) */}
              {selectedOrder.payment_status === 'Pending' ? (
                <form
                  onSubmit={handleConfirmPayment}
                  className="rounded-2xl border border-emerald-300 bg-emerald-50/40 p-5 space-y-4 no-print"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-emerald-800" />
                      <h4 className="text-sm font-bold text-slate-900">
                        Collect Payment — {formatINR(previewCalc.grandTotal)}
                      </h4>
                    </div>
                    {!activeInvoice ? (
                      <span className="text-[11px] font-medium text-emerald-800">
                        Bill will be generated automatically when you confirm
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setPayMethod('Cash')}
                          className={`inline-flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                            payMethod === 'Cash'
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Banknote className="w-4 h-4" />
                          Cash
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayMethod('UPI')}
                          className={`inline-flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                            payMethod === 'UPI'
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Smartphone className="w-4 h-4" />
                          UPI / QR
                        </button>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {payMethod === 'UPI' ? 'UPI Reference / UTR (optional)' : 'Cashier Note (optional)'}
                        </label>
                        <input
                          type="text"
                          value={txRef}
                          onChange={(e) => setTxRef(e.target.value)}
                          placeholder={payMethod === 'UPI' ? 'e.g. UTR 4321987654' : 'e.g. Paid full cash at counter'}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {busy
                          ? 'Settling Bill...'
                          : `Confirm ${payMethod} Paid (${formatINR(previewCalc.grandTotal)})`}
                      </button>
                    </div>

                    {payMethod === 'UPI' ? (
                      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col items-center justify-center text-center space-y-2">
                        {settings?.upi_qr_url ? (
                          <img
                            src={settings.upi_qr_url}
                            alt="Merchant UPI QR"
                            referrerPolicy="no-referrer"
                            className="w-32 h-32 object-contain"
                          />
                        ) : upiQrImg ? (
                          <img src={upiQrImg} alt="Dynamic UPI QR" className="w-32 h-32" />
                        ) : (
                          <QrCode className="w-12 h-12 text-slate-400" />
                        )}
                        <p className="font-mono text-xs font-semibold text-slate-800">
                          {settings?.upi_id || 'Set UPI ID in Restaurant Settings'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Customer scans QR to pay {formatINR(previewCalc.grandTotal)} — then click Confirm.
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs text-slate-600">
                        <p className="font-semibold text-slate-900">Bill Summary</p>
                        <div className="flex justify-between">
                          <span>Subtotal</span>
                          <span className="font-mono">{formatINR(previewCalc.subtotal)}</span>
                        </div>
                        {previewCalc.discount > 0 ? (
                          <div className="flex justify-between text-emerald-700">
                            <span>Discount</span>
                            <span className="font-mono">-{formatINR(previewCalc.discount)}</span>
                          </div>
                        ) : null}
                        <div className="flex justify-between">
                          <span>Tax &amp; Charges</span>
                          <span className="font-mono">
                            {formatINR(previewCalc.tax + previewCalc.serviceCharge)}
                          </span>
                        </div>
                        <div className="flex justify-between font-bold text-sm text-slate-950 pt-2 border-t border-slate-100">
                          <span>Total Payable</span>
                          <span className="font-mono">{formatINR(previewCalc.grandTotal)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                </form>
              ) : selectedOrder.payment_status === 'Paid' ? (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-emerald-900 no-print">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                    <span>
                      Paid via <strong>{activeInvoice?.payment_method || 'Cash/UPI'}</strong> · Bill{' '}
                      <strong className="font-mono">{activeInvoice?.invoice_number}</strong> · Table is free for next guests.
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Live Thermal / A4 Invoice Preview */}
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
                        {activeInvoice ? activeInvoice.invoice_number : 'PREVIEW BILL'}
                      </p>
                      <p>Order: {selectedOrder.order_number}</p>
                      <p>
                        {selectedOrder.table_name_snapshot}
                        {selectedOrder.table_unique_id ? ` · ${selectedOrder.table_unique_id}` : ''}
                      </p>
                      {selectedOrder.customer_name || selectedOrder.customer_phone ? (
                        <p>
                          Guest: {selectedOrder.customer_name}
                          {selectedOrder.customer_phone ? ` (${selectedOrder.customer_phone})` : ''}
                        </p>
                      ) : null}
                      <p>{formatDateTime(activeInvoice?.created_at || selectedOrder.created_at)}</p>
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
                      <span className="font-mono tabular-nums">{formatINR(previewCalc.subtotal)}</span>
                    </div>
                    {previewCalc.discount > 0 ? (
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount</span>
                        <span className="font-mono tabular-nums">-{formatINR(previewCalc.discount)}</span>
                      </div>
                    ) : null}
                    <div className="flex justify-between">
                      <span>Tax ({selectedOrder.tax_percent_snapshot}%)</span>
                      <span className="font-mono tabular-nums">{formatINR(previewCalc.tax)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Service Charge ({selectedOrder.service_charge_percent_snapshot}%)</span>
                      <span className="font-mono tabular-nums">{formatINR(previewCalc.serviceCharge)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-base pt-2 border-t border-slate-200">
                      <span>Grand Total</span>
                      <span className="font-mono tabular-nums">{formatINR(previewCalc.grandTotal)}</span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-dashed border-slate-300 text-center space-y-1 text-[11px] text-slate-600">
                    <p>
                      Payment: {activeInvoice?.payment_method || 'Unpaid'} ({selectedOrder.payment_status})
                    </p>
                    <p>{invRestaurant?.invoice_footer}</p>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
