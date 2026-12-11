import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getSupabase } from '../config/supabase.ts';

const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_JWT_SECRET;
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
      return process.env.ADMIN_PASSCODE?.trim() || process.env.TEMP_SKIP_ADMIN_AUTH?.trim() === 'true'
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
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const admin = await verifyAdminToken(token);
  if (!admin) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  req.admin = admin;
  next();
}
