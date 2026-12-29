import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { IssueType, PriorityLevel, WorkItemNode } from '../../../shared/types';
import { ALLOWED_PARENTS, canRemapParent } from '../../../shared/hierarchy';

interface ItemInspectorProps {
  item: WorkItemNode;
  allItems: WorkItemNode[];
  onUpdate: (
    itemId: string,
    patch: Partial<
      Pick<
        WorkItemNode,
        'title' | 'description' | 'type' | 'priority' | 'storyPoints' | 'acceptanceCriteria' | 'labels'
      >
    >,
  ) => void;
  onRemapParent: (itemId: string, newParentId: string | null) => void;
  onAddChild: (parentId: string, parentType: IssueType) => void;
  onDelete: (itemId: string) => void;
  onClose: () => void;
  readOnly: boolean;
  canDelete: boolean;
}

export function ItemInspector({
  item,
  allItems,
  onUpdate,
  onRemapParent,
  onAddChild,
  onDelete,
  onClose,
  readOnly,
  canDelete,
}: ItemInspectorProps) {
  const [newCriterion, setNewCriterion] = useState('');
  const [remapError, setRemapError] = useState<string | null>(null);

  const allowedParentTypes = ALLOWED_PARENTS[item.type];
  const candidateParents = allItems.filter((candidate) => {
    if (candidate.id === item.id) return false;
    return allowedParentTypes.includes(candidate.type);
  });

  const handleParentChange = (val: string) => {
    setRemapError(null);
    const nextParent = val === '' ? null : val;
    const check = canRemapParent(allItems, item.id, nextParent);
    if (!check.ok) {
      setRemapError(check.reason ?? 'Invalid parent selection.');
      return;
    }
    onRemapParent(item.id, nextParent);
  };

  const handleAddCriterion = () => {
    const trimmed = newCriterion.trim();
    if (!trimmed) return;
    onUpdate(item.id, {
      acceptanceCriteria: [...item.acceptanceCriteria, trimmed],
    });
    setNewCriterion('');
  };

  return (
    <aside
      aria-label="Work Item Editor"
      className="fixed inset-y-0 right-0 z-40 w-[400px] max-w-[94vw] bg-slate-50 border-l border-slate-200 shadow-2xl flex flex-col h-full overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-xs font-semibold text-slate-900">
            {item.trackerKey ?? item.type}
          </span>
          <span className="text-xs text-slate-400">·</span>
          <span className="text-xs text-slate-500 capitalize">{item.syncStatus}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close item editor"
          className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {/* Title */}
        <div>
          <label htmlFor="inspector-title" className="block text-xs font-medium text-slate-600 mb-1">
            Title
          </label>
          <input
            id="inspector-title"
            type="text"
            value={item.title}
            disabled={readOnly}
            onChange={(e) => onUpdate(item.id, { title: e.target.value })}
            className="w-full px-2.5 py-1.5 text-sm font-medium bg-white border border-slate-200 rounded-md text-slate-900 focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-600"
          />
        </div>

        {/* Type, Priority, Points */}
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="inspector-type" className="block text-xs font-medium text-slate-600 mb-1">
              Type
            </label>
            <select
              id="inspector-type"
              value={item.type}
              disabled={readOnly}
              onChange={(e) => onUpdate(item.id, { type: e.target.value as IssueType })}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 disabled:bg-slate-100"
            >
              <option value="EPIC">EPIC</option>
              <option value="Capability">Capability</option>
              <option value="Feature">Feature</option>
              <option value="Story">Story</option>
            </select>
          </div>
          <div>
            <label htmlFor="inspector-priority" className="block text-xs font-medium text-slate-600 mb-1">
              Priority
            </label>
            <select
              id="inspector-priority"
              value={item.priority}
              disabled={readOnly}
              onChange={(e) => onUpdate(item.id, { priority: e.target.value as PriorityLevel })}
              className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 disabled:bg-slate-100"
            >
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
          <div>
            <label htmlFor="inspector-points" className="block text-xs font-medium text-slate-600 mb-1">
              Points
            </label>
            <input
              id="inspector-points"
              type="number"
              min={0}
              max={100}
              value={item.storyPoints}
              disabled={readOnly}
              onChange={(e) => onUpdate(item.id, { storyPoints: Number(e.target.value) })}
              className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md text-slate-800 disabled:bg-slate-100"
            />
          </div>
        </div>

        {/* Remap Parent (Requirement 9) */}
        <div>
          <label htmlFor="inspector-parent" className="block text-xs font-medium text-slate-600 mb-1">
            Parent item (remap hierarchy)
          </label>
          <select
            id="inspector-parent"
            value={item.parentId ?? ''}
            disabled={readOnly || item.type === 'EPIC'}
            onChange={(e) => handleParentChange(e.target.value)}
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 disabled:bg-slate-100 disabled:text-slate-500"
          >
            <option value="">Root (no parent)</option>
            {candidateParents.map((p) => (
              <option key={p.id} value={p.id}>
                [{p.type}] {p.title}
              </option>
            ))}
          </select>
          {remapError && <p className="text-[11px] text-red-700 mt-1">{remapError}</p>}
          {item.type === 'EPIC' && (
            <p className="text-[11px] text-slate-500 mt-1">
              EPIC items sit at the root of the hierarchy.
            </p>
          )}
        </div>

        {/* Description */}
        <div>
          <label htmlFor="inspector-desc" className="block text-xs font-medium text-slate-600 mb-1">
            Description
          </label>
          <textarea
            id="inspector-desc"
            rows={4}
            value={item.description}
            disabled={readOnly}
            onChange={(e) => onUpdate(item.id, { description: e.target.value })}
            className="w-full px-2.5 py-2 text-xs leading-relaxed bg-white border border-slate-200 rounded-md text-slate-800 focus:border-blue-600 disabled:bg-slate-100"
          />
        </div>

        {/* Acceptance Criteria */}
        <div>
          <div className="text-xs font-medium text-slate-600 mb-1.5">
            Acceptance criteria ({item.acceptanceCriteria.length})
          </div>
          <ul className="space-y-1.5 mb-2">
            {item.acceptanceCriteria.map((criterion, idx) => (
              <li
                key={idx}
                className="flex items-start justify-between gap-2 text-xs bg-white border border-slate-200 rounded-md px-2.5 py-1.5"
              >
                <span className="text-slate-700 leading-snug">{criterion}</span>
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Remove acceptance criterion ${idx + 1}`}
                    onClick={() =>
                      onUpdate(item.id, {
                        acceptanceCriteria: item.acceptanceCriteria.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-slate-400 hover:text-red-600 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!readOnly && (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newCriterion}
                onChange={(e) => setNewCriterion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCriterion();
                  }
                }}
                placeholder="Add criterion…"
                aria-label="New acceptance criterion"
                className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
              />
              <button
                type="button"
                onClick={handleAddCriterion}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
              >
                Add
              </button>
            </div>
          )}
        </div>

        {/* Labels */}
        <div>
          <label htmlFor="inspector-labels" className="block text-xs font-medium text-slate-600 mb-1">
            Labels (comma-separated)
          </label>
          <input
            id="inspector-labels"
            type="text"
            value={item.labels.join(', ')}
            disabled={readOnly}
            onChange={(e) =>
              onUpdate(item.id, {
                labels: e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 disabled:bg-slate-100"
          />
        </div>

        {item.sourceRef && (
          <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-200">
            Source reference: {item.sourceRef}
          </div>
        )}
      </div>

      {/* Actions Footer */}
      <div className="px-4 py-3 border-t border-slate-200 bg-white flex items-center justify-between gap-2 shrink-0">
        {item.type !== 'Story' ? (
          <button
            type="button"
            disabled={readOnly}
            onClick={() => onAddChild(item.id, item.type)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Child</span>
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={readOnly || !canDelete}
          title={!canDelete ? 'Admin or Manager role required to delete items' : undefined}
          onClick={() => onDelete(item.id)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Delete</span>
        </button>
      </div>
    </aside>
  );
}
