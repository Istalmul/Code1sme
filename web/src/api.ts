export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly fields?: Record<string, string>) {
    super(message);
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body || init.form ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers: { 'X-Orderline': '1', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('orderline:signed-out'));
    throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.fields);
  }
  return data as T;
}

export interface Me {
  user: { id: string; email: string; name: string; role: string };
  workspace: { id: string; name: string; aiEnabled: boolean };
  escalated: number;
}

export interface Conversation {
  id: string; status: 'open' | 'escalated' | 'resolved'; aiPaused: boolean; unread: number; lastMessage: string;
  lastMessageAt: string; contactName?: string; contactWaId?: string; wasEscalated: boolean;
}
export interface Message {
  id: number; direction: 'in' | 'out'; sender: 'customer' | 'ai' | 'agent' | 'system'; body: string; status: string;
  responseMs: number | null; createdAt: string;
}
export interface Doc {
  id: string; kind: 'file' | 'url' | 'answer'; name: string; sourceUrl: string | null; mimeType: string | null; sizeBytes: number;
  status: 'processing' | 'indexed' | 'failed'; progress: number; error: string | null; chunkCount: number; createdAt: string;
}
export interface Gap { id: string; conversationId: string | null; question: string; createdAt: string }
