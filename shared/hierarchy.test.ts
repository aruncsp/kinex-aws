import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTree,
  canRemapParent,
  computeIdempotentSyncDiff,
  computeItemContentHash,
  createChildItem,
  deleteWorkItemCascade,
  exportAsTrackerCsv,
  exportAsJson,
  exportAsMarkdown,
  filterSelectedItemsForSync,
  getCheckboxSelectionState,
  dropItemOntoTarget,
  previewDropOntoTarget,
  remapItemParent,
  remapItemToType,
  toggleSubtreeSelection,
  updateWorkItem,
} from './hierarchy';
import type { SyncMappingRecord, WorkItemNode } from './types';

const seedItems: WorkItemNode[] = [
  {
    id: 'epic-1',
    parentId: null,
    type: 'EPIC',
    title: 'Identity & SSO',
    description: 'Enterprise SSO and personal OAuth support.',
    acceptanceCriteria: ['Supports OIDC'],
    storyPoints: 0,
    priority: 'High',
    labels: ['auth'],
    syncStatus: 'unsynced',
    order: 0,
  },
  {
    id: 'cap-1',
    parentId: 'epic-1',
    type: 'Capability',
    title: 'Session Store',
    description: 'Redis-backed session store.',
    acceptanceCriteria: ['TTL expiration'],
    storyPoints: 0,
    priority: 'High',
    labels: ['redis'],
    syncStatus: 'unsynced',
    order: 0,
  },
  {
    id: 'feat-1',
    parentId: 'cap-1',
    type: 'Feature',
    title: 'RBAC Enforcement',
    description: 'Enforce Admin, Manager, User roles.',
    acceptanceCriteria: ['Blocks unauthorized sync'],
    storyPoints: 8,
    priority: 'High',
    labels: ['security'],
    syncStatus: 'unsynced',
    order: 0,
  },
  {
    id: 'feat-2',
    parentId: 'cap-1',
    type: 'Feature',
    title: 'Token Refresh',
    description: 'Rotate session tokens smoothly.',
    acceptanceCriteria: [],
    storyPoints: 5,
    priority: 'Medium',
    labels: [],
    syncStatus: 'unsynced',
    order: 1,
  },
  {
    id: 'story-1',
    parentId: 'feat-1',
    type: 'Story',
    title: 'Guard submit endpoint',
    description: 'Allow only Admin and Manager to submit.',
    acceptanceCriteria: ['403 returned for User role'],
    storyPoints: 3,
    priority: 'High',
    labels: ['rbac'],
    syncStatus: 'unsynced',
    order: 0,
  },
];

test('buildTree nests EPIC -> Capability -> Feature -> Story accurately', () => {
  const tree = buildTree(seedItems);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].id, 'epic-1');
  assert.equal(tree[0].children[0].id, 'cap-1');
  assert.equal(tree[0].children[0].children.length, 2);
  assert.equal(tree[0].children[0].children[0].children[0].id, 'story-1');
});

test('canRemapParent blocks self-parenting, cycles, and moving EPIC under child', () => {
  assert.equal(canRemapParent(seedItems, 'story-1', 'story-1').ok, false);
  assert.equal(canRemapParent(seedItems, 'cap-1', 'story-1').ok, false);
  assert.equal(canRemapParent(seedItems, 'epic-1', 'feat-1').ok, false);
  assert.equal(canRemapParent(seedItems, 'story-1', 'feat-2').ok, true);
});

test('remapItemParent moves Story to another Feature and marks modified if previously synced', () => {
  const synced: WorkItemNode[] = seedItems.map((item) => ({
    ...item,
    lastSyncedHash: computeItemContentHash(item),
    syncStatus: 'synced',
  }));
  const remapped = remapItemParent(synced, 'story-1', 'feat-2');
  const moved = remapped.find((i) => i.id === 'story-1')!;
  assert.equal(moved.parentId, 'feat-2');
  assert.equal(moved.syncStatus, 'modified');
});

