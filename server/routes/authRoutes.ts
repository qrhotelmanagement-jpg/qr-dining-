import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../config/db.ts';
import { requireAdmin, signAdminToken, type AuthenticatedRequest } from '../middleware/auth.ts';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again shortly.' },
});

function isTempAuthBypassEnabled(): boolean {
  return process.env.TEMP_SKIP_ADMIN_AUTH?.trim() === 'true';
}

router.get('/setup-status', (_req, res) => {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM admins').get() as { count: number };
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const tempAuthBypass = isTempAuthBypassEnabled();
  res.json({
    needsSetup: !tempAuthBypass && countRow.count === 0 && !hasEnvPasscode,
    hasEnvPasscode,
    tempAuthBypass,
  });
});

router.post('/temp-session', authLimiter, (_req, res) => {
  if (!isTempAuthBypassEnabled()) {
    res.status(403).json({ error: 'Temporary login bypass is disabled.' });
    return;
  }

  const adminRow = db
    .prepare('SELECT id, email, name, role FROM admins WHERE is_active = 1 ORDER BY id ASC LIMIT 1')
    .get() as { id: number; email: string; name: string; role: string } | undefined;

  const payload = adminRow
    ? { adminId: adminRow.id, email: adminRow.email, name: adminRow.name, role: adminRow.role }
    : { adminId: 0, email: 'temp-admin@local', name: 'Temporary Admin', role: 'owner' };

  res.json({ token: signAdminToken(payload), admin: payload });
});

const claimSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
});

router.post('/claim-admin', authLimiter, (req, res) => {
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

  const countRow = db.prepare('SELECT COUNT(*) as count FROM admins').get() as { count: number };
  if (countRow.count > 0) {
    res.status(409).json({ error: 'An administrator account has already been claimed.' });
    return;
  }

  const passwordHash = bcrypt.hashSync(parsed.data.password, 10);
  const emailLower = parsed.data.email.toLowerCase();

  const result = db
    .prepare('INSERT INTO admins (email, name, role, password_hash, is_active) VALUES (?, ?, ?, ?, 1)')
    .run(emailLower, parsed.data.name, 'owner', passwordHash);

  const adminId = Number(result.lastInsertRowid);
  const payload = { adminId, email: emailLower, name: parsed.data.name, role: 'owner' };
  const token = signAdminToken(payload);

  res.status(201).json({
    token,
    admin: payload,
  });
});

const loginSchema = z.object({
  email: z.string().trim().email().optional().or(z.literal('')),
  password: z.string().min(1).max(128),
});

router.post('/login', authLimiter, (req, res) => {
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

  const admin = db
    .prepare('SELECT id, email, name, role, password_hash, is_active FROM admins WHERE email = ?')
    .get(parsed.data.email.toLowerCase()) as
    | { id: number; email: string; name: string; role: string; password_hash: string; is_active: number }
    | undefined;

  if (!admin || admin.is_active !== 1 || !bcrypt.compareSync(parsed.data.password, admin.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const payload = { adminId: admin.id, email: admin.email, name: admin.name, role: admin.role };
  res.json({ token: signAdminToken(payload), admin: payload });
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

router.patch('/credentials', requireAdmin, authLimiter, (req: AuthenticatedRequest, res) => {
  if (!req.admin || req.admin.adminId <= 0) {
    res.status(400).json({ error: 'Credentials are managed via server environment passcode.' });
    return;
  }

  const parsed = updateCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email, name, and new password (6+ chars).' });
    return;
  }

  const admin = db
    .prepare('SELECT id, email, name, role, password_hash, is_active FROM admins WHERE id = ?')
    .get(req.admin.adminId) as
    | { id: number; email: string; name: string; role: string; password_hash: string; is_active: number }
    | undefined;

  if (!admin || admin.is_active !== 1 || !bcrypt.compareSync(parsed.data.currentPassword, admin.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const nextEmail = (parsed.data.email || admin.email).toLowerCase();
  const nextName = parsed.data.name || admin.name;
  const nextPasswordHash = parsed.data.newPassword
    ? bcrypt.hashSync(parsed.data.newPassword, 10)
    : admin.password_hash;

  const conflict = db
    .prepare('SELECT id FROM admins WHERE email = ? AND id != ?')
    .get(nextEmail, admin.id);
  if (conflict) {
    res.status(409).json({ error: 'Another admin account already uses that email.' });
    return;
  }

  db.prepare('UPDATE admins SET email = ?, name = ?, password_hash = ? WHERE id = ?').run(
    nextEmail,
    nextName,
    nextPasswordHash,
    admin.id
  );

  const payload = { adminId: admin.id, email: nextEmail, name: nextName, role: admin.role };
  res.json({ token: signAdminToken(payload), admin: payload });
});

export default router;
