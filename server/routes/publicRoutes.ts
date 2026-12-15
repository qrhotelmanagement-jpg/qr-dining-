import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { getSupabase } from '../config/supabase.ts';
import {
  addItemsToCustomerOrder,
  createCustomerOrder,
  findOpenTableBill,
  findTableByIdentifier,
  formatTableUniqueId,
  hydrateOrderByTrackingToken,
} from '../services/orderService.ts';
import { broadcastOrderUpdate, broadcastTableAlert, broadcastTableUpdate } from '../sockets/index.ts';
import { createTableAlert } from '../services/tableAlertService.ts';

const router = Router();

const orderLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many order requests from this device. Please wait a moment.' },
});

const PUBLIC_SETTINGS_COLS =
  'name, tamil_name, logo_url, address, phone, email, currency, tax_percent, service_charge_percent, default_language, available_languages, opening_hours';

async function getActivePublicMenu() {
  const sb = getSupabase();
  const [{ data: settings }, { data: categories }, { data: items }] = await Promise.all([
    sb.from('restaurant_settings').select(PUBLIC_SETTINGS_COLS).eq('id', 1).maybeSingle(),
    sb
      .from('categories')
      .select('id, name_en, name_ta, image_url, display_order')
      .eq('is_active', 1)
      .order('display_order', { ascending: true })
      .order('id', { ascending: true }),
    sb
      .from('menu_items')
      .select(
        'id, category_id, name_en, name_ta, description_en, description_ta, price, image_url, is_available, is_popular, is_recommended, prep_duration_mins'
      )
      .eq('is_active', 1)
      .eq('is_available', 1)
      .order('is_popular', { ascending: false })
      .order('id', { ascending: true }),
  ]);

  const activeCatIds = new Set((categories || []).map((c) => Number(c.id)));
  const activeItems = (items || []).filter((m) => activeCatIds.has(Number(m.category_id)));

  return {
    settings,
    categories: categories || [],
    items: activeItems,
  };
}

router.get('/settings', async (_req, res) => {
  try {
    const { data: settings, error } = await getSupabase()
      .from('restaurant_settings')
      .select(PUBLIC_SETTINGS_COLS)
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    res.json({ settings });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load settings.' });
  }
});

router.get('/tables-preview', async (_req, res) => {
  try {
    const { data: rows, error } = await getSupabase()
      .from('tables')
      .select('id, name, table_code, capacity, qr_token')
      .eq('is_active', 1)
      .eq('is_archived', 0)
      .order('id', { ascending: true });
    if (error) throw error;

    const tables = (rows || []).map((t) => {
      const code = formatTableUniqueId(Number(t.id), t.table_code);
      return { ...t, id: Number(t.id), table_code: code, uniqueId: code };
    });
    res.json({ tables });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load tables.' });
  }
});

router.get('/showcase-menu', async (_req, res) => {
  try {
    const data = await getActivePublicMenu();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load menu.' });
  }
});

router.get('/menu/:tableId', async (req, res) => {
  const tableIdentifier = req.params.tableId?.trim();
  if (!tableIdentifier || tableIdentifier.length > 128) {
    res.status(404).json({ error: 'Invalid table QR code.' });
    return;
  }

  try {
    const table = await findTableByIdentifier(tableIdentifier);

    if (!table || table.is_archived === 1) {
      res.status(404).json({ error: 'This table QR code is not recognized. Please ask your server for assistance.' });
      return;
    }

    if (table.is_active !== 1) {
      res.status(403).json({ error: 'This table QR code is currently deactivated.' });
      return;
    }

    const preferredTrack =
      typeof req.query.track === 'string' ? req.query.track.trim() : undefined;
    const [{ settings, categories, items }, activeOrder] = await Promise.all([
      getActivePublicMenu(),
      findOpenTableBill(Number(table.id), preferredTrack),
    ]);
    const tableCode = formatTableUniqueId(Number(table.id), table.table_code);

    res.json({
      table: {
        id: Number(table.id),
        name: table.name,
        capacity: table.capacity,
        table_code: tableCode,
        uniqueId: tableCode,
      },
      settings,
      categories,
      items,
      activeOrder,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load table menu.' });
  }
});

const createOrderSchema = z
  .object({
    tableId: z.string().trim().min(1).max(128).optional(),
    qrToken: z.string().trim().min(1).max(128).optional(),
    customerName: z.string().trim().max(80).optional().default(''),
    customerPhone: z.string().trim().max(24).optional().default(''),
    guestCount: z.number().int().min(1).max(30).optional(),
    items: z
      .array(
        z.object({
          menuItemId: z.number().int().positive(),
          quantity: z.number().int().min(1).max(50),
          specialInstructions: z.string().max(200).optional(),
        })
      )
      .min(1)
      .max(50),
    specialInstructions: z.string().max(400).optional(),
    clientRequestId: z.string().trim().min(8).max(80).optional(),
    appendTrackingToken: z.string().trim().min(16).max(128).optional(),
  })
  .refine((d) => Boolean(d.tableId || d.qrToken), {
    message: 'Table ID is required.',
  });

function handleOrderError(err: unknown, res: any) {
  const message = err instanceof Error ? err.message : 'ORDER_ERROR';
  if (message === 'TABLE_NOT_FOUND') {
    res.status(404).json({ error: 'Invalid table QR code. Table not found.' });
    return;
  }
  if (message === 'ORDER_NOT_FOUND') {
    res.status(404).json({ error: 'Original order not found. Please start a new order.' });
    return;
  }
  if (message === 'ORDER_ALREADY_PAID') {
    res.status(409).json({
      code: 'ORDER_ALREADY_PAID',
      error: 'Your previous bill is already paid. Please place this as a new order.',
    });
    return;
  }
  if (message === 'ORDER_REJECTED') {
    res.status(409).json({
      code: 'ORDER_REJECTED',
      error: 'Previous order was declined. Please place a new order.',
    });
    return;
  }
  if (message === 'ORDER_TABLE_MISMATCH') {
    res.status(409).json({ error: 'This bill belongs to another table.' });
    return;
  }
  if (message === 'TABLE_INACTIVE' || message === 'INVALID_OR_INACTIVE_QR') {
    res.status(403).json({ error: 'This table QR code is currently deactivated.' });
    return;
  }
  if (message.startsWith('ITEM_UNAVAILABLE:')) {
    const dish = message.split(':')[1] || 'Item';
    res.status(409).json({ error: `${dish} is currently unavailable. Please update your tray.` });
    return;
  }
  res.status(400).json({ error: 'Could not place order.' });
}

router.post('/orders', orderLimiter, async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order details. Please check your tray and try again.' });
    return;
  }

  try {
    const { order, deduplicated, appended, addedItemsCount } = await createCustomerOrder(parsed.data);
    if (!deduplicated) {
      if (appended) {
        broadcastOrderUpdate({ ...order, newlyAddedCount: addedItemsCount }, 'order:items-added');
        broadcastOrderUpdate(order, 'order:updated');
      } else {
        broadcastOrderUpdate(order, 'order:new');
      }
      broadcastTableUpdate(order.table_id);
    }
    res.status(deduplicated || appended ? 200 : 201).json({ order, appended });
  } catch (err) {
    handleOrderError(err, res);
  }
});

