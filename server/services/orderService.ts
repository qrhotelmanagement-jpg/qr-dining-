import crypto from 'node:crypto';
import { getSupabase } from '../config/supabase.ts';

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

export function deriveOverallStatus(
  items: { dish_status: string }[],
  currentStatus: string
): OverallOrderStatus {
  if (currentStatus === 'REJECTED') return 'REJECTED';
  if (currentStatus === 'NEW') return 'NEW';
  if (items.length === 0) return 'ACCEPTED';

  const statuses = items.map((i) => i.dish_status);
  if (statuses.every((s) => s === 'Pending')) return 'ACCEPTED';
  if (statuses.every((s) => s === 'Served')) return 'COMPLETED';
  if (statuses.every((s) => s === 'Ready' || s === 'Served')) return 'READY';

  const anyPreparing = statuses.some((s) => s === 'Preparing');
  const anyReadyOrServed = statuses.some((s) => s === 'Ready' || s === 'Served');
  const anyPending = statuses.some((s) => s === 'Pending');

  if (anyReadyOrServed && (anyPreparing || anyPending)) {
    return 'PARTIAL_READY';
  }
  return 'PREPARING';
}

export function computeTableStatusFromData(
  tableOrders: { id: number; overall_status: string; payment_status: string }[],
  invoicedOrderIds: Set<number>
): 'Available' | 'Occupied' | 'Billing Pending' {
  const activeOrders = tableOrders.filter((o) => o.overall_status !== 'REJECTED');
  if (activeOrders.length === 0) return 'Available';

  const unpaidReadyOrBilled = activeOrders.some((o) => {
    if (o.payment_status === 'Paid' || o.payment_status === 'Refunded') return false;
    if (o.overall_status === 'READY') return true;
    return invoicedOrderIds.has(Number(o.id));
  });

  if (unpaidReadyOrBilled) return 'Billing Pending';

  const hasOpenOrder = activeOrders.some(
    (o) => o.overall_status !== 'COMPLETED' || o.payment_status === 'Pending'
  );
  return hasOpenOrder ? 'Occupied' : 'Available';
}

export async function computeTableStatus(
  tableId: number
): Promise<'Available' | 'Occupied' | 'Billing Pending'> {
  const sb = getSupabase();
  const { data: orders } = await sb
    .from('orders')
    .select('id, overall_status, payment_status')
    .eq('table_id', tableId)
    .neq('overall_status', 'REJECTED');

  const activeOrders = (orders || []) as { id: number; overall_status: string; payment_status: string }[];
  if (activeOrders.length === 0) return 'Available';

  const orderIds = activeOrders.map((o) => Number(o.id));
  const { data: invoices } = await sb
    .from('invoices')
    .select('order_id')
    .in('order_id', orderIds);

  const invoicedSet = new Set((invoices || []).map((i) => Number(i.order_id)));
  return computeTableStatusFromData(activeOrders, invoicedSet);
}

export function formatTableUniqueId(tableId: number, tableCode?: string | null): string {
  if (tableCode && tableCode.trim()) {
    return tableCode.trim().toUpperCase();
  }
  return `TBL${String(tableId).padStart(3, '0')}`;
}

