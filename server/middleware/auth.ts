import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getSupabase } from '../config/supabase.ts';

const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');

export function isTempAuthBypassEnabled(): boolean {
  // Temporarily bypass admin email/password login per user request until re-enabled
  return true;
}

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  const sbSecret =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (sbSecret) {
    return crypto.createHmac('sha256', sbSecret).update('kaveri-admin-jwt').digest('hex');
  }
  return EPHEMERAL_JWT_SECRET;
}

export interface AdminJwtPayload {
  adminId: number;
  email: string;
  name: string;
  role: string;
}

export interface AuthenticatedRequest extends Request {
  admin?: AdminJwtPayload;
}

export function signAdminToken(payload: AdminJwtPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '12h' });
}

export async function verifyAdminToken(token: string): Promise<AdminJwtPayload | null> {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AdminJwtPayload;
    if (!decoded || typeof decoded.adminId !== 'number') {
      return null;
    }
    if (decoded.adminId === 0) {
      return process.env.ADMIN_PASSCODE?.trim() || isTempAuthBypassEnabled()
        ? decoded
        : null;
    }

    const sb = getSupabase();
    const { data: adminRow, error } = await sb
      .from('admins')
      .select('id, email, name, role, is_active')
      .eq('id', decoded.adminId)
      .maybeSingle();

    if (error || !adminRow || adminRow.is_active !== 1) {
      return null;
    }

    return {
      adminId: Number(adminRow.id),
      email: adminRow.email,
      name: adminRow.name,
      role: adminRow.role,
    };
  } catch {
    return null;
  }
}

export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const admin = await verifyAdminToken(token);
    if (admin) {
      req.admin = admin;
      next();
      return;
    }
  }

  if (isTempAuthBypassEnabled()) {
    req.admin = {
      adminId: 0,
      email: 'admin@kaveri.com',
      name: 'Restaurant Owner',
      role: 'owner',
    };
    next();
    return;
  }

  res.status(401).json({ error: authHeader ? 'Invalid or expired session token' : 'Authentication required' });
}