const appendItemsSchema = z.object({
  tableId: z.string().trim().min(1).max(128).optional(),
  qrToken: z.string().trim().min(1).max(128).optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.number().int().positive(),
        quantity: z.number().int().min(1).max(50),
        specialInstructions: z.string().max(200).optional(),
      })
    )
    .min(1)
    .max(50),
  specialInstructions: z.string().max(400).optional(),
  clientRequestId: z.string().trim().min(8).max(80).optional(),
});

router.post('/orders/:trackingToken/items', orderLimiter, async (req, res) => {
  const trackingToken = req.params.trackingToken?.trim();
  if (!trackingToken || trackingToken.length < 16) {
    res.status(404).json({ error: 'Order tracking link is invalid.' });
    return;
  }

  const parsed = appendItemsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid dish details. Please check your tray and try again.' });
    return;
  }

  try {
    const { order, deduplicated, addedItemsCount } = await addItemsToCustomerOrder({
      trackingToken,
      tableId: parsed.data.tableId,
      qrToken: parsed.data.qrToken,
      items: parsed.data.items,
      specialInstructions: parsed.data.specialInstructions,
      clientRequestId: parsed.data.clientRequestId,
    });
    if (!deduplicated) {
      broadcastOrderUpdate({ ...order, newlyAddedCount: addedItemsCount }, 'order:items-added');
      broadcastOrderUpdate(order, 'order:updated');
      broadcastTableUpdate(order.table_id);
    }
    res.status(200).json({ order, appended: true });
  } catch (err) {
    handleOrderError(err, res);
  }
});

router.get('/orders/track/:trackingToken', async (req, res) => {
  const trackingToken = req.params.trackingToken?.trim();
  if (!trackingToken || trackingToken.length < 16) {
    res.status(404).json({ error: 'Order tracking link is invalid.' });
    return;
  }

  try {
    const order = await hydrateOrderByTrackingToken(trackingToken);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    const sb = getSupabase();
    const [{ data: tableRow }, { data: settings }] = await Promise.all([
      sb
        .from('tables')
        .select('table_code, qr_token, is_active, is_archived')
        .eq('id', order.table_id)
        .maybeSingle(),
      sb
        .from('restaurant_settings')
        .select('name, tamil_name, logo_url, phone, currency')
        .eq('id', 1)
        .maybeSingle(),
    ]);

    res.json({
      order,
      settings,
      tableQrToken:
        tableRow && tableRow.is_active === 1 && tableRow.is_archived === 0
          ? formatTableUniqueId(order.table_id, tableRow.table_code)
          : '',
      serverNow: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load order tracking.' });
  }
});

const tableAlertSchema = z.object({
  tableId: z.string().trim().min(1).max(128),
  type: z.enum(['WAITER', 'BILL']),
  customerName: z.string().trim().max(80).optional().default(''),
  trackingToken: z.string().trim().max(128).optional().default(''),
  note: z.string().trim().max(200).optional().default(''),
});

router.post('/table-alert', orderLimiter, async (req, res) => {
  const parsed = tableAlertSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid table service request.' });
    return;
  }

  try {
    const table = await findTableByIdentifier(parsed.data.tableId);
    if (!table || table.is_archived === 1 || table.is_active !== 1) {
      res.status(404).json({ error: 'Active table not found for this QR code.' });
      return;
    }

    const tableCode = formatTableUniqueId(Number(table.id), table.table_code);
    const { alert, deduplicated } = createTableAlert({
      tableId: Number(table.id),
      tableName: table.name,
      tableCode,
      type: parsed.data.type,
      customerName: parsed.data.customerName,
      trackingToken: parsed.data.trackingToken,
      note: parsed.data.note,
    });

    if (!deduplicated) {
      broadcastTableAlert(alert as unknown as Record<string, unknown>, 'table:alert');
    }

    res.status(deduplicated ? 200 : 201).json({
      alert,
      deduplicated,
      message:
        parsed.data.type === 'BILL'
          ? `Bill requested for ${table.name}.`
          : `Waiter called to ${table.name}.`,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to send request to staff.' });
  }
});

export default router;
