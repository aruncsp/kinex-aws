import { Trash2, FolderOpen } from 'lucide-react';
import type { DocumentRecord } from '../../../shared/types';
import { countItemsByType, totalStoryPoints } from '../../../shared/hierarchy';
import { formatBytes } from '../../../shared/validation';

interface SavedDocumentsViewProps {
  documents: DocumentRecord[];
  activeDocumentId: string;
  onOpen: (doc: DocumentRecord) => void;
  onDelete: (id: string) => void;
  readOnly: boolean;
  canDelete: boolean;
}

export function SavedDocumentsView({
  documents,
  activeDocumentId,
  onOpen,
  onDelete,
  readOnly,
  canDelete,
}: SavedDocumentsViewProps) {
  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Saved Requirement Documents
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          View previously analyzed PRD hierarchies, project keys, and tracker sync timestamps. Remains accessible in read-only mode if AI credits are exhausted.
        </p>
      </div>

      {documents.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-800">No saved requirement documents yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Upload a PRD or enter requirements in the Workspace to create and save your first hierarchy.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Document</th>
                  <th className="py-3 px-4">Project Key</th>
                  <th className="py-3 px-4">Breakdown</th>
                  <th className="py-3 px-4 text-right">Points</th>
                  <th className="py-3 px-4">Last Sync</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {documents.map((doc) => {
                  const counts = countItemsByType(doc.items);
                  const points = totalStoryPoints(doc.items);
                  const isActive = doc.id === activeDocumentId;
                  return (
                    <tr key={doc.id} className={isActive ? 'bg-blue-50/40' : 'hover:bg-slate-50'}>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{doc.title}</div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                          {doc.sourceFilename} · {formatBytes(doc.sourceSizeBytes)} · {doc.createdBy}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800">
                        {doc.projectKey || '—'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {counts.EPIC}E · {counts.Capability}C · {counts.Feature}F · {counts.Story}S
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {points}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {doc.lastSyncedAt
                          ? `${doc.lastTrackerTool?.toUpperCase() ?? 'JIRA'} · ${new Date(doc.lastSyncedAt).toLocaleString()}`
                          : 'Not synced'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpen(doc)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Open</span>
                          </button>
                          <button
                            type="button"
                            disabled={readOnly || !canDelete}
                            onClick={() => onDelete(doc.id)}
                            aria-label={`Delete ${doc.title}`}
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
