import type {
  IssueType,
  PriorityLevel,
  SyncDiffItem,
  SyncDiffResult,
  SyncMappingRecord,
  WorkItemNode,
} from './types';

export const ISSUE_TYPE_ORDER: readonly IssueType[] = [
  'EPIC',
  'Capability',
  'Feature',
  'Story',
];

export const ALLOWED_PARENTS: Record<IssueType, IssueType[]> = {
  EPIC: [],
  Capability: ['EPIC'],
  Feature: ['Capability', 'EPIC'],
  Story: ['Feature', 'Capability', 'EPIC'],
};

export interface TreeNode extends WorkItemNode {
  children: TreeNode[];
}

/**
 * Deterministic 32-bit FNV-1a hex hash for browser + Node portability
 * without requiring node:crypto inside pure shared modules.
 */
export function computeItemContentHash(item: Pick<
  WorkItemNode,
  'type' | 'title' | 'description' | 'acceptanceCriteria' | 'storyPoints' | 'priority' | 'parentId' | 'labels'
>): string {
  const canonical = JSON.stringify({
    type: item.type,
    title: item.title.trim(),
    description: item.description.trim(),
    acceptanceCriteria: [...item.acceptanceCriteria].map((c) => c.trim()),
    storyPoints: Number(item.storyPoints) || 0,
    priority: item.priority,
    parentId: item.parentId ?? null,
    labels: [...item.labels].map((l) => l.trim()).sort(),
  });

  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildTree(items: WorkItemNode[]): TreeNode[] {
  const map = new Map<string, TreeNode>();
  const sorted = [...items].sort((a, b) => a.order - b.order);

  for (const item of sorted) {
    map.set(item.id, { ...item, children: [] });
  }

  const roots: TreeNode[] = [];
  for (const item of sorted) {
    const node = map.get(item.id)!;
    if (item.parentId && map.has(item.parentId) && item.parentId !== item.id) {
      map.get(item.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

export function collectDescendantIds(items: WorkItemNode[], rootId: string): Set<string> {
  const result = new Set<string>();
  const queue = [rootId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const item of items) {
      if (item.parentId === current && !result.has(item.id)) {
        result.add(item.id);
        queue.push(item.id);
      }
    }
  }

  return result;
}

export function canRemapParent(
  items: WorkItemNode[],
  itemId: string,
  newParentId: string | null,
): { ok: boolean; reason?: string } {
  const item = items.find((entry) => entry.id === itemId);
  if (!item) {
    return { ok: false, reason: 'Item not found.' };
  }
  if (newParentId === null) {
    return { ok: true };
  }
  if (newParentId === itemId) {
    return { ok: false, reason: 'An item cannot be its own parent.' };
  }
  const targetParent = items.find((entry) => entry.id === newParentId);
  if (!targetParent) {
    return { ok: false, reason: 'Target parent item not found.' };
  }
  const descendants = collectDescendantIds(items, itemId);
  if (descendants.has(newParentId)) {
    return { ok: false, reason: 'Cannot move an item inside one of its descendants.' };
  }
  const allowed = ALLOWED_PARENTS[item.type];
  if (allowed.length === 0) {
    return { ok: false, reason: 'EPIC items must sit at the root of the hierarchy.' };
  }
  if (!allowed.includes(targetParent.type)) {
    return {
      ok: false,
      reason: `${item.type} items can only be placed under ${allowed.join(' or ')}.`,
    };
  }
  return { ok: true };
}

export function remapItemParent(
  items: WorkItemNode[],
  itemId: string,
  newParentId: string | null,
): WorkItemNode[] {
  const check = canRemapParent(items, itemId, newParentId);
  if (!check.ok) {
    throw new Error(check.reason ?? 'Invalid remap operation.');
  }
  return items.map((item) => {
    if (item.id !== itemId) return item;
    const nextItem: WorkItemNode = {
      ...item,
      parentId: newParentId,
    };
    const nextHash = computeItemContentHash(nextItem);
    return {
      ...nextItem,
      syncStatus: item.lastSyncedHash
        ? nextHash === item.lastSyncedHash
          ? 'synced'
          : 'modified'
        : 'unsynced',
    };
  });
}

function adjustStoryPointsForType(currentPoints: number, newType: IssueType): number {
  if (newType === 'EPIC' || newType === 'Capability') return 0;
  if (newType === 'Story') return currentPoints > 0 ? currentPoints : 3;
  return currentPoints;
}

function findNearestValidParentId(
  items: WorkItemNode[],
  startParentId: string | null,
  newType: IssueType,
): string | null {
  const allowed = ALLOWED_PARENTS[newType];
  if (allowed.length === 0 || !startParentId) return null;
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  const visited = new Set<string>();
  let curr: string | null = startParentId;
  while (curr && !visited.has(curr)) {
    visited.add(curr);
    const candidate = byId.get(curr);
    if (!candidate) return null;
    if (allowed.includes(candidate.type)) {
      return candidate.id;
    }
    curr = candidate.parentId;
  }
  return null;
}

function nextOrderForParent(items: WorkItemNode[], parentId: string | null, excludeId: string): number {
  let maxOrder = -1;
  for (const item of items) {
    if (item.id !== excludeId && item.parentId === parentId && item.order > maxOrder) {
      maxOrder = item.order;
    }
  }
  return maxOrder + 1;
}

export function remapItemToType(
  items: WorkItemNode[],
  itemId: string,
  newType: IssueType,
): WorkItemNode[] {
  const target = items.find((entry) => entry.id === itemId);
  if (!target) {
    throw new Error('Item not found.');
  }
  if (target.type === newType) {
    return items;
  }

  const nextParentId =
    newType === 'EPIC'
      ? null
      : findNearestValidParentId(items, target.parentId, newType);
  const nextStoryPoints = adjustStoryPointsForType(target.storyPoints, newType);
  const nextOrder =
    nextParentId !== target.parentId
      ? nextOrderForParent(items, nextParentId, itemId)
      : target.order;

  return items.map((item) => {
    if (item.id !== itemId) return item;
    const nextItem: WorkItemNode = {
      ...item,
      type: newType,
      parentId: nextParentId,
      storyPoints: nextStoryPoints,
      order: nextOrder,
    };
    const nextHash = computeItemContentHash(nextItem);
    return {
      ...nextItem,
      syncStatus: item.lastSyncedHash
        ? nextHash === item.lastSyncedHash
          ? 'synced'
          : 'modified'
        : 'unsynced',
    };
  });
}

export interface DropActionPreview {
  valid: boolean;
  reason?: string;
  nextType: IssueType;
  nextParentId: string | null;
  changedType: boolean;
  asSibling: boolean;
}

export function previewDropOntoTarget(
  items: WorkItemNode[],
  draggedId: string,
  targetId: string,
): DropActionPreview {
  const dragged = items.find((entry) => entry.id === draggedId);
  const target = items.find((entry) => entry.id === targetId);
  if (!dragged || !target) {
    return {
      valid: false,
      reason: 'Item not found.',
      nextType: dragged?.type ?? 'Story',
      nextParentId: dragged?.parentId ?? null,
      changedType: false,
      asSibling: false,
    };
  }
  if (draggedId === targetId) {
    return {
      valid: false,
      reason: 'Cannot drop an item onto itself.',
      nextType: dragged.type,
      nextParentId: dragged.parentId,
      changedType: false,
      asSibling: false,
    };
  }
  const descendants = collectDescendantIds(items, draggedId);
  if (descendants.has(targetId)) {
    return {
      valid: false,
      reason: 'Cannot move an item inside one of its descendants.',
      nextType: dragged.type,
      nextParentId: dragged.parentId,
      changedType: false,
      asSibling: false,
    };
  }

  // If the target is already a valid parent for the dragged type, keep type and nest under target.
  if (ALLOWED_PARENTS[dragged.type].includes(target.type)) {
    return {
      valid: true,
      nextType: dragged.type,
      nextParentId: target.id,
      changedType: false,
      asSibling: false,
    };
  }

  // Otherwise map dragged item to the appropriate type for the drop target.
  if (target.type === 'Story') {
    return {
      valid: true,
      nextType: 'Story',
      nextParentId: target.parentId,
      changedType: dragged.type !== 'Story',
      asSibling: true,
    };
  }

  const nextType = suggestChildType(target.type);
  return {
    valid: true,
    nextType,
    nextParentId: target.id,
    changedType: dragged.type !== nextType,
    asSibling: false,
  };
}

export function dropItemOntoTarget(
  items: WorkItemNode[],
  draggedId: string,
  targetId: string,
): { items: WorkItemNode[]; movedItem: WorkItemNode; changedType: boolean } {
  const preview = previewDropOntoTarget(items, draggedId, targetId);
  if (!preview.valid) {
    throw new Error(preview.reason ?? 'Invalid drop target.');
  }
  const dragged = items.find((entry) => entry.id === draggedId)!;
  if (dragged.type === preview.nextType && dragged.parentId === preview.nextParentId) {
    return { items, movedItem: dragged, changedType: false };
  }

  const nextStoryPoints = adjustStoryPointsForType(dragged.storyPoints, preview.nextType);
  const nextOrder =
    preview.nextParentId !== dragged.parentId
      ? nextOrderForParent(items, preview.nextParentId, draggedId)
      : dragged.order;

  let movedItem = dragged;
  const nextItems = items.map((item) => {
    if (item.id !== draggedId) return item;
    const updated: WorkItemNode = {
      ...item,
      type: preview.nextType,
      parentId: preview.nextParentId,
      storyPoints: nextStoryPoints,
      order: nextOrder,
    };
    const nextHash = computeItemContentHash(updated);
    movedItem = {
      ...updated,
      syncStatus: item.lastSyncedHash
        ? nextHash === item.lastSyncedHash
          ? 'synced'
          : 'modified'
        : 'unsynced',
    };
    return movedItem;
  });

  return { items: nextItems, movedItem, changedType: preview.changedType };
}

export function updateWorkItem(
  items: WorkItemNode[],
  itemId: string,
  patch: Partial<Pick<WorkItemNode, 'title' | 'description' | 'type' | 'priority' | 'storyPoints' | 'acceptanceCriteria' | 'labels'>>,
): WorkItemNode[] {
  return items.map((item) => {
    if (item.id !== itemId) return item;
    const updated: WorkItemNode = {
      ...item,
      ...patch,
      storyPoints:
        patch.storyPoints !== undefined
          ? Math.max(0, Math.min(100, Math.round(Number(patch.storyPoints) || 0)))
          : item.storyPoints,
    };
    const nextHash = computeItemContentHash(updated);
    return {
      ...updated,
      syncStatus: updated.lastSyncedHash
        ? nextHash === updated.lastSyncedHash
          ? 'synced'
          : 'modified'
        : 'unsynced',
    };
  });
}

export function deleteWorkItemCascade(items: WorkItemNode[], itemId: string): WorkItemNode[] {
  const descendants = collectDescendantIds(items, itemId);
  descendants.add(itemId);
  return items.filter((item) => !descendants.has(item.id));
}

export function createChildItem(
  items: WorkItemNode[],
  parentId: string | null,
  type: IssueType,
  title: string,
  idFactory: () => string = () => `item-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
): WorkItemNode {
  const siblings = items.filter((item) => item.parentId === parentId);
  const maxOrder = siblings.reduce((max, item) => Math.max(max, item.order), -1);
  return {
    id: idFactory(),
    parentId,
    type,
    title: title.trim() || `New ${type}`,
    description: '',
    acceptanceCriteria: [],
    storyPoints: type === 'Story' ? 3 : type === 'Feature' ? 8 : 0,
    priority: 'Medium' as PriorityLevel,
    labels: [],
    syncStatus: 'unsynced',
    order: maxOrder + 1,
  };
}

export function suggestChildType(parentType: IssueType | null): IssueType {
  switch (parentType) {
    case 'EPIC':
      return 'Capability';
    case 'Capability':
      return 'Feature';
    case 'Feature':
      return 'Story';
    case 'Story':
      return 'Story';
    default:
      return 'EPIC';
  }
}

export function filterSelectedItemsForSync(
  items: WorkItemNode[],
  selectedItemIds?: string[],
): WorkItemNode[] {
  if (selectedItemIds === undefined) return items;
  const allowed = new Set(selectedItemIds);
  return items.filter((item) => allowed.has(item.id));
}

export function toggleSubtreeSelection(
  items: WorkItemNode[],
  currentSelected: Set<string>,
  itemId: string,
): Set<string> {
  const next = new Set(currentSelected);
  const descendants = collectDescendantIds(items, itemId);
  const targetIds = [itemId, ...descendants];
  const allSelected = targetIds.every((id) => next.has(id));
  if (allSelected) {
    for (const id of targetIds) next.delete(id);
  } else {
    for (const id of targetIds) next.add(id);
  }
  return next;
}

export function getCheckboxSelectionState(
  items: WorkItemNode[],
  selectedIds: Set<string>,
  itemId: string,
): 'checked' | 'unchecked' | 'indeterminate' {
  const descendants = collectDescendantIds(items, itemId);
  if (descendants.size === 0) {
    return selectedIds.has(itemId) ? 'checked' : 'unchecked';
  }
  const targetIds = [itemId, ...descendants];
  const selectedCount = targetIds.filter((id) => selectedIds.has(id)).length;
  if (selectedCount === 0) return 'unchecked';
  if (selectedCount === targetIds.length) return 'checked';
  return 'indeterminate';
}

export function computeIdempotentSyncDiff(
  items: WorkItemNode[],
  existingMappings: SyncMappingRecord[],
  projectKey: string,
  startingCounter = 101,
): SyncDiffResult {
  const mappingByItemId = new Map<string, SyncMappingRecord>();
  let maxKeyNumber = startingCounter - 1;
  const keyPrefix = `${projectKey.toUpperCase()}-`;

  for (const mapping of existingMappings) {
    mappingByItemId.set(mapping.itemId, mapping);
    if (mapping.trackerKey.startsWith(keyPrefix)) {
      const numericPart = Number.parseInt(mapping.trackerKey.slice(keyPrefix.length), 10);
      if (Number.isFinite(numericPart) && numericPart > maxKeyNumber) {
        maxKeyNumber = numericPart;
      }
    }
  }

  let nextCounter = maxKeyNumber + 1;
  const created: SyncDiffItem[] = [];
  const updated: SyncDiffItem[] = [];
  const unchanged: SyncDiffItem[] = [];

  // Process top-down so parent EPICs/Capabilities always get keys before children
  const typeRank: Record<IssueType, number> = {
    EPIC: 0,
    Capability: 1,
    Feature: 2,
    Story: 3,
  };
  const ordered = [...items].sort((a, b) => typeRank[a.type] - typeRank[b.type] || a.order - b.order);

  for (const item of ordered) {
    const contentHash = computeItemContentHash(item);
    const existing = mappingByItemId.get(item.id);
    if (!existing) {
      const trackerKey = `${keyPrefix}${nextCounter}`;
      nextCounter += 1;
      created.push({ item, action: 'created', contentHash, trackerKey });
    } else if (existing.contentHash !== contentHash) {
      updated.push({ item, action: 'updated', contentHash, trackerKey: existing.trackerKey });
    } else {
      unchanged.push({ item, action: 'unchanged', contentHash, trackerKey: existing.trackerKey });
    }
  }

  return { created, updated, unchanged, nextCounter };
}

export function countItemsByType(items: WorkItemNode[]): Record<IssueType, number> {
  return items.reduce<Record<IssueType, number>>(
    (acc, item) => {
      acc[item.type] = (acc[item.type] ?? 0) + 1;
      return acc;
    },
    { EPIC: 0, Capability: 0, Feature: 0, Story: 0 },
  );
}

export function totalStoryPoints(items: WorkItemNode[]): number {
  return items.reduce((sum, item) => sum + (item.type === 'Story' ? item.storyPoints : 0), 0);
}

export function exportAsJson(projectKey: string, title: string, items: WorkItemNode[]): string {
  return JSON.stringify(
    {
      projectKey: projectKey.toUpperCase(),
      documentTitle: title,
      exportedAt: new Date().toISOString(),
      hierarchy: buildTree(items),
    },
    null,
    2,
  );
}

function escapeCsvCell(value: string | number | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAsTrackerCsv(projectKey: string, items: WorkItemNode[]): string {
  const byId = new Map(items.map((i) => [i.id, i]));
  const header = [
    'Project Key',
    'Issue Key',
    'Issue Type',
    'Summary',
    'Description',
    'Parent ID',
    'Parent Summary',
    'Priority',
    'Story Points',
    'Acceptance Criteria',
    'Labels',
    'Sync Status',
  ];

  const rows = items.map((item) => {
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    return [
      projectKey.toUpperCase(),
      item.trackerKey ?? '',
      item.type,
      item.title,
      item.description,
      parent?.trackerKey ?? parent?.id ?? '',
      parent?.title ?? '',
      item.priority,
      item.storyPoints,
      item.acceptanceCriteria.join(' | '),
      item.labels.join(', '),
      item.syncStatus,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [header.join(','), ...rows].join('\n');
}

export function exportAsMarkdown(projectKey: string, title: string, items: WorkItemNode[]): string {
  const tree = buildTree(items);
  const lines: string[] = [
    `# ${title} (${projectKey.toUpperCase()})`,
    '',
    `Total items: ${items.length} · Story points: ${totalStoryPoints(items)}`,
    '',
  ];

  const renderNode = (node: TreeNode, depth: number) => {
    const indent = '  '.repeat(depth);
    const keyPart = node.trackerKey ? `[${node.trackerKey}] ` : '';
    const pointsPart = node.storyPoints > 0 ? ` (${node.storyPoints} pts)` : '';
    lines.push(`${indent}- **${node.type}** ${keyPart}${node.title}${pointsPart} — *${node.priority}*`);
    if (node.description.trim()) {
      lines.push(`${indent}  ${node.description.trim()}`);
    }
    if (node.acceptanceCriteria.length > 0) {
      for (const ac of node.acceptanceCriteria) {
        lines.push(`${indent}  - [ ] ${ac}`);
      }
    }
    for (const child of node.children) {
      renderNode(child, depth + 1);
    }
  };

  for (const root of tree) {
    renderNode(root, 0);
  }
  return lines.join('\n');
}
