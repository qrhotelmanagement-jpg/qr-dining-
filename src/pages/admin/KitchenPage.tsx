import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Flame,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Utensils,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { DishStatus, OrderRecord } from '../../types';
import { apiFetch, formatCountdown, formatElapsed, formatTimeOnly, statusBadgeLabel } from '../../utils/api';

type StageFilter = 'active' | 'accepted' | 'preparing' | 'ready' | 'completed';

const STAGE_TABS: { id: StageFilter; label: string }[] = [
  { id: 'active', label: 'Active Kitchen' },
  { id: 'accepted', label: 'Queued' },
  { id: 'preparing', label: 'Cooking' },
  { id: 'ready', label: 'Ready to Serve' },
  { id: 'completed', label: 'Completed' },
];

function getNextDishStatus(current: DishStatus): DishStatus | null {
  if (current === 'Pending') return 'Preparing';
  if (current === 'Preparing') return 'Ready';
  if (current === 'Ready') return 'Served';
  return null;
}

function getPreviousDishStatus(current: DishStatus): DishStatus | null {
  if (current === 'Preparing') return 'Pending';
  if (current === 'Ready') return 'Preparing';
  if (current === 'Served') return 'Ready';
  return null;
}

function getBulkAction(order: OrderRecord): {
  label: string;
  target: 'Preparing' | 'Ready' | 'Served';
  style: string;
} | null {
  const hasPending = order.items.some((i) => i.dish_status === 'Pending');
  const hasPreparing = order.items.some((i) => i.dish_status === 'Preparing');
  const hasReady = order.items.some((i) => i.dish_status === 'Ready');

  if (hasPending && !hasPreparing && !hasReady) {
    return {
      label: 'Start All Dishes',
      target: 'Preparing',
      style: 'bg-amber-600 hover:bg-amber-700 text-white',
    };
  }
  if (hasPending || hasPreparing) {
    return {
      label: 'Mark All Ready',
      target: 'Ready',
      style: 'bg-emerald-700 hover:bg-emerald-800 text-white',
    };
  }
  if (hasReady) {
    return {
      label: 'Serve All Dishes',
      target: 'Served',
      style: 'bg-slate-900 hover:bg-slate-800 text-white',
    };
  }
  return null;
}

