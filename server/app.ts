import fs from 'node:fs';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { ensureSupabaseSeeded, ensureUploadsDir, UPLOADS_DIR } from './config/supabase.ts';
import adminRoutes from './routes/adminRoutes.ts';
import authRoutes from './routes/authRoutes.ts';
import publicRoutes from './routes/publicRoutes.ts';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers tuned for Vite, Vercel, and embedded preview iframes
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  app.use(express.json({ limit: '2mb' }));

  // Serve uploaded dish/logo/UPI images safely in persistent Node environments
  if (!process.env.VERCEL) {
    ensureUploadsDir();
    if (fs.existsSync(UPLOADS_DIR)) {
      app.use('/uploads', express.static(UPLOADS_DIR));
    }
  }

  // Lazily ensure baseline Supabase seed rows once per cold start
  app.use('/api', async (req, res, next) => {
    if (
      req.path === '/health' ||
      req.path === '/auth/setup-status' ||
      req.path === '/auth/temp-session'
    ) {
      next();
      return;
    }
    try {
      await ensureSupabaseSeeded();
      next();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Database initialization failed.';
      const lowerMsg = msg.toLowerCase();
      const isPermDenied = lowerMsg.includes('permission denied');
      const isInvalidKey =
        lowerMsg.includes('unregistered api key') || lowerMsg.includes('invalid api key');
      if (!isPermDenied && !isInvalidKey) {
        console.error('Supabase initialization error:', err);
      } else if (isInvalidKey) {
        console.warn('Supabase API key rejected (likely rotated). Update SUPABASE_SECRET_KEY.');
      }
      res.status(isPermDenied || isInvalidKey ? 503 : 500).json({
        error: isPermDenied
          ? 'Supabase permissions required: run GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role in Supabase SQL Editor.'
          : isInvalidKey
            ? 'Supabase Secret Key is invalid or rotated. Update SUPABASE_SECRET_KEY with your current key from Supabase → Settings → API Keys.'
            : msg,
      });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      realtime: !process.env.VERCEL,
      timestamp: new Date().toISOString(),
    });
  });

  // API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/admin', adminRoutes);

  // Ensure API errors always return JSON
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled API error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error.';
    res.status(500).json({ error: message });
  });

  return app;
}
