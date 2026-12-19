import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { z } from 'zod';
import { ensureUploadsDir, getSupabase, seedChennaiSpecials } from '../config/supabase.ts';
import { requireAdmin, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  computeTableStatusFromData,
  deriveOverallStatus,
  encodeGuestIntoNotes,
  formatTableUniqueId,
  generateNextInvoiceNumber,
  generateNextOrderNumber,
  generateNextTableCode,
  hydrateOrder,
  hydrateOrders,
  roundMoney,
  type DishStatus,
  type OrderRow,
} from '../services/orderService.ts';
import {
  broadcastOrderUpdate,
  broadcastPaymentUpdate,
  broadcastTableAlert,
  broadcastTableUpdate,
  getIO,
} from '../sockets/index.ts';
import { acknowledgeTableAlert, listOpenTableAlerts } from '../services/tableAlertService.ts';
import { GeminiServiceError, generateSalesAiInsights } from '../services/geminiService.ts';

const router = Router();
router.use(requireAdmin);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(null, allowed.includes(file.mimetype));
  },
});

router.post('/upload', upload.single('image'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a valid JPG, PNG, or WEBP image (max 5 MB).' });
    return;
  }

  try {
    if (process.env.VERCEL === '1') {
      if (req.file.size > 1.5 * 1024 * 1024) {
        res.status(400).json({ error: 'On Vercel, uploaded images must be 1.5 MB or smaller (or paste an image URL).' });
        return;
      }
      const dataUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
      res.json({ url: dataUrl });
      return;
    }

    const uploadsDir = ensureUploadsDir();
    const ext = path.extname(req.file.originalname).toLowerCase();
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
    const filename = `img_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${safeExt}`;
    await fs.writeFile(path.join(uploadsDir, filename), req.file.buffer);
    res.json({ url: `/uploads/${filename}` });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
  }
});

/* ---------------- DASHBOARD ---------------- */
router.get('/dashboard', async (_req, res) => {
  try {
    const sb = getSupabase();
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayIso = todayStart.toISOString();

    const [
      { data: allOrders, error: ordersErr },
      { data: paidPaymentsToday, error: payErr },
      { count: paidInvoicesCount, error: invCountErr },
      { data: activeTables, error: tablesErr },
      { data: allInvoices, error: allInvErr },
      { count: outOfStockCount, error: stockErr },
    ] = await Promise.all([
      sb
        .from('orders')
        .select('id, table_id, grand_total, overall_status, payment_status, created_at')
        .order('created_at', { ascending: false }),
      sb
        .from('payments')
        .select('amount')
        .eq('status', 'Paid')
        .gte('confirmed_at', todayIso),
      sb
        .from('invoices')
        .select('id', { count: 'exact', head: true })
        .eq('payment_status', 'Paid'),
      sb.from('tables').select('id, is_active').eq('is_archived', 0),
      sb.from('invoices').select('order_id'),
      sb
        .from('menu_items')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', 1)
        .eq('is_available', 0),
    ]);

    if (ordersErr) throw ordersErr;
    if (payErr) throw payErr;
    if (invCountErr) throw invCountErr;
    if (tablesErr) throw tablesErr;
    if (allInvErr) throw allInvErr;
    if (stockErr) throw stockErr;

    const ordersList = allOrders || [];
    const totalOrders = ordersList.length;
    const todayOrders = ordersList.filter((o) => o.created_at >= todayIso).length;

    const todayRevenue = (paidPaymentsToday || []).reduce((sum, p) => sum + Number(p.amount || 0), 0);

    const statusCounts: Record<string, number> = {};
    let pendingPaymentsCount = 0;
    let pendingPaymentsAmount = 0;

    for (const o of ordersList) {
      statusCounts[o.overall_status] = (statusCounts[o.overall_status] || 0) + 1;
      if (o.overall_status !== 'REJECTED' && o.payment_status === 'Pending') {
        pendingPaymentsCount += 1;
        pendingPaymentsAmount = roundMoney(pendingPaymentsAmount + Number(o.grand_total || 0));
      }
    }

    const invoicedSet = new Set((allInvoices || []).map((i) => Number(i.order_id)));
    const ordersByTable = new Map<number, { id: number; overall_status: string; payment_status: string }[]>();
    for (const o of ordersList) {
      const tid = Number(o.table_id);
      const list = ordersByTable.get(tid) || [];
      list.push({ id: Number(o.id), overall_status: o.overall_status, payment_status: o.payment_status });
      ordersByTable.set(tid, list);
    }

    let availableTables = 0;
    let occupiedTables = 0;
    let billingPendingTables = 0;

    for (const t of activeTables || []) {
      if (t.is_active !== 1) continue;
      const st = computeTableStatusFromData(ordersByTable.get(Number(t.id)) || [], invoicedSet);
      if (st === 'Available') availableTables++;
      else if (st === 'Billing Pending') billingPendingTables++;
      else occupiedTables++;
    }

    const recentIds = ordersList.slice(0, 8).map((o) => Number(o.id));
    const recentOrderRows = recentIds.length
      ? ((await sb.from('orders').select('*').in('id', recentIds).order('created_at', { ascending: false })).data || [])
      : [];
    const recentOrders = await hydrateOrders(recentOrderRows as OrderRow[]);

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
        pendingPaymentsCount,
        pendingPaymentsAmount,
        paidInvoicesCount: paidInvoicesCount ?? 0,
        totalTables: (activeTables || []).length,
        availableTables,
        occupiedTables: occupiedTables + billingPendingTables,
        billingPendingTables,
        outOfStockCount: outOfStockCount ?? 0,
      },
      recentOrders,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load dashboard.' });
  }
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
  try {
    const sb = getSupabase();
    const includeArchived = req.query.includeArchived === 'true';

    let tablesQuery = sb.from('tables').select('*').order('id', { ascending: true });
    if (!includeArchived) {
      tablesQuery = tablesQuery.eq('is_archived', 0);
    }

    const [{ data: rows, error: tablesErr }, { data: allOrders }, { data: allInvoices }] =
      await Promise.all([
        tablesQuery,
        sb.from('orders').select('id, table_id, overall_status, payment_status'),
        sb.from('invoices').select('order_id'),
      ]);

    if (tablesErr) throw tablesErr;

    const invoicedSet = new Set((allInvoices || []).map((i) => Number(i.order_id)));
    const ordersByTable = new Map<number, { id: number; overall_status: string; payment_status: string }[]>();
    for (const o of allOrders || []) {
      const tid = Number(o.table_id);
      const list = ordersByTable.get(tid) || [];
      list.push({ id: Number(o.id), overall_status: o.overall_status, payment_status: o.payment_status });
      ordersByTable.set(tid, list);
    }

    const detectedOrigin = getBaseOrigin(req);
    const overrideOrigin = normalizeBaseUrl(req.query.baseUrl);
    const qrOrigin = overrideOrigin || detectedOrigin;
    const suggestedSharedOrigin = detectedOrigin.includes('//ais-dev-')
      ? detectedOrigin.replace('//ais-dev-', '//ais-pre-')
      : null;

    const enriched = await Promise.all(
      (rows || []).map(async (t) => {
        const tid = Number(t.id);
        const tableCode = formatTableUniqueId(tid, t.table_code);
        const qrUrl = `${qrOrigin}/customer/${tableCode}`;
        const qrDataUrl = await QRCode.toDataURL(qrUrl, {
          width: 512,
          margin: 2,
          color: { dark: '#0F172A', light: '#FFFFFF' },
        });
        const tOrders = ordersByTable.get(tid) || [];
        const activeOrdersCount = tOrders.filter(
          (o) => o.overall_status !== 'COMPLETED' && o.overall_status !== 'REJECTED'
        ).length;
        const totalOrdersCount = tOrders.length;

        return {
          ...t,
          id: tid,
          table_code: tableCode,
          uniqueId: tableCode,
          qrUrl,
          qrDataUrl,
          status: t.is_archived
            ? 'Archived'
            : !t.is_active
              ? 'Inactive'
              : computeTableStatusFromData(tOrders, invoicedSet),
          activeOrdersCount,
          totalOrdersCount,
        };
      })
    );

    res.json({ tables: enriched, detectedOrigin, suggestedSharedOrigin });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load tables.' });
  }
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

  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('tables')
      .select('id')
      .ilike('name', parsed.data.name)
      .maybeSingle();

    if (existing) {
      res.status(409).json({ error: 'A table with this name already exists.' });
      return;
    }

    const tableCode = await generateNextTableCode(parsed.data.name);
    const qrToken = crypto.randomBytes(20).toString('hex');
    const now = new Date().toISOString();

    const { data: inserted, error } = await sb
      .from('tables')
      .insert({
        name: parsed.data.name,
        table_code: tableCode,
        capacity: parsed.data.capacity,
        qr_token: qrToken,
        is_active: 1,
        is_archived: 0,
        created_at: now,
        updated_at: now,
      })
      .select('id')
      .single();

    if (error) throw error;

    const tableId = Number(inserted.id);
    broadcastTableUpdate(tableId);
    res.status(201).json({ id: tableId, table_code: tableCode, uniqueId: tableCode });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create table.' });
  }
});

