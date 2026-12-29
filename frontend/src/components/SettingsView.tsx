import { useState } from 'react';
import { Download, Eye, EyeOff, KeyRound, Plus, RotateCcw, Save, ShieldCheck, Trash2, X } from 'lucide-react';
import type {
  AIModelOption,
  AIProviderId,
  AppConfig,
  CredentialFieldStatus,
  CredentialStatusMap,
  IssueTrackerId,
  UserCredentialKey,
} from '../../../shared/types';
import { triggerFileDownload } from '../lib/api';

interface CredentialFieldMeta {
  key: UserCredentialKey;
  label: string;
  placeholder: string;
  secret: boolean;
  helper?: string;
}

const AI_CREDENTIAL_FIELDS: CredentialFieldMeta[] = [
  {
    key: 'GEMINI_API_KEY',
    label: 'Gemini API Key',
    placeholder: 'AIza...',
    secret: true,
    helper: 'Used by Gemini Helium and Gemini 3.5 Flash-Lite.',
  },
  {
    key: 'OPENAI_API_KEY',
    label: 'OpenAI API Key',
    placeholder: 'sk-...',
    secret: true,
    helper: 'Stored for OpenAI catalog models.',
  },
  {
    key: 'ANTHROPIC_API_KEY',
    label: 'Anthropic API Key',
    placeholder: 'sk-ant-...',
    secret: true,
    helper: 'Stored for Anthropic catalog models.',
  },
];

const TRACKER_CREDENTIAL_FIELDS: Record<IssueTrackerId, CredentialFieldMeta[]> = {
  jira: [
    {
      key: 'JIRA_BASE_URL',
      label: 'JIRA Base URL',
      placeholder: 'https://your-org.atlassian.net',
      secret: false,
    },
    {
      key: 'JIRA_USER_EMAIL',
      label: 'JIRA User Email',
      placeholder: 'you@company.com',
      secret: false,
    },
    {
      key: 'JIRA_API_TOKEN',
      label: 'JIRA API Token',
      placeholder: 'Paste Atlassian API token',
      secret: true,
    },
  ],
  youtrack: [
    {
      key: 'YOUTRACK_BASE_URL',
      label: 'YouTrack Base URL',
      placeholder: 'https://your-org.youtrack.cloud',
      secret: false,
    },
    {
      key: 'YOUTRACK_TOKEN',
      label: 'YouTrack Permanent Token',
      placeholder: 'perm:...',
      secret: true,
    },
  ],
  linear: [
    {
      key: 'LINEAR_BASE_URL',
      label: 'Linear API URL',
      placeholder: 'https://api.linear.app/graphql',
      secret: false,
    },
    {
      key: 'LINEAR_API_KEY',
      label: 'Linear API Key',
      placeholder: 'lin_api_...',
      secret: true,
    },
  ],
  azure_devops: [
    {
      key: 'ADO_ORG_URL',
      label: 'Azure DevOps Org URL',
      placeholder: 'https://dev.azure.com/your-org',
      secret: false,
    },
    {
      key: 'ADO_PAT',
      label: 'Azure DevOps PAT',
      placeholder: 'Paste personal access token',
      secret: true,
    },
  ],
};

const SOURCE_LABEL: Record<CredentialFieldStatus['source'], { text: string; className: string }> = {
  settings: { text: 'Saved in Settings', className: 'text-blue-700 font-medium' },
  env: { text: 'Server env', className: 'text-emerald-700 font-medium' },
  none: { text: 'Not set', className: 'text-slate-400' },
};

interface SettingsViewProps {
  config: AppConfig;
  envStatus: Record<string, boolean>;
  credentialStatus: Partial<CredentialStatusMap>;
  canManageConfig: boolean;
  readOnly: boolean;
  onSaveConfig: (next: AppConfig) => Promise<void>;
  onSaveCredentials: (updates: Partial<Record<UserCredentialKey, string | null>>) => Promise<void>;
}

