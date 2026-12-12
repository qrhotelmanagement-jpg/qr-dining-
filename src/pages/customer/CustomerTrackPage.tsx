import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { AlertCircle, ArrowLeft, CheckCircle2, ChefHat, Clock, Receipt, RefreshCw, Utensils } from 'lucide-react';
import type { OrderRecord, RestaurantSettings } from '../../types';
import {
  apiFetch,
  formatCountdown,
  formatDateTime,
  formatElapsed,
  formatINR,
  formatTimeOnly,
  statusBadgeLabel,
} from '../../utils/api';

const STEPS: { key: OrderRecord['overall_status'][]; label: string }[] = [
  { key: ['NEW'], label: 'Placed' },
  { key: ['ACCEPTED'], label: 'Accepted' },
  { key: ['PREPARING', 'PARTIAL_READY'], label: 'Preparing' },
  { key: ['READY'], label: 'Ready' },
  { key: ['COMPLETED'], label: 'Completed' },
];

export default function CustomerTrackPage() {
  const { trackingToken = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const navState = location.state as { qrToken?: string; tableId?: string } | null;
  const stateQrToken = navState?.tableId || navState?.qrToken || '';
  const storedQrToken = (() => {
    try {
      return localStorage.getItem(`kaveri_track_qr_${trackingToken}`) || '';
    } catch {
      return '';
    }
  })();

  const isVercelHost = typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');

  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [settings, setSettings] = useState<Partial<RestaurantSettings> | null>(null);
  const [serverQrToken, setServerQrToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [socketOnline, setSocketOnline] = useState(false);
  const [realtimeSupported, setRealtimeSupported] = useState(!isVercelHost);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now());

  const resolvedQrToken = stateQrToken || storedQrToken || serverQrToken;

  const fetchOrder = useCallback(async () => {
    try {
      const data = await apiFetch<{
        order: OrderRecord;
        settings: Partial<RestaurantSettings>;
        tableQrToken?: string;
      }>(`/api/public/orders/track/${encodeURIComponent(trackingToken)}`);
      setOrder(data.order);
      setSettings(data.settings);
      if (data.tableQrToken) setServerQrToken(data.tableQrToken);
      if (data.order.serverNow) {
        setClockOffsetMs(new Date(data.order.serverNow).getTime() - Date.now());
      }
      setErrorMsg('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Order not found.');
    } finally {
      setLoading(false);
    }
  }, [trackingToken]);

  useEffect(() => {
    fetchOrder();
  }, [fetchOrder]);

  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 1000);
    return () => clearInterval(interval);
  }, [clockOffsetMs]);

  useEffect(() => {
    if (settings?.name) {
      document.title = `${settings.name} — Order Tracker`;
    }
  }, [settings?.name]);

  useEffect(() => {
    if (!trackingToken || isVercelHost) return;
    let active = true;
    let socket: ReturnType<typeof io> | null = null;

    (async () => {
      try {
        const health = await apiFetch<{ realtime?: boolean }>('/api/health');
        if (!active) return;
        if (health.realtime === false) {
          setRealtimeSupported(false);
          return;
        }
      } catch {
        // proceed with socket attempt if health check fails transiently
      }

      if (!active) return;
      socket = io({
        auth: { trackingToken },
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 3,
      });

      socket.on('connect', () => {
        setSocketOnline(true);
        socket?.emit('track:join', trackingToken);
        fetchOrder();
      });

      socket.on('disconnect', () => {
        setSocketOnline(false);
      });

      const handleOrderEvent = (updated: OrderRecord) => {
        if (updated && updated.tracking_token === trackingToken) {
          setOrder(updated);
          if (updated.serverNow) {
            setClockOffsetMs(new Date(updated.serverNow).getTime() - Date.now());
          }
        }
      };

      socket.on('order:updated', handleOrderEvent);
      socket.on('payment:updated', handleOrderEvent);
    })();

    return () => {
      active = false;
      if (socket) socket.disconnect();
    };
  }, [trackingToken, isVercelHost, fetchOrder]);

  useEffect(() => {
    if (socketOnline) return;
    if (order?.overall_status === 'COMPLETED' || order?.overall_status === 'REJECTED') return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchOrder();
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [socketOnline, order?.overall_status, fetchOrder]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] p-6 max-w-3xl mx-auto space-y-5">
        <div className="h-24 rounded-2xl bg-stone-200/70 animate-pulse" />
        <div className="h-64 rounded-2xl bg-stone-200/60 animate-pulse" />
      </div>
    );
  }

  if (errorMsg || !order) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-2xl p-8 text-center space-y-4">
          <AlertCircle className="w-10 h-10 text-red-600 mx-auto" />
          <h1 className="font-['Fraunces'] text-2xl font-semibold text-slate-900">Order Not Found</h1>
          <p className="text-sm text-slate-600">{errorMsg}</p>
          <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
            Please check your order link or scan your table QR code again.
          </p>
        </div>
      </div>
    );
  }

  const activeStepIndex = STEPS.findIndex((s) => s.key.includes(order.overall_status));

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-slate-900 pb-16">
      <header className="bg-white border-b border-[#E6E2D8] sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="min-w-0 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => (resolvedQrToken ? navigate(`/customer/${resolvedQrToken}`) : navigate(-1))}
              aria-label="Back to menu"
              className="inline-flex items-center gap-1 px-2.5 h-9 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] text-xs font-medium text-slate-700 hover:bg-stone-100 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <p className="font-['Fraunces'] text-base sm:text-lg font-semibold text-slate-900 truncate">
              {settings?.name || 'Kaveri Kitchen & Spice'}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              <span
                className={`w-2 h-2 rounded-full ${
                  socketOnline ? 'bg-emerald-600' : realtimeSupported ? 'bg-amber-500' : 'bg-emerald-600'
                }`}
                aria-hidden="true"
              />
              {socketOnline ? 'Live updates active' : realtimeSupported ? 'Syncing' : 'Auto-refreshing'}
            </span>
            <button
              type="button"
              onClick={fetchOrder}
              aria-label="Refresh order status"
              className="w-9 h-9 rounded-lg border border-[#E6E2D8] flex items-center justify-center text-slate-600 hover:bg-stone-50"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Order Hero Summary */}
        <section className="rounded-2xl border border-[#E6E2D8] bg-white p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <p className="text-xs font-mono text-slate-500">
                <span className="font-semibold text-orange-800">{order.table_name_snapshot}</span>
                {order.table_unique_id ? ` (${order.table_unique_id})` : ''} · Placed {formatDateTime(order.created_at)}
              </p>
              <h1 className="font-['Fraunces'] text-2xl sm:text-3xl font-semibold text-slate-950 mt-1 tabular-nums">
                Order {order.order_number}
              </h1>
            </div>
            <div className="text-left sm:text-right">
              <span
                className={`inline-block text-sm font-semibold ${
                  order.overall_status === 'REJECTED'
                    ? 'text-red-700'
                    : order.overall_status === 'READY' || order.overall_status === 'COMPLETED'
                      ? 'text-emerald-700'
                      : 'text-orange-700'
                }`}
              >
                {statusBadgeLabel(order.overall_status)}
              </span>
              <p className="text-xs text-slate-500 mt-0.5">
                Payment: <strong className="text-slate-800">{order.payment_status}</strong>
              </p>
            </div>
          </div>

          {order.overall_status === 'REJECTED' ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 space-y-1">
              <p className="font-semibold">Order Declined by Kitchen Desk</p>
              <p>{order.rejection_reason || 'Please ask your table server for assistance.'}</p>
            </div>
          ) : (
            <div className="pt-2">
              <div className="grid grid-cols-5 gap-2">
                {STEPS.map((step, idx) => {
                  const completed = activeStepIndex >= idx;
                  const current = activeStepIndex === idx;
                  return (
                    <div key={step.label} className="space-y-1.5">
                      <div
                        className={`h-1.5 rounded-full transition-colors ${
                          completed ? 'bg-orange-700' : 'bg-stone-200'
                        }`}
                      />
                      <p
                        className={`text-[11px] sm:text-xs font-medium ${
                          current ? 'text-orange-800' : completed ? 'text-slate-800' : 'text-slate-400'
                        }`}
                      >
                        {step.label}
                      </p>
                    </div>
                  );
                })}
              </div>
              {order.estimated_ready_at &&
              order.overall_status !== 'READY' &&
              order.overall_status !== 'COMPLETED' ? (
                <div className="mt-4 pt-4 border-t border-[#F0ECE2] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                    <Clock className="w-4 h-4 text-orange-700" />
                    Estimated completion: {formatTimeOnly(order.estimated_ready_at)} (
                    <span className="font-mono tabular-nums text-orange-700">
                      {formatCountdown(order.estimated_ready_at, nowMs)}
                    </span>
                    )
                  </span>
                  <span className="text-slate-400">Times are kitchen estimates, not guarantees.</span>
                </div>
              ) : null}
            </div>
          )}
        </section>

        {/* Individual Dish Tracking */}
        <section className="rounded-2xl border border-[#E6E2D8] bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E6E2D8] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ChefHat className="w-4 h-4 text-orange-700" />
              <h2 className="text-base font-semibold text-slate-900">Dish-by-Dish Kitchen Progress</h2>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">{order.items.length} items</span>
          </div>

          <div className="divide-y divide-[#F0ECE2]">
            {order.items.map((item) => {
              const isPreparing = item.dish_status === 'Preparing';
              const isReady = item.dish_status === 'Ready' || item.dish_status === 'Served';

              return (
                <div key={item.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-orange-800 tabular-nums">
                        {item.quantity}×
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900">{item.name_en_snapshot}</h3>
                      <span className="text-xs text-slate-500">({item.name_ta_snapshot})</span>
                    </div>
                    {item.special_instructions ? (
                      <p className="text-xs text-slate-500">Note: {item.special_instructions}</p>
                    ) : null}
                    {isPreparing && item.estimated_ready_at ? (
                      <p className="text-xs text-slate-600 tabular-nums">
                        Started {formatTimeOnly(item.prep_started_at)} · Elapsed{' '}
                        <span className="font-mono">{formatElapsed(item.prep_started_at, nowMs)}</span> · Est. ready in{' '}
                        <span className="font-mono font-medium text-orange-700">
                          {formatCountdown(item.estimated_ready_at, nowMs)}
                        </span>
                      </p>
                    ) : isReady && item.ready_at ? (
                      <p className="text-xs text-emerald-700">
                        Marked {item.dish_status} at {formatTimeOnly(item.ready_at)}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Est. prep time: ~{item.prep_duration_mins} min
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                        isReady
                          ? 'text-emerald-700'
                          : isPreparing
                            ? 'text-amber-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {isReady ? <CheckCircle2 className="w-4 h-4" /> : <Utensils className="w-3.5 h-3.5" />}
                      {item.dish_status}
                    </span>
                    <span className="font-mono text-sm text-slate-800 tabular-nums">
                      {formatINR(item.unit_price_snapshot * item.quantity)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Bill Summary */}
        <section className="rounded-2xl border border-[#E6E2D8] bg-white p-6 space-y-3">
          <div className="flex items-center gap-2 pb-2 border-b border-[#F0ECE2]">
            <Receipt className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">Order Bill Summary</h2>
          </div>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatINR(order.subtotal)}</span>
            </div>
            {order.discount_amount > 0 ? (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span className="font-mono tabular-nums">-{formatINR(order.discount_amount)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-slate-600">
              <span>GST / Tax ({order.tax_percent_snapshot}%)</span>
              <span className="font-mono tabular-nums">{formatINR(order.tax_amount)}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Service Charge ({order.service_charge_percent_snapshot}%)</span>
              <span className="font-mono tabular-nums">{formatINR(order.service_charge_amount)}</span>
            </div>
            <div className="flex justify-between text-base font-semibold text-slate-950 pt-2 border-t border-[#E6E2D8]">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">{formatINR(order.grand_total)}</span>
            </div>
          </div>

          {resolvedQrToken ? (
            <div className="pt-3">
              <Link
                to={`/customer/${resolvedQrToken}`}
                className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-5 py-2.5 rounded-xl border border-[#DED8CC] text-sm font-medium text-slate-800 hover:bg-stone-50 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Menu & Order More
              </Link>
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
