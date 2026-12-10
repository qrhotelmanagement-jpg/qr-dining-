import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';
import { initDatabase, UPLOADS_DIR } from './server/config/db.ts';
import adminRoutes from './server/routes/adminRoutes.ts';
import authRoutes from './server/routes/authRoutes.ts';
import publicRoutes from './server/routes/publicRoutes.ts';
import { initSockets } from './server/sockets/index.ts';

dotenv.config();
const localEnvPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(localEnvPath)) {
  const parsedLocalEnv = dotenv.parse(fs.readFileSync(localEnvPath));
  for (const [key, value] of Object.entries(parsedLocalEnv)) {
    if (!process.env[key] || key === 'TEMP_SKIP_ADMIN_AUTH') {
      process.env[key] = value;
    }
  }
}

async function startServer() {
  initDatabase();

  const app = express();
  app.set('trust proxy', 1);

  // Security headers tuned for Vite + embedded AI Studio preview iframe
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  app.use(express.json({ limit: '2mb' }));

  // Serve uploaded dish/logo/UPI images safely
  app.use('/uploads', express.static(UPLOADS_DIR));

  // API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/admin', adminRoutes);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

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
