import type { DbClient } from '../db/tenant-manager.js';
import { generateId } from '../security/crypto.js';
import { broadcastToHospital, subscribeLiveChannel } from './sync-bus.service.js';

export interface NotificationInput {
  hospitalId: string;
  recipientUserId?: string | null;
  recipientRole?: string | null;
  patientId?: string | null;
  title: string;
  message: string;
  category?: string;
  severity?: 'info' | 'success' | 'warning' | 'critical';
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
}

export function subscribeNotifications(sub: {
  hospitalId: string;
  userId: string;
  role: string;
  send: (event: string, data: unknown) => void;
}): () => void {
  return subscribeLiveChannel(sub);
}

export async function createNotification(db: DbClient, input: NotificationInput) {
  const id = generateId('ntf');
  const createdAt = new Date().toISOString();
  await db.query(
    `INSERT INTO notifications
     (id, hospital_id, recipient_user_id, recipient_role, patient_id, title, message, category, severity, related_entity_type, related_entity_id, is_read, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,FALSE,$12)`,
    [
      id,
      input.hospitalId,
      input.recipientUserId || null,
      input.recipientRole || null,
      input.patientId || null,
      input.title,
      input.message,
      input.category || 'workflow',
      input.severity || 'info',
      input.relatedEntityType || null,
      input.relatedEntityId || null,
      createdAt,
    ]
  );

  const payload = {
    id,
    hospital_id: input.hospitalId,
    recipient_user_id: input.recipientUserId || null,
    recipient_role: input.recipientRole || null,
    patient_id: input.patientId || null,
    title: input.title,
    message: input.message,
    category: input.category || 'workflow',
    severity: input.severity || 'info',
    related_entity_type: input.relatedEntityType || null,
    related_entity_id: input.relatedEntityId || null,
    is_read: false,
    created_at: createdAt,
  };

  broadcastToHospital(input.hospitalId, 'notification', payload, {
    targetRoles: input.recipientRole ? [input.recipientRole] : undefined,
    targetUserId: input.recipientUserId || null,
  });

  return payload;
}

export async function listNotificationsForUser(db: DbClient, userId: string, role: string, limit = 40) {
  const res = await db.query(
    `SELECT * FROM notifications
     WHERE recipient_user_id = $1 OR (recipient_user_id IS NULL AND recipient_role = $2)
     ORDER BY created_at DESC
     LIMIT $3`,
    [userId, role, limit]
  );
  return res.rows;
}

export async function markNotificationRead(db: DbClient, notificationId: string, userId: string, role: string) {
  await db.query(
    `UPDATE notifications SET is_read = TRUE
     WHERE id = $1 AND (recipient_user_id = $2 OR (recipient_user_id IS NULL AND recipient_role = $3))`,
    [notificationId, userId, role]
  );
}
