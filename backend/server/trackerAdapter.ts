import type {
  AppConfig,
  DocumentRecord,
  IssueTrackerId,
  JiraIssueDetail,
  JiraIssuesFetchResult,
  SyncLogEntry,
  SyncMappingRecord,
  UserRole,
  WorkItemNode,
} from '../../shared/types';
import { computeIdempotentSyncDiff, filterSelectedItemsForSync } from '../../shared/hierarchy';
import { dbStore } from './store';
import { logEvent } from './logger';
import { isDemoModeEnabled } from './credits';
import {
  formatTrackerErrorBody,
  resolveTrackerIssueType,
  sanitizeTrackerLabels,
  type TrackerIssueType,
} from './trackerHelpers';

export interface SyncExecutionResult {
  document: DocumentRecord;
  logEntry: SyncLogEntry;
  mode: 'live' | 'sandbox';
}

function isLiveJiraConfigured(): boolean {
  return Boolean(
    dbStore.getCredential('JIRA_BASE_URL') &&
      dbStore.getCredential('JIRA_USER_EMAIL') &&
      dbStore.getCredential('JIRA_API_TOKEN'),
  );
}

function validateExternalHttpsUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim().replace(/^["']|["']$/g, '');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  if (parsed.protocol !== 'https:') {
    throw new Error('Issue tracker URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Disallowed private or loopback issue tracker host.');
  }
  return parsed;
}