export async function generateNextTableCode(name?: string): Promise<string> {
  const sb = getSupabase();
  const { data: existingRows } = await sb.from('tables').select('id, table_code');
  const rows = (existingRows || []) as { id: number; table_code: string | null }[];

  const usedCodes = new Set(
    rows.map((r) => (r.table_code || '').trim().toUpperCase()).filter(Boolean)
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

  let maxNum = rows.reduce((max, r) => Math.max(max, Number(r.id)), 0);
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

export async function findTableByIdentifier(identifier: string) {
  const clean = identifier.trim();
  if (!clean) return undefined;
  const sb = getSupabase();

  const upperCode = clean.toUpperCase();
  const { data: byCode } = await sb
    .from('tables')
    .select('id, name, capacity, table_code, qr_token, is_active, is_archived')
    .ilike('table_code', upperCode)
    .limit(1)
    .maybeSingle();

  if (byCode) {
    return byCode as {
      id: number;
      name: string;
      capacity: number;
      table_code: string | null;
      qr_token: string;
      is_active: number;
      is_archived: number;
    };
  }

  const { data: byToken } = await sb
    .from('tables')
    .select('id, name, capacity, table_code, qr_token, is_active, is_archived')
    .eq('qr_token', clean)
    .limit(1)
    .maybeSingle();

  return (byToken || undefined) as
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

function safeParseJson<T>(str: string, fallback: T): T {
  try {
    return JSON.parse(str) as T;
  } catch {
    return fallback;
  }
}

export function encodeGuestIntoNotes(params: {
  notes?: string;
  customerName?: string;
  customerPhone?: string;
  guestCount?: number;
}): string {
  const cleanNotes = (params.notes || '').trim().slice(0, 400);
  const name = (params.customerName || '').replace(/[\r\n|\[\]]/g, ' ').trim().slice(0, 80);
  const phone = (params.customerPhone || '').replace(/[\r\n|\[\]]/g, ' ').trim().slice(0, 24);
  const party =
    typeof params.guestCount === 'number' && Number.isFinite(params.guestCount) && params.guestCount > 0
      ? Math.min(30, Math.floor(params.guestCount))
      : undefined;

  if (!name && !phone && !party) return cleanNotes;

  const parts: string[] = [];
  if (name) parts.push(`Guest: ${name}`);
  if (phone) parts.push(`Ph: ${phone}`);
  if (party) parts.push(`Party: ${party}`);
  const header = `[${parts.join(' | ')}]`;
  return cleanNotes ? `${header}\n${cleanNotes}` : header;
}

function decodeGuestFromNotes(rawNotes?: string | null): {
  customerName: string;
  customerPhone: string;
  guestCount?: number;
  cleanNotes: string;
} {
  const raw = (rawNotes || '').trim();
  if (!raw.startsWith('[')) {
    return { customerName: '', customerPhone: '', cleanNotes: raw };
  }

  const endIdx = raw.indexOf(']');
  if (endIdx === -1) {
    return { customerName: '', customerPhone: '', cleanNotes: raw };
  }

  const tagContent = raw.slice(1, endIdx);
  if (!tagContent.includes('Guest:') && !tagContent.includes('Ph:')) {
    return { customerName: '', customerPhone: '', cleanNotes: raw };
  }

  let customerName = '';
  let customerPhone = '';
  let guestCount: number | undefined;

  for (const segment of tagContent.split('|')) {
    const trimmed = segment.trim();
    if (trimmed.startsWith('Guest:')) {
      customerName = trimmed.slice('Guest:'.length).trim();
    } else if (trimmed.startsWith('Ph:')) {
      customerPhone = trimmed.slice('Ph:'.length).trim();
    } else if (trimmed.startsWith('Party:')) {
      const parsed = Number(trimmed.slice('Party:'.length).trim());
      if (Number.isInteger(parsed) && parsed > 0) guestCount = parsed;
    }
  }

  const cleanNotes = raw.slice(endIdx + 1).trim();
  return { customerName, customerPhone, guestCount, cleanNotes };
}

export async function hydrateOrders(orders: OrderRow[]) {
  if (orders.length === 0) return [];
  const sb = getSupabase();

  const orderIds = orders.map((o) => Number(o.id));
  const tableIds = Array.from(new Set(orders.map((o) => Number(o.table_id))));

  const [{ data: tables }, { data: items }, { data: invoices }, { data: payments }] = await Promise.all([
    sb.from('tables').select('id, table_code, qr_token').in('id', tableIds),
    sb.from('order_items').select('*').in('order_id', orderIds).order('id', { ascending: true }),
    sb.from('invoices').select('*').in('order_id', orderIds),
    sb.from('payments').select('*').in('order_id', orderIds).order('id', { ascending: false }),
  ]);

  const tableMap = new Map<number, { table_code: string | null; qr_token: string }>();
  for (const t of tables || []) {
    tableMap.set(Number(t.id), t as { table_code: string | null; qr_token: string });
  }

  const itemsMap = new Map<number, OrderItemRow[]>();
  for (const item of (items || []) as OrderItemRow[]) {
    const oid = Number(item.order_id);
    const list = itemsMap.get(oid) || [];
    list.push(item);
    itemsMap.set(oid, list);
  }

  const invoiceMap = new Map<number, Record<string, unknown>>();
  for (const inv of (invoices || []) as Record<string, unknown>[]) {
    invoiceMap.set(Number(inv.order_id), inv);
  }

  const paymentsMap = new Map<number, Record<string, unknown>[]>();
  for (const pay of (payments || []) as Record<string, unknown>[]) {
    const oid = Number(pay.order_id);
    const list = paymentsMap.get(oid) || [];
    list.push(pay);
    paymentsMap.set(oid, list);
  }

  const nowIso = new Date().toISOString();
  return orders.map((order) => {
    const oid = Number(order.id);
    const tableRow = tableMap.get(Number(order.table_id));
    const resolvedTableCode = formatTableUniqueId(
      Number(order.table_id),
      order.table_code_snapshot || tableRow?.table_code
    );
    const orderItems = itemsMap.get(oid) || [];
    const guestMeta = decodeGuestFromNotes(order.special_instructions);

    return {
      ...order,
      id: oid,
      table_id: Number(order.table_id),
      table_code_snapshot: resolvedTableCode,
      table_unique_id: resolvedTableCode,
      customer_name: guestMeta.customerName,
      customer_phone: guestMeta.customerPhone,
      guest_count: guestMeta.guestCount,
      special_instructions: guestMeta.cleanNotes,
      items: orderItems.map((item) => ({
        ...item,
        id: Number(item.id),
        order_id: Number(item.order_id),
        menu_item_id: item.menu_item_id ? Number(item.menu_item_id) : null,
        status_history: safeParseJson(item.status_history_json, []),
      })),
      invoice: invoiceMap.get(oid) || null,
      payments: paymentsMap.get(oid) || [],
      serverNow: nowIso,
    };
  });
}

export async function hydrateOrder(orderId: number) {
  const sb = getSupabase();
  const { data: order } = await sb.from('orders').select('*').eq('id', orderId).maybeSingle();
  if (!order) return null;
  const hydrated = await hydrateOrders([order as OrderRow]);
  return hydrated[0] || null;
}

export async function hydrateOrderByTrackingToken(trackingToken: string) {
  const sb = getSupabase();
  const { data: order } = await sb
    .from('orders')
    .select('*')
    .eq('tracking_token', trackingToken)
    .maybeSingle();
  if (!order) return null;
  const hydrated = await hydrateOrders([order as OrderRow]);
  return hydrated[0] || null;
}

export async function generateNextOrderNumber(): Promise<string> {
  const { count } = await getSupabase()
    .from('orders')
    .select('id', { count: 'exact', head: true });
  const seq = 1001 + (count ?? 0);
  const suffix = crypto.randomInt(10, 99);
  return `KK-${seq}-${suffix}`;
}

export async function generateNextInvoiceNumber(): Promise<string> {
  const { count } = await getSupabase()
    .from('invoices')
    .select('id', { count: 'exact', head: true });
  const seq = 5001 + (count ?? 0);
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `INV-${datePart}-${seq}`;
}

export async function findOpenTableBill(tableId: number, preferredTrackingToken?: string) {
  const sb = getSupabase();
  if (preferredTrackingToken) {
    const { data: preferred } = await sb
      .from('orders')
      .select('*')
      .eq('tracking_token', preferredTrackingToken)
      .eq('table_id', tableId)
      .eq('payment_status', 'Pending')
      .neq('overall_status', 'REJECTED')
      .maybeSingle();
    if (preferred) {
      const hydrated = await hydrateOrders([preferred as OrderRow]);
      if (hydrated[0]) return hydrated[0];
    }
  }

  const { data: openOrders } = await sb
    .from('orders')
    .select('*')
    .eq('table_id', tableId)
    .eq('payment_status', 'Pending')
    .neq('overall_status', 'REJECTED')
    .order('created_at', { ascending: false })
    .limit(1);

  const latest = (openOrders || [])[0] as OrderRow | undefined;
  if (!latest) return null;
  const hydrated = await hydrateOrders([latest]);
  return hydrated[0] || null;
}

export async function addItemsToCustomerOrder(params: {
  trackingToken: string;
  tableId?: string;
  qrToken?: string;
  items: { menuItemId: number; quantity: number; specialInstructions?: string }[];
  specialInstructions?: string;
  clientRequestId?: string;
}) {
  const sb = getSupabase();
  const cleanToken = params.trackingToken.trim();
  if (!cleanToken) throw new Error('ORDER_NOT_FOUND');
  if (!params.items || params.items.length === 0) throw new Error('EMPTY_ORDER');

  const { data: orderRow, error: orderFetchErr } = await sb
    .from('orders')
    .select('*')
    .eq('tracking_token', cleanToken)
    .maybeSingle();

  if (orderFetchErr) throw new Error(orderFetchErr.message);
  if (!orderRow) throw new Error('ORDER_NOT_FOUND');

  const order = orderRow as OrderRow;

  if (params.tableId || params.qrToken) {
    const identifier = (params.tableId || params.qrToken || '').trim();
    const table = await findTableByIdentifier(identifier);
    if (!table || table.is_archived === 1) throw new Error('TABLE_NOT_FOUND');
    if (table.is_active !== 1) throw new Error('TABLE_INACTIVE');
    if (Number(table.id) !== Number(order.table_id)) {
      throw new Error('ORDER_TABLE_MISMATCH');
    }
  } else {
    const { data: tableRow } = await sb
      .from('tables')
      .select('id, is_active, is_archived')
      .eq('id', order.table_id)
      .maybeSingle();
    if (!tableRow || tableRow.is_archived === 1) throw new Error('TABLE_NOT_FOUND');
    if (tableRow.is_active !== 1) throw new Error('TABLE_INACTIVE');
  }

  if (order.overall_status === 'REJECTED') {
    throw new Error('ORDER_REJECTED');
  }
  if (order.payment_status !== 'Pending') {
    throw new Error('ORDER_ALREADY_PAID');
  }

  // Idempotency check using clientRequestId recorded in order_items.status_history_json
  if (params.clientRequestId) {
    const { data: existingOrderItems } = await sb
      .from('order_items')
      .select('id, status_history_json')
      .eq('order_id', order.id);

    const alreadyAdded = (existingOrderItems || []).some((row) => {
      try {
        const parsed = JSON.parse(String(row.status_history_json || '[]')) as {
          clientRequestId?: string;
        }[];
        return Array.isArray(parsed) && parsed.some((entry) => entry.clientRequestId === params.clientRequestId);
      } catch {
        return false;
      }
    });

    if (alreadyAdded) {
      return {
        order: (await hydrateOrder(Number(order.id)))!,
        deduplicated: true,
        addedItemsCount: 0,
      };
    }
  }

  const requestedIds = Array.from(new Set(params.items.map((l) => l.menuItemId)));
  const { data: menuRows, error: menuErr } = await sb
    .from('menu_items')
    .select('id, category_id, name_en, name_ta, price, is_available, is_active, prep_duration_mins')
    .in('id', requestedIds);
  if (menuErr) throw new Error(menuErr.message);

  const catIds = Array.from(new Set((menuRows || []).map((m) => Number(m.category_id))));
  const { data: catRows } = catIds.length
    ? await sb.from('categories').select('id, is_active').in('id', catIds)
    : { data: [] };

  const catActiveMap = new Map<number, number>();
  for (const c of catRows || []) {
    catActiveMap.set(Number(c.id), Number(c.is_active));
  }
  const menuMap = new Map<number, any>();
  for (const m of menuRows || []) {
    menuMap.set(Number(m.id), m);
  }

  const validatedLines: {
    menuItemId: number;
    nameEn: string;
    nameTa: string;
    price: number;
    quantity: number;
    specialInstructions: string;
    prepDurationMins: number;
  }[] = [];

  let addedSubtotal = 0;
  let addedItemsCount = 0;
  for (const line of params.items) {
    const menuItem = menuMap.get(line.menuItemId);
    const catActive = menuItem ? catActiveMap.get(Number(menuItem.category_id)) : 0;

    if (
      !menuItem ||
      menuItem.is_active !== 1 ||
      catActive !== 1 ||
      menuItem.is_available !== 1
    ) {
      throw new Error(`ITEM_UNAVAILABLE:${menuItem?.name_en || line.menuItemId}`);
    }

    const qty = Math.max(1, Math.min(50, Math.floor(line.quantity)));
    addedSubtotal = roundMoney(addedSubtotal + Number(menuItem.price) * qty);
    addedItemsCount += qty;

    validatedLines.push({
      menuItemId: Number(menuItem.id),
      nameEn: menuItem.name_en,
      nameTa: menuItem.name_ta,
      price: Number(menuItem.price),
      quantity: qty,
      specialInstructions: (line.specialInstructions || '').trim().slice(0, 200),
      prepDurationMins: Number(menuItem.prep_duration_mins),
    });
  }

  const nowIso = new Date().toISOString();
  const history = JSON.stringify([
    {
      status: 'Pending',
      at: nowIso,
      addedBatch: true,
      ...(params.clientRequestId ? { clientRequestId: params.clientRequestId } : {}),
    },
  ]);

  const { error: insertErr } = await sb.from('order_items').insert(
    validatedLines.map((line) => ({
      order_id: Number(order.id),
      menu_item_id: line.menuItemId,
      name_en_snapshot: line.nameEn,
      name_ta_snapshot: line.nameTa,
      unit_price_snapshot: line.price,
      quantity: line.quantity,
      special_instructions: line.specialInstructions,
      dish_status: 'Pending',
      prep_duration_mins: line.prepDurationMins,
      status_history_json: history,
    }))
  );
  if (insertErr) throw new Error(insertErr.message);

  const { data: allItemsRows, error: allItemsErr } = await sb
    .from('order_items')
    .select('*')
    .eq('order_id', order.id)
    .order('id', { ascending: true });
  if (allItemsErr) throw new Error(allItemsErr.message);

  const allItems = (allItemsRows || []) as OrderItemRow[];
  const newSubtotal = roundMoney(Number(order.subtotal) + addedSubtotal);
  const discount = Math.min(roundMoney(Number(order.discount_amount || 0)), newSubtotal);
  const discountedSubtotal = roundMoney(newSubtotal - discount);
  const newTaxAmount = roundMoney((discountedSubtotal * Number(order.tax_percent_snapshot)) / 100);
  const newServiceChargeAmount = roundMoney(
    (discountedSubtotal * Number(order.service_charge_percent_snapshot)) / 100
  );
  const newGrandTotal = roundMoney(discountedSubtotal + newTaxAmount + newServiceChargeAmount);
  const newOverallStatus = deriveOverallStatus(allItems, order.overall_status);

  const guestMeta = decodeGuestFromNotes(order.special_instructions);
  const extraNote = (params.specialInstructions || '').trim().slice(0, 200);
  const mergedCleanNotes = extraNote
    ? guestMeta.cleanNotes
      ? `${guestMeta.cleanNotes}\nAdd-on: ${extraNote}`.slice(0, 400)
      : `Add-on: ${extraNote}`
    : guestMeta.cleanNotes;

  const updatedSpecialInstructions = encodeGuestIntoNotes({
    notes: mergedCleanNotes,
    customerName: guestMeta.customerName,
    customerPhone: guestMeta.customerPhone,
    guestCount: guestMeta.guestCount,
  });

  const activeEstimates = allItems
    .filter((i) => i.dish_status === 'Preparing' && i.estimated_ready_at)
    .map((i) => new Date(i.estimated_ready_at!).getTime());
  const orderEstimatedReadyAt =
    activeEstimates.length > 0 ? new Date(Math.max(...activeEstimates)).toISOString() : null;

  const { error: orderUpdateErr } = await sb
    .from('orders')
    .update({
      subtotal: newSubtotal,
      discount_amount: discount,
      tax_amount: newTaxAmount,
      service_charge_amount: newServiceChargeAmount,
      grand_total: newGrandTotal,
      overall_status: newOverallStatus,
      estimated_ready_at: orderEstimatedReadyAt,
      completed_at: newOverallStatus === 'COMPLETED' ? order.completed_at : null,
      special_instructions: updatedSpecialInstructions,
      updated_at: nowIso,
    })
    .eq('id', order.id);
  if (orderUpdateErr) throw new Error(orderUpdateErr.message);

  // Sync any existing unpaid invoice so the cashier bill reflects all added items
  const { data: existingInv } = await sb
    .from('invoices')
    .select('id, payment_status')
    .eq('order_id', order.id)
    .maybeSingle();

  if (existingInv && existingInv.payment_status === 'Pending') {
    const itemsSnapshot = allItems.map((item) => ({
      name_en: item.name_en_snapshot,
      name_ta: item.name_ta_snapshot,
      quantity: item.quantity,
      unit_price: item.unit_price_snapshot,
      line_total: roundMoney(Number(item.unit_price_snapshot) * item.quantity),
    }));

    const { error: invSyncErr } = await sb
      .from('invoices')
      .update({
        items_snapshot_json: JSON.stringify(itemsSnapshot),
        subtotal: newSubtotal,
        discount_amount: discount,
        tax_amount: newTaxAmount,
        service_charge_amount: newServiceChargeAmount,
        grand_total: newGrandTotal,
      })
      .eq('id', existingInv.id);
    if (invSyncErr) throw new Error(invSyncErr.message);
  }

  return {
    order: (await hydrateOrder(Number(order.id)))!,
    deduplicated: false,
    addedItemsCount,
  };
}

export async function createCustomerOrder(params: {
  tableId?: string;
  qrToken?: string;
  customerName?: string;
  customerPhone?: string;
  guestCount?: number;
  items: { menuItemId: number; quantity: number; specialInstructions?: string }[];
  specialInstructions?: string;
  clientRequestId?: string;
  appendTrackingToken?: string;
}) {
  if (params.appendTrackingToken?.trim()) {
    const appended = await addItemsToCustomerOrder({
      trackingToken: params.appendTrackingToken.trim(),
      tableId: params.tableId,
      qrToken: params.qrToken,
      items: params.items,
      specialInstructions: params.specialInstructions,
      clientRequestId: params.clientRequestId,
    });
    return {
      order: appended.order,
      deduplicated: appended.deduplicated,
      appended: true,
      addedItemsCount: appended.addedItemsCount,
    };
  }
  const sb = getSupabase();

  if (params.clientRequestId) {
    const { data: existing } = await sb
      .from('orders')
      .select('id')
      .eq('client_request_id', params.clientRequestId)
      .maybeSingle();
    if (existing) {
      return { order: (await hydrateOrder(Number(existing.id)))!, deduplicated: true };
    }
  }

  const identifier = (params.tableId || params.qrToken || '').trim();
  const table = await findTableByIdentifier(identifier);

  if (!table || table.is_archived === 1) {
    throw new Error('TABLE_NOT_FOUND');
  }
  if (table.is_active !== 1) {
    throw new Error('TABLE_INACTIVE');
  }
  if (!params.items || params.items.length === 0) {
    throw new Error('EMPTY_ORDER');
  }

  const { data: settings, error: settingsErr } = await sb
    .from('restaurant_settings')
    .select('tax_percent, service_charge_percent')
    .eq('id', 1)
    .single();
  if (settingsErr || !settings) throw new Error('SETTINGS_MISSING');

  const requestedIds = Array.from(new Set(params.items.map((l) => l.menuItemId)));
  const { data: menuRows, error: menuErr } = await sb
    .from('menu_items')
    .select('id, category_id, name_en, name_ta, price, is_available, is_active, prep_duration_mins')
    .in('id', requestedIds);
  if (menuErr) throw new Error(menuErr.message);

  const catIds = Array.from(new Set((menuRows || []).map((m) => Number(m.category_id))));
  const { data: catRows } = catIds.length
    ? await sb.from('categories').select('id, is_active').in('id', catIds)
    : { data: [] };

  const catActiveMap = new Map<number, number>();
  for (const c of catRows || []) {
    catActiveMap.set(Number(c.id), Number(c.is_active));
  }
  const menuMap = new Map<number, any>();
  for (const m of menuRows || []) {
    menuMap.set(Number(m.id), m);
  }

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
    const menuItem = menuMap.get(line.menuItemId);
    const catActive = menuItem ? catActiveMap.get(Number(menuItem.category_id)) : 0;

    if (
      !menuItem ||
      menuItem.is_active !== 1 ||
      catActive !== 1 ||
      menuItem.is_available !== 1
    ) {
      throw new Error(`ITEM_UNAVAILABLE:${menuItem?.name_en || line.menuItemId}`);
    }

    const qty = Math.max(1, Math.min(50, Math.floor(line.quantity)));
    subtotal = roundMoney(subtotal + Number(menuItem.price) * qty);

    validatedLines.push({
      menuItemId: Number(menuItem.id),
      nameEn: menuItem.name_en,
      nameTa: menuItem.name_ta,
      price: Number(menuItem.price),
      quantity: qty,
      specialInstructions: (line.specialInstructions || '').trim().slice(0, 200),
      prepDurationMins: Number(menuItem.prep_duration_mins),
    });
  }

  const taxPercent = Number(settings.tax_percent);
  const servicePercent = Number(settings.service_charge_percent);
  const taxAmount = roundMoney((subtotal * taxPercent) / 100);
  const serviceChargeAmount = roundMoney((subtotal * servicePercent) / 100);
  const grandTotal = roundMoney(subtotal + taxAmount + serviceChargeAmount);
  const orderNumber = await generateNextOrderNumber();
  const trackingToken = crypto.randomBytes(20).toString('hex');
  const nowIso = new Date().toISOString();
  const tableCode = formatTableUniqueId(Number(table.id), table.table_code);

  const { data: insertedOrder, error: orderErr } = await sb
    .from('orders')
    .insert({
      order_number: orderNumber,
      tracking_token: trackingToken,
      client_request_id: params.clientRequestId || null,
      table_id: Number(table.id),
      table_name_snapshot: table.name,
      table_code_snapshot: tableCode,
      subtotal,
      discount_amount: 0,
      tax_percent_snapshot: taxPercent,
      tax_amount: taxAmount,
      service_charge_percent_snapshot: servicePercent,
      service_charge_amount: serviceChargeAmount,
      grand_total: grandTotal,
      overall_status: 'NEW',
      payment_status: 'Pending',
      special_instructions: encodeGuestIntoNotes({
        notes: params.specialInstructions,
        customerName: params.customerName,
        customerPhone: params.customerPhone,
        guestCount: params.guestCount,
      }),
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('id')
    .single();

  if (orderErr) {
    // Handle concurrent duplicate client_request_id race cleanly
    if (params.clientRequestId && orderErr.code === '23505') {
      const { data: existing } = await sb
        .from('orders')
        .select('id')
        .eq('client_request_id', params.clientRequestId)
        .maybeSingle();
      if (existing) {
        return { order: (await hydrateOrder(Number(existing.id)))!, deduplicated: true };
      }
    }
    throw new Error(orderErr.message);
  }

  const orderId = Number(insertedOrder.id);
  const history = JSON.stringify([{ status: 'Pending', at: nowIso }]);

  const { error: itemsErr } = await sb.from('order_items').insert(
    validatedLines.map((line) => ({
      order_id: orderId,
      menu_item_id: line.menuItemId,
      name_en_snapshot: line.nameEn,
      name_ta_snapshot: line.nameTa,
      unit_price_snapshot: line.price,
      quantity: line.quantity,
      special_instructions: line.specialInstructions,
      dish_status: 'Pending',
      prep_duration_mins: line.prepDurationMins,
      status_history_json: history,
    }))
  );

  if (itemsErr) throw new Error(itemsErr.message);

  return {
    order: (await hydrateOrder(orderId))!,
    deduplicated: false,
    appended: false,
    addedItemsCount: 0,
  };
}
