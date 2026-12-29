import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Plus,
  Search,
  FolderTree,
  Check,
  PenLine,
  Circle,
  GripVertical,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { IssueType, WorkItemNode } from '../../../shared/types';
import {
  buildTree,
  countItemsByType,
  exportAsTrackerCsv,
  exportAsJson,
  exportAsMarkdown,
  getCheckboxSelectionState,
  ISSUE_TYPE_ORDER,
  previewDropOntoTarget,
  totalStoryPoints,
  type TreeNode,
} from '../../../shared/hierarchy';
import { triggerFileDownload } from '../lib/api';

interface HierarchyTreePaneProps {
  documentTitle: string;
  projectKey: string;
  items: WorkItemNode[];
  selectedItemId: string | null;
  onSelectItem: (id: string) => void;
  checkedItemIds: Set<string>;
  onToggleCheckItem: (id: string) => void;
  onSetCheckedItemIds: (ids: Set<string>) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onAddRootEpic: () => void;
  onAddChild: (parentId: string, parentType: IssueType) => void;
  onRemapType: (itemId: string, newType: IssueType) => void;
  onDropOntoItem: (draggedId: string, targetId: string) => void;
  readOnly: boolean;
  canExport: boolean;
  onViewJiraIssues?: (keys: string[]) => void;
}

function TreeCheckbox({
  state,
  onChange,
  disabled,
  ariaLabel,
}: {
  state: 'checked' | 'unchecked' | 'indeterminate';
  onChange: () => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = state === 'indeterminate';
    }
  }, [state]);

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={state === 'checked'}
      disabled={disabled}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      aria-label={ariaLabel}
      className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700 accent-blue-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
    />
  );
}

const TYPE_STYLE: Record<IssueType, string> = {
  EPIC: 'text-indigo-800 font-semibold',
  Capability: 'text-teal-800 font-semibold',
  Feature: 'text-blue-700 font-semibold',
  Story: 'text-slate-600 font-medium',
};

const TYPE_DROP_TONE: Record<IssueType, { idle: string; active: string; hint: string }> = {
  EPIC: {
    idle: 'border-indigo-200 bg-indigo-50/40 text-indigo-800',
    active: 'border-indigo-600 bg-indigo-100 text-indigo-950 ring-2 ring-indigo-500/30',
    hint: 'Root level',
  },
  Capability: {
    idle: 'border-teal-200 bg-teal-50/40 text-teal-800',
    active: 'border-teal-600 bg-teal-100 text-teal-950 ring-2 ring-teal-500/30',
    hint: 'Under EPIC',
  },
  Feature: {
    idle: 'border-blue-200 bg-blue-50/40 text-blue-800',
    active: 'border-blue-600 bg-blue-100 text-blue-950 ring-2 ring-blue-500/30',
    hint: 'Under Capability',
  },
  Story: {
    idle: 'border-slate-300 bg-slate-50 text-slate-700',
    active: 'border-slate-700 bg-slate-200/80 text-slate-950 ring-2 ring-slate-500/25',
    hint: 'Under Feature',
  },
};

const TYPE_SHORT: Record<IssueType, string> = {
  EPIC: 'EPIC',
  Capability: 'CAP',
  Feature: 'FEAT',
  Story: 'STORY',
};