export function SettingsView({
  config,
  envStatus,
  credentialStatus,
  canManageConfig,
  readOnly,
  onSaveConfig,
  onSaveCredentials,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AppConfig>(config);
  const [saving, setSaving] = useState(false);
  const [savingCreds, setSavingCreds] = useState(false);
  const [clearingKey, setClearingKey] = useState<UserCredentialKey | null>(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [credDraft, setCredDraft] = useState<Partial<Record<UserCredentialKey, string>>>({});
  const [revealedKeys, setRevealedKeys] = useState<Partial<Record<UserCredentialKey, boolean>>>({});
  const [addingModel, setAddingModel] = useState(false);
  const [newModel, setNewModel] = useState<{
    id: string;
    label: string;
    provider: AIProviderId;
    description: string;
    secretRefEnv: string;
    supportsVision: boolean;
    supportsPdf: boolean;
  }>({
    id: '',
    label: '',
    provider: 'openai',
    description: '',
    secretRefEnv: 'OPENAI_API_KEY',
    supportsVision: true,
    supportsPdf: false,
  });
  const disabled = readOnly || !canManageConfig;

  const ALL_CREDENTIAL_FIELDS: CredentialFieldMeta[] = [
    ...AI_CREDENTIAL_FIELDS,
    ...Object.values(TRACKER_CREDENTIAL_FIELDS).flat(),
  ];

  const buildPendingCredentialUpdates = (): Partial<Record<UserCredentialKey, string | null>> => {
    const updates: Partial<Record<UserCredentialKey, string | null>> = {};
    const allFields = [
      ...AI_CREDENTIAL_FIELDS,
      ...Object.values(TRACKER_CREDENTIAL_FIELDS).flat(),
    ];
    for (const field of allFields) {
      const raw = credDraft[field.key];
      if (raw === undefined) continue;
      const trimmed = raw.trim();
      if (!field.secret) {
        const currentValue = credentialStatus[field.key]?.value ?? '';
        if (trimmed && trimmed !== currentValue) {
          updates[field.key] = trimmed;
        }
      } else if (trimmed) {
        updates[field.key] = trimmed;
      }
    }
    return updates;
  };

  const clearLocalSecretInputs = (keys: UserCredentialKey[]) => {
    const secretKeys = new Set(
      [...AI_CREDENTIAL_FIELDS, ...Object.values(TRACKER_CREDENTIAL_FIELDS).flat()]
        .filter((f) => f.secret)
        .map((f) => f.key),
    );
    setCredDraft((prev) => {
      const next = { ...prev };
      for (const key of keys) {
        if (secretKeys.has(key)) {
          delete next[key];
        }
      }
      return next;
    });
  };

  const handleSaveCredentialsOnly = async () => {
    const updates = buildPendingCredentialUpdates();
    const keys = Object.keys(updates) as UserCredentialKey[];
    if (keys.length === 0) {
      setStatusMessage('Enter a new value or edit a URL/email before saving credentials.');
      return;
    }
    setSavingCreds(true);
    setStatusMessage(null);
    try {
      await onSaveCredentials(updates);
      clearLocalSecretInputs(keys);
      setStatusMessage('Credentials saved securely on the server.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save credentials.');
    } finally {
      setSavingCreds(false);
    }
  };

  const handleClearCredential = async (key: UserCredentialKey) => {
    const isSaved = Boolean(credentialStatus[key]?.configured);
    setCredDraft((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (!isSaved) return;
    setClearingKey(key);
    setStatusMessage(null);
    try {
      await onSaveCredentials({ [key]: null });
      setStatusMessage(`Cleared ${key}.`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : `Failed to clear ${key}.`);
    } finally {
      setClearingKey(null);
    }
  };

  const handleClearAll = async () => {
    const savedKeys = ALL_CREDENTIAL_FIELDS
      .filter((f) => credentialStatus[f.key]?.configured)
      .map((f) => f.key);
    const nextDraft: AppConfig = {
      ...draft,
      issueTracker: {
        ...draft.issueTracker,
        activeTool: '',
      },
    };
    setCredDraft({});
    setDraft(nextDraft);
    setClearingAll(true);
    setStatusMessage(null);
    try {
      if (savedKeys.length > 0) {
        const payload: Partial<Record<UserCredentialKey, string | null>> = {};
        for (const key of savedKeys) {
          payload[key] = null;
        }
        await onSaveCredentials(payload);
      }
      await onSaveConfig(nextDraft);
      setStatusMessage('Cleared all credentials and Issue Tracker selection. Enter your own values below.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to clear settings.');
    } finally {
      setClearingAll(false);
    }
  };

  const toggleModelEnabled = (modelId: string) => {
    const models = draft.ai.orgAllowedModels;
    const enabledCount = models.filter((m) => m.enabled !== false).length;
    const target = models.find((m) => m.id === modelId);
    if (!target) return;
    const currentlyEnabled = target.enabled !== false;
    if (currentlyEnabled && enabledCount <= 1) {
      setStatusMessage('At least one model must remain enabled in the organization catalog.');
      return;
    }
    const nextModels = models.map((m) =>
      m.id === modelId ? { ...m, enabled: !currentlyEnabled } : m,
    );
    const nextDefault =
      currentlyEnabled && draft.ai.defaultModelId === modelId
        ? (nextModels.find((m) => m.enabled !== false)?.id ?? draft.ai.defaultModelId)
        : draft.ai.defaultModelId;
    setDraft({
      ...draft,
      ai: { ...draft.ai, orgAllowedModels: nextModels, defaultModelId: nextDefault },
    });
  };

  const handleAddModel = () => {
    const id = newModel.id.trim();
    const label = newModel.label.trim();
    if (!id || !label) {
      setStatusMessage('Enter both a Model ID and display name.');
      return;
    }
    if (draft.ai.orgAllowedModels.some((m) => m.id === id)) {
      setStatusMessage(`Model "${id}" is already in the organization catalog.`);
      return;
    }
    const entry: AIModelOption = {
      id,
      label,
      provider: newModel.provider,
      description: newModel.description.trim() || undefined,
      secretRefEnv:
        newModel.secretRefEnv.toUpperCase().replace(/[^A-Z0-9_]/g, '') || 'OPENAI_API_KEY',
      supportsVision: newModel.supportsVision,
      supportsPdf: newModel.supportsPdf,
      runtimeAvailable:
        newModel.provider === 'gemini' && (id === 'gemini-helium' || id === 'gemini-3.5-flash-lite'),
      enabled: true,
    };
    setDraft({
      ...draft,
      ai: { ...draft.ai, orgAllowedModels: [...draft.ai.orgAllowedModels, entry] },
    });
    setNewModel({
      id: '',
      label: '',
      provider: 'openai',
      description: '',
      secretRefEnv: 'OPENAI_API_KEY',
      supportsVision: true,
      supportsPdf: false,
    });
    setAddingModel(false);
    setStatusMessage(`Added "${label}" to draft catalog — click Save Changes to apply.`);
  };

  const handleRemoveModel = (modelId: string) => {
    if (draft.ai.orgAllowedModels.length <= 1) {
      setStatusMessage('At least one model must remain in the organization catalog.');
      return;
    }
    const nextModels = draft.ai.orgAllowedModels.filter((m) => m.id !== modelId);
    const nextDefault =
      draft.ai.defaultModelId === modelId
        ? (nextModels.find((m) => m.enabled !== false)?.id ?? nextModels[0].id)
        : draft.ai.defaultModelId;
    setDraft({
      ...draft,
      ai: { ...draft.ai, orgAllowedModels: nextModels, defaultModelId: nextDefault },
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      await onSaveConfig(draft);
      const updates = buildPendingCredentialUpdates();
      const credKeys = Object.keys(updates) as UserCredentialKey[];
      if (credKeys.length > 0) {
        await onSaveCredentials(updates);
        clearLocalSecretInputs(credKeys);
        setStatusMessage('Configuration and credentials saved.');
      } else {
        setStatusMessage('Configuration saved.');
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setSaving(false);
    }
  };

  const activeTool = draft.issueTracker.activeTool;
  const activeTracker = activeTool ? draft.issueTracker.tools[activeTool] : undefined;
  const activeTrackerFields = activeTool ? TRACKER_CREDENTIAL_FIELDS[activeTool] : [];
  const activeTrackerReady =
    activeTrackerFields.length > 0 &&
    activeTrackerFields.every(
      (field) => Boolean(credentialStatus[field.key]?.configured ?? envStatus[field.key]),
    );
  const pendingCredCount = Object.keys(buildPendingCredentialUpdates()).length;
  const hasAnyClearable =
    Boolean(activeTool) ||
    ALL_CREDENTIAL_FIELDS.some(
      (f) => Boolean(credentialStatus[f.key]?.configured || (credDraft[f.key] ?? '').length > 0),
    );

  const renderCredentialField = (field: CredentialFieldMeta) => {
    const status = credentialStatus[field.key];
    const source: CredentialFieldStatus['source'] = status?.source ?? (envStatus[field.key] ? 'settings' : 'none');
    const sourceMeta = SOURCE_LABEL[source];
    const isRevealed = Boolean(revealedKeys[field.key]);
    const inputValue = credDraft[field.key] ?? '';
    const hasValueToClear = Boolean(status?.configured || inputValue.length > 0);
    const inputPlaceholder = status?.configured
      ? field.secret && status.hint
        ? `Saved (${status.hint}) — leave blank to keep or clear`
        : status.value
          ? `Saved (${status.value}) — enter new value or clear`
          : 'Saved — enter new value or clear'
      : field.placeholder;

    return (
      <div key={field.key} className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`cred-${field.key}`}
            className="text-xs font-medium text-slate-700 flex items-center gap-2 min-w-0"
          >
            <span className="truncate">{field.label}</span>
            <span className="font-mono text-[10px] text-slate-400 hidden sm:inline">
              {field.key}
            </span>
          </label>
          <div className="flex items-center gap-2 shrink-0 text-[11px]">
            <span className={sourceMeta.className}>{sourceMeta.text}</span>
            {hasValueToClear && !disabled && (
              <button
                type="button"
                disabled={clearingKey === field.key || clearingAll}
                onClick={() => void handleClearCredential(field.key)}
                title={`Clear ${field.key}`}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-red-600 disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
        <div className="relative flex items-center">
          <input
            id={`cred-${field.key}`}
            type={field.secret && !isRevealed ? 'password' : 'text'}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            value={inputValue}
            placeholder={inputPlaceholder}
            onChange={(e) =>
              setCredDraft((prev) => ({ ...prev, [field.key]: e.target.value }))
            }
            className={`w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 placeholder:font-sans placeholder:text-slate-400 disabled:bg-slate-100 ${
              field.secret ? 'pr-9' : ''
            }`}
          />
          {field.secret && (
            <button
              type="button"
              disabled={disabled}
              aria-label={isRevealed ? `Hide ${field.label}` : `Show ${field.label}`}
              onClick={() =>
                setRevealedKeys((prev) => ({ ...prev, [field.key]: !prev[field.key] }))
              }
              className="absolute right-2 p-1 text-slate-400 hover:text-slate-700 disabled:opacity-40"
            >
              {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
        {field.helper && <p className="text-[11px] text-slate-500">{field.helper}</p>}
      </div>
    );
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Settings & Configuration
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Configure issue tracker integration, organization model catalog, and personal provider preferences backed by <span className="font-mono text-xs">config/app.config.json</span>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              triggerFileDownload(
                'app.config.json',
                JSON.stringify(draft, null, 2),
                'application/json',
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download JSON</span>
          </button>
          <button
            type="button"
            disabled={disabled || clearingAll || saving || savingCreds || !hasAnyClearable}
            onClick={() => void handleClearAll()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-red-50 hover:text-red-700 hover:border-red-200 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{clearingAll ? 'Clearing…' : 'Clear All'}</span>
          </button>
          <button
            type="button"
            disabled={disabled || saving || savingCreds || clearingAll}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving…' : 'Save Changes'}</span>
          </button>
        </div>
      </div>

      {!canManageConfig && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-4 py-3">
          Read-only view: switch to the <strong>Admin</strong> role in the sidebar to edit global configuration and organization model allowances.
        </div>
      )}

      {statusMessage && (
        <div className="text-xs text-slate-800 bg-slate-100 border border-slate-200 rounded-md px-4 py-2.5">
          {statusMessage}
        </div>
      )}

      {/* Issue Tracker Configuration */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Issue Tracker Integration
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Select the target tracking tool for the Submit button and inspect how Kinex hierarchy levels map to external issue types.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="tracker-tool-select" className="block text-xs font-medium text-slate-700 mb-1">
              Active Issue Tracker
            </label>
            <select
              id="tracker-tool-select"
              disabled={disabled}
              value={draft.issueTracker.activeTool}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  issueTracker: {
                    ...draft.issueTracker,
                    activeTool: e.target.value as IssueTrackerId | '',
                  },
                })
              }
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-100"
            >
              <option value="">Select an issue tracker…</option>
              {Object.values(draft.issueTracker.tools).map((tool) => (
                <option key={tool.id} value={tool.id}>
                  {tool.displayName}
                </option>
              ))}
            </select>
          </div>
          <div className="text-xs text-slate-600 flex flex-col justify-end pb-1">
            {activeTracker ? (
              <>
                <div>
                  Server secret reference:{' '}
                  <span className="font-mono text-slate-800">{activeTracker.tokenEnvVar}</span>
                </div>
                <div className="mt-1">
                  Status:{' '}
                  <span className={activeTrackerReady ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                    {activeTrackerReady
                      ? 'Connected (Settings)'
                      : 'Credentials not complete — enter values below'}
                  </span>
                </div>
              </>
            ) : (
              <div>
                Status: <span className="text-slate-500">No issue tracker selected</span>
              </div>
            )}
          </div>
        </div>

        {activeTracker && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
            {Object.entries(activeTracker.issueTypeMapping).map(([source, target]) => (
              <div key={source} className="text-xs">
                <div className="text-slate-500">{source}</div>
                <div className="font-mono font-medium text-slate-900 mt-0.5">{target}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* API Keys & Issue Tracker Credentials */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-2.5 flex-1 min-w-0">
            <KeyRound className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                API Keys &amp; Integrations
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                No credentials are loaded by default. Enter your own AI provider keys
                {activeTracker ? ` and ${activeTracker.displayName} connection details` : ' and issue tracker connection details'} here, or click <strong>Clear All</strong> at the top to reset everything.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={disabled || savingCreds || saving || clearingAll || pendingCredCount === 0}
            onClick={() => void handleSaveCredentialsOnly()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {savingCreds
                ? 'Saving…'
                : pendingCredCount > 0
                  ? `Save Credentials (${pendingCredCount})`
                  : 'Save Credentials'}
            </span>
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-3">
              {activeTracker ? `${activeTracker.displayName} Connection` : 'Issue Tracker Connection'}
            </h3>
            {activeTracker ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {activeTrackerFields.map((field) => renderCredentialField(field))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 border border-dashed border-slate-200 rounded-md px-3.5 py-3 bg-slate-50/70">
                Select an issue tracker in <strong>Issue Tracker Integration</strong> above to enter its connection details.
              </p>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-3">
              AI Provider Keys
            </h3>
            <div className="grid grid-cols-1 gap-4">
              {AI_CREDENTIAL_FIELDS.map((field) => renderCredentialField(field))}
            </div>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 pt-3 border-t border-slate-100">
          Security note: API keys and tokens are stored server-side only, never returned raw to the browser, and excluded from JSON exports. On AWS Lambda, saved values live in ephemeral container storage (<span className="font-mono">/tmp</span>) and reset on cold starts.
        </p>
      </section>

      {/* Enterprise AI Model Catalog */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Organization AI Model Catalog
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose which models appear in the model picker for Enterprise SSO users. Credits are billed directly by your organization and never stored here.
            </p>
          </div>
          {!disabled && (
            <button
              type="button"
              onClick={() => setAddingModel((open) => !open)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {addingModel ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{addingModel ? 'Cancel' : 'Add model'}</span>
            </button>
          )}
        </div>

        {addingModel && !disabled && (
          <div className="border border-slate-200 bg-slate-50/70 rounded-md p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="new-model-id" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Model ID
                </label>
                <input
                  id="new-model-id"
                  type="text"
                  placeholder="gpt-4.1"
                  value={newModel.id}
                  onChange={(e) => setNewModel({ ...newModel, id: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="new-model-label" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Display name
                </label>
                <input
                  id="new-model-label"
                  type="text"
                  placeholder="GPT-4.1"
                  value={newModel.label}
                  onChange={(e) => setNewModel({ ...newModel, label: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="new-model-provider" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Provider
                </label>
                <select
                  id="new-model-provider"
                  value={newModel.provider}
                  onChange={(e) => {
                    const provider = e.target.value as AIProviderId;
                    setNewModel({
                      ...newModel,
                      provider,
                      secretRefEnv:
                        provider === 'openai'
                          ? 'OPENAI_API_KEY'
                          : provider === 'anthropic'
                            ? 'ANTHROPIC_API_KEY'
                            : 'GEMINI_API_KEY',
                    });
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                >
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Gemini</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="new-model-desc" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Description (optional)
                </label>
                <input
                  id="new-model-desc"
                  type="text"
                  placeholder="General-purpose reasoning & requirements extraction"
                  value={newModel.description}
                  onChange={(e) => setNewModel({ ...newModel, description: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="new-model-secret" className="block text-[11px] font-medium text-slate-700 mb-1">
                  Server secret reference
                </label>
                <input
                  id="new-model-secret"
                  type="text"
                  value={newModel.secretRefEnv}
                  onChange={(e) =>
                    setNewModel({
                      ...newModel,
                      secretRefEnv: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''),
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newModel.supportsVision}
                    onChange={(e) => setNewModel({ ...newModel, supportsVision: e.target.checked })}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  <span>Vision</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newModel.supportsPdf}
                    onChange={(e) => setNewModel({ ...newModel, supportsPdf: e.target.checked })}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  <span>PDF</span>
                </label>
              </div>
              <button
                type="button"
                onClick={handleAddModel}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800"
              >
                Add to catalog
              </button>
            </div>
          </div>
        )}

        <div className="divide-y divide-slate-100 border border-slate-200 rounded-md overflow-hidden">
          {draft.ai.orgAllowedModels.map((model) => {
            const configured = envStatus[model.secretRefEnv];
            const isEnabled = model.enabled !== false;
            return (
              <div
                key={model.id}
                className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs transition-colors ${
                  isEnabled ? 'bg-white' : 'bg-slate-50/70 opacity-75'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <input
                    type="checkbox"
                    aria-label={`Enable ${model.label} in organization model picker`}
                    disabled={disabled}
                    checked={isEnabled}
                    onChange={() => toggleModelEnabled(model.id)}
                    className="mt-1 rounded border-slate-300 text-blue-700 disabled:opacity-50"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 flex items-center gap-2">
                      <span className="truncate">{model.label}</span>
                      {!isEnabled && (
                        <span className="text-[10px] font-medium text-slate-500">Hidden</span>
                      )}
                    </div>
                    <div className="text-slate-500 font-mono mt-0.5 truncate">
                      {model.id} · {model.provider} · {model.supportsVision ? 'Vision' : 'Text only'}
                      {model.supportsPdf ? ' · PDF' : ''} · Secret: {model.secretRefEnv}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className={configured ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                    {configured ? 'Ready' : 'Key unset'}
                  </span>
                  <button
                    type="button"
                    disabled={disabled || !isEnabled}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        ai: { ...draft.ai, defaultModelId: model.id },
                      })
                    }
                    className={`px-2.5 py-1 rounded border text-[11px] font-medium whitespace-nowrap ${
                      draft.ai.defaultModelId === model.id
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    } disabled:opacity-50`}
                  >
                    {draft.ai.defaultModelId === model.id ? 'Default' : 'Set default'}
                  </button>
                  {!disabled && draft.ai.orgAllowedModels.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove ${model.label}`}
                      onClick={() => handleRemoveModel(model.id)}
                      className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Personal AI Provider Configuration (secret references only, no raw keys) */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Personal Model Subscription Settings
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              For individual OAuth use, select your preferred AI provider, model ID, and secret reference name. Enter your key values in <strong>API Keys &amp; Integrations</strong> above. No subscription payments are handled by Kinex.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="personal-provider" className="block text-xs font-medium text-slate-700 mb-1">
              Provider
            </label>
            <select
              id="personal-provider"
              disabled={disabled}
              value={draft.ai.personalProfile.provider}
              onChange={(e) => {
                const provider = e.target.value as AIProviderId;
                const defaultRef =
                  provider === 'openai'
                    ? 'OPENAI_API_KEY'
                    : provider === 'anthropic'
                      ? 'ANTHROPIC_API_KEY'
                      : 'GEMINI_API_KEY';
                setDraft({
                  ...draft,
                  ai: {
                    ...draft.ai,
                    personalProfile: {
                      ...draft.ai.personalProfile,
                      provider,
                      secretRefName: defaultRef,
                    },
                  },
                });
              }}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-800 disabled:bg-slate-100"
            >
              <option value="gemini">Gemini</option>
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
            </select>
          </div>
          <div>
            <label htmlFor="personal-model-id" className="block text-xs font-medium text-slate-700 mb-1">
              Model ID
            </label>
            <input
              id="personal-model-id"
              type="text"
              disabled={disabled}
              value={draft.ai.personalProfile.modelId}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  ai: {
                    ...draft.ai,
                    personalProfile: {
                      ...draft.ai.personalProfile,
                      modelId: e.target.value,
                    },
                  },
                })
              }
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-800 disabled:bg-slate-100"
            />
          </div>
          <div>
            <label htmlFor="personal-secret-ref" className="block text-xs font-medium text-slate-700 mb-1">
              Server secret reference
            </label>
            <input
              id="personal-secret-ref"
              type="text"
              disabled={disabled}
              value={draft.ai.personalProfile.secretRefName}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  ai: {
                    ...draft.ai,
                    personalProfile: {
                      ...draft.ai.personalProfile,
                      secretRefName: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''),
                    },
                  },
                })
              }
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-800 disabled:bg-slate-100"
            />
          </div>
        </div>
      </section>
    </div>
  );
}
