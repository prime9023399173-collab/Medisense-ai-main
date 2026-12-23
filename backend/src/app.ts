import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { env } from './config/env.js';
import { rateLimiter } from './security/middleware.js';
import { authRoutes } from './routes/auth.routes.js';
import { patientRoutes } from './routes/patient.routes.js';
import { receptionRoutes } from './routes/reception.routes.js';
import { doctorRoutes } from './routes/doctor.routes.js';
import { labRoutes } from './routes/lab.routes.js';
import { nursingRoutes } from './routes/nursing.routes.js';
import { billingRoutes } from './routes/billing.routes.js';
import { insuranceRoutes } from './routes/insurance.routes.js';
import { adminRoutes } from './routes/admin.routes.js';
import { workflowRoutes } from './routes/workflow.routes.js';
import { documentRoutes } from './routes/document.routes.js';
import { aiRoutes } from './routes/ai.routes.js';
import { integrationRoutes } from './routes/integration.routes.js';

export function createApp() {
  const app = new Hono();

  // Security headers
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Powered-By', 'MediSense-AI');
  });

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return '*';
        if (env.corsOrigins.includes(origin)) return origin;
        return env.nodeEnv === 'development' ? origin : env.corsOrigins[0];
      },
      allowHeaders: ['Content-Type', 'Authorization', 'X-Hospital-Id'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      credentials: true,
    })
  );

  app.use('/api/*', rateLimiter());

  // Health endpoint (non-sensitive)
  app.get('/api/health', (c) =>
    c.json({
      service: 'MediSense AI Multi-Hospital Platform API',
      status: 'ok',
      dbMode: env.dbMode,
      aiMode: env.openRouterApiKey ? 'configured' : 'synthetic_demo',
      demoMode: env.demoMode,
      timestamp: new Date().toISOString(),
    })
  );

  app.route('/api/auth', authRoutes);
  app.route('/api/patient', patientRoutes);
  app.route('/api/reception', receptionRoutes);
  app.route('/api/doctor', doctorRoutes);
  app.route('/api/lab', labRoutes);
  app.route('/api/nursing', nursingRoutes);
  app.route('/api/billing', billingRoutes);
  app.route('/api/insurance', insuranceRoutes);
  app.route('/api/admin', adminRoutes);
  app.route('/api', workflowRoutes);
  app.route('/api/documents', documentRoutes);
  app.route('/api/ai', aiRoutes);
  app.route('/api/integrations', integrationRoutes);

  // Secure error handler (never leaks stack traces or DB credentials to browser)
  app.onError((err, c) => {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    if (env.nodeEnv !== 'test') {
      console.error('[API_ERROR]', c.req.method, c.req.path, msg);
    }
    const status = /not found/i.test(msg) ? 404 : /forbidden|denied|cross-hospital/i.test(msg) ? 403 : /concurrency conflict/i.test(msg) ? 409 : /invalid|required|duplicate/i.test(msg) ? 400 : 500;
    return c.json({ error: status === 500 ? 'Internal server error' : msg }, status);
  });

  app.notFound((c) => c.json({ error: 'Endpoint not found' }, 404));

  return app;
}
