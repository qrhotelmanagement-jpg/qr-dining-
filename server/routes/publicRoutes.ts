import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../config/db.ts';
import {
  createCustomerOrder,
  findTableByIdentifier,
  formatTableUniqueId,
  hydrateOrderByTrackingToken,
} from '../services/orderService.ts';
import { broadcastOrderUpdate, broadcastTableUpdate } from '../sockets/index.ts';

const router = Router();

const orderLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many order requests from this device. Please wait a moment.' },
});

router.get('/settings', (_req, res) => {
  const settings = db
    .prepare(
      `SELECT name, tamil_name, logo_url, address, phone, email, currency,
              tax_percent, service_charge_percent, default_language, available_languages, opening_hours
       FROM restaurant_settings WHERE id = 1`
    )
    .get();
  res.json({ settings });
});

router.get('/tables-preview', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, name, table_code, capacity, qr_token
       FROM tables
       WHERE is_active = 1 AND is_archived = 0
       ORDER BY id ASC`
    )
    .all() as { id: number; name: string; table_code: string | null; capacity: number; qr_token: string }[];
  const tables = rows.map((t) => {
    const code = formatTableUniqueId(t.id, t.table_code);
    return { ...t, table_code: code, uniqueId: code };
  });
  res.json({ tables });
});

router.get('/showcase-menu', (_req, res) => {
  const settings = db
    .prepare(
      `SELECT name, tamil_name, logo_url, address, phone, email, currency,
              tax_percent, service_charge_percent, default_language, available_languages, opening_hours
       FROM restaurant_settings WHERE id = 1`
    )
    .get();

  const categories = db
    .prepare(
      `SELECT id, name_en, name_ta, image_url, display_order
       FROM categories
       WHERE is_active = 1
       ORDER BY display_order ASC, id ASC`
    )
    .all();

  const items = db
    .prepare(
      `SELECT m.id, m.category_id, m.name_en, m.name_ta, m.description_en, m.description_ta,
              m.price, m.image_url, m.is_available, m.is_popular, m.is_recommended, m.prep_duration_mins
       FROM menu_items m
       JOIN categories c ON m.category_id = c.id
       WHERE m.is_active = 1 AND m.is_available = 1 AND c.is_active = 1
       ORDER BY m.is_popular DESC, m.id ASC`
    )
    .all();

  res.json({ settings, categories, items });
});

router.get('/menu/:tableId', (req, res) => {
  const tableIdentifier = req.params.tableId?.trim();
  if (!tableIdentifier || tableIdentifier.length > 128) {
    res.status(404).json({ error: 'Invalid table QR code.' });
    return;
  }

  const table = findTableByIdentifier(tableIdentifier);

  if (!table || table.is_archived === 1) {
    res.status(404).json({ error: 'This table QR code is not recognized. Please ask your server for assistance.' });
    return;
  }

  if (table.is_active !== 1) {
    res.status(403).json({ error: 'This table QR code is currently deactivated.' });
    return;
  }

  const settings = db
    .prepare(
      `SELECT name, tamil_name, logo_url, address, phone, email, currency,
              tax_percent, service_charge_percent, default_language, available_languages, opening_hours
       FROM restaurant_settings WHERE id = 1`
    )
    .get();

  const categories = db
    .prepare(
      `SELECT id, name_en, name_ta, image_url, display_order
       FROM categories
       WHERE is_active = 1
       ORDER BY display_order ASC, id ASC`
    )
    .all();

  const items = db
    .prepare(
      `SELECT m.id, m.category_id, m.name_en, m.name_ta, m.description_en, m.description_ta,
              m.price, m.image_url, m.is_available, m.is_popular, m.is_recommended, m.prep_duration_mins
       FROM menu_items m
       JOIN categories c ON m.category_id = c.id
       WHERE m.is_active = 1 AND m.is_available = 1 AND c.is_active = 1
       ORDER BY m.is_popular DESC, m.id ASC`
    )
    .all();

  const tableCode = formatTableUniqueId(table.id, table.table_code);

  res.json({
    table: {
      id: table.id,
      name: table.name,
      capacity: table.capacity,
      table_code: tableCode,
      uniqueId: tableCode,
    },
    settings,
    categories,
    items,
  });
});

const createOrderSchema = z
  .object({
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
  })
  .refine((d) => Boolean(d.tableId || d.qrToken), {
    message: 'Table ID is required.',
  });

router.post('/orders', orderLimiter, (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order details. Please check your tray and try again.' });
    return;
  }

  try {
    const { order, deduplicated } = createCustomerOrder(parsed.data);
    if (!deduplicated) {
      broadcastOrderUpdate(order, 'order:new');
      broadcastTableUpdate(order.table_id);
    }
    res.status(deduplicated ? 200 : 201).json({ order });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'ORDER_ERROR';
    if (message === 'TABLE_NOT_FOUND') {
      res.status(404).json({ error: 'Invalid table QR code. Table not found.' });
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
});

router.get('/orders/track/:trackingToken', (req, res) => {
  const trackingToken = req.params.trackingToken?.trim();
  if (!trackingToken || trackingToken.length < 16) {
    res.status(404).json({ error: 'Order tracking link is invalid.' });
    return;
  }

  const order = hydrateOrderByTrackingToken(trackingToken);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  const tableRow = db
    .prepare('SELECT table_code, qr_token, is_active, is_archived FROM tables WHERE id = ?')
    .get(order.table_id) as
    | { table_code: string | null; qr_token: string; is_active: number; is_archived: number }
    | undefined;

  const settings = db
    .prepare(
      `SELECT name, tamil_name, logo_url, phone, currency
       FROM restaurant_settings WHERE id = 1`
    )
    .get();

  res.json({
    order,
    settings,
    tableQrToken:
      tableRow && tableRow.is_active === 1 && tableRow.is_archived === 0
        ? formatTableUniqueId(order.table_id, tableRow.table_code)
        : '',
  });
});

export default router;