router.patch('/tables/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid table ID.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: existing } = await sb.from('tables').select('*').eq('id', id).maybeSingle();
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
    const isActive =
      parsed.data.is_active !== undefined ? (parsed.data.is_active ? 1 : 0) : existing.is_active;
    const isArchived =
      parsed.data.is_archived !== undefined ? (parsed.data.is_archived ? 1 : 0) : existing.is_archived;

    if (name.toLowerCase() !== existing.name.toLowerCase()) {
      const { data: dup } = await sb
        .from('tables')
        .select('id')
        .ilike('name', name)
        .neq('id', id)
        .maybeSingle();
      if (dup) {
        res.status(409).json({ error: 'Another table already has that name.' });
        return;
      }
    }

    const { error } = await sb
      .from('tables')
      .update({
        name,
        capacity,
        is_active: isActive,
        is_archived: isArchived,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) throw error;

    broadcastTableUpdate(id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Update failed.' });
  }
});

router.post('/tables/:id/regenerate-qr', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('tables')
      .select('id, name, table_code')
      .eq('id', id)
      .maybeSingle();
    if (!existing) {
      res.status(404).json({ error: 'Table not found.' });
      return;
    }

    const tableCode = formatTableUniqueId(Number(existing.id), existing.table_code);
    const newToken = crypto.randomBytes(20).toString('hex');
    const { error } = await sb
      .from('tables')
      .update({ qr_token: newToken, table_code: tableCode, updated_at: new Date().toISOString() })
      .eq('id', id);

    if (error) throw error;

    broadcastTableUpdate(id);
    res.json({ qr_token: newToken, table_code: tableCode, uniqueId: tableCode });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to regenerate QR.' });
  }
});

router.post('/tables/:id/clear', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid table ID.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('tables')
      .select('id, name')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: 'Table not found.' });
      return;
    }

    const { data: openOrders, error: fetchErr } = await sb
      .from('orders')
      .select('id, overall_status, payment_status, completed_at')
      .eq('table_id', id)
      .neq('overall_status', 'REJECTED');

    if (fetchErr) throw fetchErr;

    const nowIso = new Date().toISOString();
    const ordersToProcess = (openOrders || []).filter(
      (o) => o.overall_status !== 'COMPLETED' || o.payment_status === 'Pending'
    );

    const unpaidIds = ordersToProcess
      .filter((o) => o.payment_status !== 'Paid' && o.payment_status !== 'Refunded')
      .map((o) => Number(o.id));

    const paidUncompletedIds = ordersToProcess
      .filter((o) => o.payment_status === 'Paid' && o.overall_status !== 'COMPLETED')
      .map((o) => Number(o.id));

    if (unpaidIds.length > 0) {
      const { error: unpaidErr } = await sb
        .from('orders')
        .update({
          overall_status: 'REJECTED',
          rejection_reason: 'Table cleared by staff',
          updated_at: nowIso,
        })
        .in('id', unpaidIds);
      if (unpaidErr) throw unpaidErr;
    }

    if (paidUncompletedIds.length > 0) {
      const { error: paidErr } = await sb
        .from('orders')
        .update({
          overall_status: 'COMPLETED',
          completed_at: nowIso,
          updated_at: nowIso,
        })
        .in('id', paidUncompletedIds);
      if (paidErr) throw paidErr;
    }

    const updatedIds = [...unpaidIds, ...paidUncompletedIds];
    if (updatedIds.length > 0) {
      const { data: updatedRows } = await sb
        .from('orders')
        .select('*')
        .in('id', updatedIds);
      const hydrated = await hydrateOrders((updatedRows || []) as OrderRow[]);
      for (const ord of hydrated) {
        broadcastOrderUpdate(ord, 'order:updated');
      }
    }

    broadcastTableUpdate(id);
    res.json({
      ok: true,
      clearedCount: updatedIds.length,
      tableName: existing.name,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear table.' });
  }
});

router.delete('/tables/:id', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const sb = getSupabase();
    const { data: existing } = await sb.from('tables').select('id').eq('id', id).maybeSingle();
    if (!existing) {
      res.status(404).json({ error: 'Table not found.' });
      return;
    }

    const { count: orderCount } = await sb
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('table_id', id);

    if ((orderCount ?? 0) > 0) {
      const { error } = await sb
        .from('tables')
        .update({ is_active: 0, is_archived: 1, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      broadcastTableUpdate(id);
      res.json({ archived: true, message: 'Table archived to preserve historical orders and invoices.' });
      return;
    }

    const { error } = await sb.from('tables').delete().eq('id', id);
    if (error) throw error;
    broadcastTableUpdate(id);
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to archive table.' });
  }
});

/* ---------------- CATEGORIES ---------------- */
router.get('/categories', async (_req, res) => {
  try {
    const sb = getSupabase();
    const [{ data: cats, error: catErr }, { data: items }] = await Promise.all([
      sb
        .from('categories')
        .select('*')
        .order('display_order', { ascending: true })
        .order('id', { ascending: true }),
      sb.from('menu_items').select('category_id'),
    ]);
    if (catErr) throw catErr;

    const counts = new Map<number, number>();
    for (const m of items || []) {
      const cid = Number(m.category_id);
      counts.set(cid, (counts.get(cid) || 0) + 1);
    }

    const categories = (cats || []).map((c) => ({
      ...c,
      id: Number(c.id),
      item_count: counts.get(Number(c.id)) || 0,
    }));
    res.json({ categories });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load categories.' });
  }
});

const categorySchema = z.object({
  name_en: z.string().trim().min(1).max(80),
  name_ta: z.string().trim().min(1).max(120),
  image_url: z.string().max(2_000_000).optional().default(''),
  display_order: z.number().int().min(0).max(999).default(0),
  is_active: z.boolean().optional().default(true),
});

router.post('/categories', async (req, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid category data.' });
    return;
  }
  try {
    const d = parsed.data;
    const { data: inserted, error } = await getSupabase()
      .from('categories')
      .insert({
        name_en: d.name_en,
        name_ta: d.name_ta,
        image_url: d.image_url,
        display_order: d.display_order,
        is_active: d.is_active ? 1 : 0,
      })
      .select('id')
      .single();
    if (error) throw error;
    res.status(201).json({ id: Number(inserted.id) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create category.' });
  }
});

router.patch('/categories/:id', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const sb = getSupabase();
    const { data: existing } = await sb.from('categories').select('*').eq('id', id).maybeSingle();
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
    const { error } = await sb
      .from('categories')
      .update({
        name_en: d.name_en ?? existing.name_en,
        name_ta: d.name_ta ?? existing.name_ta,
        image_url: d.image_url ?? existing.image_url,
        display_order: d.display_order ?? existing.display_order,
        is_active: d.is_active !== undefined ? (d.is_active ? 1 : 0) : existing.is_active,
      })
      .eq('id', id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update category.' });
  }
});

