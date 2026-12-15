import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { ensureSupabaseSeeded, getSupabase } from '../config/supabase.ts';
import {
  isTempAuthBypassEnabled,
  requireAdmin,
  signAdminToken,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again shortly.' },
});

router.get('/setup-status', async (_req, res) => {
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const tempAuthBypass = isTempAuthBypassEnabled();

  try {
    await ensureSupabaseSeeded();
    const { count, error } = await getSupabase()
      .from('admins')
      .select('id', { count: 'exact', head: true });
    if (error) throw error;

    res.json({
      needsSetup: !tempAuthBypass && (count ?? 0) === 0 && !hasEnvPasscode,
      hasEnvPasscode,
      tempAuthBypass,
      realtime: !process.env.VERCEL,
      dbSetupRequired: false,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message || '');
    const lowerMsg = msg.toLowerCase();
    if (lowerMsg.includes('permission denied')) {
      res.json({
        needsSetup: false,
        hasEnvPasscode,
        tempAuthBypass: false,
        realtime: !process.env.VERCEL,
        dbSetupRequired: true,
      });
      return;
    }
    if (tempAuthBypass) {
      res.json({
        needsSetup: false,
        hasEnvPasscode,
        tempAuthBypass: true,
        realtime: !process.env.VERCEL,
        dbSetupRequired: false,
      });
      return;
    }
    if (lowerMsg.includes('unregistered api key') || lowerMsg.includes('invalid api key')) {
      res.status(503).json({
        error:
          'Supabase Secret Key in this workspace is outdated. Paste your current SUPABASE_SECRET_KEY from Supabase → Settings → API Keys.',
      });
      return;
    }
    res.status(500).json({ error: msg || 'Failed to check setup status.' });
  }
});

router.post('/temp-session', authLimiter, async (_req, res) => {
  if (!isTempAuthBypassEnabled()) {
    res.status(403).json({ error: 'Temporary login bypass is disabled.' });
    return;
  }

  let payload = {
    adminId: 0,
    email: 'admin@kaveri.com',
    name: 'Restaurant Owner',
    role: 'owner',
  };

  try {
    const { data: adminRow } = await getSupabase()
      .from('admins')
      .select('id, email, name, role')
      .eq('is_active', 1)
      .order('id', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (adminRow) {
      payload = {
        adminId: Number(adminRow.id),
        email: adminRow.email,
        name: adminRow.name,
        role: adminRow.role,
      };
    }
  } catch {
    // fallback to temporary owner session if Supabase lookup fails
  }

  res.json({ token: signAdminToken(payload), admin: payload });
});

const claimSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
});

router.post('/claim-admin', authLimiter, async (req, res) => {
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE?.trim());
  if (hasEnvPasscode) {
    res.status(403).json({ error: 'Admin setup is managed via server environment configuration.' });
    return;
  }

  const parsed = claimSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid name, email, and password (8+ chars).' });
    return;
  }

  try {
    const sb = getSupabase();
    const { count, error: countErr } = await sb
      .from('admins')
      .select('id', { count: 'exact', head: true });
    if (countErr) throw countErr;

    if ((count ?? 0) > 0) {
      res.status(409).json({ error: 'An administrator account has already been claimed.' });
      return;
    }

    const passwordHash = bcrypt.hashSync(parsed.data.password, 10);
    const emailLower = parsed.data.email.toLowerCase();

    const { data: inserted, error: insertErr } = await sb
      .from('admins')
      .insert({
        email: emailLower,
        name: parsed.data.name,
        role: 'owner',
        password_hash: passwordHash,
        is_active: 1,
      })
      .select('id')
      .single();

    if (insertErr) throw insertErr;

    const payload = {
      adminId: Number(inserted.id),
      email: emailLower,
      name: parsed.data.name,
      role: 'owner',
    };
    const token = signAdminToken(payload);

    res.status(201).json({
      token,
      admin: payload,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to claim admin.' });
  }
});

const loginSchema = z.object({
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(1).max(128),
});

router.post('/login', authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid credentials are required.' });
    return;
  }

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && parsed.data.password === envPasscode) {
    const payload = {
      adminId: 0,
      email: parsed.data.email || 'admin@kaverikitchen.in',
      name: 'Restaurant Admin',
      role: 'owner',
    };
    res.json({ token: signAdminToken(payload), admin: payload });
    return;
  }

  if (!parsed.data.email) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  try {
    const { data: admin, error } = await getSupabase()
      .from('admins')
      .select('id, email, name, role, password_hash, is_active')
      .eq('email', parsed.data.email.toLowerCase())
      .maybeSingle();

    if (error) throw error;

    if (!admin || admin.is_active !== 1 || !bcrypt.compareSync(parsed.data.password, admin.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const payload = {
      adminId: Number(admin.id),
      email: admin.email,
      name: admin.name,
      role: admin.role,
    };
    res.json({ token: signAdminToken(payload), admin: payload });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Authentication failed.' });
  }
});

router.get('/me', requireAdmin, (req: AuthenticatedRequest, res) => {
  res.json({ admin: req.admin });
});

const updateCredentialsSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  email: z.string().trim().email().max(120).optional(),
  name: z.string().trim().min(2).max(80).optional(),
  newPassword: z.string().min(6).max(128).optional().or(z.literal('')),
});

router.patch('/credentials', requireAdmin, authLimiter, async (req: AuthenticatedRequest, res) => {
  if (!req.admin || req.admin.adminId <= 0) {
    res.status(400).json({ error: 'Credentials are managed via server environment passcode.' });
    return;
  }

  const parsed = updateCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email, name, and new password (6+ chars).' });
    return;
  }

  try {
    const sb = getSupabase();
    const { data: admin, error } = await sb
      .from('admins')
      .select('id, email, name, role, password_hash, is_active')
      .eq('id', req.admin.adminId)
      .maybeSingle();

    if (error) throw error;

    if (!admin || admin.is_active !== 1 || !bcrypt.compareSync(parsed.data.currentPassword, admin.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const nextEmail = (parsed.data.email || admin.email).toLowerCase();
    const nextName = parsed.data.name || admin.name;
    const nextPasswordHash = parsed.data.newPassword
      ? bcrypt.hashSync(parsed.data.newPassword, 10)
      : admin.password_hash;

    const { data: conflict } = await sb
      .from('admins')
      .select('id')
      .eq('email', nextEmail)
      .neq('id', admin.id)
      .maybeSingle();

    if (conflict) {
      res.status(409).json({ error: 'Another admin account already uses that email.' });
      return;
    }

    const { error: updateErr } = await sb
      .from('admins')
      .update({ email: nextEmail, name: nextName, password_hash: nextPasswordHash })
      .eq('id', admin.id);

    if (updateErr) throw updateErr;

    const payload = { adminId: Number(admin.id), email: nextEmail, name: nextName, role: admin.role };
    res.json({ token: signAdminToken(payload), admin: payload });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update credentials.' });
  }
});

export default router;
