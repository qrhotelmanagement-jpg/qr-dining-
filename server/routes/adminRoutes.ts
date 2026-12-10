import crypto from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { z } from 'zod';
import { db, runInTransaction, UPLOADS_DIR } from '../config/db.ts';
import { requireAdmin, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  computeTableStatus,
  deriveOverallStatus,
  formatTableUniqueId,
  generateNextInvoiceNumber,
  generateNextTableCode,
  hydrateOrder,
  roundMoney,
  type DishStatus,
} from '../services/orderService.ts';
import {
  broadcastOrderUpdate,
  broadcastPaymentUpdate,
  broadcastTableUpdate,
} from '../sockets/index.ts';

const router = Router();
router.use(requireAdmin);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
    cb(null, `img_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(null, allowed.includes(file.mimetype));
  },
});

router.post('/upload', upload.single('image'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a valid JPG, PNG, or WEBP image (max 5 MB).' });
    return;
  }
  res.json({ url: `/uploads/${req.file.filename}` });
});

/* ---------------- DASHBOARD ---------------- */
router.get('/dashboard', (_req, res) => {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayIso = todayStart.toISOString();

  const totalOrders = (db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number }).c;
  const todayOrders = (
    db.prepare('SELECT COUNT(*) as c FROM orders WHERE created_at >= ?').get(todayIso) as { c: number }
  ).c;

  const todayRevenue = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total
         FROM payments
         WHERE status = 'Paid' AND confirmed_at >= ?`
      )
      .get(todayIso) as { total: number }
  ).total;

  const statusCountsRows = db
    .prepare('SELECT overall_status, COUNT(*) as c FROM orders GROUP BY overall_status')
    .all() as { overall_status: string; c: number }[];
  const statusCounts: Record<string, number> = {};
  for (const r of statusCountsRows) {
    statusCounts[r.overall_status] = r.c;
  }

  const pendingPayments = db
    .prepare(
      `SELECT COUNT(*) as c, COALESCE(SUM(grand_total), 0) as amount
       FROM orders
       WHERE overall_status != 'REJECTED' AND payment_status = 'Pending'`
    )
    .get() as { c: number; amount: number };

  const paidInvoicesCount = (
    db.prepare(`SELECT COUNT(*) as c FROM invoices WHERE payment_status = 'Paid'`).get() as { c: number }
  ).c;

  const tables = db
    .prepare('SELECT id, is_active FROM tables WHERE is_archived = 0')
    .all() as { id: number; is_active: number }[];

  let availableTables = 0;
  let occupiedTables = 0;
  let billingPendingTables = 0;

  for (const t of tables) {
    if (t.is_active !== 1) continue;
    const st = computeTableStatus(t.id);
    if (st === 'Available') availableTables++;
    else if (st === 'Billing Pending') billingPendingTables++;
    else occupiedTables++;
  }

  const recentOrdersRows = db
    .prepare('SELECT id FROM orders ORDER BY created_at DESC LIMIT 8')
    .all() as { id: number }[];

  res.json({
    metrics: {
      todayOrders,
      todayRevenue: roundMoney(todayRevenue),
      totalOrders,
      newOrders: statusCounts['NEW'] || 0,
      acceptedOrders: statusCounts['ACCEPTED'] || 0,
      preparingOrders: (statusCounts['PREPARING'] || 0) + (statusCounts['PARTIAL_READY'] || 0),
      readyOrders: statusCounts['READY'] || 0,
      completedOrders: statusCounts['COMPLETED'] || 0,
      rejectedOrders: statusCounts['REJECTED'] || 0,
      pendingPaymentsCount: pendingPayments.c,
      pendingPaymentsAmount: roundMoney(pendingPayments.amount),
      paidInvoicesCount,
      totalTables: tables.length,
      availableTables,
      occupiedTables: occupiedTables + billingPendingTables,
      billingPendingTables,
    },
    recentOrders: recentOrdersRows.map((r) => hydrateOrder(r.id)).filter(Boolean),
  });
});

/* ---------------- TABLES & QR CODES ---------------- */
function getBaseOrigin(req: AuthenticatedRequest): string {
  const forwardedHost = req.headers['x-forwarded-host'];
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || req.headers.host;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) || req.protocol || 'https';
  if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
    return `${proto}://${host}`;
  }
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    return appUrl.replace(/\/$/, '');
  }
  return `${proto}://${host || 'localhost:3000'}`;
}

function normalizeBaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

