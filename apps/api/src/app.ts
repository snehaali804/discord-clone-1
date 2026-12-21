import express from 'express';
import fs from 'fs';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { prisma } from './database/prisma';
import { errorHandler } from './middleware/error';

import { authRouter } from './modules/auth/auth.routes';
import { serverRouter } from './modules/servers/server.routes';
import { channelRouter } from './modules/channels/channel.routes';
import { messageRouter } from './modules/messages/message.routes';
import { friendRouter } from './modules/friends/friend.routes';
import { dmRouter } from './modules/dms/dm.routes';
import { focusRouter } from './modules/focus/focus.routes';
import { pollRouter } from './modules/polls/poll.routes';
import { suggestionRouter } from './modules/suggestions/suggestion.routes';
import { aiRouter } from './modules/ai/ai.routes';
import { translationRouter } from './modules/translation/translation.routes';
import { attachmentRouter } from './modules/attachments/attachment.routes';
import { notificationRouter } from './modules/notifications/notification.routes';
import { searchRouter } from './modules/search/search.routes';

export function createApp(): express.Application {
  const app = express();

  // Security Middleware
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const allowedOrigins = config.portableMode
    ? [
        config.frontendUrl,
        `http://127.0.0.1:${config.port}`,
        `http://localhost:${config.port}`,
      ]
    : config.frontendUrl;

  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Rate Limiting
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later.' },
  });
  app.use('/api', apiLimiter);

  // Health and Readiness Check
  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: '1.0.0',
    });
  });

  app.get('/api/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({
        status: 'ready',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      res.status(503).json({
        status: 'not_ready',
        database: 'disconnected',
        error: err.message,
      });
    }
  });

  // API Routes
  app.use('/api/auth', authRouter);
  app.use('/api/servers', serverRouter);
  app.use('/api/channels', channelRouter);
  app.use('/api/messages', messageRouter);
  app.use('/api/friends', friendRouter);
  app.use('/api/dms', dmRouter);
  app.use('/api/focus-rooms', focusRouter);
  app.use('/api/polls', pollRouter);
  app.use('/api/suggestions', suggestionRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/translations', translationRouter);
  app.use('/api/attachments', attachmentRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/search', searchRouter);

  if (config.portableMode && config.portableWebDist) {
    const webDist = path.resolve(config.portableWebDist);
    const indexHtml = path.join(webDist, 'index.html');
    if (fs.existsSync(indexHtml)) {
      // Preserve API 404 JSON responses instead of falling back to index.html
      app.use('/api', (_req, res) => {
        res.status(404).json({ error: 'API endpoint not found' });
      });

      app.use(express.static(webDist, { index: false }));

      // React Router SPA fallback for browser navigation (excluding API, Socket.IO, and static /assets)
      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          next();
          return;
        }
        if (req.path.startsWith('/api') || req.path.startsWith('/socket.io') || req.path.startsWith('/assets/')) {
          next();
          return;
        }
        res.sendFile(indexHtml);
      });
    }
  }

  // Global Error Handler
  app.use(errorHandler);

  return app;
}
