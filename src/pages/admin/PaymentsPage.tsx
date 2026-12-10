import { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { PaymentRecord } from '../../types';
import { apiFetch, formatDateTime, formatINR } from '../../utils/api';

export default function PaymentsPage() {
  const { socket } = useAuth();
  const { showToast } = useToast();
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [methodFilter, setMethodFilter] = useState<'ALL' | 'Cash' | 'UPI'>('ALL');
  const [loading, setLoading] = useState(true);
  const [refundingId, setRefundingId] = useState<number | null>(null);

  const loadPayments = useCallback(async () => {
    try {
      const data = await apiFetch<{ payments: PaymentRecord[] }>('/api/admin/payments');
      setPayments(data.payments);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load payments.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  useEffect(() => {
    if (!socket) return;
    const sync = () => loadPayments();
    socket.on('payment:updated', sync);
    return () => {
      socket.off('payment:updated', sync);
    };
  }, [socket, loadPayments]);

  const handleRefund = async (p: PaymentRecord) => {
    setRefundingId(p.id);
    try {
      await apiFetch(`/api/admin/payments/${p.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ notes: 'Refunded by admin' }),
      });
      showToast(`Refund recorded for ${p.order_number}.`, 'info');
      loadPayments();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Refund failed.', 'error');
    } finally {
      setRefundingId(null);
    }
  };

  const filtered = payments.filter((p) => (methodFilter === 'ALL' ? true : p.method === methodFilter));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">Payment Ledger</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Audited Cash and UPI settlements with invoice references, timestamps, and refund controls.
          </p>
        </div>
        <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl self-start">
          {(['ALL', 'Cash', 'UPI'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMethodFilter(m)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                methodFilter === m ? 'bg-slate-900 text-white' : 'text-slate-600'
              }`}
            >
              {m === 'ALL' ? 'All Methods' : m}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading payment records...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No confirmed payments recorded yet. Confirm Cash or UPI receipts inside Cashier & Billing.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">Invoice #</th>
                  <th className="py-3 px-4 font-medium">Order / Table</th>
                  <th className="py-3 px-4 font-medium">Method</th>
                  <th className="py-3 px-4 font-medium">Ref / Notes</th>
                  <th className="py-3 px-4 font-medium">Confirmed By</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Amount</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">
                      {p.invoice_number}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <span className="font-mono font-medium">{p.order_number}</span> · {p.table_name_snapshot}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-800">{p.method}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {p.transaction_ref || p.notes || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500">
                      {p.confirmed_by_name} · {formatDateTime(p.confirmed_at)}
                    </td>
                    <td className="py-3 px-4 text-xs font-semibold">
                      <span
                        className={
                          p.status === 'Paid'
                            ? 'text-emerald-700'
                            : p.status === 'Refunded'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-right font-semibold tabular-nums">
                      {formatINR(p.amount)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {p.status === 'Paid' ? (
                        <button
                          type="button"
                          disabled={refundingId === p.id}
                          onClick={() => handleRefund(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Mark Refunded
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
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