function buildJiraAuthHeader(): string {
  const email = dbStore.getCredential('JIRA_USER_EMAIL') ?? '';
  const token = dbStore.getCredential('JIRA_API_TOKEN') ?? '';
  return `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
}

async function fetchJiraProjectIssueTypes(
  baseUrl: URL,
  authHeader: string,
  projectKey: string,
): Promise<TrackerIssueType[]> {
  const url = new URL(`/rest/api/3/project/${encodeURIComponent(projectKey)}`, baseUrl);
  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: authHeader,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    const detail = formatTrackerErrorBody(raw);
    if (res.status === 404) {
      throw new Error(
        `JIRA project "${projectKey}" was not found. Enter an existing JIRA Project Key in the top bar (case-sensitive match on your JIRA board).${detail ? ` (${detail})` : ''}`,
      );
    }
    throw new Error(
      `JIRA project lookup failed (${res.status}) for "${projectKey}"${detail ? `: ${detail}` : ''}`,
    );
  }

  const data = (await res.json()) as { issueTypes?: TrackerIssueType[] };
  return Array.isArray(data.issueTypes) ? data.issueTypes : [];
}

async function findEpicNameFieldKey(
  baseUrl: URL,
  authHeader: string,
  projectKey: string,
  issueTypeId: string,
): Promise<string | null> {
  try {
    const url = new URL(
      `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(issueTypeId)}`,
      baseUrl,
    );
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      fields?: Array<{ fieldId?: string; name?: string; required?: boolean }>;
      values?: Array<{ fieldId?: string; name?: string; required?: boolean }>;
    };
    const fields = data.fields ?? data.values ?? [];
    const epicNameField = fields.find(
      (f) => f.fieldId && typeof f.name === 'string' && /epic\s*name/i.test(f.name),
    );
    return epicNameField?.fieldId ?? null;
  } catch {
    return null;
  }
}

async function syncItemToLiveJira(params: {
  baseUrl: URL;
  authHeader: string;
  projectKey: string;
  issueTypeName: string;
  issueTypeId?: string;
  item: WorkItemNode;
  existingKey?: string;
}): Promise<string> {
  const fields: Record<string, unknown> = {
    project: { key: params.projectKey },
    summary: params.item.title.slice(0, 255),
    description: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: params.item.description || params.item.title }],
        },
      ],
    },
    issuetype: { name: params.issueTypeName },
    labels: sanitizeTrackerLabels(params.item.labels),
  };

  const payload = { fields };

  if (params.existingKey) {
    const url = new URL(`/rest/api/3/issue/${encodeURIComponent(params.existingKey)}`, params.baseUrl);
    const res = await fetch(url.toString(), {
      method: 'PUT',
      headers: {
        Authorization: params.authHeader,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          summary: fields.summary,
          description: fields.description,
          labels: fields.labels,
        },
      }),
    });
    if (!res.ok) {
      const raw = await res.text().catch(() => '');
      const detail = formatTrackerErrorBody(raw);
      throw new Error(
        `JIRA update failed (${res.status}) for ${params.existingKey}${detail ? `: ${detail}` : ''}`,
      );
    }
    return params.existingKey;
  }

  const createOnce = async (bodyPayload: { fields: Record<string, unknown> }) => {
    const url = new URL('/rest/api/3/issue', params.baseUrl);
    return fetch(url.toString(), {
      method: 'POST',
      headers: {
        Authorization: params.authHeader,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    });
  };

  let res = await createOnce(payload);

  if (!res.ok && res.status === 400) {
    const raw = await res.text().catch(() => '');
    const detail = formatTrackerErrorBody(raw);

    // Older company-managed JIRA projects require the "Epic Name" custom field when creating Epics.
    if (/epic\s*name/i.test(detail) && params.issueTypeId) {
      const epicFieldKey = await findEpicNameFieldKey(
        params.baseUrl,
        params.authHeader,
        params.projectKey,
        params.issueTypeId,
      );
      if (epicFieldKey) {
        fields[epicFieldKey] = params.item.title.slice(0, 255);
        res = await createOnce({ fields });
        if (!res.ok) {
          const retryRaw = await res.text().catch(() => '');
          const retryDetail = formatTrackerErrorBody(retryRaw);
          throw new Error(
            `JIRA create failed (${res.status}) for "${params.item.title}"${retryDetail ? `: ${retryDetail}` : ''}`,
          );
        }
        const retryData = (await res.json()) as { key: string };
        return retryData.key;
      }
    }

    throw new Error(
      `JIRA create failed (400) for "${params.item.title}"${detail ? `: ${detail}` : ''}`,
    );
  }

  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    const detail = formatTrackerErrorBody(raw);
    throw new Error(
      `JIRA create failed (${res.status}) for "${params.item.title}"${detail ? `: ${detail}` : ''}`,
    );
  }

  const data = (await res.json()) as { key: string };
  return data.key;
}

export async function executeIdempotentSync(params: {
  document: DocumentRecord;
  projectKey: string;
  tool: IssueTrackerId;
  actorName: string;
  actorRole: UserRole;
  config: AppConfig;
  requestId?: string;
  selectedItemIds?: string[];
}): Promise<SyncExecutionResult> {
  const normKey = params.projectKey.trim().toUpperCase();
  const itemsToSync = filterSelectedItemsForSync(params.document.items, params.selectedItemIds);
  if (params.selectedItemIds !== undefined && itemsToSync.length === 0) {
    throw new Error('Select at least one hierarchy item to sync.');
  }
  const existingMappings = dbStore.getMappings(params.document.id, normKey, params.tool);
  const diff = computeIdempotentSyncDiff(itemsToSync, existingMappings, normKey);
  const trackerConfig = params.config.issueTracker.tools[params.tool];
  const useLiveJira = params.tool === 'jira' && isLiveJiraConfigured();
  if (params.tool === 'jira' && !useLiveJira && !isDemoModeEnabled()) {
    const missing: string[] = [];
    if (!dbStore.getCredential('JIRA_BASE_URL')) missing.push('JIRA_BASE_URL');
    if (!dbStore.getCredential('JIRA_USER_EMAIL')) missing.push('JIRA_USER_EMAIL');
    if (!dbStore.getCredential('JIRA_API_TOKEN')) missing.push('JIRA_API_TOKEN');
    throw new Error(
      `Live JIRA sync is not configured (missing: ${missing.join(', ')}). Enter these in Settings → API Keys & Integrations, or set DEMO_MODE=true for sandbox sync.`,
    );
  }
  const mode: 'live' | 'sandbox' = useLiveJira ? 'live' : 'sandbox';
  const now = new Date().toISOString();

  let jiraBaseUrl: URL | undefined;
  let jiraAuthHeader: string | undefined;
  let jiraIssueTypes: TrackerIssueType[] = [];

  if (useLiveJira) {
    jiraBaseUrl = validateExternalHttpsUrl(dbStore.getCredential('JIRA_BASE_URL')!);
    jiraAuthHeader = buildJiraAuthHeader();
    jiraIssueTypes = await fetchJiraProjectIssueTypes(jiraBaseUrl, jiraAuthHeader, normKey);
  }

  const logResults: SyncLogEntry['results'] = [];
  const resolvedByItemId = new Map<string, { trackerKey: string; contentHash: string }>();

  const processList = async (
    entries: typeof diff.created,
    existingMode: boolean,
  ) => {
    for (const entry of entries) {
      let trackerKey = entry.trackerKey;
      if (useLiveJira && jiraBaseUrl && jiraAuthHeader && entry.action !== 'unchanged') {
        const configuredName = trackerConfig.issueTypeMapping[entry.item.type] ?? 'Story';
        const resolvedName = resolveTrackerIssueType(
          configuredName,
          entry.item.type,
          jiraIssueTypes,
        );
        const typeMeta = jiraIssueTypes.find(
          (t) => t.name.toLowerCase() === resolvedName.toLowerCase(),
        );
        trackerKey = await syncItemToLiveJira({
          baseUrl: jiraBaseUrl,
          authHeader: jiraAuthHeader,
          projectKey: normKey,
          issueTypeName: resolvedName,
          issueTypeId: typeMeta?.id,
          item: entry.item,
          existingKey: existingMode ? entry.trackerKey : undefined,
        });
      }
      resolvedByItemId.set(entry.item.id, { trackerKey, contentHash: entry.contentHash });
      if (entry.action !== 'unchanged') {
        // Persist each mapping immediately so partial failures never create duplicates on retry.
        const record: SyncMappingRecord = {
          documentId: params.document.id,
          projectKey: normKey,
          tool: params.tool,
          itemId: entry.item.id,
          trackerKey,
          contentHash: entry.contentHash,
          updatedAt: now,
        };
        dbStore.upsertMappings([record]);
      }
      logResults.push({
        itemId: entry.item.id,
        trackerKey,
        type: entry.item.type,
        title: entry.item.title,
        action: entry.action,
        contentHash: entry.contentHash,
      });
    }
  };

  try {
    await processList(diff.created, false);
    await processList(diff.updated, true);
    await processList(diff.unchanged, true);
  } finally {
    // Persist any items that already synced cleanly before an error occurred.
    if (resolvedByItemId.size > 0) {
      const nextItems: WorkItemNode[] = params.document.items.map((item) => {
        const resolved = resolvedByItemId.get(item.id);
        if (!resolved) return item;
        return {
          ...item,
          trackerKey: resolved.trackerKey,
          lastSyncedHash: resolved.contentHash,
          syncStatus: 'synced',
        };
      });
      const partialDoc: DocumentRecord = {
        ...params.document,
        projectKey: normKey,
        items: nextItems,
        lastTrackerTool: params.tool,
        lastSyncedAt: now,
        updatedAt: now,
      };
      dbStore.upsertDocument(partialDoc);
    }
  }

  const nextDoc = dbStore.getDocument(params.document.id) ?? params.document;
  const logEntry: SyncLogEntry = {
    id: `sync-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    documentId: nextDoc.id,
    projectKey: normKey,
    tool: params.tool,
    mode,
    timestamp: now,
    actorName: params.actorName,
    actorRole: params.actorRole,
    createdCount: diff.created.length,
    updatedCount: diff.updated.length,
    unchangedCount: diff.unchanged.length,
    results: logResults,
  };
  dbStore.appendSyncLog(logEntry);

  logEvent(
    'INFO',
    'tracker.sync.complete',
    {
      documentId: nextDoc.id,
      projectKey: normKey,
      tool: params.tool,
      mode,
      created: diff.created.length,
      updated: diff.updated.length,
      unchanged: diff.unchanged.length,
      selectedCount: itemsToSync.length,
      totalCount: params.document.items.length,
    },
    params.requestId,
  );

  return { document: nextDoc, logEntry, mode };
}

