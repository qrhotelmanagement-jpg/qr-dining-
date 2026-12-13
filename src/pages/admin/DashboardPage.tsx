import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, RefreshCw, ShoppingBag } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { DashboardMetrics, OrderRecord } from '../../types';
import { apiFetch, formatDateTime, formatINR, statusBadgeLabel } from '../../utils/api';

export default function DashboardPage() {
  const { socket, socketConnected } = useAuth();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [recentOrders, setRecentOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadDashboard = useCallback(async () => {
    try {
      const data = await apiFetch<{ metrics: DashboardMetrics; recentOrders: OrderRecord[] }>(
        '/api/admin/dashboard'
      );
      setMetrics(data.metrics);
      setRecentOrders(data.recentOrders);
    } catch {
      // ignore dashboard refresh errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (socketConnected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadDashboard();
      }
    }, 6000);
    return () => clearInterval(timer);
  }, [socketConnected, loadDashboard]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => loadDashboard();
    socket.on('order:new', refresh);
    socket.on('order:updated', refresh);
    socket.on('payment:updated', refresh);
    socket.on('table:updated', refresh);
    return () => {
      socket.off('order:new', refresh);
      socket.off('order:updated', refresh);
      socket.off('payment:updated', refresh);
      socket.off('table:updated', refresh);
    };
  }, [socket, loadDashboard]);

  if (loading || !metrics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-200/70 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const statBlocks = [
    { label: "Today's Collected Revenue", value: formatINR(metrics.todayRevenue), note: 'Confirmed Paid only' },
    { label: "Today's Orders", value: String(metrics.todayOrders), note: `${metrics.totalOrders} lifetime total` },
    { label: 'New Orders Awaiting Approval', value: String(metrics.newOrders), note: 'Action needed in Orders', highlight: metrics.newOrders > 0 },
    { label: 'Kitchen Queue (Accepted / Prep)', value: String(metrics.acceptedOrders + metrics.preparingOrders), note: `${metrics.readyOrders} ready to serve` },
    { label: 'Completed Orders', value: String(metrics.completedOrders), note: `${metrics.paidInvoicesCount} paid invoices` },
    { label: 'Pending Payments', value: formatINR(metrics.pendingPaymentsAmount), note: `${metrics.pendingPaymentsCount} unpaid orders` },
    { label: 'Available Tables', value: `${metrics.availableTables} / ${metrics.totalTables}`, note: 'Ready for walk-ins' },
    { label: 'Occupied / Billing Pending', value: String(metrics.occupiedTables), note: `${metrics.billingPendingTables} awaiting settlement` },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Live Restaurant Operations
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Real-time order pipeline, kitchen load, table occupancy, and verified cash/UPI revenue.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={loadDashboard}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <Link
            to="/admin/takeaway"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            Take Away
          </Link>
          <Link
            to="/admin/orders"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            Triage Orders
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* KPI Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statBlocks.map((s) => (
          <div
            key={s.label}
            className={`rounded-xl border p-5 bg-white ${
              s.highlight ? 'border-orange-400' : 'border-slate-200'
            }`}
          >
            <p className="text-xs font-medium text-slate-500">{s.label}</p>
            <p className="font-mono text-2xl font-semibold text-slate-950 mt-2 tabular-nums">
              {s.value}
            </p>
            <p className="text-xs text-slate-500 mt-1">{s.note}</p>
          </div>
        ))}
      </section>

      {/* Recent Orders */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">Recent Incoming Orders</h3>
          <Link to="/admin/orders" className="text-xs font-medium text-orange-700 hover:underline">
            View all orders
          </Link>
        </div>
        {recentOrders.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No orders placed yet. Open a table QR link from QR Management to place your first live order.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">Order #</th>
                  <th className="py-3 px-4 font-medium">Table</th>
                  <th className="py-3 px-4 font-medium">Items</th>
                  <th className="py-3 px-4 font-medium">Placed</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Payment</th>
                  <th className="py-3 px-4 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentOrders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {o.order_number}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-800">{o.table_name_snapshot}</p>
                      {o.table_unique_id ? (
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">{o.table_unique_id}</p>
                      ) : null}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                      {o.items.map((i) => `${i.name_en_snapshot} ×${i.quantity}`).join(', ')}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                      {formatDateTime(o.created_at)}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold text-slate-800">
                      {statusBadgeLabel(o.overall_status)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          o.payment_status === 'Paid'
                            ? 'text-emerald-700 font-semibold'
                            : o.payment_status === 'Refunded'
                              ? 'text-red-700 font-semibold'
                              : 'text-amber-700 font-medium'
                        }
                      >
                        {o.payment_status}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-right font-semibold text-slate-900 tabular-nums">
                      {formatINR(o.grand_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
