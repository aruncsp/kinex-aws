import {
  ArrowRight,
  CheckCircle2,
  Circle,
  ExternalLink,
  FileUp,
  FolderKanban,
  KeyRound,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  AppConfig,
  CredentialStatusMap,
  IssueTrackerId,
  UserCredentialKey,
  UserRole,
} from '../../../shared/types';

interface HelpViewProps {
  config: AppConfig;
  envStatus: Record<string, boolean>;
  credentialStatus: Partial<CredentialStatusMap>;
  userRole: UserRole;
  onOpenSettings: () => void;
  onOpenWorkspace: () => void;
}

const TRACKER_REQUIRED_KEYS: Record<IssueTrackerId, UserCredentialKey[]> = {
  jira: ['JIRA_BASE_URL', 'JIRA_USER_EMAIL', 'JIRA_API_TOKEN'],
  youtrack: ['YOUTRACK_BASE_URL', 'YOUTRACK_TOKEN'],
  linear: ['LINEAR_BASE_URL', 'LINEAR_API_KEY'],
  azure_devops: ['ADO_ORG_URL', 'ADO_PAT'],
};

const OTHER_TRACKERS: Array<{ name: string; keys: string; exampleUrl: string }> = [
  {
    name: 'YouTrack',
    keys: 'YOUTRACK_BASE_URL, YOUTRACK_TOKEN',
    exampleUrl: 'https://your-org.youtrack.cloud',
  },
  {
    name: 'Linear',
    keys: 'LINEAR_BASE_URL, LINEAR_API_KEY',
    exampleUrl: 'https://api.linear.app/graphql',
  },
  {
    name: 'Azure DevOps',
    keys: 'ADO_ORG_URL, ADO_PAT',
    exampleUrl: 'https://dev.azure.com/your-org',
  },
];