export function HierarchyTreePane({
  documentTitle,
  projectKey,
  items,
  selectedItemId,
  onSelectItem,
  checkedItemIds,
  onToggleCheckItem,
  onSetCheckedItemIds,
  isFullscreen,
  onToggleFullscreen,
  onAddRootEpic,
  onAddChild,
  onRemapType,
  onDropOntoItem,
  readOnly,
  canExport,
  onViewJiraIssues,
}: HierarchyTreePaneProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | IssueType>('ALL');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [exportOpen, setExportOpen] = useState(false);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverTypeZone, setHoverTypeZone] = useState<{ type: IssueType; source: 'bar' | 'tab' } | null>(null);
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);

  const draggedItem = useMemo(
    () => (draggingId ? items.find((item) => item.id === draggingId) ?? null : null),
    [items, draggingId],
  );

  const clearDragState = () => {
    setDraggingId(null);
    setHoverTypeZone(null);
    setHoverItemId(null);
  };

  const getDraggedId = (e: DragEvent): string | null => {
    const transferId = e.dataTransfer.getData('text/plain');
    return transferId || draggingId;
  };

  const handleRowDragStart = (e: DragEvent<HTMLDivElement>, id: string) => {
    if (readOnly) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggingId(id);
  };

  const handleRowDragOver = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    if (readOnly) return;
    const activeId = draggingId;
    if (!activeId || activeId === targetId) return;
    const preview = previewDropOntoTarget(items, activeId, targetId);
    if (!preview.valid) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (hoverItemId !== targetId) setHoverItemId(targetId);
    if (hoverTypeZone !== null) setHoverTypeZone(null);
  };

  const handleRowDrop = (e: DragEvent<HTMLDivElement>, targetId: string) => {
    e.preventDefault();
    e.stopPropagation();
    const activeId = getDraggedId(e);
    clearDragState();
    if (!readOnly && activeId && activeId !== targetId) {
      onDropOntoItem(activeId, targetId);
    }
  };

  const handleTypeZoneDragOver = (
    e: DragEvent<HTMLElement>,
    targetType: IssueType,
    source: 'bar' | 'tab',
  ) => {
    if (readOnly) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (hoverTypeZone?.type !== targetType || hoverTypeZone?.source !== source) {
      setHoverTypeZone({ type: targetType, source });
    }
    if (hoverItemId !== null) setHoverItemId(null);
  };

  const handleTypeZoneDrop = (e: DragEvent<HTMLElement>, targetType: IssueType) => {
    e.preventDefault();
    e.stopPropagation();
    const activeId = getDraggedId(e);
    clearDragState();
    if (!readOnly && activeId) {
      onRemapType(activeId, targetType);
    }
  };

  const counts = useMemo(() => countItemsByType(items), [items]);
  const totalPts = useMemo(() => totalStoryPoints(items), [items]);
  const selectedSyncCount = useMemo(
    () => items.filter((item) => checkedItemIds.has(item.id)).length,
    [items, checkedItemIds],
  );
  const unsyncedIds = useMemo(
    () => items.filter((item) => item.syncStatus !== 'synced').map((item) => item.id),
    [items],
  );
  const syncedJiraKeys = useMemo(
    () =>
      Array.from(
        new Set(
          items
            .map((item) => item.trackerKey?.trim().toUpperCase())
            .filter((k): k is string => Boolean(k && /^[A-Z][A-Z0-9_]*-\d+$/.test(k))),
        ),
      ),
    [items],
  );
  const allCheckedState: 'checked' | 'unchecked' | 'indeterminate' =
    items.length === 0 || selectedSyncCount === 0
      ? 'unchecked'
      : selectedSyncCount === items.length
        ? 'checked'
        : 'indeterminate';

  const filteredIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q && typeFilter === 'ALL') return null;

    const matching = new Set<string>();
    const byId = new Map(items.map((item) => [item.id, item]));

    for (const item of items) {
      const matchesType = typeFilter === 'ALL' || item.type === typeFilter;
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        (item.trackerKey ?? '').toLowerCase().includes(q);
      if (matchesType && matchesQuery) {
        matching.add(item.id);
        // Keep ancestors visible so hierarchy context stays readable
        let curr = item.parentId;
        while (curr) {
          matching.add(curr);
          curr = byId.get(curr)?.parentId ?? null;
        }
      }
    }
    return matching;
  }, [items, searchQuery, typeFilter]);

  const tree = useMemo(() => {
    const subset = filteredIds ? items.filter((i) => filteredIds.has(i.id)) : items;
    return buildTree(subset);
  }, [items, filteredIds]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleExport = (format: 'json' | 'csv' | 'md') => {
    setExportOpen(false);
    const safeSlug = (projectKey || 'KINEX').toUpperCase();
    if (format === 'json') {
      triggerFileDownload(
        `${safeSlug}-hierarchy.json`,
        exportAsJson(safeSlug, documentTitle, items),
        'application/json',
      );
    } else if (format === 'csv') {
      triggerFileDownload(
        `${safeSlug}-tracker-import.csv`,
        exportAsTrackerCsv(safeSlug, items),
        'text/csv;charset=utf-8',
      );
    } else {
      triggerFileDownload(
        `${safeSlug}-requirements.md`,
        exportAsMarkdown(safeSlug, documentTitle, items),
        'text/markdown;charset=utf-8',
      );
    }
  };

  const renderStatus = (status: WorkItemNode['syncStatus']) => {
    if (status === 'synced') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium whitespace-nowrap">
          <Check className="w-3 h-3" />
          Synced
        </span>
      );
    }
    if (status === 'modified') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 font-medium whitespace-nowrap">
          <PenLine className="w-3 h-3" />
          Modified
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 font-medium whitespace-nowrap">
        <Circle className="w-2.5 h-2.5" />
        Unsynced
      </span>
    );
  };

  const renderBranch = (node: TreeNode, depth: number) => {
    const isCollapsed = collapsedIds.has(node.id);
    const isSelected = selectedItemId === node.id;
    const isDragging = draggingId === node.id;
    const isHoveredTarget = hoverItemId === node.id && draggingId !== null && draggingId !== node.id;
    const dropPreview =
      isHoveredTarget && draggingId
        ? previewDropOntoTarget(items, draggingId, node.id)
        : null;
    const hasChildren = node.children.length > 0;
    const canHaveChild = node.type !== 'Story';

    return (
      <div key={node.id} role="treeitem" aria-expanded={hasChildren ? !isCollapsed : undefined}>
        <div
          draggable={!readOnly}
          data-item-id={node.id}
          data-item-type={node.type}
          onDragStart={(e) => handleRowDragStart(e, node.id)}
          onDragOver={(e) => handleRowDragOver(e, node.id)}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null) && hoverItemId === node.id) {
              setHoverItemId(null);
            }
          }}
          onDrop={(e) => handleRowDrop(e, node.id)}
          onDragEnd={clearDragState}
          className={`group flex items-center gap-1.5 pr-4 py-2.5 border-b text-[13px] transition-colors ${
            isDragging
              ? 'opacity-45 bg-slate-50 border-slate-200'
              : dropPreview?.valid
                ? 'bg-blue-50 border-blue-400 ring-1 ring-inset ring-blue-500/40 text-slate-900'
                : isSelected
                  ? 'bg-blue-50/90 border-slate-100 text-slate-900'
                  : 'border-slate-100 hover:bg-slate-50 text-slate-800'
          }`}
          style={{ paddingLeft: `${8 + depth * 18}px` }}
        >
          {!readOnly ? (
            <span
              aria-hidden="true"
              title="Drag to change type or move"
              className="w-4 h-5 flex items-center justify-center text-slate-300 group-hover:text-slate-500 cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>
          ) : (
            <span className="w-1 shrink-0" aria-hidden="true" />
          )}

          <button
            type="button"
            onClick={() => toggleCollapse(node.id)}
            aria-label={isCollapsed ? `Expand ${node.title}` : `Collapse ${node.title}`}
            className={`w-5 h-5 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 shrink-0 ${
              hasChildren ? 'visible' : 'invisible'
            }`}
          >
            {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <TreeCheckbox
            state={getCheckboxSelectionState(items, checkedItemIds, node.id)}
            disabled={readOnly}
            onChange={() => onToggleCheckItem(node.id)}
            ariaLabel={`Select ${node.title} for sync`}
          />

          <button
            type="button"
            onClick={() => onSelectItem(node.id)}
            className="flex-1 min-w-0 flex items-center gap-2 text-left"
          >
            <span className={`font-mono text-[10px] tracking-wide w-10 shrink-0 ${TYPE_STYLE[node.type]}`}>
              {TYPE_SHORT[node.type]}
            </span>
            <span className={`truncate ${node.type === 'EPIC' ? 'font-semibold text-slate-900' : 'font-medium'}`}>
              {node.title}
            </span>
          </button>

          {dropPreview?.valid ? (
            <span className="font-mono text-[11px] font-medium text-blue-700 whitespace-nowrap shrink-0 ml-2">
              {dropPreview.changedType
                ? `→ ${dropPreview.nextType}${dropPreview.asSibling ? ' (sibling)' : ''}`
                : 'Nest inside'}
            </span>
          ) : (
            <div className="hidden sm:flex items-center gap-3 shrink-0 ml-2">
              {node.trackerKey && (
                <span className="font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                  {node.trackerKey}
                </span>
              )}
              {node.type === 'Story' ? (
                <span className="font-mono text-[11px] text-slate-500 tabular-nums w-9 text-right whitespace-nowrap">
                  {node.storyPoints} pts
                </span>
              ) : (
                <span className="w-9" aria-hidden="true" />
              )}
              <span className="w-[68px] flex justify-end">{renderStatus(node.syncStatus)}</span>
              {!readOnly && canHaveChild ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddChild(node.id, node.type);
                  }}
                  aria-label={`Add child under ${node.title}`}
                  title="Add child item"
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 rounded text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-opacity"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="w-[22px]" aria-hidden="true" />
              )}
            </div>
          )}
        </div>

        {hasChildren && !isCollapsed && (
          <div role="group">{node.children.map((child) => renderBranch(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Work Item Hierarchy"
      className="flex flex-col bg-white min-w-0 h-full overflow-hidden"
    >
      {/* Summary & Toolbar */}
      <div className="px-5 py-4 border-b border-slate-200 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-display font-semibold text-sm text-slate-900 whitespace-nowrap">
              Hierarchy
            </h2>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <p className="text-xs text-slate-600 tabular-nums whitespace-nowrap truncate">
              {counts.EPIC} EPIC · {counts.Capability} Cap · {counts.Feature} Feat · {counts.Story} Story ·{' '}
              <span className="font-mono text-slate-800">{totalPts} pts</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onViewJiraIssues && syncedJiraKeys.length > 0 && (
              <button
                type="button"
                onClick={() => onViewJiraIssues(syncedJiraKeys)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>View in JIRA ({syncedJiraKeys.length})</span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                disabled={items.length === 0 || !canExport}
                onClick={() => setExportOpen((o) => !o)}
                aria-expanded={exportOpen}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
              {exportOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1 w-44 rounded-md bg-white border border-slate-200 shadow-lg py-1 z-30"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport('json')}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    Export JSON tree
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport('csv')}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    Export CSV (Issue Tracker)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport('md')}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    Export Markdown
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={readOnly}
              onClick={onAddRootEpic}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add EPIC</span>
            </button>

            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Exit full screen' : 'Expand hierarchy to full screen'}
              aria-pressed={isFullscreen}
              title={isFullscreen ? 'Exit full screen (Esc)' : 'Full screen view'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md whitespace-nowrap shrink-0 transition-colors ${
                isFullscreen
                  ? 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit</span>
                </>
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Search & Interactive Segmented Filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter items or keys…"
              aria-label="Filter hierarchy items"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:border-blue-600"
            />
          </div>

          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-md shrink-0">
            {(['ALL', 'EPIC', 'Capability', 'Feature', 'Story'] as const).map((tab) => {
              const active = typeFilter === tab;
              const isDropTarget =
                tab !== 'ALL' &&
                hoverTypeZone?.type === tab &&
                hoverTypeZone?.source === 'tab' &&
                draggedItem !== null;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setTypeFilter(tab)}
                  onDragOver={tab !== 'ALL' ? (e) => handleTypeZoneDragOver(e, tab, 'tab') : undefined}
                  onDragLeave={
                    tab !== 'ALL'
                      ? () => {
                          if (hoverTypeZone?.type === tab && hoverTypeZone?.source === 'tab') {
                            setHoverTypeZone(null);
                          }
                        }
                      : undefined
                  }
                  onDrop={tab !== 'ALL' ? (e) => handleTypeZoneDrop(e, tab) : undefined}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    isDropTarget
                      ? 'bg-blue-700 text-white ring-2 ring-blue-400/50'
                      : active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab === 'ALL' ? 'All' : tab}
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact Selection Bar + Type Drop Zones */}
        {items.length > 0 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="inline-flex items-center gap-2 text-slate-700 select-none cursor-pointer">
              <TreeCheckbox
                state={allCheckedState}
                disabled={readOnly}
                onChange={() => {
                  if (allCheckedState === 'checked') {
                    onSetCheckedItemIds(new Set());
                  } else {
                    onSetCheckedItemIds(new Set(items.map((item) => item.id)));
                  }
                }}
                ariaLabel="Select all hierarchy items for sync"
              />
              <span className="font-medium tabular-nums">
                {selectedSyncCount} of {items.length} selected for sync
              </span>
            </label>

            {!readOnly && (
              <div className="flex items-center gap-3 text-[11px]">
                {unsyncedIds.length > 0 && unsyncedIds.length < items.length && (
                  <button
                    type="button"
                    onClick={() => onSetCheckedItemIds(new Set(unsyncedIds))}
                    className="font-medium text-blue-700 hover:text-blue-800 transition-colors"
                  >
                    Unsynced / modified ({unsyncedIds.length})
                  </button>
                )}
                {selectedSyncCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onSetCheckedItemIds(new Set())}
                    className="font-medium text-slate-500 hover:text-slate-800 transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {!readOnly && items.length > 0 && (
          <div
            aria-label="Drop zones to remap item type"
            className={`pt-2 border-t border-slate-100 transition-colors ${
              draggedItem ? 'opacity-100' : 'opacity-90'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] text-slate-500">
                {draggedItem
                  ? `Drop "${draggedItem.title}" to change its type:`
                  : 'Drag any row onto a type below (or onto another row) to remap'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {ISSUE_TYPE_ORDER.map((type) => {
                const isCurrent = draggedItem?.type === type;
                const isOver =
                  hoverTypeZone?.type === type &&
                  hoverTypeZone?.source === 'bar' &&
                  draggedItem !== null;
                const tone = TYPE_DROP_TONE[type];
                return (
                  <div
                    key={type}
                    aria-label={`Drop to convert item to ${type}`}
                    data-drop-type={type}
                    onDragOver={(e) => handleTypeZoneDragOver(e, type, 'bar')}
                    onDragLeave={(e) => {
                      if (
                        !e.currentTarget.contains(e.relatedTarget as Node | null) &&
                        hoverTypeZone?.type === type &&
                        hoverTypeZone?.source === 'bar'
                      ) {
                        setHoverTypeZone(null);
                      }
                    }}
                    onDrop={(e) => handleTypeZoneDrop(e, type)}
                    className={`px-2.5 py-1.5 rounded-md border border-dashed flex items-center justify-between gap-1 text-[11px] transition-all select-none ${
                      isOver
                        ? tone.active
                        : draggedItem
                          ? isCurrent
                            ? 'border-slate-200 bg-slate-50 text-slate-400'
                            : tone.idle
                          : 'border-slate-200 bg-slate-50/70 text-slate-600'
                    }`}
                  >
                    <span className="font-mono font-semibold text-[10px] tracking-wide">
                      {TYPE_SHORT[type]}
                    </span>
                    <span className="text-[10px] opacity-80 truncate">
                      {isCurrent ? 'Current' : isOver ? 'Drop here' : tone.hint}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Tree Content */}
      <div className="flex-1 overflow-y-auto" role="tree" aria-label="PRD hierarchy tree">
        {tree.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center h-full px-6 py-12">
            <FolderTree className="w-8 h-8 text-slate-300 mb-3" />
            <p className="text-sm font-medium text-slate-800">
              {items.length === 0 ? 'No hierarchy items yet' : 'No items match your filter'}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-xs">
              {items.length === 0
                ? 'Edit your PRD text on the left and click Analyze Requirements, or add an EPIC manually.'
                : 'Clear the search box or switch the type filter back to All.'}
            </p>
          </div>
        ) : (
          tree.map((root) => renderBranch(root, 0))
        )}
      </div>
    </section>
  );
}