test('computeIdempotentSyncDiff creates once, stays unchanged on resubmit, and updates on edit', () => {
  const firstRun = computeIdempotentSyncDiff(seedItems, [], 'plat');
  assert.equal(firstRun.created.length, 5);
  assert.equal(firstRun.updated.length, 0);
  assert.equal(firstRun.unchanged.length, 0);
  assert.equal(firstRun.created[0].trackerKey, 'PLAT-101');

  const mappings: SyncMappingRecord[] = firstRun.created.map((entry) => ({
    documentId: 'doc-1',
    projectKey: 'PLAT',
    tool: 'jira',
    itemId: entry.item.id,
    trackerKey: entry.trackerKey,
    contentHash: entry.contentHash,
    updatedAt: '2026-12-24T00:00:00.000Z',
  }));

  // Exact resubmit -> zero duplicates, all unchanged
  const secondRun = computeIdempotentSyncDiff(seedItems, mappings, 'PLAT');
  assert.equal(secondRun.created.length, 0);
  assert.equal(secondRun.updated.length, 0);
  assert.equal(secondRun.unchanged.length, 5);

  // Edit one story + add one new story
  const edited = updateWorkItem(seedItems, 'story-1', { title: 'Guard issue tracker submit route' });
  const newStory = createChildItem(edited, 'feat-2', 'Story', 'Add Redis TTL monitor', () => 'story-2');
  const thirdRun = computeIdempotentSyncDiff([...edited, newStory], mappings, 'PLAT');
  assert.equal(thirdRun.created.length, 1);
  assert.equal(thirdRun.created[0].trackerKey, 'PLAT-106');
  assert.equal(thirdRun.updated.length, 1);
  assert.equal(thirdRun.updated[0].item.id, 'story-1');
  assert.equal(thirdRun.unchanged.length, 4);
});

test('deleteWorkItemCascade removes target and descendants', () => {
  const next = deleteWorkItemCascade(seedItems, 'feat-1');
  assert.equal(next.find((i) => i.id === 'feat-1'), undefined);
  assert.equal(next.find((i) => i.id === 'story-1'), undefined);
  assert.equal(next.length, 3);
});

