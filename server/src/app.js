import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import googleAuthRoutes from './routes/googleAuth.js';
import healthRoutes from './routes/health.js';
import notificationsRoutes from './routes/notifications.js';
import profileRoutes from './routes/profile.js';
import tasksRoutes from './routes/tasks.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  app.use(
    cors({
      origin(origin, callback) {
        // Cho phép request không có Origin (curl, mobile app, service worker cùng host)
        if (!origin) return callback(null, true);

        const normalized = origin.replace(/\/$/, '');
        // Cho phép Chrome Extension popup / service worker
        if (normalized.startsWith('chrome-extension://')) {
          return callback(null, true);
        }
        if (env.corsOrigins.includes(normalized)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin không được phép bởi CORS: ${origin}`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      exposedHeaders: ['Content-Disposition'],
    })
  );

  app.use(express.json({ limit: '512kb' }));

  app.use('/api/health', healthRoutes);
  app.use('/api/tasks', tasksRoutes);
  app.use('/api/profile', profileRoutes);
  app.use('/api/integrations/google', googleAuthRoutes);
  app.use('/api/notifications', notificationsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
