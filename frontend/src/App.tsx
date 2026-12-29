import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Lock, Menu, Send, X } from 'lucide-react';
import type {
  AppConfig,
  CreditStatus,
  CredentialStatusMap,
  DocumentAttachment,
  DocumentRecord,
  IssueType,
  JiraIssuesFetchResult,
  SessionInfo,
  SyncLogEntry,
  UserCredentialKey,
  WorkItemNode,
} from '../../shared/types';
import {
  collectDescendantIds,
  createChildItem,
  deleteWorkItemCascade,
  dropItemOntoTarget,
  remapItemParent,
  remapItemToType,
  suggestChildType,
  toggleSubtreeSelection,
  updateWorkItem,
} from '../../shared/hierarchy';
import { formatSourceSummary, validateProjectKey } from '../../shared/validation';
import {
  analyzePrd,
  createSession,
  deleteDocument,
  fetchConfig,
  fetchCreditStatus,
  fetchDocuments,
  fetchJiraIssues,
  fetchSyncLogs,
  logoutSession,
  parseUploadedFiles,
  saveConfig,
  saveCredentials,
  saveDocument,
  setCreditsExhaustedHeader,
  submitToTracker,
} from './lib/api';
import { LoginPage } from './components/LoginPage';
import { Sidebar, type NavTab } from './components/Sidebar';
import { DocumentPane } from './components/DocumentPane';
import { HierarchyTreePane } from './components/HierarchyTreePane';
import { ItemInspector } from './components/ItemInspector';
import { SavedDocumentsView } from './components/SavedDocumentsView';
import { SyncLedgerView } from './components/SyncLedgerView';
import { SettingsView } from './components/SettingsView';
import { HelpView } from './components/HelpView';
import { JiraIssuesModal } from './components/JiraIssuesModal';

function createEmptyDraftDocument(defaultModelId: string, createdBy: string): DocumentRecord {
  const now = new Date().toISOString();
  return {
    id: `doc-${Date.now()}`,
    title: '',
    projectKey: '',
    sourceFilename: 'draft-prd.txt',
    sourceMimeType: 'text/plain',
    sourceSizeBytes: 0,
    parsedText: '',
    attachments: [],
    items: [],
    selectedModelId: defaultModelId,
    createdAt: now,
    updatedAt: now,
    createdBy,
  };
}

function normalizeDocument(doc: DocumentRecord, fallbackModelId?: string): DocumentRecord {
  return {
    ...doc,
    title: typeof doc.title === 'string' ? doc.title : '',
    projectKey: typeof doc.projectKey === 'string' ? doc.projectKey : '',
    sourceFilename: typeof doc.sourceFilename === 'string' ? doc.sourceFilename : 'draft-prd.txt',
    sourceMimeType: typeof doc.sourceMimeType === 'string' ? doc.sourceMimeType : 'text/plain',
    sourceSizeBytes: typeof doc.sourceSizeBytes === 'number' ? doc.sourceSizeBytes : 0,
    parsedText: typeof doc.parsedText === 'string' ? doc.parsedText : '',
    attachments: Array.isArray(doc.attachments) ? doc.attachments : [],
    items: Array.isArray(doc.items) ? doc.items : [],
    selectedModelId: doc.selectedModelId || fallbackModelId || '',
  };
}

