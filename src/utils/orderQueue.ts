import type { OrderRecord } from '../types';
import { ApiError, apiFetch } from './api';

export interface QueuedOrderItem {
  menuItemId: number;
  quantity: number;
  specialInstructions: string;
  nameSnapshot?: string;
}

export interface QueuedOrder {
  clientRequestId: string;
  tableId: string;
  tableName: string;
  customerName?: string;
  customerPhone?: string;
  guestCount?: number;
  items: QueuedOrderItem[];
  specialInstructions: string;
  estimatedTotal: number;
  queuedAt: string;
  attempts: number;
  blockedError?: string;
  appendTrackingToken?: string;
}

const QUEUE_KEY_PREFIX = 'kaveri_order_queue_';

export function getOrderQueueKey(tableKey: string): string {
  return `${QUEUE_KEY_PREFIX}${tableKey.trim().toUpperCase()}`;
}

export function readQueuedOrders(tableKey: string): QueuedOrder[] {
  if (!tableKey.trim()) return [];
  try {
    const raw = localStorage.getItem(getOrderQueueKey(tableKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedOrder[]) : [];
  } catch {
    return [];
  }
}

export function writeQueuedOrders(tableKey: string, queue: QueuedOrder[]): void {
  if (!tableKey.trim()) return;
  try {
    const key = getOrderQueueKey(tableKey);
    if (queue.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(queue));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function enqueueOrder(tableKey: string, entry: QueuedOrder): QueuedOrder[] {
  const existing = readQueuedOrders(tableKey);
  if (existing.some((o) => o.clientRequestId === entry.clientRequestId)) {
    return existing;
  }
  const next = [...existing, entry];
  writeQueuedOrders(tableKey, next);
  return next;
}

export function removeQueuedOrder(tableKey: string, clientRequestId: string): QueuedOrder[] {
  const next = readQueuedOrders(tableKey).filter((o) => o.clientRequestId !== clientRequestId);
  writeQueuedOrders(tableKey, next);
  return next;
}

export function isRetryableNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof ApiError) {
    // 5xx server/gateway errors or 408 timeout or 429 rate limit are transient; 4xx validation errors are permanent
    return err.status >= 500 || err.status === 408 || err.status === 429;
  }
  // Native fetch network failures (TypeError, AbortError)
  return true;
}

export async function submitOrderToServer(entry: {
  tableId: string;
  customerName?: string;
  customerPhone?: string;
  guestCount?: number;
  items: { menuItemId: number; quantity: number; specialInstructions?: string }[];
  specialInstructions?: string;
  clientRequestId: string;
  appendTrackingToken?: string;
}): Promise<OrderRecord> {
  const res = await apiFetch<{ order: OrderRecord }>('/api/public/orders', {
    method: 'POST',
    timeoutMs: 10000,
    body: JSON.stringify({
      tableId: entry.tableId,
      qrToken: entry.tableId,
      customerName: entry.customerName || '',
      customerPhone: entry.customerPhone || '',
      guestCount: entry.guestCount,
      items: entry.items.map((i) => ({
        menuItemId: i.menuItemId,
        quantity: i.quantity,
        specialInstructions: i.specialInstructions || '',
      })),
      specialInstructions: entry.specialInstructions || '',
      clientRequestId: entry.clientRequestId,
      ...(entry.appendTrackingToken ? { appendTrackingToken: entry.appendTrackingToken } : {}),
    }),
  });
  return res.order;
}

export async function flushOrderQueue(tableKey: string): Promise<{
  remaining: QueuedOrder[];
  syncedOrders: OrderRecord[];
  stoppedByNetwork: boolean;
}> {
  const queue = readQueuedOrders(tableKey);
  if (queue.length === 0) {
    return { remaining: [], syncedOrders: [], stoppedByNetwork: false };
  }

  const remaining: QueuedOrder[] = [];
  const syncedOrders: OrderRecord[] = [];
  let stoppedByNetwork = false;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (item.blockedError) {
      remaining.push(item);
      continue;
    }

    if (stoppedByNetwork) {
      remaining.push(item);
      continue;
    }

    try {
      const order = await submitOrderToServer({
        tableId: item.tableId,
        customerName: item.customerName,
        customerPhone: item.customerPhone,
        guestCount: item.guestCount,
        items: item.items,
        specialInstructions: item.specialInstructions,
        clientRequestId: item.clientRequestId,
        appendTrackingToken: item.appendTrackingToken,
      });
      syncedOrders.push(order);
    } catch (err) {
      if (isRetryableNetworkError(err)) {
        stoppedByNetwork = true;
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
        });
      } else {
        const message = err instanceof Error ? err.message : 'Order rejected by server.';
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
          blockedError: message,
        });
      }
    }
  }

  writeQueuedOrders(tableKey, remaining);
  return { remaining, syncedOrders, stoppedByNetwork };
}