test('exports produce valid JSON, tracker CSV, and Markdown', () => {
  const json = JSON.parse(exportAsJson('plat', 'Spec', seedItems));
  assert.equal(json.projectKey, 'PLAT');
  assert.equal(json.hierarchy.length, 1);

  const csv = exportAsTrackerCsv('plat', seedItems);
  assert.match(csv, /^Project Key,Issue Key,Issue Type,Summary/);
  assert.match(csv, /PLAT,,Story,Guard submit endpoint/);

  const md = exportAsMarkdown('plat', 'Spec', seedItems);
  assert.match(md, /# Spec \(PLAT\)/);
  assert.match(md, /Guard submit endpoint/);
});

test('remapItemToType converts types cleanly, fixes parents, adjusts points, and marks synced items modified', () => {
  const synced: WorkItemNode[] = seedItems.map((item) => ({
    ...item,
    lastSyncedHash: computeItemContentHash(item),
    syncStatus: 'synced',
  }));

  // Promote Story -> EPIC
  const promoted = remapItemToType(synced, 'story-1', 'EPIC');
  const promotedEpic = promoted.find((i) => i.id === 'story-1')!;
  assert.equal(promotedEpic.type, 'EPIC');
  assert.equal(promotedEpic.parentId, null);
  assert.equal(promotedEpic.storyPoints, 0);
  assert.equal(promotedEpic.syncStatus, 'modified');

  // Convert Story -> Capability picks nearest valid EPIC ancestor
  const toCap = remapItemToType(synced, 'story-1', 'Capability');
  const capItem = toCap.find((i) => i.id === 'story-1')!;
  assert.equal(capItem.type, 'Capability');
  assert.equal(capItem.parentId, 'epic-1');
  assert.equal(capItem.storyPoints, 0);
  assert.equal(capItem.syncStatus, 'modified');

  // Convert Capability -> Story gets default 3 pts and stays under valid EPIC ancestor
  const toStory = remapItemToType(synced, 'cap-1', 'Story');
  const storyItem = toStory.find((i) => i.id === 'cap-1')!;
  assert.equal(storyItem.type, 'Story');
  assert.equal(storyItem.parentId, 'epic-1');
  assert.equal(storyItem.storyPoints, 3);
  assert.equal(storyItem.syncStatus, 'modified');

  // Dropping to same type is a no-op
  assert.equal(remapItemToType(synced, 'story-1', 'Story'), synced);
});

test('dropItemOntoTarget nests valid parents, converts types when mismatched, and rejects cycles', () => {
  const synced: WorkItemNode[] = seedItems.map((item) => ({
    ...item,
    lastSyncedHash: computeItemContentHash(item),
    syncStatus: 'synced',
  }));

  // Story onto another Feature keeps Story type and re-parents
  const moveStory = dropItemOntoTarget(synced, 'story-1', 'feat-2');
  assert.equal(moveStory.changedType, false);
  assert.equal(moveStory.movedItem.type, 'Story');
  assert.equal(moveStory.movedItem.parentId, 'feat-2');
  assert.equal(moveStory.movedItem.syncStatus, 'modified');

  // Second root EPIC onto first EPIC converts to Capability under first EPIC
  const withSecondEpic: WorkItemNode[] = [
    ...synced,
    {
      id: 'epic-2',
      parentId: null,
      type: 'EPIC',
      title: 'Analytics',
      description: '',
      acceptanceCriteria: [],
      storyPoints: 0,
      priority: 'Medium',
      labels: [],
      syncStatus: 'unsynced',
      order: 1,
    },
  ];
  const epicIntoEpic = dropItemOntoTarget(withSecondEpic, 'epic-2', 'epic-1');
  assert.equal(epicIntoEpic.changedType, true);
  assert.equal(epicIntoEpic.movedItem.type, 'Capability');
  assert.equal(epicIntoEpic.movedItem.parentId, 'epic-1');
  assert.equal(epicIntoEpic.movedItem.storyPoints, 0);

  // Feature onto Feature converts dragged Feature to Story under target Feature
  const featIntoFeat = dropItemOntoTarget(synced, 'feat-2', 'feat-1');
  assert.equal(featIntoFeat.changedType, true);
  assert.equal(featIntoFeat.movedItem.type, 'Story');
  assert.equal(featIntoFeat.movedItem.parentId, 'feat-1');

  // Feature onto Story converts to Story as sibling under target Story's parent
  const featIntoStory = dropItemOntoTarget(synced, 'feat-2', 'story-1');
  assert.equal(featIntoStory.changedType, true);
  assert.equal(featIntoStory.movedItem.type, 'Story');
  assert.equal(featIntoStory.movedItem.parentId, 'feat-1');

  // Self drop and cycle drop are rejected
  assert.equal(previewDropOntoTarget(synced, 'story-1', 'story-1').valid, false);
  assert.equal(previewDropOntoTarget(synced, 'cap-1', 'story-1').valid, false);
  assert.throws(() => dropItemOntoTarget(synced, 'story-1', 'story-1'));
  assert.throws(() => dropItemOntoTarget(synced, 'cap-1', 'story-1'));
});

test('selection helpers support subtree toggle, indeterminate state, and selective sync filtering', () => {
  // Toggling parent checks item + all descendants
  const afterCheckEpic = toggleSubtreeSelection(seedItems, new Set(), 'epic-1');
  assert.equal(afterCheckEpic.size, seedItems.length);
  assert.equal(getCheckboxSelectionState(seedItems, afterCheckEpic, 'epic-1'), 'checked');

  // Unchecking a single leaf makes its ancestors indeterminate
  const withoutStory = toggleSubtreeSelection(seedItems, afterCheckEpic, 'story-1');
  assert.equal(withoutStory.has('story-1'), false);
  assert.equal(getCheckboxSelectionState(seedItems, withoutStory, 'story-1'), 'unchecked');
  assert.equal(getCheckboxSelectionState(seedItems, withoutStory, 'feat-1'), 'indeterminate');
  assert.equal(getCheckboxSelectionState(seedItems, withoutStory, 'epic-1'), 'indeterminate');
  assert.equal(getCheckboxSelectionState(seedItems, withoutStory, 'feat-2'), 'checked');

  // Toggling an indeterminate parent selects the whole subtree
  const rechecked = toggleSubtreeSelection(seedItems, withoutStory, 'feat-1');
  assert.equal(rechecked.has('story-1'), true);
  assert.equal(getCheckboxSelectionState(seedItems, rechecked, 'feat-1'), 'checked');

  // Toggling a fully checked parent clears the whole subtree
  const clearedCap = toggleSubtreeSelection(seedItems, rechecked, 'cap-1');
  assert.equal(clearedCap.has('cap-1'), false);
  assert.equal(clearedCap.has('feat-1'), false);
  assert.equal(clearedCap.has('story-1'), false);
  assert.equal(clearedCap.has('epic-1'), true);

  // filterSelectedItemsForSync keeps all when omitted, filters strictly when provided
  assert.equal(filterSelectedItemsForSync(seedItems).length, seedItems.length);
  assert.deepEqual(
    filterSelectedItemsForSync(seedItems, ['feat-2', 'story-1']).map((i) => i.id),
    ['feat-2', 'story-1'],
  );
  assert.deepEqual(filterSelectedItemsForSync(seedItems, []), []);
});
