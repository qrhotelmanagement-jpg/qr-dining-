import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Title,
  Tooltip,
  type ChartOptions,
  type ScriptableContext,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lightbulb,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  TrendingUp,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { ReportsData, RestaurantSettings, SalesAiInsights } from '../../types';
import { apiFetch, formatINR } from '../../utils/api';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Filler,
  Title,
  Tooltip,
  Legend
);

type ReportRange = 'daily' | 'weekly' | 'monthly' | 'yearly';
type ViewTab = 'all' | 'menu' | 'tables';

const RANGE_OPTIONS: { id: ReportRange; label: string; subtitle: string }[] = [
  { id: 'daily', label: 'Today', subtitle: 'Today so far' },
  { id: 'weekly', label: '7 Days', subtitle: 'Last 7 days' },
  { id: 'monthly', label: '30 Days', subtitle: 'Last 30 days' },
  { id: 'yearly', label: '12 Months', subtitle: 'Last 12 months' },
];

const QUICK_PROMPTS = [
  { label: 'Sales forecast', prompt: 'Predict our sales volume and expected revenue for the upcoming period.' },
  { label: 'Menu review', prompt: 'Review our best-selling and least-selling dishes and suggest menu improvements.' },
  { label: 'Cash, UPI & pending bills', prompt: 'Review our Cash vs UPI split, pending bills, and collection health.' },
];

