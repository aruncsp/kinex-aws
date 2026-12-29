import fs from 'node:fs';
import path from 'node:path';
import type {
  AppConfig,
  CredentialStatusMap,
  DocumentRecord,
  SyncLogEntry,
  SyncMappingRecord,
  UserCredentialKey,
} from '../../shared/types';

export const USER_CREDENTIAL_KEYS: readonly UserCredentialKey[] = [
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'JIRA_BASE_URL',
  'JIRA_USER_EMAIL',
  'JIRA_API_TOKEN',
  'YOUTRACK_BASE_URL',
  'YOUTRACK_TOKEN',
  'LINEAR_BASE_URL',
  'LINEAR_API_KEY',
  'ADO_ORG_URL',
  'ADO_PAT',
] as const;

const NON_SECRET_CREDENTIAL_KEYS = new Set<UserCredentialKey>([
  'JIRA_BASE_URL',
  'JIRA_USER_EMAIL',
  'YOUTRACK_BASE_URL',
  'LINEAR_BASE_URL',
  'ADO_ORG_URL',
]);

function normalizeCredentialValue(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().replace(/^['"]|['"]$/g, '').trim();
  return cleaned || undefined;
}

function maskSecretHint(value: string): string {
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
}

export interface PersistentStoreData {
  config: AppConfig;
  documents: DocumentRecord[];
  syncMappings: SyncMappingRecord[];
  syncLogs: SyncLogEntry[];
  /** Server-only credential overrides saved from Settings (never exposed raw in API responses). */
  credentials?: Partial<Record<UserCredentialKey, string>>;
}

const CONFIG_PATH = path.resolve(process.cwd(), 'config', 'app.config.json');
const STORE_DIR = process.env.KINEX_DATA_DIR
  ? path.resolve(process.env.KINEX_DATA_DIR)
  : process.env.AWS_LAMBDA_FUNCTION_NAME
    ? path.join('/tmp', 'kinex-data')
    : path.resolve(process.cwd(), 'data');
const STORE_FILE = path.join(STORE_DIR, 'kinex-store.json');

function readDefaultConfig(): AppConfig {
  const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
  return JSON.parse(raw) as AppConfig;
}

class LocalDynamoStore {
  private data: PersistentStoreData;

  constructor() {
    this.data = this.load();
  }

  private normalizeModelCatalog(data: PersistentStoreData): boolean {
    const legacyLabels: Record<string, { label: string; description: string }> = {
      'Kinex Standard (Multimodal)': {
        label: 'Gemini Helium',
        description: 'Multimodal analysis for complex PRDs & diagrams',
      },
      'Kinex Fast (Lite)': {
        label: 'Gemini 3.5 Flash-Lite',
        description: 'Lightweight multimodal PRD decomposition',
      },
      'OpenAI GPT-4o (Org / BYO)': {
        label: 'GPT-4o',
        description: 'OpenAI multimodal model',
      },
      'Anthropic Claude Sonnet (Org / BYO)': {
        label: 'Claude 3.7 Sonnet',
        description: 'Anthropic reasoning & document analysis',
      },
    };
    let changed = false;
    const models = data.config?.ai?.orgAllowedModels;
    if (Array.isArray(models)) {
      data.config.ai.orgAllowedModels = models.map((model) => {
        let next = model;
        const replacement = legacyLabels[model.label];
        if (replacement) {
          next = {
            ...next,
            label: replacement.label,
            description: next.description || replacement.description,
          };
          changed = true;
        }
        if (next.enabled === undefined) {
          next = { ...next, enabled: true };
          changed = true;
        }
        if ('tier' in next && next.tier !== undefined) {
          const { tier: _removed, ...rest } = next;
          next = rest;
          changed = true;
        }
        return next;
      });
    }
    return changed;
  }

  private load(): PersistentStoreData {
    if (fs.existsSync(STORE_FILE)) {
      try {
        const raw = fs.readFileSync(STORE_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as PersistentStoreData;
        if (parsed && parsed.config && Array.isArray(parsed.documents)) {
          if (this.normalizeModelCatalog(parsed)) {
            this.persist(parsed);
          }
          return parsed;
        }
      } catch {
        // Fall through to empty store if corrupted
      }
    }
    const config = readDefaultConfig();
    const fresh: PersistentStoreData = {
      config,
      documents: [],
      syncMappings: [],
      syncLogs: [],
    };
    this.persist(fresh);
    return fresh;
  }

  private persist(next: PersistentStoreData): void {
    fs.mkdirSync(STORE_DIR, { recursive: true });
    const tmp = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8');
    fs.renameSync(tmp, STORE_FILE);
  }

  getConfig(): AppConfig {
    return this.data.config;
  }

  updateConfig(config: AppConfig): AppConfig {
    this.data.config = config;
    this.persist(this.data);
    return this.data.config;
  }

  listDocuments(): DocumentRecord[] {
    return [...this.data.documents].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getDocument(id: string): DocumentRecord | undefined {
    return this.data.documents.find((doc) => doc.id === id);
  }

  upsertDocument(doc: DocumentRecord): DocumentRecord {
    const idx = this.data.documents.findIndex((entry) => entry.id === doc.id);
    if (idx >= 0) {
      this.data.documents[idx] = doc;
    } else {
      this.data.documents.unshift(doc);
    }
    this.persist(this.data);
    return doc;
  }

  deleteDocument(id: string): boolean {
    const before = this.data.documents.length;
    this.data.documents = this.data.documents.filter((entry) => entry.id !== id);
    this.data.syncMappings = this.data.syncMappings.filter((m) => m.documentId !== id);
    const removed = this.data.documents.length < before;
    if (removed) {
      this.persist(this.data);
    }
    return removed;
  }

  getMappings(documentId: string, projectKey: string, tool: string): SyncMappingRecord[] {
    const normKey = projectKey.toUpperCase();
    return this.data.syncMappings.filter(
      (m) => m.documentId === documentId && m.projectKey === normKey && m.tool === tool,
    );
  }

  upsertMappings(records: SyncMappingRecord[]): void {
    for (const record of records) {
      const idx = this.data.syncMappings.findIndex(
        (m) =>
          m.documentId === record.documentId &&
          m.projectKey === record.projectKey &&
          m.tool === record.tool &&
          m.itemId === record.itemId,
      );
      if (idx >= 0) {
        this.data.syncMappings[idx] = record;
      } else {
        this.data.syncMappings.push(record);
      }
    }
    this.persist(this.data);
  }

  listSyncLogs(): SyncLogEntry[] {
    return [...this.data.syncLogs].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  appendSyncLog(entry: SyncLogEntry): SyncLogEntry {
    this.data.syncLogs.unshift(entry);
    this.data.syncLogs = this.data.syncLogs.slice(0, 100);
    this.persist(this.data);
    return entry;
  }

  getCredential(key: UserCredentialKey): string | undefined {
    return normalizeCredentialValue(this.data.credentials?.[key]);
  }

  getCredentialStatuses(): CredentialStatusMap {
    const result = {} as CredentialStatusMap;
    for (const key of USER_CREDENTIAL_KEYS) {
      const active = normalizeCredentialValue(this.data.credentials?.[key]);
      const source: 'settings' | 'none' = active ? 'settings' : 'none';
      const isPublicField = NON_SECRET_CREDENTIAL_KEYS.has(key);
      result[key] = {
        configured: Boolean(active),
        source,
        ...(active && isPublicField ? { value: active } : {}),
        ...(active && !isPublicField ? { hint: maskSecretHint(active) } : {}),
      };
    }
    return result;
  }

  getEnvStatusMap(): Record<string, boolean> {
    const map: Record<string, boolean> = {
      REDIS_URL: Boolean(process.env.REDIS_URL?.trim()),
    };
    for (const key of USER_CREDENTIAL_KEYS) {
      map[key] = Boolean(this.getCredential(key));
    }
    return map;
  }

  updateCredentials(updates: Partial<Record<UserCredentialKey, string | null>>): CredentialStatusMap {
    const next: Partial<Record<UserCredentialKey, string>> = {
      ...(this.data.credentials ?? {}),
    };
    let changed = false;
    for (const key of USER_CREDENTIAL_KEYS) {
      if (!(key in updates)) continue;
      const raw = updates[key];
      if (raw === null) {
        if (key in next) {
          delete next[key];
          changed = true;
        }
        continue;
      }
      const cleaned = normalizeCredentialValue(raw);
      if (cleaned) {
        next[key] = cleaned;
        changed = true;
      }
    }
    if (changed) {
      this.data.credentials = next;
      this.persist(this.data);
    }
    return this.getCredentialStatuses();
  }
}

export const dbStore = new LocalDynamoStore();
