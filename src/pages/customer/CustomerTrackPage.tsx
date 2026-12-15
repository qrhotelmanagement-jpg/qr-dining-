import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ChefHat,
  Clock,
  Globe,
  PlusCircle,
  Receipt,
  RefreshCw,
  Utensils,
} from 'lucide-react';
import { io } from 'socket.io-client';
import { useToast } from '../../context/ToastContext';
import type { Language, OrderRecord, RestaurantSettings } from '../../types';
import { apiFetch, formatCountdown, formatDateTime, formatElapsed, formatINR, formatTimeOnly, statusBadgeLabel } from '../../utils/api';

const STEPS = [
  { key: 'NEW', en: 'Order Placed', ta: 'ஆர்டர் அனுப்பப்பட்டது' },
  { key: 'ACCEPTED', en: 'Accepted', ta: 'ஏற்கப்பட்டது' },
  { key: 'PREPARING', en: 'Cooking', ta: 'தயாராகிறது' },
  { key: 'READY', en: 'Ready', ta: 'தயார்' },
  { key: 'COMPLETED', en: 'Served', ta: 'பரிமாறப்பட்டது' },
] as const;

function stepIndexForStatus(status: OrderRecord['overall_status']): number {
  switch (status) {
    case 'NEW':
      return 0;
    case 'ACCEPTED':
      return 1;
    case 'PREPARING':
    case 'PARTIAL_READY':
      return 2;
    case 'READY':
      return 3;
    case 'COMPLETED':
      return 4;
    default:
      return 0;
  }
}