const JIRA_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,19}-\d{1,10}$/;

function extractAdfText(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node !== 'object') return '';
  const obj = node as { type?: string; text?: string; content?: unknown[] };
  if (typeof obj.text === 'string') return obj.text;
  if (!Array.isArray(obj.content)) return '';
  const parts = obj.content.map(extractAdfText).filter(Boolean);
  if (obj.type === 'paragraph' || obj.type === 'heading' || obj.type === 'listItem') {
    return parts.join('');
  }
  return parts.join('\n');
}

interface RawJiraIssue {
  key: string;
  fields?: {
    summary?: string;
    issuetype?: { name?: string };
    status?: { name?: string; statusCategory?: { key?: string } };
    priority?: { name?: string };
    assignee?: { displayName?: string } | null;
    reporter?: { displayName?: string } | null;
    description?: unknown;
    labels?: string[];
    updated?: string;
  };
}

function mapRawJiraIssue(raw: RawJiraIssue, baseUrl: URL): JiraIssueDetail {
  const cat = raw.fields?.status?.statusCategory?.key;
  const statusCategory: JiraIssueDetail['statusCategory'] =
    cat === 'new' || cat === 'indeterminate' || cat === 'done' ? cat : 'unknown';
  return {
    key: raw.key,
    summary: raw.fields?.summary ?? '(No summary)',
    issueType: raw.fields?.issuetype?.name ?? 'Issue',
    status: raw.fields?.status?.name ?? 'Unknown',
    statusCategory,
    priority: raw.fields?.priority?.name ?? 'None',
    assignee: raw.fields?.assignee?.displayName ?? 'Unassigned',
    reporter: raw.fields?.reporter?.displayName ?? 'Unknown',
    description: extractAdfText(raw.fields?.description).trim(),
    labels: Array.isArray(raw.fields?.labels) ? raw.fields.labels : [],
    updated: raw.fields?.updated ?? '',
    browseUrl: new URL(`/browse/${encodeURIComponent(raw.key)}`, baseUrl).toString(),
  };
}

