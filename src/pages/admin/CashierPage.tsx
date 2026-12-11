import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Printer, QrCode, Receipt, Wallet } from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { InvoiceRecord, OrderRecord, RestaurantSettings } from '../../types';
import { apiFetch, downloadInvoicePdf, formatDateTime, formatINR, statusBadgeLabel } from '../../utils/api';

export default function CashierPage() {
  const { socket, socketConnected } = useAuth();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [filter, setFilter] = useState<'ready_unpaid' | 'all_unpaid' | 'paid'>('ready_unpaid');
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [discountInput, setDiscountInput] = useState('0');
  const [layoutMode, setLayoutMode] = useState<'thermal' | 'a4'>('thermal');

  // Payment confirmation modal state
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
          if (!prev) return valid.find((o) => o.payment_status === 'Pending') || valid[0] || null;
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
    socket.on('order:updated', sync);
    socket.on('payment:updated', sync);
    return () => {
      socket.off('order:updated', sync);
      socket.off('payment:updated', sync);
    };
  }, [socket, loadData]);

  useEffect(() => {
    if (!selectedOrder || !settings?.upi_id) {
      setUpiQrImg('');
      return;
    }
    const amount = selectedOrder.invoice?.grand_total ?? selectedOrder.grand_total;
    const upiUri = `upi://pay?pa=${encodeURIComponent(settings.upi_id)}&pn=${encodeURIComponent(
      settings.name
    )}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(selectedOrder.order_number)}`;
    QRCode.toDataURL(upiUri, { width: 200, margin: 1 })
      .then(setUpiQrImg)
      .catch(() => setUpiQrImg(''));
  }, [selectedOrder, settings]);

  const visibleOrders = orders.filter((o) => {
    if (filter === 'ready_unpaid') {
      return o.payment_status === 'Pending' && (o.overall_status === 'READY' || o.overall_status === 'COMPLETED' || Boolean(o.invoice));
    }
    if (filter === 'all_unpaid') {
      return o.payment_status === 'Pending';
    }
    return o.payment_status === 'Paid';
  });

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
      loadData();
      showToast(
        res.reused
          ? `Reused existing invoice ${res.invoice.invoice_number}.`
          : `Generated invoice ${res.invoice.invoice_number}.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate invoice.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder?.invoice || busy) return;
    setBusy(true);
    try {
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
      loadData();
      showToast(`${payMethod} payment confirmed for ${res.order.order_number}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to confirm payment.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeInvoice = selectedOrder?.invoice || null;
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
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Cashier & Billing</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Generate idempotent invoices from historical price snapshots and manually verify Cash or UPI payments.
          </p>
        </div>

        <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setFilter('ready_unpaid')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              filter === 'ready_unpaid' ? 'bg-slate-900 text-white' : 'text-slate-600'
            }`}
          >
            Ready / Billed
          </button>
          <button
            type="button"
            onClick={() => setFilter('all_unpaid')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              filter === 'all_unpaid' ? 'bg-slate-900 text-white' : 'text-slate-600'
            }`}
          >
            All Unpaid
          </button>
          <button
            type="button"
            onClick={() => setFilter('paid')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
              filter === 'paid' ? 'bg-slate-900 text-white' : 'text-slate-600'
            }`}
          >
            Paid Bills
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List: Billable Orders */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden no-print">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">Select Order to Bill</span>
            <span className="font-mono text-xs text-slate-500 tabular-nums">{visibleOrders.length}</span>
          </div>
          {visibleOrders.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No orders in this billing queue.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[650px] overflow-y-auto">
              {visibleOrders.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => {
                    setSelectedOrder(o);
                    setDiscountInput(String(o.discount_amount || 0));
                  }}
                  className={`w-full text-left px-4 py-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3 ${
                    selectedOrder?.id === o.id ? 'bg-orange-50/70' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {o.order_number} · {o.table_name_snapshot}
                    </p>
                    {o.table_unique_id ? (
                      <p className="font-mono text-[11px] text-orange-800 mt-0.5 tabular-nums">
                        {o.table_unique_id}
                      </p>
                    ) : null}
                    <p className="text-xs text-slate-500 mt-0.5">
                      {statusBadgeLabel(o.overall_status)} · {o.invoice ? o.invoice.invoice_number : 'No invoice yet'}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {formatINR(o.grand_total)}
                    </p>
                    <p
                      className={`text-[11px] font-medium ${
                        o.payment_status === 'Paid' ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {o.payment_status}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Workspace: Invoice Studio & Manual Payment Confirmation */}
        <div className="lg:col-span-8 space-y-6">
          {!selectedOrder ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              Select an order from the left column to generate an invoice or confirm payment.
            </div>
          ) : (
            <>
              {/* Invoice Controls */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 no-print">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      {selectedOrder.order_number} — {selectedOrder.table_name_snapshot}
                      {selectedOrder.table_unique_id ? (
                        <span className="ml-2 font-mono text-xs font-medium text-orange-800">
                          ({selectedOrder.table_unique_id})
                        </span>
                      ) : null}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {activeInvoice
                        ? `Invoice ${activeInvoice.invoice_number} created ${formatDateTime(activeInvoice.created_at)}`
                        : 'Invoice not yet generated'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setLayoutMode('thermal')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                          layoutMode === 'thermal' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        80mm Thermal
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayoutMode('a4')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                          layoutMode === 'a4' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        A4 Invoice
                      </button>
                    </div>

                    {activeInvoice ? (
                      <>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadInvoicePdf(activeInvoice, layoutMode)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download PDF
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>

                {!activeInvoice ? (
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-end gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Authorized Discount (INR)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={selectedOrder.subtotal}
                        step="1"
                        value={discountInput}
                        onChange={(e) => setDiscountInput(e.target.value)}
                        className="w-36 px-3 py-2 rounded-lg border border-slate-200 text-sm font-mono tabular-nums"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleGenerateInvoice}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-orange-700 text-white text-xs font-semibold hover:bg-orange-800 disabled:opacity-50"
                    >
                      <Receipt className="w-4 h-4" />
                      Generate Invoice (Payment Stays Pending)
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Manual Payment Confirmation Panel (only when Invoice exists & Pending) */}
              {activeInvoice && selectedOrder.payment_status === 'Pending' ? (
                <form
                  onSubmit={handleConfirmPayment}
                  className="rounded-xl border border-amber-300 bg-amber-50/40 p-5 space-y-4 no-print"
                >
                  <div className="flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-amber-800" />
                    <h4 className="text-sm font-semibold text-slate-900">
                      Confirm Payment Receipt — {formatINR(activeInvoice.grand_total)}
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-3">
                      <div className="flex gap-2">
                        {(['Cash', 'UPI'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setPayMethod(m)}
                            className={`flex-1 py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                              payMethod === m
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-200'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {payMethod === 'UPI' ? 'UPI Transaction / UTR Reference' : 'Receipt / Notes (optional)'}
                        </label>
                        <input
                          type="text"
                          value={txRef}
                          onChange={(e) => setTxRef(e.target.value)}
                          placeholder={payMethod === 'UPI' ? 'e.g. UTR 4321987654' : 'Cash drawer / change note'}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm"
                        />
                      </div>

                      <input
                        type="text"
                        value={payNotes}
                        onChange={(e) => setPayNotes(e.target.value)}
                        placeholder="Additional cashier notes (optional)"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                      />

                      <button
                        type="submit"
                        disabled={busy}
                        className="w-full py-2.5 px-4 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Manually Confirm {payMethod} Received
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
                        <p className="font-mono text-xs text-slate-800">{settings?.upi_id || 'Configure UPI ID in Settings'}</p>
                        <p className="text-[11px] text-slate-500">
                          Verify payment in your UPI app before clicking Confirm.
                        </p>
                      </div>
                    ) : null}
                  </div>
                </form>
              ) : selectedOrder.payment_status === 'Paid' ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center gap-3 text-sm text-emerald-900 no-print">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                  <span>
                    Payment confirmed ({activeInvoice?.payment_method}). Reprinting or downloading PDF reuses invoice{' '}
                    <strong className="font-mono">{activeInvoice?.invoice_number}</strong> without creating duplicates.
                  </span>
                </div>
              ) : null}

              {/* Live Thermal / A4 Invoice Preview */}
              <div className="rounded-xl border border-slate-200 bg-slate-100 p-6 flex justify-center">
                <div
                  className={`bg-white border border-slate-200 shadow-sm text-slate-900 ${
                    layoutMode === 'thermal' ? 'w-[320px] p-5 font-mono text-xs' : 'w-full max-w-2xl p-8 text-sm'
                  }`}
                >
                  <div className={layoutMode === 'thermal' ? 'text-center space-y-1 pb-3 border-b border-dashed border-slate-300' : 'flex justify-between items-start pb-5 border-b border-slate-200'}>
                    <div>
                      <h4 className={layoutMode === 'thermal' ? 'text-sm font-bold' : 'text-xl font-bold'}>
                        {invRestaurant?.name || 'Kaveri Kitchen & Spice'}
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
                      <span className="font-mono tabular-nums">
                        {formatINR(activeInvoice?.subtotal ?? selectedOrder.subtotal)}
                      </span>
                    </div>
                    {(activeInvoice?.discount_amount ?? selectedOrder.discount_amount) > 0 ? (
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount</span>
                        <span className="font-mono tabular-nums">
                          -{formatINR(activeInvoice?.discount_amount ?? selectedOrder.discount_amount)}
                        </span>
                      </div>
                    ) : null}
                    <div className="flex justify-between">
                      <span>Tax ({selectedOrder.tax_percent_snapshot}%)</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(activeInvoice?.tax_amount ?? selectedOrder.tax_amount)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Service Charge ({selectedOrder.service_charge_percent_snapshot}%)</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(activeInvoice?.service_charge_amount ?? selectedOrder.service_charge_amount)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-base pt-2 border-t border-slate-200">
                      <span>Grand Total</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(activeInvoice?.grand_total ?? selectedOrder.grand_total)}
                      </span>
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
