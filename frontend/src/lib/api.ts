import type {
  AppConfig,
  CredentialStatusMap,
  CreditStatus,
  DeploymentMode,
  DocumentAttachment,
  DocumentRecord,
  IssueTrackerId,
  JiraIssuesFetchResult,
  SessionInfo,
  SyncLogEntry,
  UserCredentialKey,
  UserRole,
} from '../../../shared/types';

// Optional external API base URL (set VITE_API_BASE_URL when frontend is hosted separately on Amplify).
const API_BASE_URL = (() => {
  const raw = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return raw;
    }
  } catch {
    // Ignore malformed base URL and fall back to same-origin relative requests.
  }
  return '';
})();

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

// Keep opaque session token in JS memory only (never localStorage/sessionStorage).
let memorySessionToken: string | null = null;
let creditsExhaustedFlag = false;

export function setSessionToken(token: string | null): void {
  memorySessionToken = token;
}

export function setCreditsExhaustedHeader(exhausted: boolean): void {
  creditsExhaustedFlag = exhausted;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    ...(extra ?? {}),
  };
  if (memorySessionToken) {
    headers.Authorization = `Bearer ${memorySessionToken}`;
  }
  if (creditsExhaustedFlag) {
    headers['X-AI-Credits-Exhausted'] = 'true';
  }
  return headers;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) throw new Error(text);
      throw new Error('Unexpected non-JSON response from server.');
    }
  }
  if (!res.ok) {
    const errMsg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function createSession(
  email: string,
  deploymentMode: DeploymentMode,
): Promise<SessionInfo> {
  const res = await fetch(apiUrl('/api/session'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, deploymentMode }),
  });
  const session = await parseJsonOrThrow<SessionInfo>(res);
  setSessionToken(session.token);
  return session;
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch(apiUrl('/api/session'), {
      method: 'DELETE',
      headers: authHeaders(),
    });
  } catch {
    // Always clear local session state even if network request fails
  } finally {
    setSessionToken(null);
  }
}

export async function updateSessionContext(
  role: UserRole,
  deploymentMode: DeploymentMode,
): Promise<SessionInfo> {
  const res = await fetch(apiUrl('/api/session'), {
    method: 'PATCH',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ role, deploymentMode }),
  });
  return parseJsonOrThrow<SessionInfo>(res);
}

export async function fetchCreditStatus(): Promise<CreditStatus> {
  const res = await fetch(apiUrl('/api/credits/status'), {
    headers: authHeaders(),
  });
  return parseJsonOrThrow<CreditStatus>(res);
}

export async function fetchConfig(): Promise<{
  config: AppConfig;
  envStatus: Record<string, boolean>;
  credentialStatus?: CredentialStatusMap;
}> {
  const res = await fetch(apiUrl('/api/config'));
  return parseJsonOrThrow(res);
}

export async function saveConfig(config: AppConfig): Promise<{ config: AppConfig }> {
  const res = await fetch(apiUrl('/api/config'), {
    method: 'PUT',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(config),
  });
  return parseJsonOrThrow(res);
}

export async function saveCredentials(
  updates: Partial<Record<UserCredentialKey, string | null>>,
): Promise<{
  credentialStatus: CredentialStatusMap;
  envStatus: Record<string, boolean>;
}> {
  const res = await fetch(apiUrl('/api/credentials'), {
    method: 'PUT',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(updates),
  });
  return parseJsonOrThrow(res);
}

export async function fetchDocuments(): Promise<{ documents: DocumentRecord[] }> {
  const res = await fetch(apiUrl('/api/documents'), {
    headers: authHeaders(),
  });
  return parseJsonOrThrow(res);
}

export async function parseUploadedFiles(files: File[]): Promise<{
  filename: string;
  mimeType: string;
  sizeBytes: number;
  fileCount?: number;
  totalSizeBytes?: number;
  files?: Array<{
    filename: string;
    mimeType: string;
    sizeBytes: number;
    kind: 'document' | 'image';
  }>;
  parsedText: string;
  attachments: DocumentAttachment[];
  warnings: string[];
}> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  const res = await fetch(apiUrl('/api/documents/parse'), {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  });
  return parseJsonOrThrow(res);
}

export async function analyzePrd(payload: {
  documentId?: string;
  title?: string;
  projectKey?: string;
  text: string;
  modelId: string;
  attachments: DocumentAttachment[];
}): Promise<{
  document: DocumentRecord;
  diagramFindings: string[];
  modelUsed: string;
}> {
  const res = await fetch(apiUrl('/api/documents/analyze'), {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function saveDocument(doc: DocumentRecord): Promise<{ document: DocumentRecord }> {
  const payload: DocumentRecord = {
    ...doc,
    title: doc.title.trim() || 'Untitled PRD',
  };
  const res = await fetch(apiUrl(`/api/documents/${encodeURIComponent(doc.id)}`), {
    method: 'PUT',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function deleteDocument(id: string): Promise<void> {
  const res = await fetch(apiUrl(`/api/documents/${encodeURIComponent(id)}`), {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `Delete failed (${res.status})`);
  }
}

export async function submitToTracker(
  documentId: string,
  projectKey: string,
  tool: IssueTrackerId,
  selectedItemIds?: string[],
): Promise<{
  document: DocumentRecord;
  syncLog: SyncLogEntry;
  mode: 'live' | 'sandbox';
}> {
  const res = await fetch(apiUrl(`/api/documents/${encodeURIComponent(documentId)}/submit`), {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      projectKey,
      tool,
      ...(selectedItemIds !== undefined ? { selectedItemIds } : {}),
    }),
  });
  return parseJsonOrThrow(res);
}

export async function fetchSyncLogs(): Promise<{ logs: SyncLogEntry[] }> {
  const res = await fetch(apiUrl('/api/sync-logs'), {
    headers: authHeaders(),
  });
  return parseJsonOrThrow(res);
}

export async function fetchJiraIssues(keys: string[]): Promise<JiraIssuesFetchResult> {
  const res = await fetch(apiUrl('/api/tracker/jira/issues'), {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ keys }),
  });
  return parseJsonOrThrow<JiraIssuesFetchResult>(res);
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