async function fetchJiraMyself(
  baseUrl: URL,
  authHeader: string,
  fallbackEmail: string,
): Promise<{ displayName: string; email: string; accountId?: string }> {
  try {
    const url = new URL('/rest/api/3/myself', baseUrl);
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      return { displayName: fallbackEmail, email: fallbackEmail };
    }
    const data = (await res.json()) as {
      displayName?: string;
      emailAddress?: string;
      accountId?: string;
    };
    return {
      displayName: data.displayName?.trim() || fallbackEmail,
      email: data.emailAddress?.trim() || fallbackEmail,
      accountId: data.accountId,
    };
  } catch {
    return { displayName: fallbackEmail, email: fallbackEmail };
  }
}

export async function fetchJiraIssuesByKeys(
  rawKeys: string[],
  requestId?: string,
): Promise<JiraIssuesFetchResult> {
  if (!isLiveJiraConfigured()) {
    const missing: string[] = [];
    if (!dbStore.getCredential('JIRA_BASE_URL')) missing.push('JIRA_BASE_URL');
    if (!dbStore.getCredential('JIRA_USER_EMAIL')) missing.push('JIRA_USER_EMAIL');
    if (!dbStore.getCredential('JIRA_API_TOKEN')) missing.push('JIRA_API_TOKEN');
    const err = new Error(
      `JIRA credentials are not configured (missing: ${missing.join(', ')}). Configure them in Settings → API Keys & Integrations.`,
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const normalizedKeys = Array.from(
    new Set(
      rawKeys
        .map((k) => k.trim().toUpperCase())
        .filter((k) => JIRA_KEY_PATTERN.test(k)),
    ),
  ).slice(0, 500);

  if (normalizedKeys.length === 0) {
    const err = new Error('No valid JIRA issue keys were provided.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const baseUrl = validateExternalHttpsUrl(dbStore.getCredential('JIRA_BASE_URL')!);
  const configuredEmail = dbStore.getCredential('JIRA_USER_EMAIL')!;
  const authHeader = buildJiraAuthHeader();
  const fields = [
    'summary',
    'issuetype',
    'status',
    'priority',
    'assignee',
    'reporter',
    'description',
    'labels',
    'updated',
  ];

  const accountPromise = fetchJiraMyself(baseUrl, authHeader, configuredEmail);

  // Batch JQL lookups in chunks of 50 to stay well within JIRA page and JQL length limits.
  const BATCH_SIZE = 50;
  const batches: string[][] = [];
  for (let i = 0; i < normalizedKeys.length; i += BATCH_SIZE) {
    batches.push(normalizedKeys.slice(i, i + BATCH_SIZE));
  }

  const searchUrl = new URL('/rest/api/3/search/jql', baseUrl);
  const rawIssues: RawJiraIssue[] = [];

  for (const batch of batches) {
    const jql = `key in (${batch.map((k) => `"${k}"`).join(', ')})`;
    const searchRes = await fetch(searchUrl.toString(), {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jql,
        fields,
        maxResults: batch.length,
      }),
    });

    if (searchRes.ok) {
      const searchData = (await searchRes.json()) as { issues?: RawJiraIssue[] };
      if (Array.isArray(searchData.issues)) {
        rawIssues.push(...searchData.issues);
      }
    } else if (searchRes.status === 404 || searchRes.status === 405 || searchRes.status === 410) {
      // Fallback to direct per-issue GET for older JIRA endpoints
      for (let j = 0; j < batch.length; j += 10) {
        const chunk = batch.slice(j, j + 10);
        const results = await Promise.all(
          chunk.map(async (key): Promise<RawJiraIssue | null> => {
            const issueUrl = new URL(
              `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${encodeURIComponent(fields.join(','))}`,
              baseUrl,
            );
            const res = await fetch(issueUrl.toString(), {
              method: 'GET',
              headers: { Authorization: authHeader, Accept: 'application/json' },
            });
            if (!res.ok) return null;
            return (await res.json()) as RawJiraIssue;
          }),
        );
        rawIssues.push(...results.filter((entry): entry is RawJiraIssue => entry !== null));
      }
    } else {
      const rawText = await searchRes.text().catch(() => '');
      const detail = formatTrackerErrorBody(rawText);
      throw new Error(
        `JIRA issue lookup failed (${searchRes.status})${detail ? `: ${detail}` : ''}`,
      );
    }
  }

  const account = await accountPromise;
  const issuesByKey = new Map<string, JiraIssueDetail>();
  for (const raw of rawIssues) {
    if (raw?.key) {
      issuesByKey.set(raw.key.toUpperCase(), mapRawJiraIssue(raw, baseUrl));
    }
  }

  // Preserve the requested key ordering
  const issues: JiraIssueDetail[] = [];
  const missingKeys: string[] = [];
  for (const key of normalizedKeys) {
    const found = issuesByKey.get(key);
    if (found) {
      issues.push(found);
    } else {
      missingKeys.push(key);
    }
  }

  logEvent(
    'INFO',
    'tracker.jira.issues.fetched',
    {
      requestedCount: normalizedKeys.length,
      foundCount: issues.length,
      missingCount: missingKeys.length,
      accountEmail: account.email,
    },
    requestId,
  );

  return {
    account: {
      displayName: account.displayName,
      email: account.email,
      ...(account.accountId ? { accountId: account.accountId } : {}),
      baseUrl: baseUrl.origin,
    },
    issues,
    missingKeys,
    fetchedAt: new Date().toISOString(),
  };
}

