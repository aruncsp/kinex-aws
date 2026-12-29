import { useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import type { SyncLogEntry } from '../../../shared/types';

interface SyncLedgerViewProps {
  logs: SyncLogEntry[];
  onViewJiraIssues?: (keys: string[], title: string) => void;
}

export function SyncLedgerView({ logs, onViewJiraIssues }: SyncLedgerViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(logs[0]?.id ?? null);

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Issue Tracker Sync Ledger
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Every submission computes deterministic content hashes against saved issue mappings to prevent duplicate tickets and update edited items in place.
        </p>
      </div>

      {logs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-800">No tracker sync runs yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Enter a Project Key in the Workspace header and submit your hierarchy to record a reconciliation run.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200 overflow-hidden">
          {logs.map((entry) => {
            const expanded = expandedId === entry.id;
            return (
              <div key={entry.id}>
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : entry.id)}
                  aria-expanded={expanded}
                  className="w-full flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-slate-50 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {expanded ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <span className="font-mono">{entry.projectKey}</span>
                        <span className="text-slate-400 font-normal">·</span>
                        <span className="uppercase text-xs font-mono text-slate-700">{entry.tool}</span>
                        <span className="text-slate-400 font-normal">·</span>
                        <span className="text-xs font-normal text-slate-500">
                          {entry.mode === 'live' ? 'Live API' : 'Sandbox Sync'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                        {new Date(entry.timestamp).toLocaleString()} · {entry.actorName} ({entry.actorRole})
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums shrink-0">
                    <span className="text-emerald-700">{entry.createdCount} created</span>
                    <span className="text-amber-700">{entry.updatedCount} updated</span>
                    <span className="text-slate-500">{entry.unchangedCount} unchanged</span>
                  </div>
                </button>

                {expanded && (
                  <div className="border-t border-slate-100 bg-slate-50/60 overflow-x-auto">
                    {onViewJiraIssues && entry.tool === 'jira' && entry.mode === 'live' && entry.results.length > 0 && (
                      <div className="px-5 py-2.5 border-b border-slate-200/70 bg-white flex items-center justify-between gap-3">
                        <span className="text-[11px] text-slate-600">
                          Inspect live status, assignee, and details from JIRA without signing in.
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onViewJiraIssues(
                              entry.results.map((r) => r.trackerKey),
                              `JIRA Issues · ${entry.projectKey}`,
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>View in JIRA ({entry.results.length})</span>
                        </button>
                      </div>
                    )}
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 font-medium">
                          <th className="py-2 px-5">Tracker Key</th>
                          <th className="py-2 px-3">Type</th>
                          <th className="py-2 px-3">Summary</th>
                          <th className="py-2 px-3">Action</th>
                          <th className="py-2 px-5 text-right">Fingerprint</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {entry.results.map((r) => (
                          <tr key={`${entry.id}-${r.itemId}`}>
                            <td className="py-2 px-5 font-mono font-semibold text-slate-900">
                              {r.trackerKey}
                            </td>
                            <td className="py-2 px-3 text-slate-600">{r.type}</td>
                            <td className="py-2 px-3 text-slate-800">{r.title}</td>
                            <td className="py-2 px-3 font-medium capitalize text-slate-700">
                              {r.action === 'created' && <span className="text-emerald-700">Created</span>}
                              {r.action === 'updated' && <span className="text-amber-700">Updated</span>}
                              {r.action === 'unchanged' && <span className="text-slate-500">Unchanged</span>}
                            </td>
                            <td className="py-2 px-5 text-right font-mono text-slate-400">
                              {r.contentHash}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