router.get('/tables', async (req: AuthenticatedRequest, res) => {
  const includeArchived = req.query.includeArchived === 'true';
  const rows = db
    .prepare(
      `SELECT * FROM tables ${includeArchived ? '' : 'WHERE is_archived = 0'} ORDER BY id ASC`
    )
    .all() as {
    id: number;
    name: string;
    table_code: string | null;
    capacity: number;
    qr_token: string;
    is_active: number;
    is_archived: number;
    created_at: string;
    updated_at: string;
  }[];

  const detectedOrigin = getBaseOrigin(req);
  const overrideOrigin = normalizeBaseUrl(req.query.baseUrl);
  const qrOrigin = overrideOrigin || detectedOrigin;
  const suggestedSharedOrigin = detectedOrigin.includes('//ais-dev-')
    ? detectedOrigin.replace('//ais-dev-', '//ais-pre-')
    : null;

  const enriched = await Promise.all(
    rows.map(async (t) => {
      const tableCode = formatTableUniqueId(t.id, t.table_code);
      const qrUrl = `${qrOrigin}/customer/${tableCode}`;
      const qrDataUrl = await QRCode.toDataURL(qrUrl, {
        width: 512,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      const activeOrdersCount = (
        db
          .prepare(
            `SELECT COUNT(*) as c FROM orders
             WHERE table_id = ? AND overall_status NOT IN ('COMPLETED', 'REJECTED')`
          )
          .get(t.id) as { c: number }
      ).c;
      const totalOrdersCount = (
        db.prepare('SELECT COUNT(*) as c FROM orders WHERE table_id = ?').get(t.id) as { c: number }
      ).c;

      return {
        ...t,
        table_code: tableCode,
        uniqueId: tableCode,
        qrUrl,
        qrDataUrl,
        status: t.is_archived ? 'Archived' : !t.is_active ? 'Inactive' : computeTableStatus(t.id),
        activeOrdersCount,
        totalOrdersCount,
      };
    })
  );

  res.json({ tables: enriched, detectedOrigin, suggestedSharedOrigin });
});

const tableSchema = z.object({
  name: z.string().trim().min(1).max(60),
  capacity: z.number().int().min(1).max(30).default(4),
});

router.post('/tables', async (req: AuthenticatedRequest, res) => {
  const parsed = tableSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid table name and capacity (1-30) are required.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM tables WHERE LOWER(name) = LOWER(?)').get(parsed.data.name);
  if (existing) {
    res.status(409).json({ error: 'A table with this name already exists.' });
    return;
  }

  const tableCode = generateNextTableCode(parsed.data.name);
  const qrToken = crypto.randomBytes(20).toString('hex');
  const now = new Date().toISOString();
  const result = db
    .prepare(
      'INSERT INTO tables (name, table_code, capacity, qr_token, is_active, is_archived, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, ?, ?)'
    )
    .run(parsed.data.name, tableCode, parsed.data.capacity, qrToken, now, now);

  const tableId = Number(result.lastInsertRowid);
  broadcastTableUpdate(tableId);
  res.status(201).json({ id: tableId, table_code: tableCode, uniqueId: tableCode });
});

router.patch('/tables/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid table ID.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM tables WHERE id = ?').get(id) as
    | { id: number; name: string; capacity: number; is_active: number; is_archived: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }

  const schema = z.object({
    name: z.string().trim().min(1).max(60).optional(),
    capacity: z.number().int().min(1).max(30).optional(),
    is_active: z.boolean().optional(),
    is_archived: z.boolean().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid table update payload.' });
    return;
  }

  const name = parsed.data.name ?? existing.name;
  const capacity = parsed.data.capacity ?? existing.capacity;
  const isActive = parsed.data.is_active !== undefined ? (parsed.data.is_active ? 1 : 0) : existing.is_active;
  const isArchived =
    parsed.data.is_archived !== undefined ? (parsed.data.is_archived ? 1 : 0) : existing.is_archived;

  if (name.toLowerCase() !== existing.name.toLowerCase()) {
    const dup = db
      .prepare('SELECT id FROM tables WHERE LOWER(name) = LOWER(?) AND id != ?')
      .get(name, id);
    if (dup) {
      res.status(409).json({ error: 'Another table already has that name.' });
      return;
    }
  }

  db.prepare(
    'UPDATE tables SET name = ?, capacity = ?, is_active = ?, is_archived = ?, updated_at = ? WHERE id = ?'
  ).run(name, capacity, isActive, isArchived, new Date().toISOString(), id);

  broadcastTableUpdate(id);
  res.json({ success: true });
});

router.post('/tables/:id/regenerate-qr', (req, res) => {
  const id = Number(req.params.id);
  const existing = db
    .prepare('SELECT id, name, table_code FROM tables WHERE id = ?')
    .get(id) as { id: number; name: string; table_code: string | null } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }
  const tableCode = formatTableUniqueId(existing.id, existing.table_code);
  const newToken = crypto.randomBytes(20).toString('hex');
  db.prepare('UPDATE tables SET qr_token = ?, table_code = ?, updated_at = ? WHERE id = ?').run(
    newToken,
    tableCode,
    new Date().toISOString(),
    id
  );
  broadcastTableUpdate(id);
  res.json({ qr_token: newToken, table_code: tableCode, uniqueId: tableCode });
});

router.delete('/tables/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM tables WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Table not found.' });
    return;
  }
  const orderCount = (db.prepare('SELECT COUNT(*) as c FROM orders WHERE table_id = ?').get(id) as { c: number }).c;
  if (orderCount > 0) {
    // Archive safely instead of deleting historical orders
    db.prepare('UPDATE tables SET is_active = 0, is_archived = 1, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    broadcastTableUpdate(id);
    res.json({ archived: true, message: 'Table archived to preserve historical orders and invoices.' });
    return;
  }
  db.prepare('DELETE FROM tables WHERE id = ?').run(id);
  broadcastTableUpdate(id);
  res.json({ deleted: true });
});

