import { useCallback, useEffect, useState } from 'react';
import { Clock, Minus, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { DishStatus, OrderRecord } from '../../types';
import { apiFetch, formatCountdown, formatElapsed, formatTimeOnly, statusBadgeLabel } from '../../utils/api';

const COLUMNS: { id: string; title: string; statuses: OrderRecord['overall_status'][] }[] = [
  { id: 'accepted', title: 'Accepted Queue', statuses: ['ACCEPTED'] },
  { id: 'preparing', title: 'Preparing / Partial Ready', statuses: ['PREPARING', 'PARTIAL_READY'] },
  { id: 'ready', title: 'All Dishes Ready', statuses: ['READY'] },
  { id: 'completed', title: 'Completed', statuses: ['COMPLETED'] },
];

const DISH_STATUSES: DishStatus[] = ['Pending', 'Preparing', 'Ready', 'Served'];

export default function KitchenPage() {
  const { socket, socketConnected } = useAuth();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now());
  const [busyItemKey, setBusyItemKey] = useState<string | null>(null);

  const fetchKitchen = useCallback(
    async (silent = false) => {
      try {
        const data = await apiFetch<{ orders: OrderRecord[]; serverNow: string }>('/api/admin/kitchen/orders');
        setOrders(data.orders);
        if (data.serverNow) {
          setClockOffsetMs(new Date(data.serverNow).getTime() - Date.now());
        }
      } catch (err) {
        if (!silent) {
          showToast(err instanceof Error ? err.message : 'Failed to load kitchen queue.', 'error');
        }
      } finally {
        setLoading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    fetchKitchen();
  }, [fetchKitchen]);

  useEffect(() => {
    if (socketConnected) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchKitchen(true);
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [socketConnected, fetchKitchen]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 1000);
    return () => clearInterval(timer);
  }, [clockOffsetMs]);

  useEffect(() => {
    if (!socket) return;
    const sync = () => fetchKitchen(true);
    socket.on('order:updated', sync);
    socket.on('payment:updated', sync);
    return () => {
      socket.off('order:updated', sync);
      socket.off('payment:updated', sync);
    };
  }, [socket, fetchKitchen]);

  const updateDish = async (
    orderId: number,
    itemId: number,
    payload: { dish_status?: DishStatus; prep_duration_mins?: number }
  ) => {
    const key = `${orderId}-${itemId}`;
    setBusyItemKey(key);
    try {
      const res = await apiFetch<{ order: OrderRecord }>(
        `/api/admin/kitchen/orders/${orderId}/items/${itemId}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update dish.', 'error');
    } finally {
      setBusyItemKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Kitchen Display & Preparation Kanban
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Track and update each dish individually. Preparation clocks use authoritative server timestamps (estimates, not guarantees).
          </p>
        </div>
        <button
          type="button"
          onClick={() => fetchKitchen(false)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Sync Pass
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-96 rounded-xl bg-slate-200/70 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {COLUMNS.map((col) => {
            const colOrders = orders.filter((o) => col.statuses.includes(o.overall_status));
            return (
              <section key={col.id} className="rounded-xl border border-slate-200 bg-slate-100/70 p-3.5 space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-sm font-semibold text-slate-900">{col.title}</h3>
                  <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                    {colOrders.length}
                  </span>
                </div>

                {colOrders.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white/60 p-6 text-center text-xs text-slate-500">
                    No orders in {col.title.toLowerCase()}.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {colOrders.map((order) => (
                      <article
                        key={order.id}
                        className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
                          <div>
                            <p className="font-mono text-sm font-semibold text-slate-950 tabular-nums">
                              {order.order_number}
                            </p>
                            <p className="text-xs font-medium text-orange-700 mt-0.5">
                              {order.table_name_snapshot}
                              {order.table_unique_id ? ` (${order.table_unique_id})` : ''} · {statusBadgeLabel(order.overall_status)}
                            </p>
                          </div>
                          <div className="text-right text-[11px] text-slate-500 tabular-nums">
                            <p>Rec: {formatTimeOnly(order.accepted_at || order.created_at)}</p>
                            {order.estimated_ready_at ? (
                              <p className="font-mono font-medium text-amber-700">
                                Est: {formatTimeOnly(order.estimated_ready_at)}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        {order.special_instructions ? (
                          <p className="text-xs text-orange-800 bg-orange-50 px-2.5 py-1.5 rounded-lg">
                            Order note: {order.special_instructions}
                          </p>
                        ) : null}

                        {/* Per-Dish Controls */}
                        <div className="space-y-3">
                          {order.items.map((item) => {
                            const key = `${order.id}-${item.id}`;
                            const isBusy = busyItemKey === key;

                            return (
                              <div
                                key={item.id}
                                className="rounded-lg border border-slate-200 p-3 space-y-2 bg-slate-50/50"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="text-sm font-semibold text-slate-900">
                                      <span className="font-mono text-orange-700">{item.quantity}×</span>{' '}
                                      {item.name_en_snapshot}
                                    </p>
                                    {item.special_instructions ? (
                                      <p className="text-xs text-slate-600 mt-0.5">
                                        Note: {item.special_instructions}
                                      </p>
                                    ) : null}
                                  </div>
                                  <span
                                    className={`text-[11px] font-semibold shrink-0 ${
                                      item.dish_status === 'Ready' || item.dish_status === 'Served'
                                        ? 'text-emerald-700'
                                        : item.dish_status === 'Preparing'
                                          ? 'text-amber-700'
                                          : 'text-slate-600'
                                    }`}
                                  >
                                    {item.dish_status}
                                  </span>
                                </div>

                                {/* Timer & Duration Adjustment */}
                                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                                  {item.dish_status === 'Preparing' && item.prep_started_at ? (
                                    <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-800">
                                      <Clock className="w-3 h-3" />
                                      {formatElapsed(item.prep_started_at, nowMs)} / rem{' '}
                                      {formatCountdown(item.estimated_ready_at, nowMs)}
                                    </span>
                                  ) : (
                                    <span className="tabular-nums">Est. {item.prep_duration_mins} min</span>
                                  )}

                                  {item.dish_status !== 'Served' ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={isBusy || item.prep_duration_mins <= 2}
                                        onClick={() =>
                                          updateDish(order.id, item.id, {
                                            prep_duration_mins: Math.max(1, item.prep_duration_mins - 5),
                                          })
                                        }
                                        aria-label="Decrease prep estimate by 5 minutes"
                                        className="w-6 h-6 rounded border border-slate-200 bg-white flex items-center justify-center hover:bg-slate-100 disabled:opacity-40"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="font-mono text-[11px] px-1 tabular-nums">
                                        {item.prep_duration_mins}m
                                      </span>
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() =>
                                          updateDish(order.id, item.id, {
                                            prep_duration_mins: Math.min(180, item.prep_duration_mins + 5),
                                          })
                                        }
                                        aria-label="Increase prep estimate by 5 minutes"
                                        className="w-6 h-6 rounded border border-slate-200 bg-white flex items-center justify-center hover:bg-slate-100 disabled:opacity-40"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : null}
                                </div>

                                {/* Per-Dish Status Buttons */}
                                <div className="grid grid-cols-4 gap-1 pt-1">
                                  {DISH_STATUSES.map((st) => (
                                    <button
                                      key={st}
                                      type="button"
                                      disabled={isBusy || item.dish_status === st}
                                      onClick={() => updateDish(order.id, item.id, { dish_status: st })}
                                      className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                                        item.dish_status === st
                                          ? st === 'Ready' || st === 'Served'
                                            ? 'bg-emerald-700 text-white'
                                            : st === 'Preparing'
                                              ? 'bg-amber-600 text-white'
                                              : 'bg-slate-900 text-white'
                                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                                      }`}
                                    >
                                      {st}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