/* ---------------- MENU ITEMS ---------------- */
router.get('/menu', async (_req, res) => {
  try {
    const sb = getSupabase();
    const [{ data: rawItems, error: itemErr }, { data: cats, error: catErr }] = await Promise.all([
      sb.from('menu_items').select('*').order('id', { ascending: true }),
      sb.from('categories').select('id, name_en, name_ta, display_order'),
    ]);
    if (itemErr) throw itemErr;
    if (catErr) throw catErr;

    const catMap = new Map<number, { name_en: string; name_ta: string; display_order: number }>();
    for (const c of cats || []) {
      catMap.set(Number(c.id), {
        name_en: c.name_en,
        name_ta: c.name_ta,
        display_order: Number(c.display_order),
      });
    }

    const items = (rawItems || [])
      .map((m) => {
        const cat = catMap.get(Number(m.category_id));
        return {
          ...m,
          id: Number(m.id),
          category_id: Number(m.category_id),
          category_name_en: cat?.name_en || '',
          category_name_ta: cat?.name_ta || '',
          _catOrder: cat?.display_order ?? 999,
        };
      })
      .sort((a, b) => a._catOrder - b._catOrder || a.id - b.id)
      .map(({ _catOrder, ...rest }) => rest);

    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load menu.' });
  }
});

const menuItemSchema = z.object({
  category_id: z.number().int().positive(),
  name_en: z.string().trim().min(1).max(120),
  name_ta: z.string().trim().min(1).max(160),
  description_en: z.string().max(500).optional().default(''),
  description_ta: z.string().max(600).optional().default(''),
  price: z.number().min(0).max(100000),
  image_url: z.string().max(2_000_000).optional().default(''),
  is_available: z.boolean().optional().default(true),
  is_popular: z.boolean().optional().default(false),
  is_recommended: z.boolean().optional().default(false),
  prep_duration_mins: z.number().int().min(1).max(180).default(15),
  is_active: z.boolean().optional().default(true),
});

router.post('/menu', async (req, res) => {
  const parsed = menuItemSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid menu item details.' });
    return;
  }
  try {
    const sb = getSupabase();
    const d = parsed.data;
    const { data: cat } = await sb.from('categories').select('id').eq('id', d.category_id).maybeSingle();
    if (!cat) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
    const { data: inserted, error } = await sb
      .from('menu_items')
      .insert({
        category_id: d.category_id,
        name_en: d.name_en,
        name_ta: d.name_ta,
        description_en: d.description_en,
        description_ta: d.description_ta,
        price: roundMoney(d.price),
        image_url: d.image_url,
        is_available: d.is_available ? 1 : 0,
        is_popular: d.is_popular ? 1 : 0,
        is_recommended: d.is_recommended ? 1 : 0,
        prep_duration_mins: d.prep_duration_mins,
        is_active: d.is_active ? 1 : 0,
      })
      .select('id')
      .single();
    if (error) throw error;
    res.status(201).json({ id: Number(inserted.id) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create menu item.' });
  }
});

router.post('/menu/chennai-pack', async (_req, res) => {
  try {
    const result = await seedChennaiSpecials();
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to add Chennai style dishes.',
    });
  }
});

router.patch('/menu/:id', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const sb = getSupabase();
    const { data: existing } = await sb.from('menu_items').select('*').eq('id', id).maybeSingle();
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
    const { error } = await sb
      .from('menu_items')
      .update({
        category_id: d.category_id ?? existing.category_id,
        name_en: d.name_en ?? existing.name_en,
        name_ta: d.name_ta ?? existing.name_ta,
        description_en: d.description_en ?? existing.description_en,
        description_ta: d.description_ta ?? existing.description_ta,
        price: d.price !== undefined ? roundMoney(d.price) : existing.price,
        image_url: d.image_url ?? existing.image_url,
        is_available: d.is_available !== undefined ? (d.is_available ? 1 : 0) : existing.is_available,
        is_popular: d.is_popular !== undefined ? (d.is_popular ? 1 : 0) : existing.is_popular,
        is_recommended:
          d.is_recommended !== undefined ? (d.is_recommended ? 1 : 0) : existing.is_recommended,
        prep_duration_mins: d.prep_duration_mins ?? existing.prep_duration_mins,
        is_active: d.is_active !== undefined ? (d.is_active ? 1 : 0) : existing.is_active,
      })
      .eq('id', id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update menu item.' });
  }
});

router.delete('/menu/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid menu item ID.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('menu_items')
      .select('id, name_en')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }

    // Preserve historical order_items snapshots before deleting menu item
    const { error: unlinkErr } = await sb
      .from('order_items')
      .update({ menu_item_id: null })
      .eq('menu_item_id', id);
    if (unlinkErr) throw unlinkErr;

    const { error: delErr } = await sb.from('menu_items').delete().eq('id', id);
    if (delErr) throw delErr;

    res.json({ deleted: true, name: existing.name_en });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete menu item.' });
  }
});