/* ---------------- CATEGORIES ---------------- */
router.get('/categories', (_req, res) => {
  const categories = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM menu_items m WHERE m.category_id = c.id) as item_count
       FROM categories c
       ORDER BY c.display_order ASC, c.id ASC`
    )
    .all();
  res.json({ categories });
});

const categorySchema = z.object({
  name_en: z.string().trim().min(1).max(80),
  name_ta: z.string().trim().min(1).max(120),
  image_url: z.string().max(500).optional().default(''),
  display_order: z.number().int().min(0).max(999).default(0),
  is_active: z.boolean().optional().default(true),
});

router.post('/categories', (req, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid category data.' });
    return;
  }
  const d = parsed.data;
  const result = db
    .prepare(
      'INSERT INTO categories (name_en, name_ta, image_url, display_order, is_active) VALUES (?, ?, ?, ?, ?)'
    )
    .run(d.name_en, d.name_ta, d.image_url, d.display_order, d.is_active ? 1 : 0);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.patch('/categories/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as
    | { name_en: string; name_ta: string; image_url: string; display_order: number; is_active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }
  const parsed = categorySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid category update.' });
    return;
  }
  const d = parsed.data;
  db.prepare(
    'UPDATE categories SET name_en = ?, name_ta = ?, image_url = ?, display_order = ?, is_active = ? WHERE id = ?'
  ).run(
    d.name_en ?? existing.name_en,
    d.name_ta ?? existing.name_ta,
    d.image_url ?? existing.image_url,
    d.display_order ?? existing.display_order,
    d.is_active !== undefined ? (d.is_active ? 1 : 0) : existing.is_active,
    id
  );
  res.json({ success: true });
});

/* ---------------- MENU ITEMS ---------------- */
router.get('/menu', (_req, res) => {
  const items = db
    .prepare(
      `SELECT m.*, c.name_en as category_name_en, c.name_ta as category_name_ta
       FROM menu_items m
       JOIN categories c ON m.category_id = c.id
       ORDER BY c.display_order ASC, m.id ASC`
    )
    .all();
  res.json({ items });
});

const menuItemSchema = z.object({
  category_id: z.number().int().positive(),
  name_en: z.string().trim().min(1).max(120),
  name_ta: z.string().trim().min(1).max(160),
  description_en: z.string().max(500).optional().default(''),
  description_ta: z.string().max(600).optional().default(''),
  price: z.number().min(0).max(100000),
  image_url: z.string().max(500).optional().default(''),
  is_available: z.boolean().optional().default(true),
  is_popular: z.boolean().optional().default(false),
  is_recommended: z.boolean().optional().default(false),
  prep_duration_mins: z.number().int().min(1).max(180).default(15),
  is_active: z.boolean().optional().default(true),
});

router.post('/menu', (req, res) => {
  const parsed = menuItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid menu item details.' });
    return;
  }
  const d = parsed.data;
  const cat = db.prepare('SELECT id FROM categories WHERE id = ?').get(d.category_id);
  if (!cat) {
    res.status(400).json({ error: 'Selected category does not exist.' });
    return;
  }
  const result = db
    .prepare(
      `INSERT INTO menu_items (
        category_id, name_en, name_ta, description_en, description_ta,
        price, image_url, is_available, is_popular, is_recommended, prep_duration_mins, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      d.category_id,
      d.name_en,
      d.name_ta,
      d.description_en,
      d.description_ta,
      roundMoney(d.price),
      d.image_url,
      d.is_available ? 1 : 0,
      d.is_popular ? 1 : 0,
      d.is_recommended ? 1 : 0,
      d.prep_duration_mins,
      d.is_active ? 1 : 0
    );
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

router.patch('/menu/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id) as
    | {
        category_id: number;
        name_en: string;
        name_ta: string;
        description_en: string;
        description_ta: string;
        price: number;
        image_url: string;
        is_available: number;
        is_popular: number;
        is_recommended: number;
        prep_duration_mins: number;
        is_active: number;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Menu item not found.' });
    return;
  }
  const parsed = menuItemSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid menu item update.' });
    return;
  }
  const d = parsed.data;
  db.prepare(
    `UPDATE menu_items SET
      category_id = ?, name_en = ?, name_ta = ?, description_en = ?, description_ta = ?,
      price = ?, image_url = ?, is_available = ?, is_popular = ?, is_recommended = ?,
      prep_duration_mins = ?, is_active = ?
     WHERE id = ?`
  ).run(
    d.category_id ?? existing.category_id,
    d.name_en ?? existing.name_en,
    d.name_ta ?? existing.name_ta,
    d.description_en ?? existing.description_en,
    d.description_ta ?? existing.description_ta,
    d.price !== undefined ? roundMoney(d.price) : existing.price,
    d.image_url ?? existing.image_url,
    d.is_available !== undefined ? (d.is_available ? 1 : 0) : existing.is_available,
    d.is_popular !== undefined ? (d.is_popular ? 1 : 0) : existing.is_popular,
    d.is_recommended !== undefined ? (d.is_recommended ? 1 : 0) : existing.is_recommended,
    d.prep_duration_mins ?? existing.prep_duration_mins,
    d.is_active !== undefined ? (d.is_active ? 1 : 0) : existing.is_active,
    id
  );
  res.json({ success: true });
});

