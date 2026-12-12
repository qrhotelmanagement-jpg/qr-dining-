import { useCallback, useEffect, useState } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { jsPDF } from 'jspdf';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { ReportsData, RestaurantSettings } from '../../types';
import { apiFetch, formatINR } from '../../utils/api';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
);

export default function ReportsPage() {
  const [range, setRange] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('weekly');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [data, setData] = useState<ReportsData | null>(null);
  const [restaurantName, setRestaurantName] = useState('Restaurant');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings')
      .then((res) => {
        if (res.settings?.name) setRestaurantName(res.settings.name);
      })
      .catch(() => {});
  }, []);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ range });
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const res = await apiFetch<ReportsData>(`/api/admin/reports?${params.toString()}`);
      setData(res);
    } catch {
      // ignore reports load errors
    } finally {
      setLoading(false);
    }
  }, [range, fromDate, toDate]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['Metric', 'Value'],
      ['Total Orders', String(data.summary.totalOrders)],
      ['Collected Revenue (Paid)', String(data.summary.collectedRevenue)],
      ['Pending Payments', String(data.summary.pendingAmount)],
      ['Refunded Amount', String(data.summary.refundedAmount)],
      ['Cash Collected', String(data.summary.cashCollected)],
      ['UPI Collected', String(data.summary.upiCollected)],
      [],
      ['Date', 'Orders', 'Paid Revenue'],
      ...data.timeSeries.map((d) => [d.date, String(d.orders), String(d.revenue)]),
      [],
      ['Best Selling Dish', 'Quantity', 'Paid Revenue'],
      ...data.bestDishes.map((d) => [d.name, String(d.total_qty), String(d.paid_revenue)]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const slug = restaurantName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'restaurant';
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-sales-report-${range}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    if (!data) return;
    const slug = restaurantName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'restaurant';
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    let y = 20;
    doc.setFontSize(16);
    doc.text(`${restaurantName} — Sales & Revenue Report`, 20, y);
    y += 8;
    doc.setFontSize(10);
    doc.text(`Period: ${range.toUpperCase()} ${fromDate ? `(${fromDate} to ${toDate || 'Now'})` : ''}`, 20, y);
    y += 10;

    const lines = [
      `Total Valid Orders: ${data.summary.totalOrders}`,
      `Collected Revenue (Paid Only): Rs.${data.summary.collectedRevenue.toFixed(2)}`,
      `Pending Payment Amount: Rs.${data.summary.pendingAmount.toFixed(2)}`,
      `Refunded Amount: Rs.${data.summary.refundedAmount.toFixed(2)}`,
      `Cash Collections: Rs.${data.summary.cashCollected.toFixed(2)}`,
      `UPI Collections: Rs.${data.summary.upiCollected.toFixed(2)}`,
    ];
    for (const l of lines) {
      doc.text(l, 20, y);
      y += 6;
    }

    y += 6;
    doc.setFontSize(12);
    doc.text('Top Selling Dishes', 20, y);
    y += 7;
    doc.setFontSize(10);
    for (const d of data.bestDishes) {
      doc.text(`${d.name} — Qty: ${d.total_qty} | Paid Rev: Rs.${d.paid_revenue.toFixed(2)}`, 20, y);
      y += 6;
    }

    doc.save(`${slug}-sales-report-${range}.pdf`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Sales Analytics & Reports
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Collected revenue reflects verified Paid transactions only. Pending bills and refunds are tracked separately.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            disabled={!data}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={exportPdf}
            disabled={!data}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Period & Date Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
          {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
                setRange(r);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize ${
                range === r && !fromDate ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
          />
        </div>
      </div>

      {loading || !data ? (
        <div className="p-8 text-center text-sm text-slate-500">Generating analytics...</div>
      ) : (
        <>
          {/* KPI Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Collected Revenue</p>
              <p className="font-mono text-lg font-semibold text-emerald-700 mt-1 tabular-nums">
                {formatINR(data.summary.collectedRevenue)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Pending Payment</p>
              <p className="font-mono text-lg font-semibold text-amber-700 mt-1 tabular-nums">
                {formatINR(data.summary.pendingAmount)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Refunded</p>
              <p className="font-mono text-lg font-semibold text-red-700 mt-1 tabular-nums">
                {formatINR(data.summary.refundedAmount)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Cash / UPI</p>
              <p className="font-mono text-xs font-semibold text-slate-900 mt-1.5 tabular-nums">
                {formatINR(data.summary.cashCollected)} / {formatINR(data.summary.upiCollected)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Paid Orders</p>
              <p className="font-mono text-lg font-semibold text-slate-900 mt-1 tabular-nums">
                {data.summary.paidOrdersCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Unpaid Orders</p>
              <p className="font-mono text-lg font-semibold text-slate-900 mt-1 tabular-nums">
                {data.summary.unpaidOrdersCount}
              </p>
            </div>
          </div>

          {/* Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Collected Revenue Trend (INR)</h3>
              <div className="h-64">
                <Line
                  data={{
                    labels: data.timeSeries.map((t) => t.date),
                    datasets: [
                      {
                        label: 'Paid Revenue (INR)',
                        data: data.timeSeries.map((t) => t.revenue),
                        borderColor: '#C2410C',
                        backgroundColor: 'rgba(194, 65, 12, 0.12)',
                        tension: 0.3,
                      },
                    ],
                  }}
                  options={{ responsive: true, maintainAspectRatio: false }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Best-Selling Dishes (Units)</h3>
              <div className="h-64">
                <Bar
                  data={{
                    labels: data.bestDishes.map((d) => d.name),
                    datasets: [
                      {
                        label: 'Quantity Sold',
                        data: data.bestDishes.map((d) => d.total_qty),
                        backgroundColor: '#0F172A',
                        borderRadius: 6,
                      },
                    ],
                  }}
                  options={{ responsive: true, maintainAspectRatio: false }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Payment Method Split (Cash vs UPI)</h3>
              <div className="h-64 flex items-center justify-center">
                <Doughnut
                  data={{
                    labels: ['Cash Collected', 'UPI Collected'],
                    datasets: [
                      {
                        data: [data.summary.cashCollected, data.summary.upiCollected],
                        backgroundColor: ['#16A34A', '#C2410C'],
                      },
                    ],
                  }}
                  options={{ responsive: true, maintainAspectRatio: false }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Category-Wise Paid Revenue</h3>
              <div className="h-64">
                <Bar
                  data={{
                    labels: data.categorySales.map((c) => c.category),
                    datasets: [
                      {
                        label: 'Paid Revenue (INR)',
                        data: data.categorySales.map((c) => c.paid_revenue),
                        backgroundColor: '#D97706',
                        borderRadius: 6,
                      },
                    ],
                  }}
                  options={{ responsive: true, maintainAspectRatio: false }}
                />
              </div>
            </div>
          </div>

          {/* Table-wise & Least-Selling Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
                Table-Wise Sales
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Table</th>
                    <th className="py-2.5 px-4 font-medium text-right">Orders</th>
                    <th className="py-2.5 px-4 font-medium text-right">Paid Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.tableSales.map((t) => (
                    <tr key={t.table_name}>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{t.table_name}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{t.order_count}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                        {formatINR(t.paid_revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
                Least-Selling Dishes
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Dish</th>
                    <th className="py-2.5 px-4 font-medium text-right">Qty</th>
                    <th className="py-2.5 px-4 font-medium text-right">Paid Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.leastDishes.map((d) => (
                    <tr key={d.name}>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{d.name}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">{d.total_qty}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                        {formatINR(d.paid_revenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
