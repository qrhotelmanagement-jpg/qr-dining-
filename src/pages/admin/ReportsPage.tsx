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
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lightbulb,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  TrendingUp,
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
  Title,
  Tooltip,
  Legend
);

const QUICK_PROMPTS = [
  { label: 'Sales forecast', prompt: 'Predict our sales volume and expected revenue for the upcoming period.' },
  { label: 'Menu review', prompt: 'Review our best-selling and least-selling dishes and suggest menu improvements.' },
  { label: 'Cash, UPI & pending bills', prompt: 'Review our Cash vs UPI split, pending bills, and collection health.' },
];

export default function ReportsPage() {
  const [range, setRange] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('weekly');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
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
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={exportPdf}
            disabled={!data}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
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

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">Generating analytics...</div>
      ) : reportsError || !data ? (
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

          {/* Gemini AI Sales Review & Forecast */}
          <section className="rounded-2xl border border-orange-200/80 bg-gradient-to-br from-orange-50/70 via-white to-amber-50/50 p-5 sm:p-6 space-y-5 shadow-xs">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    AI Sales Review & Prediction
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Analyze revenue trends, dish performance, and generate an upcoming sales forecast for your selected period.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => runAiInsights()}
                disabled={aiLoading}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-700 disabled:opacity-60 transition shrink-0 shadow-xs"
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

            {/* Optional question + quick focus prompts */}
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
                  className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500/30 focus:border-orange-500"
                />
                <button
                  type="submit"
                  disabled={aiLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 shrink-0"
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
                    className="px-2.5 py-1 rounded-lg border border-orange-200 bg-white/90 text-[11px] font-medium text-orange-800 hover:bg-orange-100/70 disabled:opacity-50 transition"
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
              <div className="rounded-xl border border-orange-100 bg-white/80 p-6 flex items-center justify-center gap-3 text-xs text-slate-600">
                <Loader2 className="w-4 h-4 animate-spin text-orange-600" />
                Reviewing orders, dish velocity, and revenue trends...
              </div>
            )}

            {aiInsights && (
              <div className="space-y-4">
                {aiInsights.questionAnswer && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-orange-700 mb-1">
                      Answer to Your Question
                    </p>
                    <p className="text-sm text-slate-800 leading-relaxed">
                      {aiInsights.questionAnswer}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Sales Prediction Card */}
                  <div className="lg:col-span-5 rounded-xl bg-slate-900 text-white p-5 flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-300">
                          <TrendingUp className="w-4 h-4" />
                          {aiInsights.salesPrediction.horizonLabel}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            aiInsights.salesPrediction.confidenceLevel === 'High'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : aiInsights.salesPrediction.confidenceLevel === 'Medium'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-slate-700 text-slate-300'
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

                      <div className="pt-1 flex items-center gap-4 text-xs">
                        <div>
                          <span className="text-slate-400">Projected Orders: </span>
                          <span className="font-mono font-semibold text-white tabular-nums">
                            {aiInsights.salesPrediction.projectedOrders}
                          </span>
                        </div>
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

                  {/* Executive Sales Review & Key Insights */}
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Executive Sales Review
                        </h4>
                        <span className="text-[11px] text-slate-400">
                          Updated {new Date(aiInsights.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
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

                {/* Menu Recommendations & Next Steps */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Menu & Category Recommendations
                    </h4>
                    <div className="divide-y divide-slate-100">
                      {aiInsights.menuActions.map((act, idx) => (
                        <div key={`${act.target}-${idx}`} className="py-2.5 first:pt-0 last:pb-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">{act.target}</span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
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
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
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