/* ---------------- ORDERS MANAGEMENT ---------------- */
router.get('/orders', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const paymentStatus = typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus.trim() : '';
  const tableId = req.query.tableId ? Number(req.query.tableId) : 0;
  const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

  const where: string[] = [];
  const params: (string | number)[] = [];

  if (status && status !== 'ALL') {
    where.push('overall_status = ?');
    params.push(status);
  }
  if (paymentStatus && paymentStatus !== 'ALL') {
    where.push('payment_status = ?');
    params.push(paymentStatus);
  }
  if (tableId > 0) {
    where.push('table_id = ?');
    params.push(tableId);
  }
  if (date) {
    where.push('substr(created_at, 1, 10) = ?');
    params.push(date);
  }

  const sql = `SELECT id FROM orders ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 250`;
  const rows = db.prepare(sql).all(...params) as { id: number }[];
  let hydrated = rows.map((r) => hydrateOrder(r.id)).filter(Boolean) as NonNullable<
    ReturnType<typeof hydrateOrder>
  >[];

  if (q) {
    hydrated = hydrated.filter(
      (o) =>
        o.order_number.toLowerCase().includes(q) ||
        o.table_name_snapshot.toLowerCase().includes(q) ||
        (o.table_unique_id || '').toLowerCase().includes(q) ||
        o.items.some(
          (i) => i.name_en_snapshot.toLowerCase().includes(q) || i.name_ta_snapshot.toLowerCase().includes(q)
        )
    );
  }

  res.json({ orders: hydrated });
});

