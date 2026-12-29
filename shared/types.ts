export type IssueType = 'EPIC' | 'Capability' | 'Feature' | 'Story';

export type PriorityLevel = 'High' | 'Medium' | 'Low';

export type UserRole = 'admin' | 'manager' | 'user';

export type DeploymentMode = 'enterprise' | 'personal';

export type IssueTrackerId = 'jira' | 'youtrack' | 'linear' | 'azure_devops';

export type AIProviderId = 'gemini' | 'openai' | 'anthropic';

export type SyncStatus = 'unsynced' | 'synced' | 'modified';

export type SyncAction = 'created' | 'updated' | 'unchanged';

export interface WorkItemNode {
  id: string;
  parentId: string | null;
  type: IssueType;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  storyPoints: number;
  priority: PriorityLevel;
  labels: string[];
  sourceRef?: string;
  trackerKey?: string;
  lastSyncedHash?: string;
  syncStatus: SyncStatus;
  order: number;
}

export interface DocumentAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'document' | 'image';
  previewUrl?: string;
  base64Data?: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  projectKey: string;
  sourceFilename: string;
  sourceMimeType: string;
  sourceSizeBytes: number;
  parsedText: string;
  attachments: DocumentAttachment[];
  items: WorkItemNode[];
  selectedModelId: string;
  lastTrackerTool?: IssueTrackerId;
  lastSyncedAt?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface SyncLogEntry {
  id: string;
  documentId: string;
  projectKey: string;
  tool: IssueTrackerId;
  mode: 'live' | 'sandbox';
  timestamp: string;
  actorName: string;
  actorRole: UserRole;
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  results: Array<{
    itemId: string;
    trackerKey: string;
    type: IssueType;
    title: string;
    action: SyncAction;
    contentHash: string;
  }>;
}

export interface RolePermissions {
  canAnalyze: boolean;
  canEditTree: boolean;
  canDeleteItems: boolean;
  canExport: boolean;
  canSubmitToTracker: boolean;
  canManageConfig: boolean;
  canManageOrgModels: boolean;
}

export interface IssueTrackerConfig {
  id: IssueTrackerId;
  displayName: string;
  baseUrlEnvVar: string;
  tokenEnvVar: string;
  issueTypeMapping: Record<IssueType, string>;
}

export interface AIModelOption {
  id: string;
  provider: AIProviderId;
  label: string;
  description?: string;
  tier?: 'fast' | 'standard' | 'reasoning';
  supportsVision: boolean;
  supportsPdf: boolean;
  secretRefEnv: string;
  runtimeAvailable: boolean;
  enabled?: boolean;
}

export interface AppConfig {
  app: {
    name: string;
    deploymentMode: DeploymentMode;
    maxUploadSizeMb: number;
    allowedExtensions: string[];
    session: {
      store: 'redis';
      ttlSeconds: number;
      keyPrefix: string;
    };
  };
  auth: {
    enterprise: {
      provider: string;
      label: string;
      creditManagement: 'organization';
      storeCreditBalancesInDb: false;
    };
    personal: {
      provider: string;
      label: string;
      creditManagement: 'provider_subscription';
      storeCreditBalancesInDb: false;
    };
    rbac: Record<UserRole, RolePermissions>;
  };
  issueTracker: {
    activeTool: IssueTrackerId | '';
    tools: Record<IssueTrackerId, IssueTrackerConfig>;
  };
  ai: {
    defaultModelId: string;
    orgAllowedModels: AIModelOption[];
    personalProfile: {
      provider: AIProviderId;
      modelId: string;
      secretRefName: string;
      secretStore: string;
    };
  };
}

export interface SessionInfo {
  token: string;
  sessionId: string;
  storeBackend: 'redis' | 'memory-ttl';
  user: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    authMethod: 'sso_oidc' | 'oauth2';
    organization: string;
    avatarUrl?: string;
  };
  deploymentMode: DeploymentMode;
  permissions: RolePermissions;
  expiresAt: string;
}

export interface CreditStatus {
  demoMode: boolean;
  available: boolean;
  source: 'demo' | 'provider' | 'unavailable';
  percentRemaining?: number;
  remaining?: number;
  total?: number;
  unit?: string;
  currency?: string;
  updatedAt?: string;
  message?: string;
}

export interface SyncMappingRecord {
  documentId: string;
  projectKey: string;
  tool: IssueTrackerId;
  itemId: string;
  trackerKey: string;
  contentHash: string;
  updatedAt: string;
}

export interface SyncDiffItem {
  item: WorkItemNode;
  action: SyncAction;
  contentHash: string;
  trackerKey: string;
}

export interface SyncDiffResult {
  created: SyncDiffItem[];
  updated: SyncDiffItem[];
  unchanged: SyncDiffItem[];
  nextCounter: number;
}

export type UserCredentialKey =
  | 'GEMINI_API_KEY'
  | 'OPENAI_API_KEY'
  | 'ANTHROPIC_API_KEY'
  | 'JIRA_BASE_URL'
  | 'JIRA_USER_EMAIL'
  | 'JIRA_API_TOKEN'
  | 'YOUTRACK_BASE_URL'
  | 'YOUTRACK_TOKEN'
  | 'LINEAR_BASE_URL'
  | 'LINEAR_API_KEY'
  | 'ADO_ORG_URL'
  | 'ADO_PAT';

export interface CredentialFieldStatus {
  configured: boolean;
  source: 'settings' | 'env' | 'none';
  /** Returned only for non-secret fields (URLs and emails). Never populated for API keys/tokens. */
  value?: string;
  /** Masked preview hint (e.g. ••••ab12) for secret fields only. */
  hint?: string;
}

export type CredentialStatusMap = Record<UserCredentialKey, CredentialFieldStatus>;

export interface JiraIssueDetail {
  key: string;
  summary: string;
  issueType: string;
  status: string;
  statusCategory: 'new' | 'indeterminate' | 'done' | 'unknown';
  priority: string;
  assignee: string;
  reporter: string;
  description: string;
  labels: string[];
  updated: string;
  browseUrl: string;
}

export interface JiraIssuesFetchResult {
  account: {
    displayName: string;
    email: string;
    accountId?: string;
    baseUrl: string;
  };
  issues: JiraIssueDetail[];
  missingKeys: string[];
  fetchedAt: string;
}

