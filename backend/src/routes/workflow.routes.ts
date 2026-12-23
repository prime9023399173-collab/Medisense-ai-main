import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { requireAuth, requireRoles, resolvePatientIdForUser, type AppVariables } from '../security/middleware.js';
import { getWorkflowWithEvents, transitionWorkflow, WORKFLOW_STATUSES } from '../services/workflow.service.js';
import { listNotificationsForUser, markNotificationRead, subscribeNotifications } from '../services/notification.service.js';
import { getOutboxHealth, getSyncEventsSince, processPendingOutbox } from '../services/sync-bus.service.js';

export const workflowRoutes = new Hono<{ Variables: AppVariables }>();
workflowRoutes.use('*', requireAuth);

// Central Live Data Synchronisation catch-up endpoint (authorized per role + hospital DB)
workflowRoutes.get('/sync/events', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const afterSeq = Math.max(0, Number(c.req.query('afterSeq') || 0));
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') || 50)));
  const patientId = auth.role === 'patient' ? await resolvePatientIdForUser(db, auth.userId) : null;
  const result = await getSyncEventsSince(db, {
    role: auth.role,
    userId: auth.userId,
    patientId,
    afterSeq,
    limit,
  });
  return c.json({
    hospitalId: auth.hospitalId,
    afterSeq,
    latestSeq: result.latestSeq,
    events: result.events,
    syncedAt: new Date().toISOString(),
  });
});

workflowRoutes.get('/sync/status', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const health = await getOutboxHealth(db);
  return c.json({ hospitalId: auth.hospitalId, ...health, checkedAt: new Date().toISOString() });
});

workflowRoutes.post('/sync/retry-outbox', requireRoles('admin', 'nursing', 'doctor'), async (c) => {
  const db = c.get('db');
  const res = await processPendingOutbox(db);
  return c.json({ ...res });
});

workflowRoutes.get('/workflows', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const scope = c.req.query('scope');

  const res =
    auth.role === 'admin' || scope === 'all'
      ? await db.query('SELECT * FROM workflows ORDER BY updated_at DESC LIMIT 60')
      : await db.query(
          `SELECT * FROM workflows
           WHERE assigned_role = $1 OR requested_by = $2 OR assigned_user_id = $2
           ORDER BY updated_at DESC LIMIT 60`,
          [auth.role, auth.userId]
        );
  return c.json({ workflows: res.rows });
});

workflowRoutes.get('/workflows/:id', async (c) => {
  const db = c.get('db');
  const wf = await getWorkflowWithEvents(db, c.req.param('id'));
  if (!wf) return c.json({ error: 'Workflow not found' }, 404);
  return c.json({ workflow: wf });
});

workflowRoutes.post('/workflows/:id/transition', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!WORKFLOW_STATUSES.includes(body.toStatus)) {
    return c.json({ error: 'Invalid workflow status' }, 400);
  }
  const updated = await transitionWorkflow(db, {
    workflowId: c.req.param('id'),
    hospitalId: auth.hospitalId,
    toStatus: body.toStatus,
    actorUserId: auth.userId,
    actorRole: auth.role,
    note: body.note,
    assignToRole: body.assignToRole,
  });
  return c.json({ workflow: updated });
});

// Persistent notifications
workflowRoutes.get('/notifications', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const list = await listNotificationsForUser(db, auth.userId, auth.role);
  return c.json({ notifications: list });
});

workflowRoutes.post('/notifications/:id/read', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  await markNotificationRead(db, c.req.param('id'), auth.userId, auth.role);
  return c.json({ success: true });
});

// Real-time Server-Sent Events stream (strictly tenant-isolated!)
workflowRoutes.get('/notifications/stream', async (c) => {
  const auth = c.get('auth');
  return streamSSE(c, async (stream) => {
    await stream.writeSSE({ event: 'connected', data: JSON.stringify({ hospitalId: auth.hospitalId, role: auth.role }) });
    const unsub = subscribeNotifications({
      hospitalId: auth.hospitalId,
      userId: auth.userId,
      role: auth.role,
      send: (event, data) => {
        stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {});
      },
    });
    const ping = setInterval(() => {
      stream.writeSSE({ event: 'ping', data: '{}' }).catch(() => {});
    }, 25_000);

    stream.onAbort(() => {
      clearInterval(ping);
      unsub();
    });

    // Keep stream open until client disconnects
    await new Promise(() => {});
  });
});