export default function ReportsPage() {
  const [range, setRange] = useState<ReportRange>('weekly');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [viewTab, setViewTab] = useState<ViewTab>('all');
  const [trendMetric, setTrendMetric] = useState<'revenue' | 'orders'>('revenue');
  const [dishMetric, setDishMetric] = useState<'qty' | 'revenue'>('qty');
  const [dishTableTab, setDishTableTab] = useState<'least' | 'best'>('least');
  const [tableSearch, setTableSearch] = useState('');

  const [data, setData] = useState<ReportsData | null>(null);
  const [restaurantName, setRestaurantName] = useState('Restaurant');
  const [loading, setLoading] = useState(true);
  const [reportsError, setReportsError] = useState('');

  const [aiInsights, setAiInsights] = useState<SalesAiInsights | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiQuestion, setAiQuestion] = useState('');

  useEffect(() => {
    apiFetch<{ settings: RestaurantSettings }>('/api/admin/settings')
      .then((res) => {
        if (res.settings?.name) setRestaurantName(res.settings.name);
      })
      .catch(() => {});
  }, []);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setReportsError('');
    try {
      const params = new URLSearchParams({ range });
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const res = await apiFetch<ReportsData>(`/api/admin/reports?${params.toString()}`);
      setData(res);
      setAiInsights(null);
      setAiError('');
    } catch (err) {
      setReportsError(err instanceof Error ? err.message : 'Failed to load sales reports.');
    } finally {
      setLoading(false);
    }
  }, [range, fromDate, toDate]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const runAiInsights = async (overrideQuestion?: string) => {
    if (!data || aiLoading) return;
    const questionText = (overrideQuestion ?? aiQuestion).trim();
    if (overrideQuestion !== undefined) {
      setAiQuestion(overrideQuestion);
    }

    setAiLoading(true);
    setAiError('');
    try {
      const res = await apiFetch<{ insights: SalesAiInsights }>('/api/admin/reports/ai-insights', {
        method: 'POST',
        body: JSON.stringify({
          range,
          from: fromDate,
          to: toDate,
          restaurantName,
          question: questionText,
          report: data,
        }),
      });
      setAiInsights(res.insights);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to generate AI sales review.');
    } finally {
      setAiLoading(false);
    }
  };

  const derived = useMemo(() => {
    if (!data) return null;
    const { summary, timeSeries, bestDishes, categorySales, tableSales } = data;

    const avgOrderValue =
      summary.paidOrdersCount > 0 ? summary.collectedRevenue / summary.paidOrdersCount : 0;
    const totalPaymentCollected = summary.cashCollected + summary.upiCollected;
    const cashPct =
      totalPaymentCollected > 0 ? Math.round((summary.cashCollected / totalPaymentCollected) * 100) : 0;
    const upiPct = totalPaymentCollected > 0 ? 100 - cashPct : 0;
    const settlementPct =
      summary.totalOrders > 0 ? Math.round((summary.paidOrdersCount / summary.totalOrders) * 100) : 0;

    let peakBucket = timeSeries[0] || null;
    for (const pt of timeSeries) {
      if (!peakBucket || pt.revenue > peakBucket.revenue) {
        peakBucket = pt;
      }
    }
    const avgBucketRevenue =
      timeSeries.length > 0
        ? timeSeries.reduce((acc, p) => acc + p.revenue, 0) / timeSeries.length
        : 0;

    const totalCategoryRevenue = categorySales.reduce((acc, c) => acc + c.paid_revenue, 0);
    const maxTableRevenue = tableSales.reduce((m, t) => Math.max(m, t.paid_revenue), 0);
    const topDish = bestDishes[0] || null;

    return {
      avgOrderValue,
      totalPaymentCollected,
      cashPct,
      upiPct,
      settlementPct,
      peakBucket,
      avgBucketRevenue,
      totalCategoryRevenue,
      maxTableRevenue,
      topDish,
    };
  }, [data]);

  const filteredTables = useMemo(() => {
    if (!data) return [];
    const q = tableSearch.trim().toLowerCase();
    if (!q) return data.tableSales;
    return data.tableSales.filter((t) => t.table_name.toLowerCase().includes(q));
  }, [data, tableSearch]);

  const activeDishesList = useMemo(() => {
    if (!data) return [];
    const source = dishTableTab === 'least' ? data.leastDishes : data.bestDishes;
    const q = tableSearch.trim().toLowerCase();
    if (!q) return source;
    return source.filter((d) => d.name.toLowerCase().includes(q));
  }, [data, dishTableTab, tableSearch]);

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

    if (aiInsights) {
      rows.push(
        [],
        ['AI Sales Review & Prediction'],
        ['Executive Review', aiInsights.executiveReview],
        ['Forecast Horizon', aiInsights.salesPrediction.horizonLabel],
        [
          'Projected Revenue Range (INR)',
          `${aiInsights.salesPrediction.projectedRevenueMin} - ${aiInsights.salesPrediction.projectedRevenueMax}`,
        ],
        ['Projected Orders', String(aiInsights.salesPrediction.projectedOrders)],
        ['Forecast Confidence', aiInsights.salesPrediction.confidenceLevel]
      );
    }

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
    const ensureSpace = (needed = 12) => {
      if (y + needed > 278) {
        doc.addPage();
        y = 20;
      }
    };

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
      ensureSpace();
      doc.text(l, 20, y);
      y += 6;
    }

    y += 6;
    ensureSpace(14);
    doc.setFontSize(12);
    doc.text('Top Selling Dishes', 20, y);
    y += 7;
    doc.setFontSize(10);
    for (const d of data.bestDishes) {
      ensureSpace();
      doc.text(`${d.name} — Qty: ${d.total_qty} | Paid Rev: Rs.${d.paid_revenue.toFixed(2)}`, 20, y);
      y += 6;
    }

    if (aiInsights) {
      y += 6;
      ensureSpace(18);
      doc.setFontSize(12);
      doc.text('AI Sales Review & Forecast', 20, y);
      y += 7;
      doc.setFontSize(10);
      const reviewLines = doc.splitTextToSize(aiInsights.executiveReview, 170) as string[];
      for (const rl of reviewLines) {
        ensureSpace();
        doc.text(rl, 20, y);
        y += 5.5;
      }
      y += 3;
      ensureSpace(14);
      doc.text(
        `${aiInsights.salesPrediction.horizonLabel}: Rs.${aiInsights.salesPrediction.projectedRevenueMin.toFixed(
          0
        )} - Rs.${aiInsights.salesPrediction.projectedRevenueMax.toFixed(0)} (${
          aiInsights.salesPrediction.projectedOrders
        } orders, ${aiInsights.salesPrediction.confidenceLevel} confidence)`,
        20,
        y
      );
      y += 7;
      for (const step of aiInsights.nextSteps) {
        const wrapped = doc.splitTextToSize(`• ${step}`, 170) as string[];
        for (const wl of wrapped) {
          ensureSpace();
          doc.text(wl, 20, y);
          y += 5.5;
        }
      }
    }

    doc.save(`${slug}-sales-report-${range}.pdf`);
  };

  const activeRangeMeta = RANGE_OPTIONS.find((o) => o.id === range) || RANGE_OPTIONS[1];
  const periodLabel = fromDate
    ? `${fromDate} – ${toDate || 'Today'}`
    : activeRangeMeta.subtitle;

  const lineChartOptions: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0F172A',
        padding: 10,
        cornerRadius: 8,
        callbacks: {
          label: (ctx) => {
            const val = Number(ctx.parsed.y || 0);
            return trendMetric === 'revenue' ? `Paid Revenue: ${formatINR(val)}` : `Orders: ${val}`;
          },
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: '#64748B', font: { size: 11 } },
      },
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: 'rgba(15, 23, 42, 0.06)' },
        ticks: {
          color: '#64748B',
          font: { size: 11 },
          callback: (value) =>
            trendMetric === 'revenue' ? `₹${Number(value).toLocaleString('en-IN')}` : String(value),
        },
      },
    },
  };

  const horizontalBarOptions: ChartOptions<'bar'> = {
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0F172A',
        padding: 10,
        cornerRadius: 8,
        callbacks: {
          label: (ctx) => {
            const val = Number(ctx.parsed.x || 0);
            return dishMetric === 'revenue' ? `Paid Revenue: ${formatINR(val)}` : `Sold: ${val} units`;
          },
        },
      },
    },
    scales: {
      x: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: 'rgba(15, 23, 42, 0.06)' },
        ticks: {
          color: '#64748B',
          font: { size: 11 },
          callback: (value) =>
            dishMetric === 'revenue' ? `₹${Number(value).toLocaleString('en-IN')}` : String(value),
        },
      },
      y: {
        grid: { display: false },
        ticks: { color: '#0F172A', font: { size: 11, weight: 600 } },
      },
    },
  };

  const doughnutOptions: ChartOptions<'doughnut'> = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '72%',
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0F172A',
        padding: 10,
        cornerRadius: 8,
        callbacks: {
          label: (ctx) => `${ctx.label}: ${formatINR(Number(ctx.parsed || 0))}`,
        },
      },
    },
  };

  const hasAnyOrders = Boolean(data && data.summary.totalOrders > 0);

  return (
    <div className="space-y-6">
      {/* Header & Exports */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="font-['Fraunces'] text-2xl sm:text-3xl font-semibold tracking-tight text-slate-950">
            Sales Analytics & Reports
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Verified paid collections, channel split, dish velocity, and revenue forecast ·{' '}
            <span className="font-medium text-slate-800">{periodLabel}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadReports}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!data}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={exportPdf}
            disabled={!data}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Period Filter & View Switcher Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                  setRange(opt.id);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  range === opt.id && !fromDate
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            {(
              [
                { id: 'all', label: 'Overview' },
                { id: 'menu', label: 'Dishes & Categories' },
                { id: 'tables', label: 'Tables & Channels' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
            <Calendar className="w-3.5 h-3.5" />
            Custom:
          </span>
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs text-slate-800 bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <span className="text-slate-400">to</span>
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs text-slate-800 bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          {(fromDate || toDate) ? (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" />
              Clear
            </button>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 h-36 rounded-2xl bg-slate-200/80 animate-pulse" />
            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-36 rounded-2xl bg-slate-200/70 animate-pulse" />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 h-72 rounded-2xl bg-slate-200/70 animate-pulse" />
            <div className="lg:col-span-5 h-72 rounded-2xl bg-slate-200/70 animate-pulse" />
          </div>
        </div>
      ) : reportsError || !data || !derived ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-5 flex items-center justify-between gap-4">
          <p className="text-sm text-red-700">{reportsError || 'Unable to load reports right now.'}</p>
          <button
            type="button"
            onClick={loadReports}
            className="px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 shrink-0"
          >
            Retry
          </button>
        </div>
      ) : !hasAnyOrders ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <UtensilsCrossed className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-slate-900">No Orders in {periodLabel}</h3>
            <p className="text-xs text-slate-600">
              Try switching to 30 Days or 12 Months, or place a dine-in / Take Away order to see live revenue analytics.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
                setRange('monthly');
              }}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              View 30 Days
            </button>
            <Link
              to="/admin/takeaway"
              className="px-4 py-2 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700"
            >
              Create Take Away Order
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Executive KPI Strip: 1 Focal Collected Revenue Card + 3 Structured Metric Cards */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Focal Collected Revenue Card */}
            <div className="lg:col-span-4 rounded-2xl bg-[#0B1220] text-white p-5 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-300">Verified Collected Revenue</span>
                <span className="text-xs font-mono text-emerald-400 tabular-nums">
                  {derived.settlementPct}% settled
                </span>
              </div>

              <div>
                <p className="font-mono text-3xl font-bold tracking-tight text-white tabular-nums">
                  {formatINR(data.summary.collectedRevenue)}
                </p>
                <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
                  Avg bill: <span className="font-mono text-slate-200">{formatINR(derived.avgOrderValue)}</span>{' '}
                  · {data.summary.paidOrdersCount} paid / {data.summary.totalOrders} total orders
                </p>
              </div>
            </div>

            {/* 3 Supporting Cards */}
            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {/* Cash vs UPI Split Card */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Cash vs UPI Split</span>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {derived.cashPct}% / {derived.upiPct}%
                  </span>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-600">Cash</span>
                    <span className="font-mono font-semibold text-slate-950 tabular-nums">
                      {formatINR(data.summary.cashCollected)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-slate-600">UPI</span>
                    <span className="font-mono font-semibold text-slate-950 tabular-nums">
                      {formatINR(data.summary.upiCollected)}
                    </span>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
                  <div
                    className="h-full bg-emerald-600 transition-all"
                    style={{ width: `${derived.cashPct}%` }}
                  />
                  <div
                    className="h-full bg-[#C84B0A] transition-all"
                    style={{ width: `${derived.upiPct}%` }}
                  />
                </div>
              </div>

              {/* Pending & Refunded Card */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-3">
                <span className="text-xs font-medium text-slate-500">Pending & Refunds</span>
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs text-slate-600">
                      Pending ({data.summary.unpaidOrdersCount})
                    </span>
                    <span
                      className={`font-mono text-sm font-semibold tabular-nums ${
                        data.summary.pendingAmount > 0 ? 'text-amber-700' : 'text-slate-900'
                      }`}
                    >
                      {formatINR(data.summary.pendingAmount)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 pt-1.5 border-t border-slate-100">
                    <span className="text-xs text-slate-600">Refunded</span>
                    <span
                      className={`font-mono text-sm font-semibold tabular-nums ${
                        data.summary.refundedAmount > 0 ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {formatINR(data.summary.refundedAmount)}
                    </span>
                  </div>
                </div>
                <Link
                  to="/admin/cashier"
                  className="text-[11px] font-medium text-orange-700 hover:underline inline-flex items-center gap-1"
                >
                  Review Cashier & Payments <ArrowUpRight className="w-3 h-3" />
                </Link>
              </div>

              {/* Top Seller & Peak Day Card */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-3">
                <span className="text-xs font-medium text-slate-500">Top Performance</span>
                <div className="space-y-2">
                  <div>
                    <p className="text-[11px] text-slate-500">Best-selling dish</p>
                    <p className="text-xs font-semibold text-slate-950 truncate mt-0.5">
                      {derived.topDish
                        ? `${derived.topDish.name} · ${derived.topDish.total_qty} sold`
                        : '—'}
                    </p>
                  </div>
                  <div className="pt-1.5 border-t border-slate-100">
                    <p className="text-[11px] text-slate-500">Peak period bucket</p>
                    <p className="text-xs font-mono font-semibold text-slate-900 tabular-nums truncate mt-0.5">
                      {derived.peakBucket
                        ? `${derived.peakBucket.date} · ${formatINR(derived.peakBucket.revenue)}`
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Overview Charts: Revenue Trend + Payment Donut */}
          {(viewTab === 'all' || viewTab === 'tables') && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">
                      {trendMetric === 'revenue' ? 'Collected Revenue Trend' : 'Order Volume Trend'}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      Avg per bucket:{' '}
                      <span className="font-mono font-medium text-slate-700">
                        {formatINR(derived.avgBucketRevenue)}
                      </span>
                      {derived.peakBucket
                        ? ` · Peak: ${derived.peakBucket.date} (${formatINR(derived.peakBucket.revenue)})`
                        : ''}
                    </p>
                  </div>

                  <div className="inline-flex items-center p-1 rounded-lg bg-slate-100">
                    <button
                      type="button"
                      onClick={() => setTrendMetric('revenue')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        trendMetric === 'revenue'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Revenue (₹)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTrendMetric('orders')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        trendMetric === 'orders'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Orders (#)
                    </button>
                  </div>
                </div>

                <div className="h-64">
                  <Line
                    data={{
                      labels: data.timeSeries.map((t) => t.date),
                      datasets: [
                        {
                          label: trendMetric === 'revenue' ? 'Paid Revenue (INR)' : 'Orders',
                          data: data.timeSeries.map((t) =>
                            trendMetric === 'revenue' ? t.revenue : t.orders
                          ),
                          borderColor: trendMetric === 'revenue' ? '#C84B0A' : '#0F172A',
                          borderWidth: 2.5,
                          pointRadius: 3.5,
                          pointHoverRadius: 5,
                          pointBackgroundColor: '#ffffff',
                          pointBorderWidth: 2,
                          fill: true,
                          backgroundColor: (context: ScriptableContext<'line'>) => {
                            const chart = context.chart;
                            const { ctx, chartArea } = chart;
                            if (!chartArea) return 'rgba(200, 75, 10, 0.12)';
                            const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                            if (trendMetric === 'revenue') {
                              gradient.addColorStop(0, 'rgba(200, 75, 10, 0.22)');
                              gradient.addColorStop(1, 'rgba(200, 75, 10, 0.0)');
                            } else {
                              gradient.addColorStop(0, 'rgba(15, 23, 42, 0.18)');
                              gradient.addColorStop(1, 'rgba(15, 23, 42, 0.0)');
                            }
                            return gradient;
                          },
                          tension: 0.35,
                        },
                      ],
                    }}
                    options={lineChartOptions}
                  />
                </div>
              </div>

              <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-950">Payment Mix</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Verified Cash vs UPI receipts</p>
                </div>

                <div className="h-44 relative flex items-center justify-center">
                  <Doughnut
                    data={{
                      labels: ['Cash Collected', 'UPI Collected'],
                      datasets: [
                        {
                          data:
                            derived.totalPaymentCollected > 0
                              ? [data.summary.cashCollected, data.summary.upiCollected]
                              : [1, 0],
                          backgroundColor:
                            derived.totalPaymentCollected > 0
                              ? ['#16A34A', '#C84B0A']
                              : ['#E2E8F0', '#E2E8F0'],
                          borderWidth: 0,
                          hoverOffset: 4,
                        },
                      ],
                    }}
                    options={doughnutOptions}
                  />
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-[11px] text-slate-500">Collected</span>
                    <span className="font-mono text-sm font-bold text-slate-950 tabular-nums">
                      {formatINR(derived.totalPaymentCollected)}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" />
                      Cash ({derived.cashPct}%)
                    </span>
                    <span className="font-mono font-semibold text-slate-950 tabular-nums">
                      {formatINR(data.summary.cashCollected)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#C84B0A]" />
                      UPI ({derived.upiPct}%)
                    </span>
                    <span className="font-mono font-semibold text-slate-950 tabular-nums">
                      {formatINR(data.summary.upiCollected)}
                    </span>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Dishes & Categories Visual Analytics */}
          {(viewTab === 'all' || viewTab === 'menu') && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">Best-Selling Dishes</h3>
                    <p className="text-xs text-slate-500 mt-0.5">Ranked by units sold & paid revenue</p>
                  </div>
                  <div className="inline-flex items-center p-1 rounded-lg bg-slate-100">
                    <button
                      type="button"
                      onClick={() => setDishMetric('qty')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                        dishMetric === 'qty' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Units
                    </button>
                    <button
                      type="button"
                      onClick={() => setDishMetric('revenue')}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                        dishMetric === 'revenue'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Revenue (₹)
                    </button>
                  </div>
                </div>

                {data.bestDishes.length === 0 ? (
                  <p className="text-xs text-slate-500 py-12 text-center">
                    No dish sales recorded for this period.
                  </p>
                ) : (
                  <div className="h-64">
                    <Bar
                      data={{
                        labels: data.bestDishes.slice(0, 7).map((d) => d.name),
                        datasets: [
                          {
                            label: dishMetric === 'qty' ? 'Units Sold' : 'Paid Revenue',
                            data: data.bestDishes
                              .slice(0, 7)
                              .map((d) => (dishMetric === 'qty' ? d.total_qty : d.paid_revenue)),
                            backgroundColor: data.bestDishes
                              .slice(0, 7)
                              .map((_, idx) => (idx === 0 ? '#C84B0A' : '#0F172A')),
                            borderRadius: 6,
                            barThickness: 20,
                            maxBarThickness: 24,
                          },
                        ],
                      }}
                      options={horizontalBarOptions}
                    />
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-950">Category Revenue Share</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Contribution by menu category</p>
                </div>

                {data.categorySales.length === 0 ? (
                  <p className="text-xs text-slate-500 py-12 text-center">
                    No category sales recorded yet.
                  </p>
                ) : (
                  <div className="space-y-3.5">
                    {data.categorySales.map((c) => {
                      const pct =
                        derived.totalCategoryRevenue > 0
                          ? Math.round((c.paid_revenue / derived.totalCategoryRevenue) * 100)
                          : 0;
                      return (
                        <div key={c.category} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-slate-900 truncate">{c.category}</span>
                            <span className="font-mono text-slate-600 tabular-nums shrink-0">
                              {c.total_qty} qty · <strong className="text-slate-950">{formatINR(c.paid_revenue)}</strong> ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-amber-600 transition-all"
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Searchable Table-Wise & Dish Velocity Breakdown Tables */}
          <section className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">Detailed Breakdown</h3>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Filter tables or dishes..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {(viewTab === 'all' || viewTab === 'tables') && (
                <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <span className="font-semibold text-sm text-slate-900">Table & Counter Sales</span>
                    <span className="text-xs font-mono text-slate-500 tabular-nums">
                      {filteredTables.length} sources
                    </span>
                  </div>
                  {filteredTables.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No matching tables or channels.
                    </div>
                  ) : (
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2.5 px-4 font-medium">Table / Channel</th>
                          <th className="py-2.5 px-4 font-medium text-right">Orders</th>
                          <th className="py-2.5 px-4 font-medium text-right">Paid Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredTables.map((t) => {
                          const share =
                            derived.maxTableRevenue > 0
                              ? Math.round((t.paid_revenue / derived.maxTableRevenue) * 100)
                              : 0;
                          return (
                            <tr key={t.table_name} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4">
                                <p className="font-medium text-slate-900">{t.table_name}</p>
                                <div className="mt-1 h-1 w-24 rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className="h-full bg-slate-800 rounded-full"
                                    style={{ width: `${Math.max(4, share)}%` }}
                                  />
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                                {t.order_count}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-950">
                                {formatINR(t.paid_revenue)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {(viewTab === 'all' || viewTab === 'menu') && (
                <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900">Dish Performance</span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100">
                      <button
                        type="button"
                        onClick={() => setDishTableTab('least')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                          dishTableTab === 'least'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Slowest Moving
                      </button>
                      <button
                        type="button"
                        onClick={() => setDishTableTab('best')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium ${
                          dishTableTab === 'best'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Top Performers
                      </button>
                    </div>
                  </div>
                  {activeDishesList.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      No matching dishes found.
                    </div>
                  ) : (
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2.5 px-4 font-medium">Dish</th>
                          <th className="py-2.5 px-4 font-medium text-right">Qty</th>
                          <th className="py-2.5 px-4 font-medium text-right">Paid Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeDishesList.map((d) => (
                          <tr key={d.name} className="hover:bg-slate-50/70">
                            <td className="py-3 px-4">
                              <p className="font-medium text-slate-900">{d.name}</p>
                              {dishTableTab === 'least' && d.total_qty <= 1 ? (
                                <span className="text-[11px] text-amber-700">Low order volume</span>
                              ) : null}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                              {d.total_qty}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-950">
                              {formatINR(d.paid_revenue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* AI Sales Review & Prediction */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-600 text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-950">
                    AI Sales Review & Prediction
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Generate a data-backed forecast, slow-mover review, and action checklist for {periodLabel}.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => runAiInsights()}
                disabled={aiLoading}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700 disabled:opacity-60 transition shrink-0"
              >
                {aiLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Analyzing Sales...
                  </>
                ) : aiInsights ? (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    Regenerate Analysis
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Review Sales & Predict
                  </>
                )}
              </button>
            </div>

            <div className="space-y-2.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runAiInsights();
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={aiQuestion}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  placeholder="Optional: Ask about next week's target, slow-moving dishes, or pending bills..."
                  maxLength={400}
                  className="flex-1 rounded-xl border border-slate-200 bg-slate-50/50 px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500 focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={aiLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  Ask AI
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">Quick focus:</span>
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    disabled={aiLoading}
                    onClick={() => runAiInsights(qp.prompt)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-800 disabled:opacity-50 transition"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>
            </div>

            {aiError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{aiError}</span>
              </div>
            )}

            {aiLoading && !aiInsights && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 flex items-center justify-center gap-3 text-xs text-slate-600">
                <Loader2 className="w-4 h-4 animate-spin text-orange-600" />
                Reviewing orders, dish velocity, and revenue trends...
              </div>
            )}

            {aiInsights && (
              <div className="space-y-4">
                {aiInsights.questionAnswer && (
                  <div className="rounded-xl border border-orange-200 bg-orange-50/50 p-4">
                    <p className="text-[11px] font-semibold text-orange-800 mb-1">
                      Answer to Your Question
                    </p>
                    <p className="text-sm text-slate-800 leading-relaxed">
                      {aiInsights.questionAnswer}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-5 rounded-xl bg-[#0B1220] text-white p-5 flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-300">
                          <TrendingUp className="w-4 h-4" />
                          {aiInsights.salesPrediction.horizonLabel}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            aiInsights.salesPrediction.confidenceLevel === 'High'
                              ? 'text-emerald-400'
                              : aiInsights.salesPrediction.confidenceLevel === 'Medium'
                                ? 'text-amber-300'
                                : 'text-slate-300'
                          }`}
                        >
                          {aiInsights.salesPrediction.confidenceLevel} Confidence
                        </span>
                      </div>

                      <div>
                        <p className="text-[11px] text-slate-400">Projected Paid Revenue</p>
                        <p className="font-mono text-2xl font-bold text-white mt-0.5 tabular-nums">
                          {formatINR(aiInsights.salesPrediction.projectedRevenueMin)} –{' '}
                          {formatINR(aiInsights.salesPrediction.projectedRevenueMax)}
                        </p>
                      </div>

                      <div className="pt-1 text-xs">
                        <span className="text-slate-400">Projected Orders: </span>
                        <span className="font-mono font-semibold text-white tabular-nums">
                          {aiInsights.salesPrediction.projectedOrders}
                        </span>
                      </div>
                    </div>

                    <div className="border-t border-slate-800 pt-3 space-y-1.5 text-xs text-slate-300">
                      {aiInsights.salesPrediction.expectedPeakNote && (
                        <p>
                          <span className="text-slate-400">Peak outlook: </span>
                          {aiInsights.salesPrediction.expectedPeakNote}
                        </p>
                      )}
                      {aiInsights.salesPrediction.forecastBasis && (
                        <p className="text-[11px] text-slate-400 leading-relaxed">
                          {aiInsights.salesPrediction.forecastBasis}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-slate-50/40 p-5 space-y-4">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <h4 className="text-xs font-semibold text-slate-500">
                          Executive Sales Review
                        </h4>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          Updated{' '}
                          {new Date(aiInsights.generatedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800 leading-relaxed">
                        {aiInsights.executiveReview}
                      </p>
                    </div>

                    {aiInsights.keyInsights.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {aiInsights.keyInsights.map((insight, idx) => {
                          const toneStyles =
                            insight.tone === 'positive'
                              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                              : insight.tone === 'warning'
                                ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                                : 'border-sky-200 bg-sky-50/70 text-sky-950';
                          const Icon =
                            insight.tone === 'positive'
                              ? CheckCircle2
                              : insight.tone === 'warning'
                                ? AlertTriangle
                                : Lightbulb;
                          return (
                            <div
                              key={`${insight.title}-${idx}`}
                              className={`rounded-lg border p-3 space-y-1 ${toneStyles}`}
                            >
                              <div className="flex items-center gap-1.5 text-xs font-semibold">
                                <Icon className="w-3.5 h-3.5 shrink-0" />
                                <span>{insight.title}</span>
                              </div>
                              <p className="text-xs opacity-90 leading-relaxed">{insight.detail}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h4 className="text-xs font-semibold text-slate-500">
                      Menu & Category Recommendations
                    </h4>
                    <div className="divide-y divide-slate-100">
                      {aiInsights.menuActions.map((act, idx) => (
                        <div key={`${act.target}-${idx}`} className="py-2.5 first:pt-0 last:pb-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">{act.target}</span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                              <ArrowUpRight className="w-3 h-3" />
                              {act.expectedImpact}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-1">{act.recommendation}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h4 className="text-xs font-semibold text-slate-500">
                      Recommended Action Checklist
                    </h4>
                    <ul className="space-y-2">
                      {aiInsights.nextSteps.map((step, idx) => (
                        <li key={idx} className="flex items-start gap-2 text-xs text-slate-700">
                          <CheckCircle2 className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                          <span>{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