/* ---------------- ORDERS MANAGEMENT ---------------- */
router.get('/orders', async (req, res) => {
  try {
    const sb = getSupabase();
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const paymentStatus =
      typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus.trim() : '';
    const tableId = req.query.tableId ? Number(req.query.tableId) : 0;
    const date = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    let query = sb
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(250);

    if (status && status !== 'ALL') query = query.eq('overall_status', status);
    if (paymentStatus && paymentStatus !== 'ALL') query = query.eq('payment_status', paymentStatus);
    if (tableId > 0) query = query.eq('table_id', tableId);
    if (date) {
      query = query.gte('created_at', `${date}T00:00:00.000Z`).lte('created_at', `${date}T23:59:59.999Z`);
    }

    const { data: rows, error } = await query;
    if (error) throw error;

    let hydrated = await hydrateOrders((rows || []) as OrderRow[]);

    if (q) {
      hydrated = hydrated.filter(
        (o) =>
          o.order_number.toLowerCase().includes(q) ||
          o.table_name_snapshot.toLowerCase().includes(q) ||
          (o.table_unique_id || '').toLowerCase().includes(q) ||
          (o.customer_name || '').toLowerCase().includes(q) ||
          (o.customer_phone || '').toLowerCase().includes(q) ||
          o.items.some(
            (i) =>
              i.name_en_snapshot.toLowerCase().includes(q) ||
              i.name_ta_snapshot.toLowerCase().includes(q)
          )
      );
    }

    res.json({ orders: hydrated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load orders.' });
  }
});

router.patch('/orders/:id/accept', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('orders')
      .select('id, overall_status, table_id')
      .eq('id', id)
      .maybeSingle();
    if (!existing) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (existing.overall_status !== 'NEW') {
      res.status(409).json({ error: 'Only NEW orders can be accepted.' });
      return;
    }

    const now = new Date().toISOString();
    const { error } = await sb
      .from('orders')
      .update({ overall_status: 'ACCEPTED', accepted_at: now, updated_at: now })
      .eq('id', id);
    if (error) throw error;

    const updated = (await hydrateOrder(id))!;
    broadcastOrderUpdate(updated, 'order:updated');
    broadcastTableUpdate(Number(existing.table_id));
    res.json({ order: updated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to accept order.' });
  }
});

router.patch('/orders/:id/reject', async (req, res) => {
  const id = Number(req.params.id);
  const schema = z.object({ reason: z.string().trim().min(3).max(300) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a rejection reason (at least 3 characters).' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: existing } = await sb
      .from('orders')
      .select('id, overall_status, table_id')
      .eq('id', id)
      .maybeSingle();
    if (!existing) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (existing.overall_status === 'COMPLETED' || existing.overall_status === 'REJECTED') {
      res.status(409).json({ error: 'This order cannot be rejected in its current state.' });
      return;
    }

    const now = new Date().toISOString();
    const { error } = await sb
      .from('orders')
      .update({ overall_status: 'REJECTED', rejection_reason: parsed.data.reason, updated_at: now })
      .eq('id', id);
    if (error) throw error;

    const updated = (await hydrateOrder(id))!;
    broadcastOrderUpdate(updated, 'order:updated');
    broadcastTableUpdate(Number(existing.table_id));
    res.json({ order: updated });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reject order.' });
  }
});

/* ---------------- KITCHEN MANAGEMENT (INTERNAL ADMIN) ---------------- */
const KITCHEN_STATUS_ORDER: Record<string, number> = {
  ACCEPTED: 1,
  PREPARING: 2,
  PARTIAL_READY: 3,
  READY: 4,
  COMPLETED: 5,
};

router.get('/kitchen/orders', async (_req, res) => {
  try {
    const sb = getSupabase();
    const [{ data: rows, error }, { data: newRows, error: newErr }] = await Promise.all([
      sb
        .from('orders')
        .select('*')
        .in('overall_status', ['ACCEPTED', 'PREPARING', 'PARTIAL_READY', 'READY', 'COMPLETED'])
        .order('created_at', { ascending: false })
        .limit(100),
      sb
        .from('orders')
        .select('*')
        .eq('overall_status', 'NEW')
        .order('created_at', { ascending: true })
        .limit(50),
    ]);
    if (error) throw error;
    if (newErr) throw newErr;

    const sorted = (rows || []).sort((a, b) => {
      const rankDiff =
        (KITCHEN_STATUS_ORDER[a.overall_status] ?? 99) -
        (KITCHEN_STATUS_ORDER[b.overall_status] ?? 99);
      if (rankDiff !== 0) return rankDiff;
      return String(b.created_at).localeCompare(String(a.created_at));
    });

    const [orders, newOrders] = await Promise.all([
      hydrateOrders(sorted as OrderRow[]),
      hydrateOrders((newRows || []) as OrderRow[]),
    ]);
    res.json({ orders, newOrders, serverNow: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load kitchen queue.' });
  }
});

const kitchenBulkSchema = z.object({
  dish_status: z.enum(['Preparing', 'Ready', 'Served']),
});

router.patch('/kitchen/orders/:orderId/bulk', async (req, res) => {
  const orderId = Number(req.params.orderId);
  const parsed = kitchenBulkSchema.safeParse(req.body);
  if (!Number.isInteger(orderId) || orderId <= 0 || !parsed.success) {
    res.status(400).json({ error: 'Invalid bulk kitchen update request.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: order } = await sb
      .from('orders')
      .select('id, overall_status, table_id, prep_started_at, completed_at')
      .eq('id', orderId)
      .maybeSingle();

    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.overall_status === 'NEW' || order.overall_status === 'REJECTED') {
      res.status(409).json({ error: 'Order must be accepted before updating kitchen items.' });
      return;
    }

    const { data: items, error: itemsErr } = await sb
      .from('order_items')
      .select('*')
      .eq('order_id', orderId)
      .order('id', { ascending: true });
    if (itemsErr) throw itemsErr;

    const targetStatus = parsed.data.dish_status;
    const nowIso = new Date().toISOString();

    for (const item of items || []) {
      const cur = item.dish_status as DishStatus;
      let shouldUpdate = false;
      if (targetStatus === 'Preparing' && cur === 'Pending') shouldUpdate = true;
      else if (targetStatus === 'Ready' && (cur === 'Pending' || cur === 'Preparing')) shouldUpdate = true;
      else if (targetStatus === 'Served' && cur !== 'Served') shouldUpdate = true;

      if (!shouldUpdate) continue;

      const dur = Number(item.prep_duration_mins) || 15;
      let prepStartedAt = (item.prep_started_at as string | null) || nowIso;
      let estimatedReadyAt = item.estimated_ready_at as string | null;
      let readyAt = item.ready_at as string | null;

      if (targetStatus === 'Preparing') {
        const baseStartMs = new Date(prepStartedAt).getTime();
        estimatedReadyAt = new Date(baseStartMs + dur * 60000).toISOString();
        readyAt = null;
      } else {
        if (!readyAt) readyAt = nowIso;
        if (!estimatedReadyAt) estimatedReadyAt = nowIso;
      }

      let history: { status: string; at: string; durationMins?: number }[] = [];
      try {
        history = JSON.parse(item.status_history_json);
      } catch {
        history = [];
      }
      history.push({ status: targetStatus, at: nowIso, durationMins: dur });

      const { error: uErr } = await sb
        .from('order_items')
        .update({
          dish_status: targetStatus,
          prep_started_at: prepStartedAt,
          estimated_ready_at: estimatedReadyAt,
          ready_at: readyAt,
          status_history_json: JSON.stringify(history),
        })
        .eq('id', item.id);
      if (uErr) throw uErr;
    }

    const { data: allItems, error: refetchErr } = await sb
      .from('order_items')
      .select('dish_status, prep_started_at, estimated_ready_at')
      .eq('order_id', orderId);
    if (refetchErr) throw refetchErr;

    const itemsList = (allItems || []) as {
      dish_status: string;
      prep_started_at: string | null;
      estimated_ready_at: string | null;
    }[];

    const newOverallStatus = deriveOverallStatus(itemsList, order.overall_status);
    const orderPrepStartedAt =
      order.prep_started_at ||
      itemsList.map((i) => i.prep_started_at).filter(Boolean).sort()[0] ||
      null;

    const activeEstimates = itemsList
      .filter((i) => i.dish_status === 'Preparing' && i.estimated_ready_at)
      .map((i) => new Date(i.estimated_ready_at!).getTime());

    const orderEstimatedReadyAt =
      activeEstimates.length > 0 ? new Date(Math.max(...activeEstimates)).toISOString() : null;

    const completedAt =
      newOverallStatus === 'COMPLETED' ? order.completed_at || nowIso : order.completed_at;

    const { error: orderUpdateErr } = await sb
      .from('orders')
      .update({
        overall_status: newOverallStatus,
        prep_started_at: orderPrepStartedAt,
        estimated_ready_at: orderEstimatedReadyAt,
        completed_at: completedAt,
        updated_at: nowIso,
      })
      .eq('id', orderId);
    if (orderUpdateErr) throw orderUpdateErr;

    const updatedOrder = (await hydrateOrder(orderId))!;
    broadcastOrderUpdate(updatedOrder, 'order:updated');
    broadcastTableUpdate(updatedOrder.table_id);
    res.json({ order: updatedOrder });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update order dishes.' });
  }
});

const kitchenItemUpdateSchema = z.object({
  dish_status: z.enum(['Pending', 'Preparing', 'Ready', 'Served']).optional(),
  prep_duration_mins: z.number().int().min(1).max(180).optional(),
});

router.patch('/kitchen/orders/:orderId/items/:itemId', async (req, res) => {
  const orderId = Number(req.params.orderId);
  const itemId = Number(req.params.itemId);
  const parsed = kitchenItemUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid kitchen update parameters.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: order } = await sb
      .from('orders')
      .select('id, overall_status, table_id, prep_started_at, completed_at')
      .eq('id', orderId)
      .maybeSingle();

    if (!order) {
      res.status(404).json({ error: 'Order or dish not found.' });
      return;
    }
    if (order.overall_status === 'NEW' || order.overall_status === 'REJECTED') {
      res.status(409).json({ error: 'Order must be accepted by Admin before kitchen updates.' });
      return;
    }

    const { data: item } = await sb
      .from('order_items')
      .select('*')
      .eq('id', itemId)
      .eq('order_id', orderId)
      .maybeSingle();

    if (!item) {
      res.status(404).json({ error: 'Order or dish not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const newStatus: DishStatus = parsed.data.dish_status ?? (item.dish_status as DishStatus);
    const newDuration = parsed.data.prep_duration_mins ?? Number(item.prep_duration_mins);

    let prepStartedAt = item.prep_started_at as string | null;
    let estimatedReadyAt = item.estimated_ready_at as string | null;
    let readyAt = item.ready_at as string | null;

    if (newStatus === 'Pending') {
      prepStartedAt = null;
      estimatedReadyAt = null;
      readyAt = null;
    } else if (newStatus === 'Preparing') {
      if (!prepStartedAt) prepStartedAt = nowIso;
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
    if (newStatus !== item.dish_status || newDuration !== Number(item.prep_duration_mins)) {
      history.push({ status: newStatus, at: nowIso, durationMins: newDuration });
    }

    const { error: itemUpdateErr } = await sb
      .from('order_items')
      .update({
        dish_status: newStatus,
        prep_duration_mins: newDuration,
        prep_started_at: prepStartedAt,
        estimated_ready_at: estimatedReadyAt,
        ready_at: readyAt,
        status_history_json: JSON.stringify(history),
      })
      .eq('id', itemId);
    if (itemUpdateErr) throw itemUpdateErr;

    const { data: allItems, error: itemsFetchErr } = await sb
      .from('order_items')
      .select('dish_status, prep_started_at, estimated_ready_at')
      .eq('order_id', orderId);
    if (itemsFetchErr) throw itemsFetchErr;

    const itemsList = (allItems || []) as {
      dish_status: string;
      prep_started_at: string | null;
      estimated_ready_at: string | null;
    }[];

    const newOverallStatus = deriveOverallStatus(itemsList, order.overall_status);
    const orderPrepStartedAt =
      order.prep_started_at ||
      itemsList.map((i) => i.prep_started_at).filter(Boolean).sort()[0] ||
      null;

    const activeEstimates = itemsList
      .filter((i) => i.dish_status === 'Preparing' && i.estimated_ready_at)
      .map((i) => new Date(i.estimated_ready_at!).getTime());

    const orderEstimatedReadyAt =
      activeEstimates.length > 0 ? new Date(Math.max(...activeEstimates)).toISOString() : null;

    const completedAt =
      newOverallStatus === 'COMPLETED' ? order.completed_at || nowIso : order.completed_at;

    const { error: orderUpdateErr } = await sb
      .from('orders')
      .update({
        overall_status: newOverallStatus,
        prep_started_at: orderPrepStartedAt,
        estimated_ready_at: orderEstimatedReadyAt,
        completed_at: completedAt,
        updated_at: nowIso,
      })
      .eq('id', orderId);
    if (orderUpdateErr) throw orderUpdateErr;

    const updatedOrder = (await hydrateOrder(orderId))!;
    broadcastOrderUpdate(updatedOrder, 'order:updated');
    broadcastTableUpdate(updatedOrder.table_id);
    res.json({ order: updatedOrder });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update dish status.' });
  }
});

/* ---------------- CASHIER & INVOICING ---------------- */
router.get('/invoices', async (_req, res) => {
  try {
    const { data: invoices, error } = await getSupabase()
      .from('invoices')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;
    res.json({ invoices: invoices || [] });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load invoices.' });
  }
});

const generateInvoiceSchema = z.object({
  orderId: z.number().int().positive(),
  discountAmount: z.number().min(0).max(50000).optional().default(0),
});

router.post('/invoices/generate', async (req: AuthenticatedRequest, res) => {
  const parsed = generateInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid invoice request.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: existingInv } = await sb
      .from('invoices')
      .select('*')
      .eq('order_id', parsed.data.orderId)
      .maybeSingle();

    if (existingInv) {
      const order = (await hydrateOrder(parsed.data.orderId))!;
      res.status(200).json({ invoice: existingInv, order, reused: true });
      return;
    }

    const order = await hydrateOrder(parsed.data.orderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.overall_status === 'NEW' || order.overall_status === 'REJECTED') {
      res.status(409).json({ error: 'Order must be accepted before generating an invoice.' });
      return;
    }

    const discount = Math.min(roundMoney(parsed.data.discountAmount), Number(order.subtotal));
    const discountedSubtotal = roundMoney(Number(order.subtotal) - discount);
    const taxAmount = roundMoney((discountedSubtotal * Number(order.tax_percent_snapshot)) / 100);
    const serviceChargeAmount = roundMoney(
      (discountedSubtotal * Number(order.service_charge_percent_snapshot)) / 100
    );
    const grandTotal = roundMoney(discountedSubtotal + taxAmount + serviceChargeAmount);

    if (discount !== Number(order.discount_amount)) {
      const { error: discErr } = await sb
        .from('orders')
        .update({
          discount_amount: discount,
          tax_amount: taxAmount,
          service_charge_amount: serviceChargeAmount,
          grand_total: grandTotal,
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id);
      if (discErr) throw discErr;
    }

    const { data: settings } = await sb
      .from('restaurant_settings')
      .select('name, tamil_name, logo_url, address, phone, email, currency, upi_id, upi_qr_url, invoice_footer')
      .eq('id', 1)
      .maybeSingle();

    const invoiceNumber = await generateNextInvoiceNumber();
    const nowIso = new Date().toISOString();

    const itemsSnapshot = order.items.map((item) => ({
      name_en: item.name_en_snapshot,
      name_ta: item.name_ta_snapshot,
      quantity: item.quantity,
      unit_price: item.unit_price_snapshot,
      line_total: roundMoney(Number(item.unit_price_snapshot) * item.quantity),
    }));

    const { data: invoice, error: invErr } = await sb
      .from('invoices')
      .insert({
        invoice_number: invoiceNumber,
        order_id: order.id,
        order_number: order.order_number,
        table_name_snapshot: order.table_name_snapshot,
        restaurant_snapshot_json: JSON.stringify(settings || {}),
        items_snapshot_json: JSON.stringify(itemsSnapshot),
        subtotal: order.subtotal,
        discount_amount: discount,
        tax_amount: taxAmount,
        service_charge_amount: serviceChargeAmount,
        grand_total: grandTotal,
        payment_method: 'Unpaid',
        payment_status: 'Pending',
        generated_by_admin_id:
          req.admin?.adminId && req.admin.adminId > 0 ? req.admin.adminId : null,
        created_at: nowIso,
      })
      .select('*')
      .single();

    if (invErr) {
      if (invErr.code === '23505') {
        const { data: raced } = await sb
          .from('invoices')
          .select('*')
          .eq('order_id', order.id)
          .maybeSingle();
        if (raced) {
          res.status(200).json({ invoice: raced, order: (await hydrateOrder(order.id))!, reused: true });
          return;
        }
      }
      throw invErr;
    }

    const hydratedOrder = (await hydrateOrder(order.id))!;
    broadcastOrderUpdate(hydratedOrder, 'order:updated');
    broadcastTableUpdate(hydratedOrder.table_id);
    res.status(201).json({ invoice, order: hydratedOrder, reused: false });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate invoice.' });
  }
});

/* ---------------- TAKE AWAY COUNTER POS ---------------- */
async function ensureTakeAwayTableId(sb: ReturnType<typeof getSupabase>): Promise<number> {
  const { data: existing } = await sb
    .from('tables')
    .select('id')
    .eq('table_code', 'TAKEAWAY')
    .limit(1)
    .maybeSingle();

  if (existing) {
    return Number(existing.id);
  }

  const nowIso = new Date().toISOString();
  const qrToken = `takeaway-${crypto.randomBytes(8).toString('hex')}`;
  const { data: inserted, error } = await sb
    .from('tables')
    .insert({
      name: 'Take Away',
      capacity: 1,
      table_code: 'TAKEAWAY',
      qr_token: qrToken,
      is_active: 0,
      is_archived: 1,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505') {
      const { data: raced } = await sb
        .from('tables')
        .select('id')
        .eq('table_code', 'TAKEAWAY')
        .limit(1)
        .maybeSingle();
      if (raced) return Number(raced.id);
    }
    throw error;
  }

  return Number(inserted.id);
}

const takeAwayOrderSchema = z.object({
  items: z
    .array(
      z.object({
        menuItemId: z.number().int().positive(),
        quantity: z.number().int().min(1).max(50),
        specialInstructions: z.string().max(200).optional().default(''),
      })
    )
    .min(1, 'Select at least one available dish.')
    .max(50),
  customerName: z.string().trim().max(80).optional().default(''),
  customerPhone: z.string().trim().max(24).optional().default(''),
  specialInstructions: z.string().trim().max(300).optional().default(''),
  discountAmount: z.number().min(0).max(50000).optional().default(0),
  payNow: z.boolean().optional().default(true),
  paymentMethod: z.enum(['Cash', 'UPI']).optional().default('Cash'),
  transactionRef: z.string().trim().max(100).optional().default(''),
  paymentNotes: z.string().trim().max(300).optional().default(''),
  sendToKitchen: z.boolean().optional().default(false),
});

router.post('/takeaway/orders', async (req: AuthenticatedRequest, res) => {
  const parsed = takeAwayOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid take away order payload.',
    });
    return;
  }

  try {
    const sb = getSupabase();
    const d = parsed.data;

    const [{ data: settings, error: settingsErr }, tableId] = await Promise.all([
      sb
        .from('restaurant_settings')
        .select(
          'name, tamil_name, logo_url, address, phone, email, currency, tax_percent, service_charge_percent, upi_id, upi_qr_url, invoice_footer'
        )
        .eq('id', 1)
        .single(),
      ensureTakeAwayTableId(sb),
    ]);
    if (settingsErr || !settings) {
      res.status(500).json({ error: 'Restaurant settings are missing.' });
      return;
    }

    const requestedIds = Array.from(new Set(d.items.map((l) => l.menuItemId)));
    const { data: menuRows, error: menuErr } = await sb
      .from('menu_items')
      .select('id, category_id, name_en, name_ta, price, is_available, is_active, prep_duration_mins')
      .in('id', requestedIds);
    if (menuErr) throw menuErr;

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
    for (const line of d.items) {
      const menuItem = menuMap.get(line.menuItemId);
      const catActive = menuItem ? catActiveMap.get(Number(menuItem.category_id)) : 0;

      if (!menuItem || menuItem.is_active !== 1 || catActive !== 1 || menuItem.is_available !== 1) {
        res.status(409).json({
          error: `${menuItem?.name_en || `Dish #${line.menuItemId}`} is currently unavailable.`,
        });
        return;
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
        prepDurationMins: Number(menuItem.prep_duration_mins) || 15,
      });
    }

    const discount = Math.min(roundMoney(d.discountAmount), subtotal);
    const discountedSubtotal = roundMoney(subtotal - discount);
    const taxPercent = Number(settings.tax_percent || 0);
    const servicePercent = Number(settings.service_charge_percent || 0);
    const taxAmount = roundMoney((discountedSubtotal * taxPercent) / 100);
    const serviceChargeAmount = roundMoney((discountedSubtotal * servicePercent) / 100);
    const grandTotal = roundMoney(discountedSubtotal + taxAmount + serviceChargeAmount);

    const orderNumber = await generateNextOrderNumber();
    const trackingToken = crypto.randomBytes(20).toString('hex');
    const nowIso = new Date().toISOString();

    const overallStatus = d.sendToKitchen ? 'ACCEPTED' : d.payNow ? 'COMPLETED' : 'ACCEPTED';
    const dishStatus: DishStatus = !d.sendToKitchen && d.payNow ? 'Served' : 'Pending';
    const paymentStatus = d.payNow ? 'Paid' : 'Pending';

    const { data: insertedOrder, error: orderErr } = await sb
      .from('orders')
      .insert({
        order_number: orderNumber,
        tracking_token: trackingToken,
        client_request_id: null,
        table_id: tableId,
        table_name_snapshot: 'Take Away',
        table_code_snapshot: 'TAKEAWAY',
        subtotal,
        discount_amount: discount,
        tax_percent_snapshot: taxPercent,
        tax_amount: taxAmount,
        service_charge_percent_snapshot: servicePercent,
        service_charge_amount: serviceChargeAmount,
        grand_total: grandTotal,
        overall_status: overallStatus,
        payment_status: paymentStatus,
        special_instructions: encodeGuestIntoNotes({
          notes: d.specialInstructions,
          customerName: d.customerName,
          customerPhone: d.customerPhone,
        }),
        accepted_at: nowIso,
        completed_at: overallStatus === 'COMPLETED' ? nowIso : null,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select('id')
      .single();
    if (orderErr) throw orderErr;

    const orderId = Number(insertedOrder.id);
    const history = JSON.stringify(
      dishStatus === 'Served'
        ? [
            { status: 'Pending', at: nowIso },
            { status: 'Served', at: nowIso },
          ]
        : [{ status: 'Pending', at: nowIso }]
    );

    const { error: itemsErr } = await sb.from('order_items').insert(
      validatedLines.map((line) => ({
        order_id: orderId,
        menu_item_id: line.menuItemId,
        name_en_snapshot: line.nameEn,
        name_ta_snapshot: line.nameTa,
        unit_price_snapshot: line.price,
        quantity: line.quantity,
        special_instructions: line.specialInstructions,
        dish_status: dishStatus,
        prep_duration_mins: line.prepDurationMins,
        ready_at: dishStatus === 'Served' ? nowIso : null,
        status_history_json: history,
      }))
    );
    if (itemsErr) throw itemsErr;

    const invoiceNumber = await generateNextInvoiceNumber();
    const itemsSnapshot = validatedLines.map((line) => ({
      name_en: line.nameEn,
      name_ta: line.nameTa,
      quantity: line.quantity,
      unit_price: line.price,
      line_total: roundMoney(line.price * line.quantity),
    }));

    const { data: invoice, error: invErr } = await sb
      .from('invoices')
      .insert({
        invoice_number: invoiceNumber,
        order_id: orderId,
        order_number: orderNumber,
        table_name_snapshot: 'Take Away',
        restaurant_snapshot_json: JSON.stringify(settings),
        items_snapshot_json: JSON.stringify(itemsSnapshot),
        subtotal,
        discount_amount: discount,
        tax_amount: taxAmount,
        service_charge_amount: serviceChargeAmount,
        grand_total: grandTotal,
        payment_method: d.payNow ? d.paymentMethod : 'Unpaid',
        payment_status: paymentStatus,
        generated_by_admin_id:
          req.admin?.adminId && req.admin.adminId > 0 ? req.admin.adminId : null,
        created_at: nowIso,
      })
      .select('*')
      .single();
    if (invErr) throw invErr;

    if (d.payNow) {
      const adminId = req.admin?.adminId && req.admin.adminId > 0 ? req.admin.adminId : null;
      const adminName = req.admin?.name || 'Admin';
      const { error: payErr } = await sb.from('payments').insert({
        order_id: orderId,
        invoice_id: Number(invoice.id),
        amount: grandTotal,
        method: d.paymentMethod,
        status: 'Paid',
        transaction_ref: d.transactionRef,
        notes: d.paymentNotes || 'Take Away counter settlement',
        confirmed_by_admin_id: adminId,
        confirmed_by_name: adminName,
        confirmed_at: nowIso,
        created_at: nowIso,
      });
      if (payErr) throw payErr;
    }

    const hydratedOrder = (await hydrateOrder(orderId))!;
    broadcastOrderUpdate(hydratedOrder, 'order:new');
    if (d.payNow) {
      broadcastPaymentUpdate(hydratedOrder);
    }
    res.status(201).json({ order: hydratedOrder, invoice: hydratedOrder.invoice });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to create take away order.',
    });
  }
});

/* ---------------- PAYMENTS ---------------- */
router.get('/payments', async (_req, res) => {
  try {
    const sb = getSupabase();
    const { data: rawPayments, error } = await sb
      .from('payments')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(250);
    if (error) throw error;

    const payList = rawPayments || [];
    if (payList.length === 0) {
      res.json({ payments: [] });
      return;
    }

    const orderIds = Array.from(new Set(payList.map((p) => Number(p.order_id))));
    const invoiceIds = Array.from(new Set(payList.map((p) => Number(p.invoice_id))));

    const [{ data: orders }, { data: invoices }] = await Promise.all([
      sb.from('orders').select('id, order_number, table_name_snapshot').in('id', orderIds),
      sb.from('invoices').select('id, invoice_number').in('id', invoiceIds),
    ]);

    const orderMap = new Map<number, { order_number: string; table_name_snapshot: string }>();
    for (const o of orders || []) {
      orderMap.set(Number(o.id), {
        order_number: o.order_number,
        table_name_snapshot: o.table_name_snapshot,
      });
    }
    const invoiceMap = new Map<number, string>();
    for (const i of invoices || []) {
      invoiceMap.set(Number(i.id), i.invoice_number);
    }

    const payments = payList.map((p) => {
      const o = orderMap.get(Number(p.order_id));
      return {
        ...p,
        id: Number(p.id),
        order_id: Number(p.order_id),
        invoice_id: Number(p.invoice_id),
        order_number: o?.order_number || '',
        table_name_snapshot: o?.table_name_snapshot || '',
        invoice_number: invoiceMap.get(Number(p.invoice_id)) || '',
      };
    });

    res.json({ payments });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load payments.' });
  }
});

const confirmPaymentSchema = z.object({
  orderId: z.number().int().positive(),
  method: z.enum(['Cash', 'UPI']),
  transactionRef: z.string().trim().max(100).optional().default(''),
  notes: z.string().trim().max(300).optional().default(''),
});

router.post('/payments/confirm', async (req: AuthenticatedRequest, res) => {
  const parsed = confirmPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment confirmation request.' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: order } = await sb
      .from('orders')
      .select('id, order_number, table_id, grand_total, overall_status, payment_status, completed_at')
      .eq('id', parsed.data.orderId)
      .maybeSingle();

    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.overall_status === 'NEW' || order.overall_status === 'REJECTED') {
      res.status(409).json({ error: 'Order cannot be paid in its current state.' });
      return;
    }
    if (order.payment_status === 'Paid') {
      res.status(409).json({ error: 'Payment has already been confirmed for this order.' });
      return;
    }

    const { data: invoice } = await sb
      .from('invoices')
      .select('id, grand_total')
      .eq('order_id', order.id)
      .maybeSingle();

    if (!invoice) {
      res.status(409).json({ error: 'Please generate an invoice before confirming payment.' });
      return;
    }

    const { data: existingPaid } = await sb
      .from('payments')
      .select('id')
      .eq('order_id', order.id)
      .eq('status', 'Paid')
      .maybeSingle();

    if (existingPaid) {
      res.status(409).json({ error: 'Payment has already been confirmed for this order.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const adminId = req.admin?.adminId && req.admin.adminId > 0 ? req.admin.adminId : null;
    const adminName = req.admin?.name || 'Admin';

    const { error: payInsertErr } = await sb.from('payments').insert({
      order_id: order.id,
      invoice_id: invoice.id,
      amount: invoice.grand_total,
      method: parsed.data.method,
      status: 'Paid',
      transaction_ref: parsed.data.transactionRef,
      notes: parsed.data.notes,
      confirmed_by_admin_id: adminId,
      confirmed_by_name: adminName,
      confirmed_at: nowIso,
      created_at: nowIso,
    });
    if (payInsertErr) throw payInsertErr;

    const [{ error: invErr }, { error: ordErr }] = await Promise.all([
      sb
        .from('invoices')
        .update({ payment_method: parsed.data.method, payment_status: 'Paid' })
        .eq('id', invoice.id),
      sb
        .from('orders')
        .update({
          payment_status: 'Paid',
          overall_status: 'COMPLETED',
          completed_at: order.completed_at || nowIso,
          updated_at: nowIso,
        })
        .eq('id', order.id),
    ]);
    if (invErr) throw invErr;
    if (ordErr) throw ordErr;

    const updatedOrder = (await hydrateOrder(Number(order.id)))!;
    broadcastPaymentUpdate(updatedOrder);
    broadcastOrderUpdate(updatedOrder, 'order:updated');
    broadcastTableUpdate(updatedOrder.table_id);
    res.json({ order: updatedOrder });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to confirm payment.' });
  }
});

router.post('/payments/:id/refund', async (req, res) => {
  const paymentId = Number(req.params.id);
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 300) : '';

  try {
    const sb = getSupabase();
    const { data: payment } = await sb
      .from('payments')
      .select('id, order_id, invoice_id, status, notes')
      .eq('id', paymentId)
      .maybeSingle();

    if (!payment) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    if (payment.status !== 'Paid') {
      res.status(409).json({ error: 'Only Paid transactions can be refunded.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const [{ error: pErr }, { error: iErr }, { error: oErr }] = await Promise.all([
      sb
        .from('payments')
        .update({
          status: 'Refunded',
          refunded_at: nowIso,
          notes: notes || payment.notes,
        })
        .eq('id', paymentId),
      sb.from('invoices').update({ payment_status: 'Refunded' }).eq('id', payment.invoice_id),
      sb
        .from('orders')
        .update({ payment_status: 'Refunded', updated_at: nowIso })
        .eq('id', payment.order_id),
    ]);

    if (pErr) throw pErr;
    if (iErr) throw iErr;
    if (oErr) throw oErr;

    const updatedOrder = (await hydrateOrder(Number(payment.order_id)))!;
    broadcastPaymentUpdate(updatedOrder);
    broadcastOrderUpdate(updatedOrder, 'order:updated');
    res.json({ order: updatedOrder });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to process refund.' });
  }
});

/* ---------------- REPORTS & ANALYTICS ---------------- */
router.get('/reports', async (req, res) => {
  try {
    const sb = getSupabase();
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

    const [{ data: ordersRaw, error: ordErr }, { data: paymentsRaw, error: payErr }] = await Promise.all([
      sb
        .from('orders')
        .select('id, order_number, table_name_snapshot, grand_total, overall_status, payment_status, created_at')
        .gte('created_at', startIso)
        .lte('created_at', endIso)
        .neq('overall_status', 'REJECTED')
        .order('created_at', { ascending: true }),
      sb
        .from('payments')
        .select('amount, method, status, confirmed_at, created_at')
        .gte('created_at', startIso)
        .lte('created_at', endIso),
    ]);
    if (ordErr) throw ordErr;
    if (payErr) throw payErr;

    const orders = ordersRaw || [];
    const payments = paymentsRaw || [];

    let collectedRevenue = 0;
    let refundedAmount = 0;
    let cashCollected = 0;
    let upiCollected = 0;

    for (const p of payments) {
      const amt = Number(p.amount || 0);
      if (p.status === 'Paid') {
        collectedRevenue = roundMoney(collectedRevenue + amt);
        if (p.method === 'Cash') cashCollected = roundMoney(cashCollected + amt);
        if (p.method === 'UPI') upiCollected = roundMoney(upiCollected + amt);
      } else if (p.status === 'Refunded') {
        refundedAmount = roundMoney(refundedAmount + amt);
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
        pendingAmount = roundMoney(pendingAmount + Number(o.grand_total || 0));
      }
    }

    const revenueByDayMap = new Map<string, { revenue: number; orders: number }>();
    for (const o of orders) {
      const day = String(o.created_at).slice(0, 10);
      const cur = revenueByDayMap.get(day) || { revenue: 0, orders: 0 };
      cur.orders += 1;
      revenueByDayMap.set(day, cur);
    }
    for (const p of payments) {
      if (p.status === 'Paid') {
        const day = String(p.confirmed_at || p.created_at).slice(0, 10);
        const cur = revenueByDayMap.get(day) || { revenue: 0, orders: 0 };
        cur.revenue = roundMoney(cur.revenue + Number(p.amount || 0));
        revenueByDayMap.set(day, cur);
      }
    }
    const timeSeries = Array.from(revenueByDayMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, vals]) => ({ date, ...vals }));

    const orderIds = orders.map((o) => Number(o.id));
    const orderPaymentMap = new Map<number, string>();
    for (const o of orders) {
      orderPaymentMap.set(Number(o.id), o.payment_status);
    }

    const dishSalesMap = new Map<string, { name: string; total_qty: number; paid_revenue: number }>();
    const categorySalesMap = new Map<string, { category: string; total_qty: number; paid_revenue: number }>();

    if (orderIds.length > 0) {
      const [{ data: orderItems }, { data: menuItems }, { data: categories }] = await Promise.all([
        sb
          .from('order_items')
          .select('order_id, menu_item_id, name_en_snapshot, unit_price_snapshot, quantity')
          .in('order_id', orderIds),
        sb.from('menu_items').select('id, category_id'),
        sb.from('categories').select('id, name_en'),
      ]);

      const catNameById = new Map<number, string>();
      for (const c of categories || []) catNameById.set(Number(c.id), c.name_en);

      const catByMenuId = new Map<number, string>();
      for (const m of menuItems || []) {
        catByMenuId.set(Number(m.id), catNameById.get(Number(m.category_id)) || 'Uncategorized');
      }

      for (const oi of orderItems || []) {
        const qty = Number(oi.quantity || 0);
        const isPaid = orderPaymentMap.get(Number(oi.order_id)) === 'Paid';
        const lineRev = isPaid ? roundMoney(Number(oi.unit_price_snapshot || 0) * qty) : 0;

        const dishKey = oi.name_en_snapshot;
        const curDish = dishSalesMap.get(dishKey) || { name: dishKey, total_qty: 0, paid_revenue: 0 };
        curDish.total_qty += qty;
        curDish.paid_revenue = roundMoney(curDish.paid_revenue + lineRev);
        dishSalesMap.set(dishKey, curDish);

        const catKey = (oi.menu_item_id && catByMenuId.get(Number(oi.menu_item_id))) || 'Uncategorized';
        const curCat = categorySalesMap.get(catKey) || {
          category: catKey,
          total_qty: 0,
          paid_revenue: 0,
        };
        curCat.total_qty += qty;
        curCat.paid_revenue = roundMoney(curCat.paid_revenue + lineRev);
        categorySalesMap.set(catKey, curCat);
      }
    }

    const dishSales = Array.from(dishSalesMap.values()).sort((a, b) => b.total_qty - a.total_qty);
    const categorySales = Array.from(categorySalesMap.values()).sort(
      (a, b) => b.paid_revenue - a.paid_revenue
    );

    const tableSalesMap = new Map<string, { table_name: string; order_count: number; paid_revenue: number }>();
    for (const o of orders) {
      const tName = o.table_name_snapshot;
      const cur = tableSalesMap.get(tName) || { table_name: tName, order_count: 0, paid_revenue: 0 };
      cur.order_count += 1;
      if (o.payment_status === 'Paid') {
        cur.paid_revenue = roundMoney(cur.paid_revenue + Number(o.grand_total || 0));
      }
      tableSalesMap.set(tName, cur);
    }
    const tableSales = Array.from(tableSalesMap.values()).sort(
      (a, b) => b.paid_revenue - a.paid_revenue
    );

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
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build reports.' });
  }
});

const aiInsightsSchema = z.object({
  range: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  from: z.string().max(40).optional().default(''),
  to: z.string().max(40).optional().default(''),
  restaurantName: z.string().trim().max(150).optional().default('Restaurant'),
  question: z.string().trim().max(400).optional().default(''),
  report: z.object({
    summary: z.object({
      totalOrders: z.number(),
      collectedRevenue: z.number(),
      refundedAmount: z.number(),
      pendingAmount: z.number(),
      paidOrdersCount: z.number(),
      unpaidOrdersCount: z.number(),
      cashCollected: z.number(),
      upiCollected: z.number(),
    }),
    timeSeries: z.array(z.object({ date: z.string(), revenue: z.number(), orders: z.number() })).max(400),
    bestDishes: z.array(z.object({ name: z.string(), total_qty: z.number(), paid_revenue: z.number() })).max(30),
    leastDishes: z.array(z.object({ name: z.string(), total_qty: z.number(), paid_revenue: z.number() })).max(30),
    categorySales: z.array(z.object({ category: z.string(), total_qty: z.number(), paid_revenue: z.number() })).max(50),
    tableSales: z.array(z.object({ table_name: z.string(), order_count: z.number(), paid_revenue: z.number() })).max(100),
  }),
});

router.post('/reports/ai-insights', async (req, res) => {
  const parsed = aiInsightsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid analytics data payload for AI review.' });
    return;
  }

  try {
    const insights = await generateSalesAiInsights(parsed.data);
    res.json({ insights });
  } catch (err) {
    const status = err instanceof GeminiServiceError ? err.status : 500;
    const message = err instanceof Error ? err.message : 'Failed to generate AI sales insights.';
    res.status(status).json({ error: message });
  }
});

/* ---------------- RESTAURANT SETTINGS ---------------- */
router.get('/settings', async (_req, res) => {
  try {
    const { data: settings, error } = await getSupabase()
      .from('restaurant_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    res.json({ settings });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load settings.' });
  }
});

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  tamil_name: z.string().trim().min(1).max(120),
  logo_url: z.string().max(2_000_000).nullish().transform((v) => v ?? ''),
  address: z.string().trim().min(2).max(240),
  phone: z.string().trim().min(4).max(40),
  email: z.string().trim().max(120).nullish().transform((v) => v ?? ''),
  tax_percent: z.number().min(0).max(50),
  service_charge_percent: z.number().min(0).max(30),
  upi_id: z.string().trim().max(120).nullish().transform((v) => v ?? ''),
  upi_qr_url: z.string().max(2_000_000).nullish().transform((v) => v ?? ''),
  invoice_footer: z.string().trim().max(300).nullish().transform((v) => v ?? ''),
  default_language: z.enum(['en', 'ta']),
  opening_hours: z.string().trim().max(120).nullish().transform((v) => v ?? ''),
});

