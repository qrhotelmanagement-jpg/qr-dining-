import crypto from 'node:crypto';
import { db, runInTransaction } from '../config/db.ts';

export type DishStatus = 'Pending' | 'Preparing' | 'Ready' | 'Served';
export type OverallOrderStatus =
  | 'NEW'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'PARTIAL_READY'
  | 'READY'
  | 'COMPLETED'
  | 'REJECTED';

export interface OrderItemRow {
  id: number;
  order_id: number;
  menu_item_id: number | null;
  name_en_snapshot: string;
  name_ta_snapshot: string;
  unit_price_snapshot: number;
  quantity: number;
  special_instructions: string;
  dish_status: DishStatus;
  prep_duration_mins: number;
  prep_started_at: string | null;
  estimated_ready_at: string | null;
  ready_at: string | null;
  status_history_json: string;
}

export interface OrderRow {
  id: number;
  order_number: string;
  tracking_token: string;
  client_request_id: string | null;
  table_id: number;
  table_name_snapshot: string;
  table_code_snapshot: string;
  subtotal: number;
  discount_amount: number;
  tax_percent_snapshot: number;
  tax_amount: number;
  service_charge_percent_snapshot: number;
  service_charge_amount: number;
  grand_total: number;
  overall_status: OverallOrderStatus;
  payment_status: string;
  rejection_reason: string;
  special_instructions: string;
  accepted_at: string | null;
  prep_started_at: string | null;
  estimated_ready_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

export function deriveOverallStatus(items: { dish_status: string }[], currentStatus: string): OverallOrderStatus {
  if (currentStatus === 'REJECTED') return 'REJECTED';
  if (currentStatus === 'NEW') return 'NEW';
  if (items.length === 0) return 'ACCEPTED';

  const statuses = items.map((i) => i.dish_status);
  const allPending = statuses.every((s) => s === 'Pending');
  if (allPending) return 'ACCEPTED';

  const allServed = statuses.every((s) => s === 'Served');
  if (allServed) return 'COMPLETED';

  const allReadyOrServed = statuses.every((s) => s === 'Ready' || s === 'Served');
  if (allReadyOrServed) return 'READY';

  const anyPreparing = statuses.some((s) => s === 'Preparing');
  const anyReadyOrServed = statuses.some((s) => s === 'Ready' || s === 'Served');
  const anyPending = statuses.some((s) => s === 'Pending');

  if (anyReadyOrServed && (anyPreparing || anyPending)) {
    return 'PARTIAL_READY';
  }
  if (anyPreparing) {
    return 'PREPARING';
  }
  return 'PREPARING';
}

export function computeTableStatus(tableId: number): 'Available' | 'Occupied' | 'Billing Pending' {
  const activeOrders = db
    .prepare(
      `SELECT id, overall_status, payment_status
       FROM orders
       WHERE table_id = ? AND overall_status != 'REJECTED'`
    )
    .all(tableId) as { id: number; overall_status: string; payment_status: string }[];

  if (activeOrders.length === 0) return 'Available';

  const unpaidReadyOrBilled = activeOrders.some((o) => {
    if (o.payment_status === 'Paid' || o.payment_status === 'Refunded') return false;
    if (o.overall_status === 'READY') return true;
    const inv = db.prepare('SELECT id FROM invoices WHERE order_id = ?').get(o.id);
    return Boolean(inv);
  });

  if (unpaidReadyOrBilled) return 'Billing Pending';

  const hasOpenOrder = activeOrders.some(
    (o) => o.overall_status !== 'COMPLETED' || o.payment_status === 'Pending'
  );
  return hasOpenOrder ? 'Occupied' : 'Available';
}

export function formatTableUniqueId(tableId: number, tableCode?: string | null): string {
  if (tableCode && tableCode.trim()) {
    return tableCode.trim().toUpperCase();
  }
  return `TBL${String(tableId).padStart(3, '0')}`;
}

export function generateNextTableCode(name?: string): string {
  const existingRows = db
    .prepare('SELECT id, table_code FROM tables')
    .all() as { id: number; table_code: string | null }[];
  const usedCodes = new Set(
    existingRows.map((r) => (r.table_code || '').trim().toUpperCase()).filter(Boolean)
  );

  if (name) {
    const match = name.trim().match(/^table\s*(\d+)$/i);
    if (match) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n > 0) {
        const preferred = `TBL${String(n).padStart(3, '0')}`;
        if (!usedCodes.has(preferred)) {
          return preferred;
        }
      }
    }
  }

  let maxNum = existingRows.reduce((max, r) => Math.max(max, r.id), 0);
  for (const code of usedCodes) {
    const m = code.match(/^TBL(\d+)$/);
    if (m) {
      maxNum = Math.max(maxNum, Number(m[1]));
    }
  }

  let nextNum = maxNum + 1;
  let candidate = `TBL${String(nextNum).padStart(3, '0')}`;
  while (usedCodes.has(candidate)) {
    nextNum += 1;
    candidate = `TBL${String(nextNum).padStart(3, '0')}`;
  }
  return candidate;
}