function upsertDocInList(list: DocumentRecord[], next: DocumentRecord): DocumentRecord[] {
  const idx = list.findIndex((d) => d.id === next.id);
  if (idx === -1) return [next, ...list];
  const copy = [...list];
  copy[idx] = next;
  return copy;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('workspace');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [envStatus, setEnvStatus] = useState<Record<string, boolean>>({});
  const [credentialStatus, setCredentialStatus] = useState<Partial<CredentialStatusMap>>({});
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogEntry[]>([]);

  const [activeDoc, setActiveDoc] = useState<DocumentRecord | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [checkedItemIds, setCheckedItemIds] = useState<Set<string>>(new Set());
  const [hierarchyFullscreen, setHierarchyFullscreen] = useState(false);
  const [creditStatus, setCreditStatus] = useState<CreditStatus>({
    demoMode: true,
    available: true,
    source: 'demo',
  });
  const [creditsExhausted, setCreditsExhausted] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadWarnings, setUploadWarnings] = useState<string[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [diagramFindings, setDiagramFindings] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [projectKeyError, setProjectKeyError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<DocumentAttachment | null>(null);
  const [jiraModal, setJiraModal] = useState<{
    open: boolean;
    title: string;
    keys: string[];
    loading: boolean;
    error: string | null;
    data: JiraIssuesFetchResult | null;
  }>({ open: false, title: 'JIRA Issues', keys: [], loading: false, error: null, data: null });

  const saveTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((kind: 'info' | 'error', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5500);
  }, []);

  useEffect(() => {
    setCreditsExhaustedHeader(creditsExhausted);
  }, [creditsExhausted]);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const cfgRes = await fetchConfig();
        if (!mounted) return;
        setConfig(cfgRes.config);
        setEnvStatus(cfgRes.envStatus);
        if (cfgRes.credentialStatus) {
          setCredentialStatus(cfgRes.credentialStatus);
        }
      } catch (err) {
        if (mounted) {
          setBootError(err instanceof Error ? err.message : 'Unable to initialize workspace.');
        }
      } finally {
        if (mounted) setBooting(false);
      }
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (jiraModal.open) {
        setJiraModal((prev) => ({ ...prev, open: false }));
      } else if (previewAttachment) {
        setPreviewAttachment(null);
      } else if (selectedItemId) {
        setSelectedItemId(null);
      } else if (hierarchyFullscreen) {
        setHierarchyFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [jiraModal.open, previewAttachment, selectedItemId, hierarchyFullscreen]);

  const scheduleAutoSave = useCallback((doc: DocumentRecord) => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void saveDocument(doc)
        .then(({ document: saved }) => {
          setDocuments((prev) => {
            const idx = prev.findIndex((d) => d.id === saved.id);
            if (idx === -1) return [saved, ...prev];
            const copy = [...prev];
            copy[idx] = saved;
            return copy;
          });
        })
        .catch(() => {
          // Silently ignore autosave failures while locked
        });
    }, 600);
  }, []);

  const handleLogin = useCallback(
    async (email: string) => {
      if (!config) throw new Error('Workspace configuration is not ready yet.');
      const sess = await createSession(email, config.app.deploymentMode);
      const [docsRes, logsRes, creditsRes] = await Promise.all([
        fetchDocuments(),
        fetchSyncLogs(),
        fetchCreditStatus(),
      ]);
      setSession(sess);
      setDocuments(docsRes.documents);
      setSyncLogs(logsRes.logs);
      setCreditStatus(creditsRes);
      setCreditsExhausted(
        !creditsRes.demoMode && creditsRes.source === 'provider' && !creditsRes.available,
      );
      setActiveTab('workspace');
      setActiveDoc(createEmptyDraftDocument(config.ai.defaultModelId, sess.user.name));
      setSelectedItemId(null);
      setCheckedItemIds(new Set());
      setHierarchyFullscreen(false);
      setUploadError(null);
      setUploadWarnings([]);
      setAnalyzeError(null);
      setDiagramFindings([]);
      setProjectKeyError(null);
      setNotice(null);
      setPreviewAttachment(null);
    },
    [config],
  );

  const handleLogout = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    void logoutSession();
    setSession(null);
    setDocuments([]);
    setSyncLogs([]);
    setActiveDoc(null);
    setSelectedItemId(null);
    setCheckedItemIds(new Set());
    setHierarchyFullscreen(false);
    setCreditsExhausted(false);
    setActiveTab('workspace');
    setMobileMenuOpen(false);
    setUploadError(null);
    setUploadWarnings([]);
    setAnalyzeError(null);
    setDiagramFindings([]);
    setProjectKeyError(null);
    setNotice(null);
    setPreviewAttachment(null);
  }, []);

  const handleReloadApp = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (config && session) {
      setActiveTab('workspace');
      setActiveDoc(createEmptyDraftDocument(config.ai.defaultModelId, session.user.name));
      setSelectedItemId(null);
      setCheckedItemIds(new Set());
      setHierarchyFullscreen(false);
      setUploadError(null);
      setUploadWarnings([]);
      setAnalyzeError(null);
      setDiagramFindings([]);
      setProjectKeyError(null);
      setNotice(null);
      setPreviewAttachment(null);
      setMobileMenuOpen(false);
    }
  }, [config, session]);

  const mutateActiveDoc = useCallback(
    (updater: (doc: DocumentRecord) => DocumentRecord) => {
      setActiveDoc((curr) => {
        if (!curr) return curr;
        const next = updater({ ...curr, updatedAt: new Date().toISOString() });
        const hasContent =
          Boolean((next.title ?? '').trim()) ||
          Boolean((next.parsedText ?? '').trim()) ||
          next.attachments.length > 0 ||
          next.items.length > 0;
        if (hasContent) {
          setDocuments((prev) => upsertDocInList(prev, next));
          scheduleAutoSave(next);
        } else {
          setDocuments((prev) =>
            prev.some((d) => d.id === next.id) ? upsertDocInList(prev, next) : prev,
          );
          if (saveTimerRef.current) {
            window.clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
          }
        }
        return next;
      });
    },
    [scheduleAutoSave],
  );

  const handleToggleCredits = (exhausted: boolean) => {
    if (!creditStatus.demoMode) return;
    setCreditsExhausted(exhausted);
    if (exhausted) {
      showNotice(
        'info',
        'AI credits marked exhausted — workspace locked to read-only view.',
      );
    } else {
      showNotice('info', 'AI credits available — editing and analysis unlocked.');
    }
  };

  const handleUploadFiles = async (files: File[], mode: 'replace' | 'append' = 'replace') => {
    if (!activeDoc) return;
    setUploading(true);
    setUploadError(null);
    setUploadWarnings([]);
    try {
      const res = await parseUploadedFiles(files);
      setUploadWarnings(res.warnings);
      setAnalyzeError(null);

      if (mode === 'replace') {
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        setDiagramFindings([]);
        setSelectedItemId(null);
        setCheckedItemIds(new Set());
        setProjectKeyError(null);
        const nextDoc: DocumentRecord = {
          ...activeDoc,
          sourceFilename: res.filename,
          sourceMimeType: res.mimeType,
          sourceSizeBytes: res.totalSizeBytes ?? res.sizeBytes,
          parsedText: res.parsedText,
          attachments: res.attachments,
          items: [],
          lastSyncedAt: undefined,
          lastTrackerTool: undefined,
          updatedAt: new Date().toISOString(),
        };
        setActiveDoc(nextDoc);
        setDocuments((prev) => upsertDocInList(prev, nextDoc));
        void saveDocument(nextDoc)
          .then(({ document: saved }) => {
            setDocuments((prev) => upsertDocInList(prev, saved));
          })
          .catch(() => {
            // Leave updated local state visible even if save is blocked
          });
        showNotice(
          'info',
          `Loaded ${res.filename} — cleared previous attachments, requirement text, and hierarchy.`,
        );
      } else {
        mutateActiveDoc((doc) => {
          const nextAttachments = [...doc.attachments, ...res.attachments];
          const safeExistingText = typeof doc.parsedText === 'string' ? doc.parsedText : '';
          const safeIncomingText = typeof res.parsedText === 'string' ? res.parsedText : '';
          const nextText = safeExistingText.trim()
            ? `${safeExistingText.trim()}\n\n---\n\n${safeIncomingText}`
            : safeIncomingText;
          return {
            ...doc,
            sourceFilename: formatSourceSummary(
              nextAttachments.map((a) => a.filename),
              doc.sourceFilename,
            ),
            sourceSizeBytes: nextAttachments.reduce((sum, a) => sum + a.sizeBytes, 0),
            parsedText: nextText,
            attachments: nextAttachments,
          };
        });
        showNotice(
          'info',
          `Added ${files.length} file${files.length > 1 ? 's' : ''} (${res.filename}) to the current document set.`,
        );
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleAnalyze = async () => {
    if (!activeDoc || creditsExhausted) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    try {
      const result = await analyzePrd({
        documentId: activeDoc.id,
        title: activeDoc.title.trim() || undefined,
        projectKey: activeDoc.projectKey,
        text: activeDoc.parsedText,
        modelId: activeDoc.selectedModelId,
        attachments: activeDoc.attachments,
      });
      const normalizedDoc = normalizeDocument(result.document, config?.ai.defaultModelId);
      setActiveDoc(normalizedDoc);
      setDocuments((prev) => upsertDocInList(prev, normalizedDoc));
      setDiagramFindings(Array.isArray(result.diagramFindings) ? result.diagramFindings : []);
      setSelectedItemId(normalizedDoc.items[0]?.id ?? null);
      setCheckedItemIds(new Set(normalizedDoc.items.map((item) => item.id)));
      showNotice('info', `Generated ${normalizedDoc.items.length} hierarchy items using ${result.modelUsed}.`);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : 'AI analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const selectedSyncItemIds = useMemo(
    () => (activeDoc ? activeDoc.items.filter((item) => checkedItemIds.has(item.id)).map((item) => item.id) : []),
    [activeDoc, checkedItemIds],
  );

  const handleSubmit = async () => {
    if (!activeDoc || !config || !session || creditsExhausted) return;
    if (!session.permissions.canSubmitToTracker) {
      showNotice('error', 'Only Admin or Manager roles can submit items to the issue tracker.');
      return;
    }
    if (selectedSyncItemIds.length === 0) {
      showNotice('error', 'Select at least one hierarchy item to submit.');
      return;
    }

    const keyCheck = validateProjectKey(activeDoc.projectKey);
    if (!keyCheck.ok) {
      setProjectKeyError(keyCheck.error ?? 'Invalid Project Key.');
      return;
    }
    setProjectKeyError(null);
    setSubmitting(true);
    try {
      // Flush pending local edits before idempotent sync
      await saveDocument({ ...activeDoc, projectKey: keyCheck.normalized });
      const activeTool = config.issueTracker.activeTool;
      if (!activeTool) {
        showNotice('error', 'Select an Issue Tracker in Settings before submitting.');
        return;
      }
      const result = await submitToTracker(
        activeDoc.id,
        keyCheck.normalized,
        activeTool,
        selectedSyncItemIds,
      );
      const normalizedDoc = normalizeDocument(result.document, config.ai.defaultModelId);
      setActiveDoc(normalizedDoc);
      setDocuments((prev) => prev.map((d) => (d.id === normalizedDoc.id ? normalizedDoc : d)));
      setSyncLogs((prev) => [result.syncLog, ...prev]);

      const toolLabel = config.issueTracker.tools[activeTool].displayName;
      const modeLabel = result.mode === 'live' ? '' : ' (sandbox sync)';
      showNotice(
        'info',
        `Submitted to ${toolLabel}${modeLabel}: ${result.syncLog.createdCount} created, ${result.syncLog.updatedCount} updated, ${result.syncLog.unchangedCount} unchanged.`,
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Issue tracker submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateItem = (
    itemId: string,
    patch: Partial<
      Pick<
        WorkItemNode,
        'title' | 'description' | 'type' | 'priority' | 'storyPoints' | 'acceptanceCriteria' | 'labels'
      >
    >,
  ) => {
    mutateActiveDoc((doc) => ({
      ...doc,
      items: updateWorkItem(doc.items, itemId, patch),
    }));
  };

  const handleRemapParent = (itemId: string, newParentId: string | null) => {
    mutateActiveDoc((doc) => ({
      ...doc,
      items: remapItemParent(doc.items, itemId, newParentId),
    }));
  };

  const handleRemapType = (itemId: string, newType: IssueType) => {
    const target = activeDoc?.items.find((item) => item.id === itemId);
    if (!target || target.type === newType) return;
    try {
      mutateActiveDoc((doc) => ({
        ...doc,
        items: remapItemToType(doc.items, itemId, newType),
      }));
      showNotice('info', `Changed "${target.title}" from ${target.type} to ${newType}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to change item type.');
    }
  };

  const handleDropOntoItem = (draggedId: string, targetId: string) => {
    if (!activeDoc) return;
    const target = activeDoc.items.find((item) => item.id === targetId);
    try {
      const outcome = dropItemOntoTarget(activeDoc.items, draggedId, targetId);
      if (outcome.items === activeDoc.items) return;
      mutateActiveDoc((doc) => ({
        ...doc,
        items: dropItemOntoTarget(doc.items, draggedId, targetId).items,
      }));
      if (outcome.changedType) {
        showNotice(
          'info',
          `Remapped "${outcome.movedItem.title}" to ${outcome.movedItem.type}${target ? ` near "${target.title}"` : ''}.`,
        );
      } else {
        showNotice(
          'info',
          `Moved "${outcome.movedItem.title}" under "${target?.title ?? 'target'}".`,
        );
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to drop item there.');
    }
  };

  const handleToggleCheckItem = (itemId: string) => {
    if (!activeDoc) return;
    setCheckedItemIds((prev) => toggleSubtreeSelection(activeDoc.items, prev, itemId));
  };

  const handleAddRootEpic = () => {
    if (!activeDoc) return;
    const newEpic = createChildItem(activeDoc.items, null, 'EPIC', 'New EPIC');
    mutateActiveDoc((doc) => ({
      ...doc,
      items: [...doc.items, newEpic],
    }));
    setCheckedItemIds((prev) => new Set([...prev, newEpic.id]));
    setSelectedItemId(newEpic.id);
  };

  const handleAddChild = (parentId: string, parentType: IssueType) => {
    if (!activeDoc) return;
    const nextType = suggestChildType(parentType);
    const child = createChildItem(activeDoc.items, parentId, nextType, `New ${nextType}`);
    mutateActiveDoc((doc) => ({
      ...doc,
      items: [...doc.items, child],
    }));
    setCheckedItemIds((prev) => new Set([...prev, child.id]));
    setSelectedItemId(child.id);
  };

  const handleDeleteItem = (itemId: string) => {
    const removedIds = activeDoc ? collectDescendantIds(activeDoc.items, itemId) : new Set<string>();
    removedIds.add(itemId);
    mutateActiveDoc((doc) => ({
      ...doc,
      items: deleteWorkItemCascade(doc.items, itemId),
    }));
    setCheckedItemIds((prev) => {
      const next = new Set(prev);
      for (const id of removedIds) next.delete(id);
      return next;
    });
    if (selectedItemId && removedIds.has(selectedItemId)) setSelectedItemId(null);
  };

  const handleSaveConfig = async (nextCfg: AppConfig) => {
    const res = await saveConfig(nextCfg);
    setConfig(res.config);
    showNotice('info', 'Global configuration updated.');
  };

  const handleSaveCredentials = async (
    updates: Partial<Record<UserCredentialKey, string | null>>,
  ) => {
    const res = await saveCredentials(updates);
    setCredentialStatus(res.credentialStatus);
    setEnvStatus(res.envStatus);
    showNotice('info', 'Credentials saved securely on the server.');
  };

  const handleViewJiraIssues = useCallback(async (keys: string[], title?: string) => {
    const modalTitle = title ?? `JIRA Issues${activeDoc?.projectKey ? ` · ${activeDoc.projectKey}` : ''}`;
    setJiraModal({
      open: true,
      title: modalTitle,
      keys,
      loading: true,
      error: null,
      data: null,
    });
    try {
      const data = await fetchJiraIssues(keys);
      setJiraModal((prev) =>
        prev.open && prev.keys === keys ? { ...prev, loading: false, data, error: null } : prev,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch JIRA issues.';
      setJiraModal((prev) =>
        prev.open && prev.keys === keys ? { ...prev, loading: false, error: msg } : prev,
      );
    }
  }, [activeDoc?.projectKey]);

  const handleDeleteDocument = async (id: string) => {
    try {
      await deleteDocument(id);
      setDocuments((prev) => prev.filter((d) => d.id !== id));
      if (activeDoc?.id === id) {
        const remaining = documents.find((d) => d.id !== id) ?? null;
        if (remaining) {
          setActiveDoc(remaining);
          setSelectedItemId(remaining.items[0]?.id ?? null);
          setCheckedItemIds(new Set(remaining.items.map((item) => item.id)));
        } else if (config && session) {
          setActiveDoc(createEmptyDraftDocument(config.ai.defaultModelId, session.user.name));
          setSelectedItemId(null);
          setCheckedItemIds(new Set());
        } else {
          setActiveDoc(null);
          setSelectedItemId(null);
          setCheckedItemIds(new Set());
        }
      }
      showNotice('info', 'Saved document deleted.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Unable to delete document.');
    }
  };

  const activeTrackerDisplay = config?.issueTracker.activeTool
    ? config.issueTracker.tools[config.issueTracker.activeTool]?.displayName ?? 'Tracker'
    : 'Tracker';

  const selectedItem = useMemo(
    () => activeDoc?.items.find((item) => item.id === selectedItemId) ?? null,
    [activeDoc, selectedItemId],
  );

  const readOnly = creditsExhausted;
  const canEdit = !readOnly && Boolean(session?.permissions.canEditTree);
  const canDelete = !readOnly && Boolean(session?.permissions.canDeleteItems);
  const canSubmit = !readOnly && Boolean(session?.permissions.canSubmitToTracker);
  const canExport = !readOnly && Boolean(session?.permissions.canExport);
  const canManageConfig = Boolean(session?.permissions.canManageConfig);

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 gap-2.5 text-sm">
        <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
        <span>Loading Kinex workspace…</span>
      </div>
    );
  }

  if (bootError || !config) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-2">
          <h1 className="font-display text-lg font-semibold text-slate-900">Unable to start workspace</h1>
          <p className="text-sm text-slate-600">{bootError ?? 'Unexpected initialization error.'}</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <LoginPage
        deploymentMode={config.app.deploymentMode}
        onLogin={handleLogin}
      />
    );
  }

  return (
    <div className="h-screen flex overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        session={session}
        creditsExhausted={creditsExhausted}
        creditStatus={creditStatus}
        onToggleCredits={handleToggleCredits}
        documentCount={documents.length}
        syncCount={syncLogs.length}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onReload={handleReloadApp}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Bar Contract: Breadcrumb on left, Project Key + single Submit primary CTA on right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-md shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap overflow-hidden">
              <a
                href="/"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  handleReloadApp();
                }}
                className="text-slate-500 hover:text-blue-700 transition-colors hidden sm:inline"
              >
                Kinex
              </a>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-display font-semibold text-slate-900 truncate">
                {activeTab === 'workspace'
                  ? activeDoc?.title.trim() || 'Untitled PRD'
                  : activeTab === 'documents'
                    ? 'Saved PRDs'
                    : activeTab === 'sync'
                      ? 'Sync Ledger'
                      : activeTab === 'settings'
                        ? 'Settings'
                        : 'Help'}
              </span>
            </div>
          </div>

          {activeTab === 'workspace' && activeDoc && (
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="project-key-input"
                  className="hidden md:inline text-xs font-medium text-slate-600 whitespace-nowrap"
                >
                  Project Key
                </label>
                <input
                  id="project-key-input"
                  type="text"
                  value={activeDoc.projectKey}
                  disabled={readOnly}
                  onChange={(e) => {
                    setProjectKeyError(null);
                    mutateActiveDoc((doc) => ({
                      ...doc,
                      projectKey: e.target.value.toUpperCase(),
                    }));
                  }}
                  placeholder="PLAT"
                  aria-label="Project Key"
                  className={`w-20 sm:w-24 px-2.5 py-1.5 text-xs font-mono font-semibold uppercase bg-slate-50 border rounded-md text-slate-900 focus:bg-white focus:border-blue-600 disabled:opacity-50 ${
                    projectKeyError ? 'border-red-500' : 'border-slate-300'
                  }`}
                />
              </div>
              <button
                type="button"
                disabled={
                  readOnly ||
                  !canSubmit ||
                  submitting ||
                  activeDoc.items.length === 0 ||
                  selectedSyncItemIds.length === 0
                }
                onClick={() => void handleSubmit()}
                title={
                  !canSubmit && !readOnly
                    ? 'Admin or Manager role required to submit items'
                    : activeDoc.items.length > 0 && selectedSyncItemIds.length === 0
                      ? 'Select at least one hierarchy item to submit'
                      : undefined
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  Submit to {activeTrackerDisplay}
                  {activeDoc.items.length > 0 &&
                  selectedSyncItemIds.length > 0 &&
                  selectedSyncItemIds.length < activeDoc.items.length
                    ? ` (${selectedSyncItemIds.length}/${activeDoc.items.length})`
                    : ''}
                </span>
              </button>
            </div>
          )}
        </header>

        {/* Read-only lock banner when AI credits are exhausted (Requirement 15) */}
        {creditsExhausted && (
          <div
            role="status"
            className="bg-amber-50 border-b border-amber-200 px-4 lg:px-6 py-2 flex items-center gap-2 text-xs text-amber-900 shrink-0"
          >
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              AI credits exhausted ({session.deploymentMode === 'enterprise' ? 'organization' : 'personal provider'} limit reached). Read-only mode is active — previously created items remain viewable, and editing, uploads, analysis, and submission are disabled.
            </span>
          </div>
        )}

        {projectKeyError && activeTab === 'workspace' && (
          <div
            role="alert"
            className="bg-red-50 border-b border-red-200 px-4 lg:px-6 py-1.5 text-xs text-red-700 shrink-0"
          >
            {projectKeyError}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className={`px-4 lg:px-6 py-2 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
              notice.kind === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-slate-900 border-slate-800 text-slate-100'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setNotice(null)}
              className="opacity-70 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-h-0 overflow-hidden">
          {activeTab === 'workspace' && activeDoc && (
            <div
              className={`relative h-full flex flex-col overflow-y-auto lg:overflow-hidden ${
                hierarchyFullscreen
                  ? 'lg:grid lg:grid-cols-1'
                  : 'lg:grid lg:grid-cols-[minmax(360px,0.82fr)_1.18fr]'
              }`}
            >
              {!hierarchyFullscreen && (
                <div className="lg:h-full min-w-0 overflow-hidden">
                  <DocumentPane
                    title={activeDoc.title}
                    onChangeTitle={(title) => mutateActiveDoc((d) => ({ ...d, title }))}
                    sourceFilename={activeDoc.sourceFilename}
                    sourceSizeBytes={activeDoc.sourceSizeBytes}
                    parsedText={activeDoc.parsedText}
                    onChangeParsedText={(parsedText) => mutateActiveDoc((d) => ({ ...d, parsedText }))}
                    attachments={activeDoc.attachments}
                    onRemoveAttachment={(id) =>
                      mutateActiveDoc((d) => {
                        const nextAttachments = d.attachments.filter((a) => a.id !== id);
                        return {
                          ...d,
                          attachments: nextAttachments,
                          sourceFilename: formatSourceSummary(
                            nextAttachments.map((a) => a.filename),
                            'draft-prd.txt',
                          ),
                          sourceSizeBytes:
                            nextAttachments.length > 0
                              ? nextAttachments.reduce((sum, a) => sum + a.sizeBytes, 0)
                              : 0,
                        };
                      })
                    }
                    onClearAttachments={() =>
                      mutateActiveDoc((d) => ({
                        ...d,
                        attachments: [],
                        sourceFilename: 'draft-prd.txt',
                        sourceSizeBytes: 0,
                      }))
                    }
                    onUploadFiles={handleUploadFiles}
                    uploading={uploading}
                    uploadError={uploadError}
                    uploadWarnings={uploadWarnings}
                    models={config.ai.orgAllowedModels}
                    selectedModelId={activeDoc.selectedModelId}
                    defaultModelId={config.ai.defaultModelId}
                    onChangeModel={(selectedModelId) =>
                      mutateActiveDoc((d) => ({ ...d, selectedModelId }))
                    }
                    onManageModels={() => setActiveTab('settings')}
                    onAnalyze={handleAnalyze}
                    analyzing={analyzing}
                    analyzeError={analyzeError}
                    diagramFindings={diagramFindings}
                    readOnly={!canEdit}
                    deploymentMode={session.deploymentMode}
                    onPreviewImage={setPreviewAttachment}
                  />
                </div>
              )}

              <div className="flex-1 min-w-0 lg:h-full overflow-hidden">
                <HierarchyTreePane
                  documentTitle={activeDoc.title.trim() || 'Untitled PRD'}
                  projectKey={activeDoc.projectKey}
                  items={activeDoc.items}
                  selectedItemId={selectedItemId}
                  onSelectItem={setSelectedItemId}
                  checkedItemIds={checkedItemIds}
                  onToggleCheckItem={handleToggleCheckItem}
                  onSetCheckedItemIds={setCheckedItemIds}
                  isFullscreen={hierarchyFullscreen}
                  onToggleFullscreen={() => setHierarchyFullscreen((prev) => !prev)}
                  onAddRootEpic={handleAddRootEpic}
                  onAddChild={handleAddChild}
                  onRemapType={handleRemapType}
                  onDropOntoItem={handleDropOntoItem}
                  readOnly={!canEdit}
                  canExport={canExport}
                  onViewJiraIssues={
                    config.issueTracker.activeTool === 'jira'
                      ? (keys) => void handleViewJiraIssues(keys)
                      : undefined
                  }
                />
              </div>

              {selectedItem && (
                <>
                  <div
                    className="fixed inset-0 z-30 bg-slate-900/15"
                    onClick={() => setSelectedItemId(null)}
                    aria-hidden="true"
                  />
                  <ItemInspector
                    item={selectedItem}
                    allItems={activeDoc.items}
                    onUpdate={handleUpdateItem}
                    onRemapParent={handleRemapParent}
                    onAddChild={handleAddChild}
                    onDelete={handleDeleteItem}
                    onClose={() => setSelectedItemId(null)}
                    readOnly={!canEdit}
                    canDelete={canDelete}
                  />
                </>
              )}
            </div>
          )}

          {activeTab === 'documents' && (
            <div className="h-full overflow-y-auto">
              <SavedDocumentsView
                documents={documents}
                activeDocumentId={activeDoc?.id ?? ''}
                onOpen={(doc) => {
                  const normalizedDoc = normalizeDocument(doc, config.ai.defaultModelId);
                  setActiveDoc(normalizedDoc);
                  setSelectedItemId(normalizedDoc.items[0]?.id ?? null);
                  setCheckedItemIds(new Set(normalizedDoc.items.map((item) => item.id)));
                  setActiveTab('workspace');
                }}
                onDelete={(id) => void handleDeleteDocument(id)}
                readOnly={readOnly}
                canDelete={canDelete}
              />
            </div>
          )}

          {activeTab === 'sync' && (
            <div className="h-full overflow-y-auto">
              <SyncLedgerView
                logs={syncLogs}
                onViewJiraIssues={(keys, title) => void handleViewJiraIssues(keys, title)}
              />
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="h-full overflow-y-auto">
              <SettingsView
                config={config}
                envStatus={envStatus}
                credentialStatus={credentialStatus}
                canManageConfig={canManageConfig}
                readOnly={readOnly}
                onSaveConfig={handleSaveConfig}
                onSaveCredentials={handleSaveCredentials}
              />
            </div>
          )}

          {activeTab === 'help' && (
            <div className="h-full overflow-y-auto">
              <HelpView
                config={config}
                envStatus={envStatus}
                credentialStatus={credentialStatus}
                userRole={session.user.role}
                onOpenSettings={() => setActiveTab('settings')}
                onOpenWorkspace={() => setActiveTab('workspace')}
              />
            </div>
          )}
        </main>
      </div>

      {/* Full-size diagram preview dialog */}
      {previewAttachment && previewAttachment.previewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Diagram preview: ${previewAttachment.filename}`}
          className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-6"
          onClick={() => setPreviewAttachment(null)}
        >
          <div
            className="bg-white rounded-lg border border-slate-200 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 truncate">
                {previewAttachment.filename}
              </span>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setPreviewAttachment(null)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-slate-50 overflow-auto flex items-center justify-center">
              <img
                src={previewAttachment.previewUrl}
                alt={previewAttachment.filename}
                referrerPolicy="no-referrer"
                className="max-h-[75vh] w-auto object-contain rounded border border-slate-200 bg-white"
              />
            </div>
          </div>
        </div>
      )}
      {jiraModal.open && (
        <JiraIssuesModal
          title={jiraModal.title}
          loading={jiraModal.loading}
          error={jiraModal.error}
          data={jiraModal.data}
          onRefresh={() => void handleViewJiraIssues(jiraModal.keys, jiraModal.title)}
          onClose={() => setJiraModal((prev) => ({ ...prev, open: false }))}
        />
      )}
    </div>
  );
}