router.patch('/settings', async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please check all restaurant settings fields.' });
    return;
  }

  try {
    const d = parsed.data;
    const sb = getSupabase();
    const { error } = await sb
      .from('restaurant_settings')
      .upsert(
        {
          id: 1,
          name: d.name,
          tamil_name: d.tamil_name,
          logo_url: d.logo_url,
          address: d.address,
          phone: d.phone,
          email: d.email,
          tax_percent: roundMoney(d.tax_percent),
          service_charge_percent: roundMoney(d.service_charge_percent),
          upi_id: d.upi_id,
          upi_qr_url: d.upi_qr_url,
          invoice_footer: d.invoice_footer,
          default_language: d.default_language,
          opening_hours: d.opening_hours,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    if (error) throw error;

    const { data: settings, error: getErr } = await sb
      .from('restaurant_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();
    if (getErr) throw getErr;

    if (settings) {
      getIO()?.to('admin').emit('settings:updated', settings);
    }

    res.json({ settings });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings.' });
  }
});

/* ---------------- TABLE SERVICE ALERTS (CALL WAITER / REQUEST BILL) ---------------- */
router.get('/table-alerts', (_req, res) => {
  res.json({ alerts: listOpenTableAlerts() });
});

router.patch('/table-alerts/:id/acknowledge', (req: AuthenticatedRequest, res) => {
  const alertId = req.params.id?.trim();
  if (!alertId) {
    res.status(400).json({ error: 'Alert ID is required.' });
    return;
  }
  const updated = acknowledgeTableAlert(alertId, req.admin?.name || 'Admin');
  if (!updated) {
    res.status(404).json({ error: 'Table request not found.' });
    return;
  }
  broadcastTableAlert(updated as unknown as Record<string, unknown>, 'table:alert-resolved');
  res.json({ alert: updated });
});

export default router;
