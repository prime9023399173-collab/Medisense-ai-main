import { Hono } from 'hono';
import { requireAuth, resolvePatientIdForUser, type AppVariables } from '../security/middleware.js';
import { generateId } from '../security/crypto.js';
import { storageService } from '../security/storage.js';
import { classifyDocumentHeuristic } from '../services/ai.service.js';
import { recordAudit } from '../services/audit.service.js';

export const documentRoutes = new Hono<{ Variables: AppVariables }>();
documentRoutes.use('*', requireAuth);

// Upload private encrypted document into authenticated hospital namespace ONLY
documentRoutes.post('/upload', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));

  const originalFilename = String(body.filename || 'document.txt').slice(0, 140);
  const title = String(body.title || originalFilename).slice(0, 200);
  const mimeType = String(body.mimeType || 'text/plain').slice(0, 100);
  const contentBase64 = body.contentBase64 ? String(body.contentBase64) : '';
  const contentText = body.contentText ? String(body.contentText) : '';

  const buffer = contentBase64
    ? Buffer.from(contentBase64, 'base64')
    : Buffer.from(contentText || `Document uploaded: ${title}`, 'utf8');

  if (buffer.length > 5 * 1024 * 1024) {
    return c.json({ error: 'File exceeds 5MB limit' }, 413);
  }

  let patientId: string | null = body.patientId || null;
  if (auth.role === 'patient') {
    patientId = await resolvePatientIdForUser(db, auth.userId);
    if (!patientId) return c.json({ error: 'Patient profile not found' }, 404);
  }

  const stored = storageService.saveEncrypted(hospital.storage_namespace, originalFilename, buffer);
  const cls = classifyDocumentHeuristic(originalFilename, title, body.category);
  const id = generateId('doc');

  await db.query(
    `INSERT INTO documents
     (id, hospital_id, patient_id, admission_id, category, title, original_filename, mime_type, size_bytes, storage_key, sha256_hash, source, uploaded_by, visibility, ai_classification, ai_summary)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      id,
      auth.hospitalId,
      patientId,
      body.admissionId || null,
      body.category || cls.classification,
      title,
      originalFilename,
      mimeType,
      stored.sizeBytes,
      stored.storageKey,
      stored.sha256Hash,
      body.source || (auth.role === 'patient' ? 'Patient Upload' : `${hospital.name}`),
      auth.userId,
      body.visibility || 'patient_visible',
      cls.classification,
      `Classified as ${cls.classification.replace(/_/g, ' ')} (confidence ${Math.round(cls.confidence * 100)}%).`,
    ]
  );

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'document.uploaded_encrypted',
    resourceType: 'document',
    resourceId: id,
    metadata: { category: cls.classification, sizeBytes: stored.sizeBytes },
  });

  const created = await db.query(
    'SELECT id, category, title, original_filename, mime_type, size_bytes, source, ai_classification, ai_summary, created_at FROM documents WHERE id = $1',
    [id]
  );
  return c.json({ document: created.rows[0] }, 201);
});

// Download decrypted document — strictly verified against own hospital DB & namespace + RBAC!
documentRoutes.get('/:id/download', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const docId = c.req.param('id');

  // Reception cannot download confidential clinical documents
  if (auth.role === 'reception') {
    return c.json({ error: 'Forbidden: reception cannot access private clinical documents' }, 403);
  }

  const res = await db.query('SELECT * FROM documents WHERE id = $1 AND deleted_at IS NULL', [docId]);
  const doc = res.rows[0];
  if (!doc) {
    // Returns 404 even if ID belongs to another hospital — zero leakage!
    return c.json({ error: 'Document not found' }, 404);
  }

  if (auth.role === 'patient') {
    const myPatientId = await resolvePatientIdForUser(db, auth.userId);
    if (!myPatientId || doc.patient_id !== myPatientId || doc.visibility === 'clinical_only') {
      return c.json({ error: 'Forbidden' }, 403);
    }
  }

  let data: Buffer;
  try {
    data = storageService.readDecrypted(hospital.storage_namespace, doc.storage_key);
  } catch {
    return c.json({ error: 'Document content unavailable' }, 404);
  }

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'document.downloaded',
    resourceType: 'document',
    resourceId: docId,
  });

  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      'Content-Type': doc.mime_type || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${doc.original_filename.replace(/"/g, '')}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
});