router.patch('/orders/:id/accept', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, overall_status, table_id FROM orders WHERE id = ?').get(id) as
    | { id: number; overall_status: string; table_id: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (existing.overall_status !== 'NEW') {
    res.status(409).json({ error: 'Only NEW orders can be accepted.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE orders SET overall_status = 'ACCEPTED', accepted_at = ?, updated_at = ? WHERE id = ?`
  ).run(now, now, id);

  const updated = hydrateOrder(id)!;
  broadcastOrderUpdate(updated, 'order:updated');
  broadcastTableUpdate(existing.table_id);
  res.json({ order: updated });
});

router.patch('/orders/:id/reject', (req, res) => {
  const id = Number(req.params.id);
  const schema = z.object({ reason: z.string().trim().min(3).max(300) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a rejection reason (at least 3 characters).' });
    return;
  }

  const existing = db.prepare('SELECT id, overall_status, table_id FROM orders WHERE id = ?').get(id) as
    | { id: number; overall_status: string; table_id: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (existing.overall_status === 'COMPLETED' || existing.overall_status === 'REJECTED') {
    res.status(409).json({ error: 'This order cannot be rejected in its current state.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE orders SET overall_status = 'REJECTED', rejection_reason = ?, updated_at = ? WHERE id = ?`
  ).run(parsed.data.reason, now, id);

  const updated = hydrateOrder(id)!;
  broadcastOrderUpdate(updated, 'order:updated');
  broadcastTableUpdate(existing.table_id);
  res.json({ order: updated });
});

/* ---------------- KITCHEN MANAGEMENT (INTERNAL ADMIN) ---------------- */
router.get('/kitchen/orders', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id FROM orders
       WHERE overall_status IN ('ACCEPTED', 'PREPARING', 'PARTIAL_READY', 'READY', 'COMPLETED')
       ORDER BY
         CASE overall_status
           WHEN 'ACCEPTED' THEN 1
           WHEN 'PREPARING' THEN 2
           WHEN 'PARTIAL_READY' THEN 3
           WHEN 'READY' THEN 4
           WHEN 'COMPLETED' THEN 5
         END ASC,
         created_at DESC
       LIMIT 100`
    )
    .all() as { id: number }[];

  const orders = rows.map((r) => hydrateOrder(r.id)).filter(Boolean);
  res.json({ orders, serverNow: new Date().toISOString() });
});

const kitchenItemUpdateSchema = z.object({
  dish_status: z.enum(['Pending', 'Preparing', 'Ready', 'Served']).optional(),
  prep_duration_mins: z.number().int().min(1).max(180).optional(),
});

router.patch('/kitchen/orders/:orderId/items/:itemId', (req, res) => {
  const orderId = Number(req.params.orderId);
  const itemId = Number(req.params.itemId);
  const parsed = kitchenItemUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid kitchen update parameters.' });
    return;
  }

  try {
    const updatedOrder = runInTransaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
        | { id: number; overall_status: string; table_id: number; prep_started_at: string | null }
        | undefined;
      if (!order) throw new Error('ORDER_NOT_FOUND');
      if (order.overall_status === 'NEW' || order.overall_status === 'REJECTED') {
        throw new Error('ORDER_NOT_IN_KITCHEN');
      }

      const item = db
        .prepare('SELECT * FROM order_items WHERE id = ? AND order_id = ?')
        .get(itemId, orderId) as
        | {
            id: number;
            dish_status: DishStatus;
            prep_duration_mins: number;
            prep_started_at: string | null;
            estimated_ready_at: string | null;
            ready_at: string | null;
            status_history_json: string;
          }
        | undefined;
      if (!item) throw new Error('ITEM_NOT_FOUND');

      const now = new Date();
      const nowIso = now.toISOString();

      const newStatus: DishStatus = parsed.data.dish_status ?? item.dish_status;
      const newDuration = parsed.data.prep_duration_mins ?? item.prep_duration_mins;

      let prepStartedAt = item.prep_started_at;
      let estimatedReadyAt = item.estimated_ready_at;
      let readyAt = item.ready_at;

      if (newStatus === 'Pending') {
        prepStartedAt = null;
        estimatedReadyAt = null;
        readyAt = null;
      } else if (newStatus === 'Preparing') {
        if (!prepStartedAt) {
          prepStartedAt = nowIso;
        }
        const baseStartMs = new Date(prepStartedAt).getTime();
        estimatedReadyAt = new Date(baseStartMs + newDuration * 60000).toISOString();
        readyAt = null;
      } else if (newStatus === 'Ready' || newStatus === 'Served') {
        if (!prepStartedAt) prepStartedAt = nowIso;
        if (!readyAt) readyAt = nowIso;
        if (!estimatedReadyAt) estimatedReadyAt = nowIso;
      }

      let history: { status: string; at: string; durationMins?: number }[] = [];
      try {
        history = JSON.parse(item.status_history_json);
      } catch {
        history = [];
      }
      if (newStatus !== item.dish_status || newDuration !== item.prep_duration_mins) {
        history.push({ status: newStatus, at: nowIso, durationMins: newDuration });
      }

      db.prepare(
        `UPDATE order_items
         SET dish_status = ?, prep_duration_mins = ?, prep_started_at = ?,
             estimated_ready_at = ?, ready_at = ?, status_history_json = ?
         WHERE id = ?`
      ).run(newStatus, newDuration, prepStartedAt, estimatedReadyAt, readyAt, JSON.stringify(history), itemId);

      // Recompute order-level status and estimated ready time
      const allItems = db
        .prepare('SELECT dish_status, prep_started_at, estimated_ready_at FROM order_items WHERE order_id = ?')
        .all(orderId) as {
        dish_status: string;
        prep_started_at: string | null;
        estimated_ready_at: string | null;
      }[];

      const newOverallStatus = deriveOverallStatus(allItems, order.overall_status);
      const orderPrepStartedAt =
        order.prep_started_at ||
        allItems.map((i) => i.prep_started_at).filter(Boolean).sort()[0] ||
        null;

      const activeEstimates = allItems
        .filter((i) => i.dish_status === 'Preparing' && i.estimated_ready_at)
        .map((i) => new Date(i.estimated_ready_at!).getTime());

      const orderEstimatedReadyAt =
        activeEstimates.length > 0 ? new Date(Math.max(...activeEstimates)).toISOString() : null;

      const completedAt = newOverallStatus === 'COMPLETED' ? nowIso : null;

      db.prepare(
        `UPDATE orders
         SET overall_status = ?, prep_started_at = ?, estimated_ready_at = ?,
             completed_at = COALESCE(?, completed_at), updated_at = ?
         WHERE id = ?`
      ).run(newOverallStatus, orderPrepStartedAt, orderEstimatedReadyAt, completedAt, nowIso, orderId);

      return hydrateOrder(orderId)!;
    });

    broadcastOrderUpdate(updatedOrder, 'order:updated');
    broadcastTableUpdate(updatedOrder.table_id);
    res.json({ order: updatedOrder });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'ORDER_NOT_FOUND' || msg === 'ITEM_NOT_FOUND') {
      res.status(404).json({ error: 'Order or dish not found.' });
      return;
    }
    if (msg === 'ORDER_NOT_IN_KITCHEN') {
      res.status(409).json({ error: 'Order must be accepted by Admin before kitchen updates.' });
      return;
    }
    res.status(500).json({ error: 'Failed to update dish status.' });
  }
});

/* ---------------- CASHIER & INVOICING ---------------- */
router.get('/invoices', (_req, res) => {
  const invoices = db.prepare('SELECT * FROM invoices ORDER BY created_at DESC LIMIT 200').all();
  res.json({ invoices });
});

const generateInvoiceSchema = z.object({
  orderId: z.number().int().positive(),
  discountAmount: z.number().min(0).max(50000).optional().default(0),
});

router.post('/invoices/generate', (req: AuthenticatedRequest, res) => {
  const parsed = generateInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid invoice request.' });
    return;
  }

  try {
    const result = runInTransaction(() => {
      const existingInv = db
        .prepare('SELECT * FROM invoices WHERE order_id = ?')
        .get(parsed.data.orderId) as Record<string, unknown> | undefined;

      if (existingInv) {
        return { invoice: existingInv, order: hydrateOrder(parsed.data.orderId)!, reused: true };
      }

      const order = hydrateOrder(parsed.data.orderId);
      if (!order) throw new Error('ORDER_NOT_FOUND');
      if (order.overall_status === 'NEW' || order.overall_status === 'REJECTED') {
        throw new Error('ORDER_NOT_BILLABLE');
      }

      const discount = Math.min(roundMoney(parsed.data.discountAmount), order.subtotal);
      const discountedSubtotal = roundMoney(order.subtotal - discount);
      const taxAmount = roundMoney((discountedSubtotal * order.tax_percent_snapshot) / 100);
      const serviceChargeAmount = roundMoney(
        (discountedSubtotal * order.service_charge_percent_snapshot) / 100
      );
      const grandTotal = roundMoney(discountedSubtotal + taxAmount + serviceChargeAmount);

      if (discount !== order.discount_amount) {
        db.prepare(
          `UPDATE orders
           SET discount_amount = ?, tax_amount = ?, service_charge_amount = ?, grand_total = ?, updated_at = ?
           WHERE id = ?`
        ).run(discount, taxAmount, serviceChargeAmount, grandTotal, new Date().toISOString(), order.id);
      }

      const settings = db
        .prepare(
          'SELECT name, tamil_name, logo_url, address, phone, email, currency, upi_id, upi_qr_url, invoice_footer FROM restaurant_settings WHERE id = 1'
        )
        .get();

      const invoiceNumber = generateNextInvoiceNumber();
      const nowIso = new Date().toISOString();

      const itemsSnapshot = order.items.map((item) => ({
        name_en: item.name_en_snapshot,
        name_ta: item.name_ta_snapshot,
        quantity: item.quantity,
        unit_price: item.unit_price_snapshot,
        line_total: roundMoney(item.unit_price_snapshot * item.quantity),
      }));

      const insertRes = db
        .prepare(
          `INSERT INTO invoices (
            invoice_number, order_id, order_number, table_name_snapshot,
            restaurant_snapshot_json, items_snapshot_json,
            subtotal, discount_amount, tax_amount, service_charge_amount, grand_total,
            payment_method, payment_status, generated_by_admin_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Unpaid', 'Pending', ?, ?)`
        )
        .run(
          invoiceNumber,
          order.id,
          order.order_number,
          order.table_name_snapshot,
          JSON.stringify(settings),
          JSON.stringify(itemsSnapshot),
          order.subtotal,
          discount,
          taxAmount,
          serviceChargeAmount,
          grandTotal,
          req.admin?.adminId && req.admin.adminId > 0 ? req.admin.adminId : null,
          nowIso
        );

      const invoice = db
        .prepare('SELECT * FROM invoices WHERE id = ?')
        .get(Number(insertRes.lastInsertRowid)) as Record<string, unknown>;

      return { invoice, order: hydrateOrder(order.id)!, reused: false };
    });

    if (!result.reused) {
      broadcastOrderUpdate(result.order, 'order:updated');
      broadcastTableUpdate(result.order.table_id);
    }

    res.status(result.reused ? 200 : 201).json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'ORDER_NOT_FOUND') {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (msg === 'ORDER_NOT_BILLABLE') {
      res.status(409).json({ error: 'Order must be accepted before generating an invoice.' });
      return;
    }
    res.status(500).json({ error: 'Failed to generate invoice.' });
  }
});

/* ---------------- PAYMENTS ---------------- */
router.get('/payments', (_req, res) => {
  const payments = db
    .prepare(
      `SELECT p.*, o.order_number, o.table_name_snapshot, i.invoice_number
       FROM payments p
       JOIN orders o ON p.order_id = o.id
       JOIN invoices i ON p.invoice_id = i.id
       ORDER BY p.created_at DESC
       LIMIT 250`
    )
    .all();
  res.json({ payments });
});

const confirmPaymentSchema = z.object({
  orderId: z.number().int().positive(),
  method: z.enum(['Cash', 'UPI']),
  transactionRef: z.string().trim().max(100).optional().default(''),
  notes: z.string().trim().max(300).optional().default(''),
});

router.post('/payments/confirm', (req: AuthenticatedRequest, res) => {
  const parsed = confirmPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment confirmation request.' });
    return;
  }

  try {
    const updatedOrder = runInTransaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(parsed.data.orderId) as
        | {
            id: number;
            order_number: string;
            table_id: number;
            grand_total: number;
            overall_status: string;
            payment_status: string;
          }
        | undefined;
      if (!order) throw new Error('ORDER_NOT_FOUND');
      if (order.overall_status === 'NEW' || order.overall_status === 'REJECTED') {
        throw new Error('ORDER_NOT_PAYABLE');
      }
      if (order.payment_status === 'Paid') {
        throw new Error('ALREADY_PAID');
      }

      const invoice = db.prepare('SELECT * FROM invoices WHERE order_id = ?').get(order.id) as
        | { id: number; grand_total: number }
        | undefined;
      if (!invoice) {
        throw new Error('INVOICE_REQUIRED');
      }

      const existingPaid = db
        .prepare(`SELECT id FROM payments WHERE order_id = ? AND status = 'Paid'`)
        .get(order.id);
      if (existingPaid) {
        throw new Error('ALREADY_PAID');
      }

      const nowIso = new Date().toISOString();
      const adminId = req.admin?.adminId && req.admin.adminId > 0 ? req.admin.adminId : null;
      const adminName = req.admin?.name || 'Admin';

      db.prepare(
        `INSERT INTO payments (
          order_id, invoice_id, amount, method, status, transaction_ref, notes,
          confirmed_by_admin_id, confirmed_by_name, confirmed_at, created_at
        ) VALUES (?, ?, ?, ?, 'Paid', ?, ?, ?, ?, ?, ?)`
      ).run(
        order.id,
        invoice.id,
        invoice.grand_total,
        parsed.data.method,
        parsed.data.transactionRef,
        parsed.data.notes,
        adminId,
        adminName,
        nowIso,
        nowIso
      );

      db.prepare(
        `UPDATE invoices SET payment_method = ?, payment_status = 'Paid' WHERE id = ?`
      ).run(parsed.data.method, invoice.id);

      // Mark order payment Paid and complete order per restaurant billing workflow
      db.prepare(
        `UPDATE orders
         SET payment_status = 'Paid',
             overall_status = 'COMPLETED',
             completed_at = COALESCE(completed_at, ?),
             updated_at = ?
         WHERE id = ?`
      ).run(nowIso, nowIso, order.id);

      return hydrateOrder(order.id)!;
    });

    broadcastPaymentUpdate(updatedOrder);
    broadcastOrderUpdate(updatedOrder, 'order:updated');
    broadcastTableUpdate(updatedOrder.table_id);
    res.json({ order: updatedOrder });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'ORDER_NOT_FOUND') {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (msg === 'INVOICE_REQUIRED') {
      res.status(409).json({ error: 'Please generate an invoice before confirming payment.' });
      return;
    }
    if (msg === 'ALREADY_PAID') {
      res.status(409).json({ error: 'Payment has already been confirmed for this order.' });
      return;
    }
    if (msg === 'ORDER_NOT_PAYABLE') {
      res.status(409).json({ error: 'Order cannot be paid in its current state.' });
      return;
    }
    res.status(500).json({ error: 'Failed to confirm payment.' });
  }
});

