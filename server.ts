import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app.ts';
import { ensureSupabaseSeeded } from './server/config/supabase.ts';
import { initSockets } from './server/sockets/index.ts';

dotenv.config();
const localEnvPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(localEnvPath)) {
  const parsedLocalEnv = dotenv.parse(fs.readFileSync(localEnvPath));
  for (const [key, value] of Object.entries(parsedLocalEnv)) {
    const current = process.env[key]?.trim();
    const isInvalidUrlOverride =
      (key === 'SUPABASE_URL' || key === 'VITE_SUPABASE_URL') &&
      current &&
      !/^https?:\/\//i.test(current) &&
      /^https?:\/\//i.test(value.trim());
    if (!current || key === 'TEMP_SKIP_ADMIN_AUTH' || isInvalidUrlOverride) {
      process.env[key] = value;
    }
  }
}

async function startServer() {
  try {
    await ensureSupabaseSeeded();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.toLowerCase().includes('permission denied')) {
      console.warn('Supabase startup seed deferred:', msg);
    }
  }

  const app = createApp();
  const httpServer = http.createServer(app);
  initSockets(httpServer);

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Kaveri Kitchen server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
