import { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  RefreshCw,
  UserCheck,
  X,
} from 'lucide-react';
import type { JiraIssueDetail, JiraIssuesFetchResult } from '../../../shared/types';

interface JiraIssuesModalProps {
  title: string;
  loading: boolean;
  error: string | null;
  data: JiraIssuesFetchResult | null;
  onRefresh: () => void;
  onClose: () => void;
}

const STATUS_CLASS: Record<JiraIssueDetail['statusCategory'], string> = {
  done: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  indeterminate: 'bg-blue-50 text-blue-800 border-blue-200',
  new: 'bg-slate-100 text-slate-700 border-slate-200',
  unknown: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function JiraIssuesModal({
  title,
  loading,
  error,
  data,
  onRefresh,
  onClose,
}: JiraIssuesModalProps) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-lg border border-slate-200 shadow-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 truncate">
              {title}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live snapshot fetched via the server&apos;s JIRA API token (no separate JIRA sign-in required).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              aria-label="Close JIRA viewer"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Authenticated JIRA Account Banner */}
        {data && (
          <div className="px-5 py-2.5 bg-blue-50/70 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <UserCheck className="w-4 h-4 text-blue-700 shrink-0" />
              <span className="truncate">
                Fetched under JIRA account:{' '}
                <strong className="font-semibold">{data.account.displayName}</strong>
                {data.account.email && data.account.email !== data.account.displayName && (
                  <span className="font-mono text-[11px] text-blue-800 ml-1">
                    ({data.account.email})
                  </span>
                )}
              </span>
            </div>
            <div className="text-[11px] text-blue-800/90 font-mono shrink-0 truncate">
              {data.account.baseUrl}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading && !data && (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
              <span>Loading issues from JIRA…</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>{error}</div>
            </div>
          )}

          {data && data.missingKeys.length > 0 && (
            <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Not found or inaccessible under this account:{' '}
                <span className="font-mono font-medium">{data.missingKeys.join(', ')}</span>
              </span>
            </div>
          )}

          {data && data.issues.length === 0 && !error && (
            <div className="py-12 text-center text-sm text-slate-500">
              No matching JIRA issues were returned for these keys.
            </div>
          )}

          {data && data.issues.length > 0 && (
            <div className="border border-slate-200 rounded-md divide-y divide-slate-100 overflow-hidden">
              {data.issues.map((issue) => {
                const expanded = expandedKey === issue.key;
                const safeBrowseUrl = /^https:\/\//i.test(issue.browseUrl)
                  ? issue.browseUrl
                  : undefined;

                return (
                  <div key={issue.key} className="bg-white">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors">
                      <button
                        type="button"
                        onClick={() => setExpandedKey(expanded ? null : issue.key)}
                        aria-expanded={expanded}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        {expanded ? (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span className="font-mono text-xs font-semibold text-blue-700 shrink-0">
                          {issue.key}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500 shrink-0 hidden sm:inline">
                          {issue.issueType}
                        </span>
                        <span className="text-xs font-medium text-slate-900 truncate">
                          {issue.summary}
                        </span>
                      </button>

                      <div className="flex items-center gap-2.5 shrink-0 text-[11px]">
                        <span
                          className={`px-2 py-0.5 rounded border font-medium whitespace-nowrap ${
                            STATUS_CLASS[issue.statusCategory]
                          }`}
                        >
                          {issue.status}
                        </span>
                        <span className="text-slate-500 hidden md:inline whitespace-nowrap">
                          {issue.assignee}
                        </span>
                        {safeBrowseUrl && (
                          <a
                            href={safeBrowseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open in JIRA (requires JIRA login)"
                            className="inline-flex items-center gap-1 text-slate-500 hover:text-blue-700"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    {expanded && (
                      <div className="px-10 pb-4 pt-1 bg-slate-50/60 border-t border-slate-100 space-y-2.5 text-xs">
                        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-slate-600">
                          <span>
                            <strong className="text-slate-800">Type:</strong> {issue.issueType}
                          </span>
                          <span>
                            <strong className="text-slate-800">Priority:</strong> {issue.priority}
                          </span>
                          <span>
                            <strong className="text-slate-800">Assignee:</strong> {issue.assignee}
                          </span>
                          <span>
                            <strong className="text-slate-800">Reporter:</strong> {issue.reporter}
                          </span>
                          {issue.updated && (
                            <span>
                              <strong className="text-slate-800">Updated:</strong>{' '}
                              {new Date(issue.updated).toLocaleString()}
                            </span>
                          )}
                        </div>

                        {issue.description ? (
                          <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">
                            {issue.description}
                          </p>
                        ) : (
                          <p className="text-slate-400 italic">No description in JIRA.</p>
                        )}

                        {issue.labels.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {issue.labels.map((label) => (
                              <span
                                key={label}
                                className="px-2 py-0.5 text-[10px] font-mono bg-slate-100 border border-slate-200 rounded text-slate-600"
                              >
                                {label}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 shrink-0">
          <span>
            {data
              ? `${data.issues.length} issue${data.issues.length === 1 ? '' : 's'} · Fetched ${new Date(data.fetchedAt).toLocaleTimeString()}`
              : 'Uses read-only server proxy'}
          </span>
          <span>
            External links open JIRA directly and require a JIRA login.
          </span>
        </div>
      </div>
    </div>
  );
}