router.post('/payments/:id/refund', (req, res) => {
  const paymentId = Number(req.params.id);
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 300) : '';

  try {
    const updatedOrder = runInTransaction(() => {
      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
        | { id: number; order_id: number; invoice_id: number; status: string }
        | undefined;
      if (!payment) throw new Error('PAYMENT_NOT_FOUND');
      if (payment.status !== 'Paid') throw new Error('NOT_REFUNDABLE');

      const nowIso = new Date().toISOString();
      db.prepare(
        `UPDATE payments SET status = 'Refunded', refunded_at = ?, notes = CASE WHEN ? != '' THEN ? ELSE notes END WHERE id = ?`
      ).run(nowIso, notes, notes, paymentId);

      db.prepare(`UPDATE invoices SET payment_status = 'Refunded' WHERE id = ?`).run(payment.invoice_id);
      db.prepare(`UPDATE orders SET payment_status = 'Refunded', updated_at = ? WHERE id = ?`).run(
        nowIso,
        payment.order_id
      );

      return hydrateOrder(payment.order_id)!;
    });

    broadcastPaymentUpdate(updatedOrder);
    broadcastOrderUpdate(updatedOrder, 'order:updated');
    res.json({ order: updatedOrder });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'PAYMENT_NOT_FOUND') {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    if (msg === 'NOT_REFUNDABLE') {
      res.status(409).json({ error: 'Only Paid transactions can be refunded.' });
      return;
    }
    res.status(500).json({ error: 'Failed to process refund.' });
  }
});

