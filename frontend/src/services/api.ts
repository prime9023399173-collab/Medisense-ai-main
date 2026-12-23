const TOKEN_KEY = 'medisense_session_token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Graceful degradation when browser storage is restricted
  }
}

const MUTATION_QUEUE_KEY = 'medisense_pending_mutations';

type PendingMutation = {
  id: string;
  path: string;
  method: string;
  body?: any;
  createdAt: string;
};

function readMutationQueue(): PendingMutation[] {
  try {
    return JSON.parse(localStorage.getItem(MUTATION_QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

function writeMutationQueue(queue: PendingMutation[]) {
  try {
    localStorage.setItem(MUTATION_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Browser storage is unavailable; server persistence remains authoritative.
  }
}

export function getPendingMutationCount(): number {
  return readMutationQueue().length;
}

export async function flushPendingMutations(): Promise<number> {
  const queue = readMutationQueue();
  let remaining = queue.slice();
  let flushed = 0;
  for (const item of queue) {
    try {
      await apiRequest(item.path, { method: item.method, body: item.body });
      remaining = remaining.filter((pending) => pending.id !== item.id);
      flushed += 1;
      writeMutationQueue(remaining);
    } catch {
      break;
    }
  }
  return flushed;
}

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(message: string, status: number, data: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: { method?: string; body?: any; auth?: boolean } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth !== false) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    const method = (options.method || 'GET').toUpperCase();
    if (method !== 'GET' && options.auth !== false) {
      const queue = readMutationQueue();
      const item: PendingMutation = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2)}`,
        path,
        method,
        body: options.body,
        createdAt: new Date().toISOString(),
      };
      queue.push(item);
      writeMutationQueue(queue);
      throw new ApiError('Pending synchronisation: update queued for automatic retry.', 0, { pending: true, pendingMutation: item });
    }
    throw err instanceof Error ? err : new Error('Network request failed');
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }

  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

export async function downloadAuthorizedFile(documentId: string, fallbackName: string) {
  const token = getToken();
  const res = await fetch(`/api/documents/${documentId}/download`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    throw new Error('Unable to download document (unauthorized or missing)');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
