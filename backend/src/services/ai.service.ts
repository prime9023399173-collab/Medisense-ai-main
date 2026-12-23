import { env } from '../config/env.js';
import type { DbClient, HospitalRecord } from '../db/tenant-manager.js';
import { generateId } from '../security/crypto.js';

export interface AiRunOptions {
  db: DbClient;
  hospital: HospitalRecord;
  actorUserId: string;
  actorRole: string;
  taskType:
    | 'discharge_draft'
    | 'insurance_verify'
    | 'document_classify'
    | 'document_summarize'
    | 'intelligent_search'
    | 'admin_summary'
    | 'workflow_assist';
  patientId?: string | null;
  systemPrompt: string;
  userPrompt: string;
  syntheticFallback: () => Record<string, unknown>;
}

/**
 * Backend-Only Central AI Engine (OpenRouter compatible).
 * SAFETY GUARDRAILS:
 *  - Never exposes API keys to the frontend.
 *  - Strictly respects hospital isolation (every request logs inside that hospital's DB).
 *  - Blocks sending real PHI to external AI providers unless explicitly approved by both env & hospital settings.
 *  - Never autonomously diagnoses, prescribes, approves discharge, signs documents, or approves claims.
 *  - Runs deterministic synthetic-data demo mode whenever OPENROUTER_API_KEY is absent.
 */
export async function runHospitalAi(opts: AiRunOptions): Promise<{
  mode: 'live_openrouter' | 'synthetic_demo';
  model: string;
  disclaimer: string;
  result: Record<string, unknown>;
}> {
  const model = opts.hospital.ai_model_override || env.openRouterModel;
  const canCallExternal =
    Boolean(env.openRouterApiKey) &&
    (opts.hospital.is_demo || (env.aiAllowExternalPhi && opts.hospital.ai_external_approved));

  const disclaimer =
    'AI-assisted output ONLY. All clinical, discharge, signature, and insurance decisions require authorized human review and approval.';

  let mode: 'live_openrouter' | 'synthetic_demo' = 'synthetic_demo';
  let result: Record<string, unknown>;
  let tokensEstimate = Math.ceil((opts.systemPrompt.length + opts.userPrompt.length) / 4);

  if (canCallExternal) {
    try {
      const resp = await fetch(`${env.openRouterBaseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openRouterApiKey}`,
          'HTTP-Referer': 'https://medisense.local',
          'X-Title': 'MediSense AI Multi-Hospital Platform',
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content:
                opts.systemPrompt +
                ' SAFETY RULE: Never diagnose independently, never prescribe drugs, never approve discharge, never generate signatures, never approve insurance claims. Return concise valid JSON when requested.',
            },
            { role: 'user', content: opts.userPrompt },
          ],
          temperature: 0.2,
          max_tokens: 900,
        }),
        signal: AbortSignal.timeout(20_000),
      });

      if (resp.ok) {
        const data = (await resp.json()) as any;
        const text = data?.choices?.[0]?.message?.content || '';
        tokensEstimate = Number(data?.usage?.total_tokens || tokensEstimate + Math.ceil(text.length / 4));
        mode = 'live_openrouter';
        try {
          const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
          result = JSON.parse(cleaned);
        } catch {
          result = { rawText: text };
        }
      } else {
        result = { ...opts.syntheticFallback(), fallbackReason: `OpenRouter returned HTTP ${resp.status}` };
      }
    } catch (err) {
      result = {
        ...opts.syntheticFallback(),
        fallbackReason: err instanceof Error ? err.message : 'OpenRouter unreachable',
      };
    }
  } else {
    result = opts.syntheticFallback();
  }

  await opts.db.query(
    `INSERT INTO ai_request_logs
     (id, hospital_id, actor_user_id, actor_role, task_type, model, mode, patient_id, tokens_estimate, status, safety_flagged, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'completed',FALSE,NOW())`,
    [
      generateId('air'),
      opts.hospital.id,
      opts.actorUserId,
      opts.actorRole,
      opts.taskType,
      mode === 'live_openrouter' ? model : 'synthetic-demo-engine',
      mode,
      opts.patientId || null,
      tokensEstimate,
    ]
  );

  return {
    mode,
    model: mode === 'live_openrouter' ? model : 'synthetic-demo-engine',
    disclaimer,
    result,
  };
}

export function classifyDocumentHeuristic(filename: string, title: string, category?: string) {
  const haystack = `${filename} ${title} ${category || ''}`.toLowerCase();
  if (/discharge|summary/.test(haystack)) {
    return { classification: 'discharge_summary', confidence: 0.94, requiredForClaim: true };
  }
  if (/bill|invoice|receipt/.test(haystack)) {
    return { classification: 'final_bill', confidence: 0.95, requiredForClaim: true };
  }
  if (/lab|cbc|blood|pathology|report|xray|mri|ct/.test(haystack)) {
    return { classification: 'investigation_report', confidence: 0.91, requiredForClaim: true };
  }
  if (/policy|insurance|tpa|id_card/.test(haystack)) {
    return { classification: 'insurance_policy', confidence: 0.96, requiredForClaim: true };
  }
  if (/rx|prescription|medication/.test(haystack)) {
    return { classification: 'prescription', confidence: 0.9, requiredForClaim: false };
  }
  if (/admission|consent/.test(haystack)) {
    return { classification: 'admission_record', confidence: 0.88, requiredForClaim: true };
  }
  return { classification: category || 'general_medical_record', confidence: 0.72, requiredForClaim: false };
}