/* ---------------- REPORTS & ANALYTICS ---------------- */
router.get('/reports', (req, res) => {
  const range = typeof req.query.range === 'string' ? req.query.range : 'weekly';
  const fromParam = typeof req.query.from === 'string' ? req.query.from : '';
  const toParam = typeof req.query.to === 'string' ? req.query.to : '';

  const now = new Date();
  let startDate = new Date(now);
  if (fromParam) {
    startDate = new Date(fromParam);
  } else if (range === 'daily') {
    startDate.setHours(0, 0, 0, 0);
  } else if (range === 'weekly') {
    startDate.setDate(now.getDate() - 6);
    startDate.setHours(0, 0, 0, 0);
  } else if (range === 'monthly') {
    startDate.setDate(now.getDate() - 29);
    startDate.setHours(0, 0, 0, 0);
  } else {
    startDate.setFullYear(now.getFullYear() - 1);
    startDate.setHours(0, 0, 0, 0);
  }

  const endDate = toParam ? new Date(`${toParam}T23:59:59.999Z`) : new Date();
  const startIso = startDate.toISOString();
  const endIso = endDate.toISOString();

  const orders = db
    .prepare(
      `SELECT id, order_number, table_name_snapshot, grand_total, overall_status, payment_status, created_at
       FROM orders
       WHERE created_at >= ? AND created_at <= ? AND overall_status != 'REJECTED'
       ORDER BY created_at ASC`
    )
    .all(startIso, endIso) as {
    id: number;
    order_number: string;
    table_name_snapshot: string;
    grand_total: number;
    overall_status: string;
    payment_status: string;
    created_at: string;
  }[];

  const payments = db
    .prepare(
      `SELECT p.*, o.created_at as order_created_at
       FROM payments p
       JOIN orders o ON p.order_id = o.id
       WHERE p.created_at >= ? AND p.created_at <= ?`
    )
    .all(startIso, endIso) as {
    amount: number;
    method: string;
    status: string;
    confirmed_at: string | null;
    created_at: string;
  }[];

  let collectedRevenue = 0;
  let refundedAmount = 0;
  let cashCollected = 0;
  let upiCollected = 0;

  for (const p of payments) {
    if (p.status === 'Paid') {
      collectedRevenue = roundMoney(collectedRevenue + p.amount);
      if (p.method === 'Cash') cashCollected = roundMoney(cashCollected + p.amount);
      if (p.method === 'UPI') upiCollected = roundMoney(upiCollected + p.amount);
    } else if (p.status === 'Refunded') {
      refundedAmount = roundMoney(refundedAmount + p.amount);
    }
  }

  let pendingAmount = 0;
  let paidOrdersCount = 0;
  let unpaidOrdersCount = 0;

  for (const o of orders) {
    if (o.payment_status === 'Paid') {
      paidOrdersCount++;
    } else if (o.payment_status === 'Pending') {
      unpaidOrdersCount++;
      pendingAmount = roundMoney(pendingAmount + o.grand_total);
    }
  }

  // Revenue by day (strictly from Paid payments)
  const revenueByDayMap = new Map<string, { revenue: number; orders: number }>();
  for (const o of orders) {
    const day = o.created_at.slice(0, 10);
    const cur = revenueByDayMap.get(day) || { revenue: 0, orders: 0 };
    cur.orders += 1;
    revenueByDayMap.set(day, cur);
  }
  for (const p of payments) {
    if (p.status === 'Paid') {
      const day = (p.confirmed_at || p.created_at).slice(0, 10);
      const cur = revenueByDayMap.get(day) || { revenue: 0, orders: 0 };
      cur.revenue = roundMoney(cur.revenue + p.amount);
      revenueByDayMap.set(day, cur);
    }
  }
  const timeSeries = Array.from(revenueByDayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, vals]) => ({ date, ...vals }));

  // Dish sales (from Paid orders for revenue accuracy, and quantities across valid orders)
  const dishSales = db
    .prepare(
      `SELECT oi.name_en_snapshot as name,
              SUM(oi.quantity) as total_qty,
              SUM(CASE WHEN o.payment_status = 'Paid' THEN oi.unit_price_snapshot * oi.quantity ELSE 0 END) as paid_revenue
       FROM order_items oi
       JOIN orders o ON oi.order_id = o.id
       WHERE o.created_at >= ? AND o.created_at <= ? AND o.overall_status != 'REJECTED'
       GROUP BY oi.name_en_snapshot
       ORDER BY total_qty DESC`
    )
    .all(startIso, endIso) as { name: string; total_qty: number; paid_revenue: number }[];

  const categorySales = db
    .prepare(
      `SELECT COALESCE(c.name_en, 'Uncategorized') as category,
              SUM(oi.quantity) as total_qty,
              SUM(CASE WHEN o.payment_status = 'Paid' THEN oi.unit_price_snapshot * oi.quantity ELSE 0 END) as paid_revenue
       FROM order_items oi
       JOIN orders o ON oi.order_id = o.id
       LEFT JOIN menu_items m ON oi.menu_item_id = m.id
       LEFT JOIN categories c ON m.category_id = c.id
       WHERE o.created_at >= ? AND o.created_at <= ? AND o.overall_status != 'REJECTED'
       GROUP BY c.name_en
       ORDER BY paid_revenue DESC`
    )
    .all(startIso, endIso) as { category: string; total_qty: number; paid_revenue: number }[];

  const tableSales = db
    .prepare(
      `SELECT table_name_snapshot as table_name,
              COUNT(*) as order_count,
              SUM(CASE WHEN payment_status = 'Paid' THEN grand_total ELSE 0 END) as paid_revenue
       FROM orders
       WHERE created_at >= ? AND created_at <= ? AND overall_status != 'REJECTED'
       GROUP BY table_name_snapshot
       ORDER BY paid_revenue DESC`
    )
    .all(startIso, endIso) as { table_name: string; order_count: number; paid_revenue: number }[];

  res.json({
    summary: {
      totalOrders: orders.length,
      collectedRevenue,
      refundedAmount,
      pendingAmount,
      paidOrdersCount,
      unpaidOrdersCount,
      cashCollected,
      upiCollected,
    },
    timeSeries,
    bestDishes: dishSales.slice(0, 8),
    leastDishes: [...dishSales].reverse().slice(0, 5),
    categorySales,
    tableSales,
  });
});

