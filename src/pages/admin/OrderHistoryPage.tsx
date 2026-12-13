import { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { OrderRecord, TableInfo } from '../../types';
import { apiFetch, formatDateTime, formatINR, statusBadgeLabel } from '../../utils/api';

export default function OrderHistoryPage() {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [loading, setLoading] = useState(true);

  const [q, setQ] = useState('');
  const [date, setDate] = useState('');
  const [tableId, setTableId] = useState('');
  const [status, setStatus] = useState('ALL');
  const [paymentStatus, setPaymentStatus] = useState('ALL');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (date) params.set('date', date);
      if (tableId) params.set('tableId', tableId);
      if (status !== 'ALL') params.set('status', status);
      if (paymentStatus !== 'ALL') params.set('paymentStatus', paymentStatus);
      const data = await apiFetch<{ orders: OrderRecord[] }>(`/api/admin/orders?${params.toString()}`);
      setOrders(data.orders);
    } catch {
      // ignore history load errors
    } finally {
      setLoading(false);
    }
  }, [q, date, tableId, status, paymentStatus]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    apiFetch<{ tables: TableInfo[] }>('/api/admin/tables?includeArchived=true')
      .then((d) => setTables(d.tables))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Order History Archive</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Permanent historical ledger preserving table snapshots, item prices, and payment status even if tables or dishes change.
        </p>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Order #, guest, phone, dish..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-xs"
          />
        </div>

        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono"
        />

        <select
          value={tableId}
          onChange={(e) => setTableId(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="">All Tables</option>
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} {t.uniqueId ? `(${t.uniqueId})` : ''} {t.is_archived ? '(Archived)' : ''}
            </option>
          ))}
        </select>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="ALL">All Order Statuses</option>
          <option value="COMPLETED">Completed</option>
          <option value="READY">Ready</option>
          <option value="PREPARING">Preparing</option>
          <option value="ACCEPTED">Accepted</option>
          <option value="NEW">New</option>
          <option value="REJECTED">Rejected</option>
        </select>

        <select
          value={paymentStatus}
          onChange={(e) => setPaymentStatus(e.target.value)}
          className="px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="ALL">All Payment Statuses</option>
          <option value="Paid">Paid</option>
          <option value="Pending">Pending</option>
          <option value="Refunded">Refunded</option>
        </select>
      </div>

      {/* Ledger Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Searching archive...</div>
        ) : orders.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No historical orders match these filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">Order #</th>
                  <th className="py-3 px-4 font-medium">Table Snapshot</th>
                  <th className="py-3 px-4 font-medium">Date & Time</th>
                  <th className="py-3 px-4 font-medium">Items</th>
                  <th className="py-3 px-4 font-medium">Order Status</th>
                  <th className="py-3 px-4 font-medium">Payment</th>
                  <th className="py-3 px-4 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                      {o.order_number}
                    </td>
                    <td className="py-3 px-4 text-xs">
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
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(o.created_at)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {o.items.map((i) => `${i.name_en_snapshot} ×${i.quantity}`).join(', ')}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold text-slate-800">
                      {statusBadgeLabel(o.overall_status)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span
                        className={
                          o.payment_status === 'Paid'
                            ? 'text-emerald-700'
                            : o.payment_status === 'Refunded'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }
                      >
                        {o.payment_status}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-right font-semibold tabular-nums">
                      {formatINR(o.grand_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