export function findTableByIdentifier(identifier: string) {
  const clean = identifier.trim();
  if (!clean) return undefined;
  return db
    .prepare(
      `SELECT id, name, capacity, table_code, qr_token, is_active, is_archived
       FROM tables
       WHERE UPPER(COALESCE(table_code, '')) = UPPER(?) OR qr_token = ?
       LIMIT 1`
    )
    .get(clean, clean) as
    | {
        id: number;
        name: string;
        capacity: number;
        table_code: string | null;
        qr_token: string;
        is_active: number;
        is_archived: number;
      }
    | undefined;
}

export function hydrateOrder(orderId: number) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as OrderRow | undefined;
  if (!order) return null;

  const tableRow = db
    .prepare('SELECT table_code, qr_token FROM tables WHERE id = ?')
    .get(order.table_id) as { table_code: string | null; qr_token: string } | undefined;

  const resolvedTableCode = formatTableUniqueId(
    order.table_id,
    order.table_code_snapshot || tableRow?.table_code
  );

  const items = db
    .prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC')
    .all(orderId) as unknown as OrderItemRow[];

  const invoice = db
    .prepare('SELECT * FROM invoices WHERE order_id = ?')
    .get(orderId) as Record<string, unknown> | undefined;

  const payments = db
    .prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC')
    .all(orderId) as Record<string, unknown>[];

  return {
    ...order,
    table_code_snapshot: resolvedTableCode,
    table_unique_id: resolvedTableCode,
    items: items.map((item) => ({
      ...item,
      status_history: safeParseJson(item.status_history_json, []),
    })),
    invoice: invoice || null,
    payments,
    serverNow: new Date().toISOString(),
  };
}

export function hydrateOrderByTrackingToken(trackingToken: string) {
  const order = db
    .prepare('SELECT id FROM orders WHERE tracking_token = ?')
    .get(trackingToken) as { id: number } | undefined;
  if (!order) return null;
  return hydrateOrder(order.id);
}

function safeParseJson<T>(str: string, fallback: T): T {
  try {
    return JSON.parse(str) as T;
  } catch {
    return fallback;
  }
}

export function generateNextOrderNumber(): string {
  const row = db.prepare('SELECT COUNT(*) as count FROM orders').get() as { count: number };
  const seq = 1001 + row.count;
  const suffix = crypto.randomInt(10, 99);
  return `KK-${seq}-${suffix}`;
}

export function generateNextInvoiceNumber(): string {
  const row = db.prepare('SELECT COUNT(*) as count FROM invoices').get() as { count: number };
  const seq = 5001 + row.count;
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `INV-${datePart}-${seq}`;
}