/* ---------------- RESTAURANT SETTINGS ---------------- */
router.get('/settings', (_req, res) => {
  const settings = db.prepare('SELECT * FROM restaurant_settings WHERE id = 1').get();
  res.json({ settings });
});

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  tamil_name: z.string().trim().min(1).max(120),
  logo_url: z.string().max(500).optional().default(''),
  address: z.string().trim().min(2).max(240),
  phone: z.string().trim().min(4).max(40),
  email: z.string().trim().max(120).optional().default(''),
  tax_percent: z.number().min(0).max(50),
  service_charge_percent: z.number().min(0).max(30),
  upi_id: z.string().trim().max(120).optional().default(''),
  upi_qr_url: z.string().max(500).optional().default(''),
  invoice_footer: z.string().trim().max(300).optional().default(''),
  default_language: z.enum(['en', 'ta']),
  opening_hours: z.string().trim().max(120),
});

router.patch('/settings', (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please check all restaurant settings fields.' });
    return;
  }
  const d = parsed.data;
  db.prepare(
    `UPDATE restaurant_settings SET
      name = ?, tamil_name = ?, logo_url = ?, address = ?, phone = ?, email = ?,
      tax_percent = ?, service_charge_percent = ?, upi_id = ?, upi_qr_url = ?,
      invoice_footer = ?, default_language = ?, opening_hours = ?, updated_at = ?
     WHERE id = 1`
  ).run(
    d.name,
    d.tamil_name,
    d.logo_url,
    d.address,
    d.phone,
    d.email,
    roundMoney(d.tax_percent),
    roundMoney(d.service_charge_percent),
    d.upi_id,
    d.upi_qr_url,
    d.invoice_footer,
    d.default_language,
    d.opening_hours,
    new Date().toISOString()
  );

  const settings = db.prepare('SELECT * FROM restaurant_settings WHERE id = 1').get();
  res.json({ settings });
});

export default router;