export default function KitchenPage() {
  const { socket, socketConnected } = useAuth();
  const { showToast } = useToast();

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [newOrders, setNewOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [stage, setStage] = useState<StageFilter>('active');
  const [search, setSearch] = useState('');
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now());
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const fetchKitchen = useCallback(
    async (silent = false) => {
      try {
        const data = await apiFetch<{
          orders: OrderRecord[];
          newOrders?: OrderRecord[];
          serverNow: string;
        }>('/api/admin/kitchen/orders');
        setOrders(data.orders);
        setNewOrders(data.newOrders || []);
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
  }, [socket, fetchKitchen]);

  const acceptIncomingOrder = async (orderId: number, startCooking: boolean) => {
    setBusyKey(`accept-${orderId}`);
    try {
      await apiFetch(`/api/admin/orders/${orderId}/accept`, { method: 'PATCH' });
      if (startCooking) {
        await apiFetch(`/api/admin/kitchen/orders/${orderId}/bulk`, {
          method: 'PATCH',
          body: JSON.stringify({ dish_status: 'Preparing' }),
        });
      }
      showToast(
        startCooking ? 'Order accepted and cooking started.' : 'Order accepted into kitchen queue.',
        'success'
      );
      await fetchKitchen(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not accept order.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const updateDish = async (
    orderId: number,
    itemId: number,
    payload: { dish_status?: DishStatus; prep_duration_mins?: number }
  ) => {
    const key = `item-${orderId}-${itemId}`;
    setBusyKey(key);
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
      setBusyKey(null);
    }
  };

  const updateOrderBulk = async (orderId: number, dishStatus: 'Preparing' | 'Ready' | 'Served') => {
    setBusyKey(`order-${orderId}`);
    try {
      const res = await apiFetch<{ order: OrderRecord }>(`/api/admin/kitchen/orders/${orderId}/bulk`, {
        method: 'PATCH',
        body: JSON.stringify({ dish_status: dishStatus }),
      });
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
      const label =
        dishStatus === 'Preparing'
          ? 'All dishes started'
          : dishStatus === 'Ready'
            ? 'All dishes marked ready'
            : 'All dishes marked served';
      showToast(`${res.order.table_name_snapshot}: ${label}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update order.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const counts = useMemo(() => {
    const accepted = orders.filter((o) => o.overall_status === 'ACCEPTED').length;
    const preparing = orders.filter(
      (o) => o.overall_status === 'PREPARING' || o.overall_status === 'PARTIAL_READY'
    ).length;
    const ready = orders.filter((o) => o.overall_status === 'READY').length;
    const completed = orders.filter((o) => o.overall_status === 'COMPLETED').length;
    return {
      active: accepted + preparing + ready,
      accepted,
      preparing,
      ready,
      completed,
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (stage === 'active' && o.overall_status === 'COMPLETED') return false;
      if (stage === 'accepted' && o.overall_status !== 'ACCEPTED') return false;
      if (
        stage === 'preparing' &&
        o.overall_status !== 'PREPARING' &&
        o.overall_status !== 'PARTIAL_READY'
      ) {
        return false;
      }
      if (stage === 'ready' && o.overall_status !== 'READY') return false;
      if (stage === 'completed' && o.overall_status !== 'COMPLETED') return false;

      if (!q) return true;
      return (
        o.table_name_snapshot.toLowerCase().includes(q) ||
        o.order_number.toLowerCase().includes(q) ||
        (o.table_unique_id || '').toLowerCase().includes(q) ||
        (o.customer_name || '').toLowerCase().includes(q) ||
        (o.customer_phone || '').toLowerCase().includes(q) ||
        o.items.some((i) => i.name_en_snapshot.toLowerCase().includes(q))
      );
    });
  }, [orders, stage, search]);

  return (
    <div className="space-y-5 min-w-0">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Kitchen Display &amp; Preparation
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            One-tap controls for every ticket and dish. Live prep timers update automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="relative flex-1 sm:w-56 min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search table or dish..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <button
            type="button"
            onClick={() => fetchKitchen(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Incoming NEW Orders Banner (accept straight from kitchen without switching tabs) */}
      {newOrders.length > 0 ? (
        <section className="rounded-2xl border border-orange-300 bg-orange-50/90 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-orange-700 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">
                {newOrders.length} New {newOrders.length === 1 ? 'Order' : 'Orders'} Waiting to Start
              </h3>
            </div>
            <span className="text-xs font-medium text-orange-800">Tap to send straight to cooking</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {newOrders.map((ord) => {
              const isAccepting = busyKey === `accept-${ord.id}`;
              return (
                <div
                  key={ord.id}
                  className="rounded-xl border border-orange-200 bg-white p-3.5 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {ord.table_name_snapshot}
                        {ord.customer_name ? ` · ${ord.customer_name}` : ''}
                      </span>
                      <span className="font-mono text-xs text-slate-500">{ord.order_number}</span>
                    </div>
                    <p className="text-xs text-slate-700">
                      {ord.items.map((i) => `${i.quantity}× ${i.name_en_snapshot}`).join(' · ')}
                    </p>
                    {ord.special_instructions ? (
                      <p className="text-xs text-orange-800 bg-orange-50 px-2 py-1 rounded">
                        Note: {ord.special_instructions}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isAccepting}
                      onClick={() => acceptIncomingOrder(ord.id, true)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-orange-700 text-white text-xs font-semibold hover:bg-orange-800 disabled:opacity-50"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      {isAccepting ? 'Starting...' : 'Accept & Start Cooking'}
                    </button>
                    <button
                      type="button"
                      disabled={isAccepting}
                      onClick={() => acceptIncomingOrder(ord.id, false)}
                      className="py-2 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Queue
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Stage Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {STAGE_TABS.map((tab) => {
          const active = stage === tab.id;
          const count = counts[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStage(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`font-mono px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tickets Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-64 rounded-2xl bg-slate-200/70 animate-pulse" />
          ))}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-2">
          <ChefHat className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-medium text-slate-700">
            {search.trim()
              ? 'No kitchen tickets match your search.'
              : stage === 'active'
                ? 'All caught up! No active orders in the kitchen right now.'
                : `No orders in ${STAGE_TABS.find((t) => t.id === stage)?.label.toLowerCase()}.`}
          </p>
          {stage === 'active' && counts.completed > 0 ? (
            <button
              type="button"
              onClick={() => setStage('completed')}
              className="text-xs font-semibold text-orange-700 hover:underline"
            >
              View {counts.completed} completed {counts.completed === 1 ? 'order' : 'orders'}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {filteredOrders.map((order) => {
            const bulkAction = getBulkAction(order);
            const isOrderBusy = busyKey === `order-${order.id}`;
            const statusTone =
              order.overall_status === 'COMPLETED'
                ? 'border-slate-200 bg-white'
                : order.overall_status === 'READY'
                  ? 'border-emerald-300 bg-emerald-50/20'
                  : order.overall_status === 'PREPARING' || order.overall_status === 'PARTIAL_READY'
                    ? 'border-amber-300 bg-white'
                    : 'border-orange-300 bg-white';

            return (
              <article
                key={order.id}
                className={`rounded-2xl border p-4 space-y-3.5 shadow-xs ${statusTone}`}
              >
                {/* Ticket Header: Table First, Big & Readable */}
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-950">
                        {order.table_name_snapshot}
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          order.overall_status === 'COMPLETED' || order.overall_status === 'READY'
                            ? 'bg-emerald-100 text-emerald-800'
                            : order.overall_status === 'PREPARING' || order.overall_status === 'PARTIAL_READY'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-orange-100 text-orange-800'
                        }`}
                      >
                        {statusBadgeLabel(order.overall_status)}
                      </span>
                    </div>
                    <p className="font-mono text-xs text-slate-500 mt-0.5 tabular-nums">
                      {order.order_number}
                      {order.table_unique_id ? ` · ${order.table_unique_id}` : ''}
                      {order.customer_name ? ` · ${order.customer_name}` : ''}
                    </p>
                  </div>

                  <div className="text-right text-xs text-slate-500 tabular-nums shrink-0">
                    <p className="font-medium text-slate-700">
                      {formatTimeOnly(order.accepted_at || order.created_at)}
                    </p>
                    {order.estimated_ready_at ? (
                      <p className="font-mono text-[11px] font-semibold text-amber-700">
                        ETA {formatTimeOnly(order.estimated_ready_at)}
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        {formatElapsed(order.accepted_at || order.created_at, nowMs)} ago
                      </p>
                    )}
                  </div>
                </div>

                {order.special_instructions ? (
                  <p className="text-xs font-medium text-orange-900 bg-orange-50 border border-orange-200 px-3 py-2 rounded-xl">
                    Order Note: {order.special_instructions}
                  </p>
                ) : null}

                {/* Dishes List */}
                <div className="space-y-2.5">
                  {order.items.map((item) => {
                    const isBusy = busyKey === `item-${order.id}-${item.id}` || isOrderBusy;
                    const nextStatus = getNextDishStatus(item.dish_status);
                    const prevStatus = getPreviousDishStatus(item.dish_status);

                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-950">
                              <span className="font-mono text-orange-700 mr-1.5">
                                {item.quantity}×
                              </span>
                              {item.name_en_snapshot}
                            </p>
                            {item.special_instructions ? (
                              <p className="text-xs text-amber-800 font-medium mt-0.5">
                                Note: {item.special_instructions}
                              </p>
                            ) : null}
                          </div>

                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 ${
                              item.dish_status === 'Served'
                                ? 'bg-emerald-700 text-white'
                                : item.dish_status === 'Ready'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : item.dish_status === 'Preparing'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {item.dish_status}
                          </span>
                        </div>

                        {/* Timer + Prep Adjust */}
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                          {item.dish_status === 'Preparing' && item.prep_started_at ? (
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums text-amber-800 font-medium">
                              <Clock className="w-3.5 h-3.5" />
                              {formatElapsed(item.prep_started_at, nowMs)} · left{' '}
                              {formatCountdown(item.estimated_ready_at, nowMs)}
                            </span>
                          ) : (
                            <span className="tabular-nums text-slate-500">
                              Est. {item.prep_duration_mins} min
                            </span>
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
                                className="w-7 h-7 rounded-lg border border-slate-200 bg-white flex items-center justify-center hover:bg-slate-100 disabled:opacity-40"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="font-mono text-xs px-1 tabular-nums">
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
                                className="w-7 h-7 rounded-lg border border-slate-200 bg-white flex items-center justify-center hover:bg-slate-100 disabled:opacity-40"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          ) : null}
                        </div>

                        {/* One-Tap Primary Action + Optional Undo */}
                        <div className="flex items-center gap-2 pt-0.5">
                          {nextStatus ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => updateDish(order.id, item.id, { dish_status: nextStatus })}
                              className={`flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ${
                                nextStatus === 'Preparing'
                                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                  : nextStatus === 'Ready'
                                    ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                                    : 'bg-slate-900 hover:bg-slate-800 text-white'
                              }`}
                            >
                              {nextStatus === 'Preparing' ? (
                                <>
                                  <Flame className="w-3.5 h-3.5" />
                                  Start Preparing
                                </>
                              ) : nextStatus === 'Ready' ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  Mark Ready
                                </>
                              ) : (
                                <>
                                  <Utensils className="w-3.5 h-3.5" />
                                  Mark Served
                                </>
                              )}
                            </button>
                          ) : (
                            <div className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Served
                            </div>
                          )}

                          {prevStatus ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => updateDish(order.id, item.id, { dish_status: prevStatus })}
                              title={`Move back to ${prevStatus}`}
                              className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Undo
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Whole-Order 1-Tap Action */}
                {bulkAction && order.items.length > 0 ? (
                  <button
                    type="button"
                    disabled={isOrderBusy}
                    onClick={() => updateOrderBulk(order.id, bulkAction.target)}
                    className={`w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ${bulkAction.style}`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {isOrderBusy ? 'Updating Order...' : bulkAction.label}
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