export function createCustomerOrder(params: {
  tableId?: string;
  qrToken?: string;
  items: { menuItemId: number; quantity: number; specialInstructions?: string }[];
  specialInstructions?: string;
  clientRequestId?: string;
}) {
  return runInTransaction(() => {
    if (params.clientRequestId) {
      const existing = db
        .prepare('SELECT id FROM orders WHERE client_request_id = ?')
        .get(params.clientRequestId) as { id: number } | undefined;
      if (existing) {
        return { order: hydrateOrder(existing.id)!, deduplicated: true };
      }
    }

    const identifier = (params.tableId || params.qrToken || '').trim();
    const table = findTableByIdentifier(identifier);

    if (!table || table.is_archived === 1) {
      throw new Error('TABLE_NOT_FOUND');
    }

    if (table.is_active !== 1) {
      throw new Error('TABLE_INACTIVE');
    }

    if (!params.items || params.items.length === 0) {
      throw new Error('EMPTY_ORDER');
    }

    const settings = db
      .prepare('SELECT tax_percent, service_charge_percent FROM restaurant_settings WHERE id = 1')
      .get() as { tax_percent: number; service_charge_percent: number };

    const validatedLines: {
      menuItemId: number;
      nameEn: string;
      nameTa: string;
      price: number;
      quantity: number;
      specialInstructions: string;
      prepDurationMins: number;
    }[] = [];

    let subtotal = 0;

    for (const line of params.items) {
      const menuItem = db
        .prepare(
          `SELECT m.id, m.name_en, m.name_ta, m.price, m.is_available, m.is_active, m.prep_duration_mins, c.is_active as cat_active
           FROM menu_items m
           JOIN categories c ON m.category_id = c.id
           WHERE m.id = ?`
        )
        .get(line.menuItemId) as
        | {
            id: number;
            name_en: string;
            name_ta: string;
            price: number;
            is_available: number;
            is_active: number;
            prep_duration_mins: number;
            cat_active: number;
          }
        | undefined;

      if (!menuItem || menuItem.is_active !== 1 || menuItem.cat_active !== 1 || menuItem.is_available !== 1) {
        throw new Error(`ITEM_UNAVAILABLE:${menuItem?.name_en || line.menuItemId}`);
      }

      const qty = Math.max(1, Math.min(50, Math.floor(line.quantity)));
      subtotal = roundMoney(subtotal + menuItem.price * qty);

      validatedLines.push({
        menuItemId: menuItem.id,
        nameEn: menuItem.name_en,
        nameTa: menuItem.name_ta,
        price: menuItem.price,
        quantity: qty,
        specialInstructions: (line.specialInstructions || '').trim().slice(0, 200),
        prepDurationMins: menuItem.prep_duration_mins,
      });
    }

    const taxAmount = roundMoney((subtotal * settings.tax_percent) / 100);
    const serviceChargeAmount = roundMoney((subtotal * settings.service_charge_percent) / 100);
    const grandTotal = roundMoney(subtotal + taxAmount + serviceChargeAmount);
    const orderNumber = generateNextOrderNumber();
    const trackingToken = crypto.randomBytes(20).toString('hex');
    const nowIso = new Date().toISOString();

    const tableCode = formatTableUniqueId(table.id, table.table_code);

    const insertOrder = db.prepare(`
      INSERT INTO orders (
        order_number, tracking_token, client_request_id, table_id, table_name_snapshot, table_code_snapshot,
        subtotal, discount_amount, tax_percent_snapshot, tax_amount,
        service_charge_percent_snapshot, service_charge_amount, grand_total,
        overall_status, payment_status, special_instructions, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'NEW', 'Pending', ?, ?, ?)
    `);

    const orderResult = insertOrder.run(
      orderNumber,
      trackingToken,
      params.clientRequestId || null,
      table.id,
      table.name,
      tableCode,
      subtotal,
      settings.tax_percent,
      taxAmount,
      settings.service_charge_percent,
      serviceChargeAmount,
      grandTotal,
      (params.specialInstructions || '').trim().slice(0, 400),
      nowIso,
      nowIso
    );

    const orderId = Number(orderResult.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO order_items (
        order_id, menu_item_id, name_en_snapshot, name_ta_snapshot,
        unit_price_snapshot, quantity, special_instructions, dish_status,
        prep_duration_mins, status_history_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `);

    for (const line of validatedLines) {
      const history = JSON.stringify([{ status: 'Pending', at: nowIso }]);
      insertItem.run(
        orderId,
        line.menuItemId,
        line.nameEn,
        line.nameTa,
        line.price,
        line.quantity,
        line.specialInstructions,
        line.prepDurationMins,
        history
      );
    }

    return { order: hydrateOrder(orderId)!, deduplicated: false };
  });
}