export default function CustomerTrackPage() {
  const { trackingToken = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const routeState = (location.state as { qrToken?: string; tableId?: string } | null) || null;
  const isVercelHost = typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');

  const [order, setOrder] = useState<OrderRecord | null>(null);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [socketOnline, setSocketOnline] = useState(false);
  const [realtimeSupported, setRealtimeSupported] = useState(!isVercelHost);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now());
  const [lang, setLang] = useState<Language>(() => {
    try {
      return localStorage.getItem('kaveri_lang') === 'ta' ? 'ta' : 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('kaveri_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  const resolvedQrToken = useMemo(() => {
    if (order?.table_unique_id) return order.table_unique_id;
    if (order?.table_code_snapshot) return order.table_code_snapshot;
    if (routeState?.qrToken) return routeState.qrToken;
    if (routeState?.tableId) return routeState.tableId;
    try {
      return localStorage.getItem(`kaveri_track_qr_${trackingToken}`) || '';
    } catch {
      return '';
    }
  }, [order, routeState, trackingToken]);

  const fetchOrder = useCallback(async () => {
    if (!trackingToken) return;
    try {
      const data = await apiFetch<{
        order: OrderRecord;
        settings: RestaurantSettings;
        serverNow: string;
      }>(`/api/public/orders/track/${encodeURIComponent(trackingToken)}`);
      setOrder(data.order);
      setSettings(data.settings);
      setErrorMsg('');
      if (data.serverNow) {
        setClockOffsetMs(new Date(data.serverNow).getTime() - Date.now());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to locate order.');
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
      socket.on('order:items-added', handleOrderEvent);
      socket.on('payment:updated', handleOrderEvent);
    })();

    return () => {
      active = false;
      socket?.disconnect();
    };
  }, [trackingToken, fetchOrder, isVercelHost]);

  useEffect(() => {
    if (!trackingToken || socketOnline) return;
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchOrder();
      }
    }, 5000);
    return () => clearInterval(poll);
  }, [trackingToken, socketOnline, fetchOrder]);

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
        <div className="max-w-md w-full rounded-2xl border border-[#E6E2D8] bg-white p-8 text-center space-y-4">
          <h1 className="font-['Fraunces'] text-2xl font-semibold text-slate-900">
            {lang === 'ta' ? 'ஆர்டர் கிடைக்கவில்லை' : 'Order Not Found'}
          </h1>
          <p className="text-sm text-slate-600">{errorMsg}</p>
          <button
            type="button"
            onClick={() => (resolvedQrToken ? navigate(`/customer/${resolvedQrToken}`) : navigate(-1))}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {lang === 'ta' ? 'மெனுவுக்கு திரும்புக' : 'Return to Menu'}
          </button>
        </div>
      </div>
    );
  }

  const activeStepIndex = stepIndexForStatus(order.overall_status);
  const statusHint = (() => {
    if (lang === 'ta') {
      switch (order.overall_status) {
        case 'NEW':
          return 'உங்கள் ஆர்டர் சமையலறைக்கு அனுப்பப்பட்டுள்ளது. உறுதிப்படுத்தலுக்காக காத்திருக்கிறது.';
        case 'ACCEPTED':
          return 'ஆர்டர் ஏற்கப்பட்டது! விரைவில் சமைக்கத் தொடங்கப்படும்.';
        case 'PREPARING':
        case 'PARTIAL_READY':
          return 'உங்கள் உணவுகள் சுடச்சுட தயாராகின்றன.';
        case 'READY':
          return 'உங்கள் உணவுகள் தயார்! விரைவில் உங்கள் மேசைக்கு வரும்.';
        case 'COMPLETED':
          return order.payment_status === 'Paid'
            ? 'பரிமாறப்பட்டு கட்டணம் செலுத்தப்பட்டது. நன்றி!'
            : 'உணவு பரிமாறப்பட்டது! கட்டணம் செலுத்த பில்லிங் கவுண்டரை அணுகவும்.';
        default:
          return '';
      }
    }
    switch (order.overall_status) {
      case 'NEW':
        return 'Order sent! Waiting for the kitchen desk to confirm.';
      case 'ACCEPTED':
        return 'Order confirmed! Chefs will start cooking shortly.';
      case 'PREPARING':
      case 'PARTIAL_READY':
        return 'Your dishes are being cooked fresh right now.';
      case 'READY':
        return 'Your food is ready and coming to your table!';
      case 'COMPLETED':
        return order.payment_status === 'Paid'
          ? 'Served and paid. Thank you for dining with us!'
          : 'All dishes served! Enjoy your meal — settle your bill when ready to leave.';
      default:
        return '';
    }
  })();

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-slate-900 pb-16">
      <header className="bg-white border-b border-[#E6E2D8] sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            {resolvedQrToken ? (
              <Link
                to={
                  order.payment_status === 'Pending' && order.overall_status !== 'REJECTED'
                    ? `/customer/${resolvedQrToken}?addTo=${encodeURIComponent(order.tracking_token)}`
                    : `/customer/${resolvedQrToken}`
                }
                className="inline-flex items-center gap-1 px-2.5 h-9 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] text-xs font-medium text-slate-700 hover:bg-stone-100 transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{lang === 'ta' ? 'மெனு' : 'Menu'}</span>
              </Link>
            ) : null}
            <p className="font-['Fraunces'] text-base sm:text-lg font-semibold text-slate-900 truncate">
              {lang === 'ta' ? settings?.tamil_name : settings?.name || 'Order Status'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
              <span
                className={`w-2 h-2 rounded-full ${
                  socketOnline ? 'bg-emerald-600' : realtimeSupported ? 'bg-amber-500' : 'bg-emerald-600'
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">
                {socketOnline ? 'Live' : realtimeSupported ? 'Syncing' : 'Auto-refresh'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'ta' : 'en'))}
              className="inline-flex items-center gap-1 h-9 px-2.5 rounded-lg border border-[#DED8CC] bg-[#FAF9F6] text-xs font-medium text-slate-800 hover:bg-stone-100"
            >
              <Globe className="w-3.5 h-3.5 text-orange-700" />
              {lang === 'en' ? 'தமிழ்' : 'EN'}
            </button>
            <button
              type="button"
              onClick={() => {
                fetchOrder();
                showToast(lang === 'ta' ? 'நிலை புதுப்பிக்கப்பட்டது' : 'Order status refreshed.', 'info');
              }}
              aria-label="Refresh order status"
              className="w-9 h-9 rounded-lg border border-[#E6E2D8] flex items-center justify-center text-slate-600 hover:bg-stone-50"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 space-y-5">
        {/* Order Hero Summary */}
        <section className="rounded-2xl border border-[#E6E2D8] bg-white p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div>
              <p className="text-xs font-mono text-slate-500">
                <span className="font-semibold text-orange-800">{order.table_name_snapshot}</span>
                {order.table_unique_id ? ` (${order.table_unique_id})` : ''} · {formatDateTime(order.created_at)}
              </p>
              <h1 className="font-['Fraunces'] text-2xl sm:text-3xl font-semibold text-slate-950 mt-1 tabular-nums">
                {lang === 'ta' ? 'ஆர்டர்' : 'Order'} {order.order_number}
              </h1>
              {order.customer_name || order.customer_phone ? (
                <p className="text-xs text-slate-600 mt-1">
                  {order.customer_name}
                  {order.customer_phone ? (
                    <span className="font-mono text-slate-500"> · {order.customer_phone}</span>
                  ) : null}
                  {order.guest_count ? (
                    <span className="text-slate-500">
                      {' '}
                      · {order.guest_count === 6 ? '6+' : order.guest_count}{' '}
                      {lang === 'ta' ? 'பேர்' : 'guests'}
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
            <div className="text-left sm:text-right">
              <span
                className={`inline-block px-2.5 py-1 rounded-lg text-xs font-semibold ${
                  order.overall_status === 'REJECTED'
                    ? 'bg-red-50 text-red-700'
                    : order.overall_status === 'READY' || order.overall_status === 'COMPLETED'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-orange-50 text-orange-800'
                }`}
              >
                {statusBadgeLabel(order.overall_status)}
              </span>
              <p className="text-xs text-slate-500 mt-1">
                {lang === 'ta' ? 'கட்டணம்:' : 'Payment:'}{' '}
                <strong className="text-slate-800">{order.payment_status}</strong>
              </p>
            </div>
          </div>

          {statusHint && order.overall_status !== 'REJECTED' ? (
            <div className="rounded-xl bg-[#FAF9F6] border border-[#E6E2D8] px-4 py-3 text-xs sm:text-sm font-medium text-slate-800">
              {statusHint}
            </div>
          ) : null}

          {order.overall_status === 'REJECTED' ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 space-y-1">
              <p className="font-semibold">
                {lang === 'ta' ? 'ஆர்டர் ரத்து செய்யப்பட்டது' : 'Order Declined / Cleared'}
              </p>
              <p>{order.rejection_reason || 'Please ask your table server for assistance.'}</p>
            </div>
          ) : (
            <div className="pt-1">
              <div className="grid grid-cols-5 gap-2">
                {STEPS.map((step, idx) => {
                  const completed = activeStepIndex >= idx;
                  const current = activeStepIndex === idx;
                  return (
                    <div key={step.key} className="space-y-1.5">
                      <div
                        className={`h-2 rounded-full transition-colors ${
                          completed ? 'bg-orange-700' : 'bg-stone-200'
                        }`}
                      />
                      <p
                        className={`text-[11px] sm:text-xs font-medium ${
                          current ? 'text-orange-800 font-semibold' : completed ? 'text-slate-800' : 'text-slate-400'
                        }`}
                      >
                        {lang === 'ta' ? step.ta : step.en}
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
                    {lang === 'ta' ? 'மதிப்பிடப்பட்ட நேரம்:' : 'Estimated completion:'}{' '}
                    {formatTimeOnly(order.estimated_ready_at)} (
                    <span className="font-mono tabular-nums text-orange-700">
                      {formatCountdown(order.estimated_ready_at, nowMs)}
                    </span>
                    )
                  </span>
                </div>
              ) : null}
            </div>
          )}

          {resolvedQrToken ? (
            order.payment_status === 'Pending' && order.overall_status !== 'REJECTED' ? (
              <div className="space-y-2">
                <Link
                  to={`/customer/${resolvedQrToken}?addTo=${encodeURIComponent(order.tracking_token)}`}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-orange-700 text-white text-sm font-semibold hover:bg-orange-800 transition-colors"
                >
                  <PlusCircle className="w-4 h-4" />
                  {lang === 'ta'
                    ? 'இந்த பில்லில் மேலும் உணவுகள் சேர்க்கவும்'
                    : 'Add More Dishes to This Bill'}
                </Link>
                <p className="text-[11px] text-center text-slate-500">
                  {lang === 'ta'
                    ? `நீங்கள் சேர்க்கும் புதிய உணவுகள் இதே பில் (${order.order_number}) உடன் இணைக்கப்படும்.`
                    : `Any extra dishes you order will be added directly to bill ${order.order_number}.`}
                </p>
              </div>
            ) : (
              <Link
                to={`/customer/${resolvedQrToken}`}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
              >
                <PlusCircle className="w-4 h-4" />
                {lang === 'ta' ? 'புதிய ஆர்டர் செய்க' : 'Start New Order'}
              </Link>
            )
          ) : null}
        </section>

        {/* Individual Dish Tracking */}
        <section className="rounded-2xl border border-[#E6E2D8] bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E6E2D8] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ChefHat className="w-4 h-4 text-orange-700" />
              <h2 className="text-base font-semibold text-slate-900">
                {lang === 'ta' ? 'உணவுகளின் நிலை' : 'Dish-by-Dish Progress'}
              </h2>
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
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-orange-800 tabular-nums">
                        {item.quantity}×
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {lang === 'ta' ? item.name_ta_snapshot : item.name_en_snapshot}
                      </h3>
                      <span className="text-xs text-slate-500">
                        ({lang === 'ta' ? item.name_en_snapshot : item.name_ta_snapshot})
                      </span>
                    </div>
                    {item.special_instructions ? (
                      <p className="text-xs text-slate-500">Note: {item.special_instructions}</p>
                    ) : null}
                    {isPreparing && item.estimated_ready_at ? (
                      <p className="text-xs text-slate-600 tabular-nums">
                        {lang === 'ta' ? 'தொடங்கியது' : 'Started'} {formatTimeOnly(item.prep_started_at)} ·{' '}
                        <span className="font-mono">{formatElapsed(item.prep_started_at, nowMs)}</span> ·{' '}
                        <span className="font-mono font-medium text-orange-700">
                          {formatCountdown(item.estimated_ready_at, nowMs)}
                        </span>
                      </p>
                    ) : isReady && item.ready_at ? (
                      <p className="text-xs text-emerald-700">
                        {item.dish_status} at {formatTimeOnly(item.ready_at)}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500">
                        ~{item.prep_duration_mins} min prep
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
            <h2 className="text-base font-semibold text-slate-900">
              {lang === 'ta' ? 'பில் சுருக்கம்' : 'Order Bill Summary'}
            </h2>
          </div>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>{lang === 'ta' ? 'மொத்த தொகை' : 'Subtotal'}</span>
              <span className="font-mono tabular-nums">{formatINR(order.subtotal)}</span>
            </div>
            {order.discount_amount > 0 ? (
              <div className="flex justify-between text-emerald-700">
                <span>{lang === 'ta' ? 'தள்ளுபடி' : 'Discount'}</span>
                <span className="font-mono tabular-nums">-{formatINR(order.discount_amount)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-slate-600">
              <span>
                {lang === 'ta' ? 'வரி (GST)' : 'GST / Tax'} ({order.tax_percent_snapshot}%)
              </span>
              <span className="font-mono tabular-nums">{formatINR(order.tax_amount)}</span>
            </div>
            {order.service_charge_percent_snapshot > 0 ? (
              <div className="flex justify-between text-slate-600">
                <span>
                  {lang === 'ta' ? 'சேவை கட்டணம்' : 'Service Charge'} ({order.service_charge_percent_snapshot}%)
                </span>
                <span className="font-mono tabular-nums">{formatINR(order.service_charge_amount)}</span>
              </div>
            ) : null}
            <div className="flex justify-between text-base font-bold text-slate-950 pt-2 border-t border-[#E6E2D8]">
              <span>{lang === 'ta' ? 'இறுதி தொகை' : 'Grand Total'}</span>
              <span className="font-mono tabular-nums">{formatINR(order.grand_total)}</span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
