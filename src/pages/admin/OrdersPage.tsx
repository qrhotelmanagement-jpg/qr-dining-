import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Eye, Search, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { OrderRecord, TableInfo } from '../../types';
import { apiFetch, formatDateTime, formatINR, statusBadgeLabel } from '../../utils/api';

const STATUS_TABS = ['ALL', 'NEW', 'ACCEPTED', 'PREPARING', 'PARTIAL_READY', 'READY', 'COMPLETED', 'REJECTED'] as const;

export default function OrdersPage() {
  const { socket, socketConnected } = useAuth();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [loading, setLoading] = useState(true);

  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [tableFilter, setTableFilter] = useState<string>('');
  const [search, setSearch] = useState('');

  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [rejectOrder, setRejectOrder] = useState<OrderRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const fetchOrders = useCallback(
    async (silent = false) => {
      try {
        const params = new URLSearchParams();
        if (statusFilter !== 'ALL') params.set('status', statusFilter);
        if (tableFilter) params.set('tableId', tableFilter);
        if (search.trim()) params.set('q', search.trim());
        const data = await apiFetch<{ orders: OrderRecord[] }>(`/api/admin/orders?${params.toString()}`);
        setOrders(data.orders);
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Failed to load orders.', 'error');
        }
      } finally {
        setLoading(false);
      }
    },
    [statusFilter, tableFilter, search, showToast]
  );

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    if (socketConnected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchOrders(true);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [socketConnected, fetchOrders]);

  useEffect(() => {
    apiFetch<{ tables: TableInfo[] }>('/api/admin/tables')
      .then((d) => setTables(d.tables))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!socket) return;
    const sync = () => fetchOrders(true);
    socket.on('order:new', sync);
    socket.on('order:items-added', sync);
    socket.on('order:updated', sync);
    socket.on('payment:updated', sync);
    return () => {
      socket.off('order:new', sync);
      socket.off('order:items-added', sync);
      socket.off('order:updated', sync);
      socket.off('payment:updated', sync);
    };
  }, [socket, fetchOrders]);

  const handleAccept = async (order: OrderRecord) => {
    setBusyId(order.id);
    try {
      await apiFetch(`/api/admin/orders/${order.id}/accept`, { method: 'PATCH' });
      showToast(`${order.order_number} accepted and forwarded to Kitchen Management.`, 'success');
      fetchOrders();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to accept order.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectOrder) return;
    setBusyId(rejectOrder.id);
    try {
      await apiFetch(`/api/admin/orders/${rejectOrder.id}/reject`, {
        method: 'PATCH',
        body: JSON.stringify({ reason: rejectReason }),
      });
      showToast(`${rejectOrder.order_number} rejected.`, 'info');
      setRejectOrder(null);
      setRejectReason('');
      fetchOrders();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reject order.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Order Triage & Approval</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Review incoming QR table orders. Only accepted orders move into the Kitchen Kanban.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/admin/kitchen"
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
          >
            Open Kitchen Pass
          </Link>
          <Link
            to="/admin/cashier"
            className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            Cashier & Billing
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                statusFilter === tab
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'ALL' ? 'All Orders' : statusBadgeLabel(tab)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={tableFilter}
            onChange={(e) => setTableFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700"
          >
            <option value="">All Tables</option>
            {tables.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} {t.uniqueId ? `(${t.uniqueId})` : ''}
              </option>
            ))}
          </select>

          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order #, guest, phone..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>
      </div>

      {/* Orders Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading orders...</div>
        ) : orders.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No orders match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">Order #</th>
                  <th className="py-3 px-4 font-medium">Table</th>
                  <th className="py-3 px-4 font-medium">Dishes</th>
                  <th className="py-3 px-4 font-medium">Time</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Payment</th>
                  <th className="py-3 px-4 font-medium text-right">Total</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id} className={o.overall_status === 'NEW' ? 'bg-orange-50/40' : 'hover:bg-slate-50/60'}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-950 tabular-nums">
                      {o.order_number}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-800">{o.table_name_snapshot}</p>
                      {o.table_unique_id ? (
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">{o.table_unique_id}</p>
                      ) : null}
                      {o.customer_name || o.customer_phone ? (
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          <span className="font-medium text-slate-800">{o.customer_name}</span>
                          {o.customer_phone ? (
                            <span className="font-mono text-slate-500"> · {o.customer_phone}</span>
                          ) : null}
                        </p>
                      ) : null}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <div className="space-y-0.5">
                        {o.items.map((item) => (
                          <div key={item.id}>
                            <span className="font-mono font-semibold">{item.quantity}×</span>{' '}
                            {item.name_en_snapshot}
                          </div>
                        ))}
                        {o.special_instructions ? (
                          <p className="text-orange-700 italic">Note: {o.special_instructions}</p>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(o.created_at)}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">
                      <span
                        className={
                          o.overall_status === 'NEW'
                            ? 'text-orange-700'
                            : o.overall_status === 'REJECTED'
                              ? 'text-red-700'
                              : o.overall_status === 'READY' || o.overall_status === 'COMPLETED'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                        }
                      >
                        {statusBadgeLabel(o.overall_status)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700">{o.payment_status}</td>
                    <td className="py-3 px-4 font-mono text-right font-semibold tabular-nums">
                      {formatINR(o.grand_total)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {o.overall_status === 'NEW' ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === o.id}
                              onClick={() => handleAccept(o)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Accept
                            </button>
                            <button
                              type="button"
                              disabled={busyId === o.id}
                              onClick={() => setRejectOrder(o)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50"
                            >
                              <X className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => setSelectedOrder(o)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Details
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reject Reason Modal */}
      {rejectOrder ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form
            onSubmit={handleRejectSubmit}
            className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-lg font-semibold text-slate-900">
              Reject Order {rejectOrder.order_number}
            </h3>
            <p className="text-sm text-slate-600">
              This reason will be saved and displayed directly on the customer's live tracking screen.
            </p>
            <textarea
              required
              minLength={3}
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Mutton Chukka just sold out for the evening..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectOrder(null);
                  setRejectReason('');
                }}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === rejectOrder.id}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-medium hover:bg-red-700"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Order Detail Modal */}
      {selectedOrder ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full p-6 space-y-4 shadow-xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-mono text-slate-500">
                  {selectedOrder.table_name_snapshot}
                  {selectedOrder.table_unique_id ? ` · ${selectedOrder.table_unique_id}` : ''}
                </p>
                <h3 className="text-lg font-semibold text-slate-900 font-mono">
                  {selectedOrder.order_number}
                </h3>
                {selectedOrder.customer_name || selectedOrder.customer_phone ? (
                  <p className="text-xs text-slate-600 mt-0.5">
                    Guest: <strong className="text-slate-900">{selectedOrder.customer_name}</strong>
                    {selectedOrder.customer_phone ? (
                      <span className="font-mono text-slate-500"> · {selectedOrder.customer_phone}</span>
                    ) : null}
                    {selectedOrder.guest_count
                      ? ` · ${selectedOrder.guest_count === 6 ? '6+' : selectedOrder.guest_count} guests`
                      : ''}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 border-y border-slate-100">
              {selectedOrder.items.map((item) => (
                <div key={item.id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <p className="font-medium text-slate-900">
                      {item.quantity}× {item.name_en_snapshot}
                    </p>
                    <p className="text-xs text-slate-500">
                      Status: {item.dish_status}
                      {item.special_instructions ? ` · ${item.special_instructions}` : ''}
                    </p>
                  </div>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {formatINR(item.unit_price_snapshot * item.quantity)}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-1 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatINR(selectedOrder.subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Tax ({selectedOrder.tax_percent_snapshot}%)</span>
                <span className="font-mono tabular-nums">{formatINR(selectedOrder.tax_amount)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Service Charge ({selectedOrder.service_charge_percent_snapshot}%)</span>
                <span className="font-mono tabular-nums">
                  {formatINR(selectedOrder.service_charge_amount)}
                </span>
              </div>
              <div className="flex justify-between font-semibold text-slate-950 pt-1.5 border-t border-slate-200">
                <span>Grand Total</span>
                <span className="font-mono tabular-nums">{formatINR(selectedOrder.grand_total)}</span>
              </div>
            </div>

            {selectedOrder.rejection_reason ? (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
                Rejection reason: {selectedOrder.rejection_reason}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