export function HelpView({
  config,
  envStatus,
  credentialStatus,
  userRole,
  onOpenSettings,
  onOpenWorkspace,
}: HelpViewProps) {
  const activeTool = config.issueTracker.activeTool;
  const activeTracker = activeTool ? config.issueTracker.tools[activeTool] : undefined;
  const trackerKeys = activeTool ? TRACKER_REQUIRED_KEYS[activeTool] : [];
  const trackerDisplayName = activeTracker?.displayName ?? 'Issue Tracker';

  const isKeyConfigured = (key: UserCredentialKey): boolean =>
    Boolean(credentialStatus[key]?.configured ?? envStatus[key]);

  const defaultModel =
    config.ai.orgAllowedModels.find((m) => m.id === config.ai.defaultModelId) ??
    config.ai.orgAllowedModels[0];

  const aiKeyName = defaultModel?.secretRefEnv ?? 'AI_API_KEY';
  const aiReady = Boolean(
    credentialStatus[aiKeyName as UserCredentialKey]?.configured ?? envStatus[aiKeyName],
  );
  const trackerReady = trackerKeys.length > 0 && trackerKeys.every(isKeyConfigured);
  const canSubmit = userRole === 'admin' || userRole === 'manager';

  const checklist = [
    {
      label: `AI model key (${aiKeyName})`,
      ready: aiReady,
      detail: aiReady
        ? `Ready for ${defaultModel?.label ?? 'default model'}.`
        : 'Add your key in Settings → API Keys & Integrations.',
    },
    {
      label: `${trackerDisplayName} connection`,
      ready: trackerReady,
      detail: !activeTracker
        ? 'Select an issue tracker in Settings → Issue Tracker Integration.'
        : trackerReady
          ? `All ${trackerKeys.length} required fields are configured.`
          : `Missing: ${trackerKeys.filter((k) => !isKeyConfigured(k)).join(', ')}.`,
    },
    {
      label: `${trackerDisplayName} Project / Space & Key`,
      ready: null,
      detail: 'Create a project in your tracker and enter its uppercase Project Key (e.g. PLAT) in the Workspace top bar.',
    },
    {
      label: 'Role permissions',
      ready: canSubmit,
      detail:
        userRole === 'admin'
          ? 'Admin: can edit Settings, analyze PRDs, and submit issues.'
          : userRole === 'manager'
            ? 'Manager: can analyze PRDs and submit issues (Settings is read-only).'
            : 'User: can analyze, edit, and export; Admin or Manager is required to submit issues.',
    },
  ];

  const maxMb = config.app.maxUploadSizeMb;
  const extList = config.app.allowedExtensions.join(', ');

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Getting Started &amp; Prerequisites
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Set up your AI model key and issue tracker account before analyzing PRDs and syncing work items.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <span>Open Settings</span>
          </button>
          <button
            type="button"
            onClick={onOpenWorkspace}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 whitespace-nowrap"
          >
            <span>Go to Workspace</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live Prerequisites Checklist */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Prerequisite Checklist
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Live status based on your current server configuration and active role.
          </p>
        </div>
        <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
          {checklist.map((item) => (
            <div key={item.label} className="flex items-start gap-3 px-4 py-3 text-xs">
              {item.ready === true ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{item.label}</span>
                  <span
                    className={
                      item.ready === true
                        ? 'text-emerald-700 font-medium'
                        : item.ready === false
                          ? 'text-amber-700 font-medium'
                          : 'text-slate-500'
                    }
                  >
                    {item.ready === true ? 'Configured' : item.ready === false ? 'Action needed' : 'Per PRD'}
                  </span>
                </div>
                <p className="text-slate-600 mt-0.5">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Step 1: AI Model & API Key */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <KeyRound className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              1. AI Model &amp; API Key
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Required to parse uploaded PRDs and architecture diagrams into structured hierarchies.
            </p>
          </div>
        </div>

        <ol className="list-decimal list-inside space-y-2 text-xs text-slate-700 leading-relaxed">
          <li>
            Sign in to your chosen AI model provider&apos;s developer console and generate an API key (ensure your account or organization has active quota and billing enabled).
          </li>
          <li>
            Open <strong>Settings → API Keys &amp; Integrations → AI Provider Keys</strong>, paste your key into the field matching your selected model (currently <span className="font-mono text-slate-900">{aiKeyName}</span>), and click <strong>Save Credentials</strong>.
          </li>
          <li>
            Choose which models are available in the workspace and set the default model under <strong>Settings → Organization AI Model Catalog</strong>. Multimodal models are recommended if you plan to attach architecture diagrams or PDFs.
          </li>
        </ol>
      </section>

      {/* Step 2: JIRA Cloud Account, Project/Space, API Token */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <FolderKanban className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              2. JIRA Cloud Account, Project / Space &amp; API Token
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Required to push generated EPICs, Capabilities, Features, and Stories directly into JIRA.
            </p>
          </div>
        </div>

        <ol className="list-decimal list-inside space-y-2 text-xs text-slate-700 leading-relaxed">
          <li>
            <strong>Create a JIRA Cloud site:</strong> Sign up or sign in at{' '}
            <a
              href="https://www.atlassian.com/software/jira"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-blue-700 hover:underline font-medium"
            >
              Atlassian JIRA Cloud
              <ExternalLink className="w-3 h-3" />
            </a>
            . Note your site URL (for example, <span className="font-mono text-slate-900">https://your-org.atlassian.net</span>).
          </li>
          <li>
            <strong>Create a Project / Space:</strong> In JIRA, create a Scrum or Kanban project (space) and record its uppercase{' '}
            <strong>Project Key</strong> (e.g., <span className="font-mono text-slate-900">PLAT</span>,{' '}
            <span className="font-mono text-slate-900">CORE</span>, or{' '}
            <span className="font-mono text-slate-900">ENG</span>). Ensure your account has permission to create and edit issues in that project.
          </li>
          <li>
            <strong>Check issue types:</strong> Make sure the project supports the issue types mapped in{' '}
            <strong>Settings → Issue Tracker Integration</strong> (default: <span className="font-mono">Epic</span>,{' '}
            <span className="font-mono">Capability</span>, <span className="font-mono">Feature</span>,{' '}
            <span className="font-mono">Story</span>). If a type is missing in your project, Kinex falls back to available project types.
          </li>
          <li>
            <strong>Generate an API token:</strong> Go to{' '}
            <a
              href="https://id.atlassian.com/manage-profile/security/api-tokens"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-blue-700 hover:underline font-medium"
            >
              Atlassian Account API Tokens
              <ExternalLink className="w-3 h-3" />
            </a>
            , click <strong>Create API token</strong>, copy it immediately, and save these three values in{' '}
            <strong>Settings → API Keys &amp; Integrations → JIRA Connection</strong>:
          </li>
        </ol>

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2 px-3 font-medium">Setting Field</th>
                <th className="py-2 px-3 font-medium">Example Value</th>
                <th className="py-2 px-3 font-medium">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              <tr>
                <td className="py-2 px-3 font-mono text-slate-900">JIRA_BASE_URL</td>
                <td className="py-2 px-3 font-mono">https://your-org.atlassian.net</td>
                <td className="py-2 px-3">No trailing slash needed</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-mono text-slate-900">JIRA_USER_EMAIL</td>
                <td className="py-2 px-3 font-mono">you@company.com</td>
                <td className="py-2 px-3">Must match the token owner</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-mono text-slate-900">JIRA_API_TOKEN</td>
                <td className="py-2 px-3 font-mono">ATATT3xFfGF0...</td>
                <td className="py-2 px-3">Stored server-side &amp; masked</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="pt-2 border-t border-slate-100 space-y-2">
          <h3 className="text-xs font-semibold text-slate-800">Using another issue tracker?</h3>
          <p className="text-xs text-slate-600">
            Switch the <strong>Active Issue Tracker</strong> in <strong>Settings</strong> to reveal its fields:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {OTHER_TRACKERS.map((tracker) => (
              <div key={tracker.name} className="border border-slate-200 rounded-md p-3 bg-slate-50/50">
                <div className="font-semibold text-slate-900">{tracker.name}</div>
                <div className="font-mono text-[11px] text-slate-600 mt-1 break-all">
                  {tracker.keys}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">{tracker.exampleUrl}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Step 3: Workflow Overview */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <Sparkles className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              3. Quick Workflow
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              From requirements document to synced tracker hierarchy in four steps.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="border border-slate-200 rounded-md p-4 space-y-1">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <FileUp className="w-3.5 h-3.5 text-slate-600" />
              <span>1. Upload PRD &amp; diagrams</span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              In <strong>Workspace</strong>, upload or paste requirements ({extList}, up to {maxMb} MB per file). Attach architecture diagrams so the model can extract system findings.
            </p>
          </div>
          <div className="border border-slate-200 rounded-md p-4 space-y-1">
            <div className="font-semibold text-slate-900">2. Analyze with AI</div>
            <p className="text-slate-600 leading-relaxed">
              Pick a model and click <strong>Analyze Requirements</strong> to generate a structured{' '}
              <span className="font-mono">EPIC → Capability → Feature → Story</span> backlog with acceptance criteria and story points.
            </p>
          </div>
          <div className="border border-slate-200 rounded-md p-4 space-y-1">
            <div className="font-semibold text-slate-900">3. Refine or export</div>
            <p className="text-slate-600 leading-relaxed">
              Click any node to edit fields in the inspector, drag-and-drop to remap parents or levels, or export the hierarchy to JSON, CSV, or Markdown.
            </p>
          </div>
          <div className="border border-slate-200 rounded-md p-4 space-y-1">
            <div className="font-semibold text-slate-900">4. Submit &amp; track syncs</div>
            <p className="text-slate-600 leading-relaxed">
              Enter your uppercase <strong>Project Key</strong> in the top bar, check the items to sync, and click <strong>Submit to {trackerDisplayName}</strong>. Re-running updates edited items in place and logs every run in <strong>Sync Ledger</strong>.
            </p>
          </div>
        </div>
      </section>

      {/* Troubleshooting & Security */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
          <h2 className="font-display text-base font-semibold text-slate-900">
            Security &amp; Troubleshooting
          </h2>
        </div>
        <ul className="list-disc list-inside space-y-1.5 text-xs text-slate-600 leading-relaxed">
          <li>
            <strong>Secret handling:</strong> API keys and tokens entered in Settings are stored server-side only, never returned raw to the browser, and excluded from JSON config downloads.
          </li>
          <li>
            <strong>Serverless persistence:</strong> No credentials are loaded by default — enter your own values in <strong>Settings</strong>. When deployed on AWS Lambda, values saved in Settings reside in temporary container storage (<span className="font-mono">/tmp</span>) and reset on cold starts.
          </li>
          <li>
            <strong>JIRA 401 / 403 errors:</strong> Confirm <span className="font-mono">JIRA_USER_EMAIL</span> matches the Atlassian account that created the token, <span className="font-mono">JIRA_BASE_URL</span> has no extra path, and the user has Create/Edit Issues permission in that project.
          </li>
          <li>
            <strong>Project Key rejected:</strong> Must start with a letter and use 2–15 uppercase letters, numbers, or underscores (e.g., <span className="font-mono">PLAT</span> or <span className="font-mono">APP_2</span>).
          </li>
          <li>
            <strong>AI credit lock:</strong> When provider or organization credits are exhausted, the workspace switches to read-only mode so existing PRDs and synced items remain viewable without losing work.
          </li>
        </ul>
      </section>
    </div>
  );
}
