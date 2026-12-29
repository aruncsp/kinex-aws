import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import mammoth from 'mammoth';
import { z } from 'zod';
import { dbStore, USER_CREDENTIAL_KEYS } from './backend/server/store';
import { SessionStore } from './backend/server/sessionStore';
import { analyzePrd } from './backend/server/aiAnalyzer';
import { executeIdempotentSync, fetchJiraIssuesByKeys } from './backend/server/trackerAdapter';
import { logEvent } from './backend/server/logger';
import { fetchLiveCreditStatus, isDemoModeEnabled } from './backend/server/credits';
import {
  formatSourceSummary,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  validateProjectKey,
  validateUploadFile,
} from './shared/validation';
import type {
  DeploymentMode,
  DocumentAttachment,
  DocumentRecord,
  IssueTrackerId,
  SessionInfo,
  UserRole,
} from './shared/types';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      session?: SessionInfo;
    }
  }
}

const configAtBoot = dbStore.getConfig();
const sessionStore = new SessionStore(
  configAtBoot.app.session.ttlSeconds,
  configAtBoot.app.session.keyPrefix,
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: MAX_UPLOAD_FILES,
  },
});

const createSessionSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  deploymentMode: z.enum(['enterprise', 'personal']).default('enterprise'),
});

const updateSessionSchema = z.object({
  role: z.enum(['admin', 'manager', 'user']).default('admin'),
  deploymentMode: z.enum(['enterprise', 'personal']).default('enterprise'),
});

const analyzeSchema = z
  .object({
    documentId: z.string().optional(),
    title: z.string().max(200).optional(),
    projectKey: z.string().max(30).optional(),
    text: z.string().max(120000),
    modelId: z.string().min(1).max(100),
    attachments: z
      .array(
        z.object({
          id: z.string(),
          filename: z.string(),
          mimeType: z.string(),
          sizeBytes: z.number(),
          kind: z.enum(['document', 'image']),
          previewUrl: z.string().optional(),
          base64Data: z.string().optional(),
        }),
      )
      .optional(),
  })
  .superRefine((data, ctx) => {
    const hasMultimodal = (data.attachments ?? []).some(
      (att) =>
        Boolean(att.base64Data) ||
        (att.kind === 'image' && Boolean(att.previewUrl)) ||
        att.mimeType === 'application/pdf',
    );
    if (data.text.trim().length < 10 && !hasMultimodal) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: 'Provide at least 10 characters of requirement text or attach an image/PDF.',
      });
    }
  });

const workItemSchema = z.object({
  id: z.string().min(1),
  parentId: z.string().nullable(),
  type: z.enum(['EPIC', 'Capability', 'Feature', 'Story']),
  title: z.string().min(1).max(300),
  description: z.string().max(5000),
  acceptanceCriteria: z.array(z.string().max(500)),
  storyPoints: z.number().int().min(0).max(100),
  priority: z.enum(['High', 'Medium', 'Low']),
  labels: z.array(z.string().max(50)),
  sourceRef: z.string().max(300).optional(),
  trackerKey: z.string().max(60).optional(),
  lastSyncedHash: z.string().max(60).optional(),
  syncStatus: z.enum(['unsynced', 'synced', 'modified']),
  order: z.number().int().min(0),
});

const saveDocumentSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(1).max(200),
  projectKey: z.string().max(30),
  sourceFilename: z.string().max(255).default('draft-prd.txt'),
  sourceMimeType: z.string().max(120).default('text/plain'),
  sourceSizeBytes: z.number().min(0).default(0),
  parsedText: z.string().max(120000),
  selectedModelId: z.string().max(100),
  attachments: z.array(z.any()).optional(),
  items: z.array(workItemSchema),
});

const submitSchema = z.object({
  projectKey: z.string().min(1),
  tool: z.enum(['jira', 'youtrack', 'linear', 'azure_devops']).optional(),
  selectedItemIds: z.array(z.string().min(1)).optional(),
});

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim() || undefined;
}

function requireSession(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  void sessionStore
    .get(token)
    .then((session) => {
      if (!session) {
        res.status(401).json({ error: 'Active session required. Please sign in.' });
        return;
      }
      req.session = session;
      next();
    })
    .catch(() => {
      res.status(500).json({ error: 'Unable to validate active session.' });
    });
}

function checkCreditLockHeader(req: Request, res: Response): boolean {
  if (req.headers['x-ai-credits-exhausted'] === 'true') {
    res.status(403).json({
      error:
        'AI credits are exhausted. Workspace is in read-only mode — you can view previously created items only.',
    });
    return true;
  }
  return false;
}

async function parseUploadedFile(file: Express.Multer.File): Promise<{
  text: string;
  attachment: DocumentAttachment;
  warning?: string;
}> {
  const ext = path.extname(file.originalname).toLowerCase();
  const attachmentId = `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  if (ext === '.txt' || ext === '.md') {
    const mimeType = ext === '.md' ? 'text/markdown' : 'text/plain';
    return {
      text: file.buffer.toString('utf-8'),
      attachment: {
        id: attachmentId,
        filename: file.originalname,
        mimeType,
        sizeBytes: file.size,
        kind: 'document',
      },
    };
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    const extracted = result.value.trim();
    return {
      text: extracted || `[No readable text found in ${file.originalname}]`,
      attachment: {
        id: attachmentId,
        filename: file.originalname,
        mimeType:
          file.mimetype ||
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sizeBytes: file.size,
        kind: 'document',
      },
    };
  }

  if (ext === '.doc') {
    // Legacy binary Word format: extract printable ASCII/UTF-8 runs as best effort
    const printable = file.buffer
      .toString('latin1')
      .replace(/[^\x20-\x7E\r\n\t]+/g, ' ')
      .replace(/\s{3,}/g, '\n')
      .trim();
    return {
      text:
        printable.length > 40
          ? printable.slice(0, 30000)
          : `[Legacy .doc file "${file.originalname}" attached. Convert to .docx or paste text into the editor for higher extraction fidelity.]`,
      attachment: {
        id: attachmentId,
        filename: file.originalname,
        mimeType: file.mimetype || 'application/msword',
        sizeBytes: file.size,
        kind: 'document',
      },
      warning:
        'Legacy binary .doc files use best-effort text extraction. For exact formatting, prefer .docx or .pdf.',
    };
  }

  if (ext === '.pdf') {
    const base64Data = file.buffer.toString('base64');
    return {
      text: `[PDF uploaded: ${file.originalname} (${(file.size / 1024).toFixed(1)} KB). Review or add notes here — the full PDF is sent to the multimodal AI model during analysis.]`,
      attachment: {
        id: attachmentId,
        filename: file.originalname,
        mimeType: 'application/pdf',
        sizeBytes: file.size,
        kind: 'document',
        base64Data,
      },
    };
  }

  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
    const mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
    const base64Data = file.buffer.toString('base64');
    return {
      text: `[Architecture diagram attached: ${file.originalname} (${(file.size / 1024).toFixed(1)} KB). Add any extra business rules here — the AI model will inspect the diagram directly.]`,
      attachment: {
        id: attachmentId,
        filename: file.originalname,
        mimeType,
        sizeBytes: file.size,
        kind: 'image',
        previewUrl: `data:${mimeType};base64,${base64Data}`,
        base64Data,
      },
    };
  }

  throw new Error(`Unsupported file extension: ${ext}`);
}

function sanitizeDocumentForClient(doc: DocumentRecord): DocumentRecord {
  return {
    ...doc,
    attachments: doc.attachments.map((att) => ({
      id: att.id,
      filename: att.filename,
      mimeType: att.mimeType,
      sizeBytes: att.sizeBytes,
      kind: att.kind,
      previewUrl: att.previewUrl,
    })),
  };
}

export function createApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '30mb' }));

  // Attach request ID for CloudWatch tracing
  app.use((req, res, next) => {
    req.requestId = crypto.randomBytes(6).toString('hex');
    res.setHeader('X-Request-Id', req.requestId);
    next();
  });

  // Explicit CORS allowlist for split-origin deployments (e.g. Amplify frontend -> backend API)
  const allowedOrigins = new Set<string>();
  const rawOrigins = [
    ...(process.env.CORS_ALLOWED_ORIGINS ?? '').split(','),
    process.env.APP_URL ?? '',
  ];
  for (const candidate of rawOrigins) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowedOrigins.add(parsed.origin);
      }
    } catch {
      // Skip invalid origin entries (e.g. placeholder values)
    }
  }

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-AI-Credits-Exhausted',
      );
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') {
      res.status(origin && allowedOrigins.has(origin) ? 204 : 403).end();
      return;
    }
    next();
  });

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    const redisStatus = sessionStore.getStatus();
    res.json({
      status: 'ok',
      service: 'kinex-api',
      sessionBackend: redisStatus.activeBackend,
      redis: redisStatus,
      aiConfigured: Boolean(dbStore.getCredential('GEMINI_API_KEY')),
      demoMode: isDemoModeEnabled(),
      liveJiraConfigured: Boolean(
        dbStore.getCredential('JIRA_BASE_URL') &&
          dbStore.getCredential('JIRA_USER_EMAIL') &&
          dbStore.getCredential('JIRA_API_TOKEN'),
      ),
    });
  });

  // Live AI credits status (never persisted in database)
  app.get('/api/credits/status', requireSession, async (_req, res) => {
    const status = await fetchLiveCreditStatus();
    res.json(status);
  });

  // Session creation (email sign-in) / SSO / OAuth bootstrap
  app.post('/api/session', async (req, res) => {
    const parsed = createSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? 'Please enter a valid email address.';
      res.status(400).json({ error: msg });
      return;
    }
    try {
      const { email, deploymentMode } = parsed.data;
      const role: UserRole = 'admin';
      const cfg = dbStore.getConfig();
      const session = await sessionStore.create(role, deploymentMode, cfg.auth.rbac[role], email);
      res.status(201).json(session);
    } catch {
      res.status(500).json({ error: 'Unable to create session.' });
    }
  });

  app.get('/api/session', requireSession, (req, res) => {
    res.json(req.session);
  });

  app.patch('/api/session', requireSession, async (req, res) => {
    const parsed = updateSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success || !req.session) {
      res.status(400).json({ error: 'Invalid session update.' });
      return;
    }
    try {
      const cfg = dbStore.getConfig();
      const updated = await sessionStore.updateSession(
        req.session.token,
        parsed.data.role as UserRole,
        parsed.data.deploymentMode as DeploymentMode,
        cfg.auth.rbac[parsed.data.role],
      );
      if (!updated) {
        res.status(401).json({ error: 'Session expired.' });
        return;
      }
      res.json(updated);
    } catch {
      res.status(500).json({ error: 'Unable to update session.' });
    }
  });

  app.delete('/api/session', async (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      await sessionStore.delete(token);
    }
    res.status(204).send();
  });

  // Config endpoints
  app.get('/api/config', (_req, res) => {
    res.json({
      config: dbStore.getConfig(),
      envStatus: dbStore.getEnvStatusMap(),
      credentialStatus: dbStore.getCredentialStatuses(),
    });
  });

  // Update user-managed API keys and issue tracker credentials (secrets stored server-side only)
  const credentialsSchema = z
    .object(
      Object.fromEntries(
        USER_CREDENTIAL_KEYS.map((key) => [
          key,
          z.union([z.string().max(1000), z.null()]).optional(),
        ]),
      ) as Record<(typeof USER_CREDENTIAL_KEYS)[number], z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodNull]>>>,
    )
    .strict();

  app.put('/api/credentials', requireSession, (req, res) => {
    if (checkCreditLockHeader(req, res)) return;
    if (!req.session?.permissions.canManageConfig) {
      res.status(403).json({ error: 'Only Admin role can modify credentials.' });
      return;
    }
    const parsed = credentialsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid credential fields provided.' });
      return;
    }
    const credentialStatus = dbStore.updateCredentials(parsed.data);
    logEvent('INFO', 'credentials.updated', {
      keys: Object.keys(parsed.data),
      actor: req.session.user.email,
    }, req.requestId);
    res.json({
      credentialStatus,
      envStatus: dbStore.getEnvStatusMap(),
    });
  });

  app.put('/api/config', requireSession, (req, res) => {
    if (checkCreditLockHeader(req, res)) return;
    if (!req.session?.permissions.canManageConfig) {
      res.status(403).json({ error: 'Only Admin role can modify global configuration.' });
      return;
    }
    const body = req.body as Partial<ReturnType<typeof dbStore.getConfig>>;
    const current = dbStore.getConfig();
    const nextConfig = {
      ...current,
      app: {
        ...current.app,
        deploymentMode:
          body.app?.deploymentMode === 'personal' ? 'personal' : body.app?.deploymentMode === 'enterprise' ? 'enterprise' : current.app.deploymentMode,
      },
      issueTracker: {
        ...current.issueTracker,
        activeTool:
          body.issueTracker?.activeTool === ''
            ? ''
            : body.issueTracker?.activeTool && body.issueTracker.activeTool in current.issueTracker.tools
              ? body.issueTracker.activeTool
              : current.issueTracker.activeTool,
      },
      ai: (() => {
        const allowedProviders = new Set(['gemini', 'openai', 'anthropic']);
        const sanitizedModels = Array.isArray(body.ai?.orgAllowedModels)
          ? body.ai.orgAllowedModels
              .filter((m) => m && typeof m.id === 'string' && typeof m.label === 'string' && m.id.trim() && m.label.trim())
              .slice(0, 30)
              .map((m) => {
                const provider = allowedProviders.has(m.provider) ? m.provider : 'openai';
                const secretRefEnv = String(m.secretRefEnv || '')
                  .toUpperCase()
                  .replace(/[^A-Z0-9_]/g, '')
                  .slice(0, 64) || (provider === 'openai' ? 'OPENAI_API_KEY' : provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY');
                const id = m.id.trim().slice(0, 100);
                return {
                  id,
                  provider,
                  label: m.label.trim().slice(0, 80),
                  description: typeof m.description === 'string' ? m.description.trim().slice(0, 140) : undefined,
                  supportsVision: Boolean(m.supportsVision),
                  supportsPdf: Boolean(m.supportsPdf),
                  secretRefEnv,
                  runtimeAvailable: provider === 'gemini' && (id === 'gemini-helium' || id === 'gemini-3.5-flash-lite'),
                  enabled: m.enabled !== false,
                };
              })
          : current.ai.orgAllowedModels;
        const enabledModels = sanitizedModels.filter((m) => m.enabled !== false);
        const pool = enabledModels.length > 0 ? enabledModels : sanitizedModels;
        const requestedDefault = body.ai?.defaultModelId || current.ai.defaultModelId;
        const defaultModelId = pool.some((m) => m.id === requestedDefault)
          ? requestedDefault
          : (pool[0]?.id ?? current.ai.defaultModelId);
        return {
          ...current.ai,
          defaultModelId,
          orgAllowedModels: sanitizedModels,
          personalProfile: body.ai?.personalProfile
            ? {
                provider: allowedProviders.has(body.ai.personalProfile.provider)
                  ? body.ai.personalProfile.provider
                  : current.ai.personalProfile.provider,
                modelId: String(body.ai.personalProfile.modelId || current.ai.personalProfile.modelId).trim().slice(0, 100),
                secretRefName: String(body.ai.personalProfile.secretRefName || '').replace(/[^A-Z0-9_]/g, '').slice(0, 64),
                secretStore: 'AWS Secrets Manager / Server Environment',
              }
            : current.ai.personalProfile,
        };
      })(),
    };
    const saved = dbStore.updateConfig(nextConfig);
    logEvent('INFO', 'config.updated', {
      actor: req.session.user.email,
      activeTool: saved.issueTracker.activeTool,
      defaultModelId: saved.ai.defaultModelId,
    }, req.requestId);
    res.json({ config: saved });
  });

  // Upload & Parse document endpoint
  app.post(
    '/api/documents/parse',
    requireSession,
    upload.array('files', MAX_UPLOAD_FILES),
    async (req, res) => {
      if (checkCreditLockHeader(req, res)) return;
      if (!req.session?.permissions.canAnalyze) {
        res.status(403).json({ error: 'You do not have permission to upload documents.' });
        return;
      }

      const files = (req.files as Express.Multer.File[]) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Select at least one file to parse.' });
        return;
      }

      try {
        const textParts: string[] = [];
        const attachments: DocumentAttachment[] = [];
        const warnings: string[] = [];

        for (const file of files) {
          const validation = validateUploadFile({
            name: file.originalname,
            size: file.size,
            type: file.mimetype,
          });
          if (!validation.ok) {
            res.status(400).json({ error: validation.error });
            return;
          }
          const parsed = await parseUploadedFile(file);
          textParts.push(`=== Source File: ${file.originalname} ===\n${parsed.text.trim()}`);
          attachments.push(parsed.attachment);
          if (parsed.warning) warnings.push(parsed.warning);
        }

        const totalSizeBytes = files.reduce((sum, f) => sum + f.size, 0);
        const displayFilename = formatSourceSummary(files.map((f) => f.originalname));

        logEvent(
          'INFO',
          'documents.parsed',
          {
            fileCount: files.length,
            totalBytes: totalSizeBytes,
            filenames: files.map((f) => f.originalname),
          },
          req.requestId,
        );

        res.json({
          filename: displayFilename,
          mimeType: files.length === 1 ? files[0].mimetype : 'multipart/mixed',
          sizeBytes: totalSizeBytes,
          fileCount: files.length,
          totalSizeBytes,
          files: attachments.map((att) => ({
            filename: att.filename,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            kind: att.kind,
          })),
          parsedText: textParts.join('\n\n---\n\n'),
          attachments,
          warnings,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Document parsing failed.';
        logEvent('ERROR', 'documents.parse.failed', { error: msg }, req.requestId);
        res.status(500).json({ error: msg });
      }
    },
  );

  // Analyze PRD with Gemini
  app.post('/api/documents/analyze', requireSession, async (req, res) => {
    if (checkCreditLockHeader(req, res)) return;
    if (!req.session?.permissions.canAnalyze) {
      res.status(403).json({ error: 'Your role cannot run AI analysis.' });
      return;
    }

    const parsed = analyzeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid analyze payload.' });
      return;
    }

    try {
      const existing = parsed.data.documentId ? dbStore.getDocument(parsed.data.documentId) : undefined;
      const existingAttById = new Map(
        (existing?.attachments ?? []).map((att) => [att.id, att]),
      );
      const hydratedAttachments = (parsed.data.attachments ?? []).map((att) => {
        const stored = existingAttById.get(att.id);
        return {
          ...att,
          previewUrl: att.previewUrl ?? stored?.previewUrl,
          base64Data: att.base64Data ?? stored?.base64Data,
        };
      });

      const result = await analyzePrd({
        text: parsed.data.text,
        attachments: hydratedAttachments,
        modelId: parsed.data.modelId,
        requestId: req.requestId,
      });

      const now = new Date().toISOString();
      const projectKey = (parsed.data.projectKey || existing?.projectKey || '').toUpperCase();
      const nextDoc: DocumentRecord = {
        id: existing?.id ?? `doc-${Date.now()}`,
        title: parsed.data.title?.trim() || result.documentTitle,
        projectKey,
        sourceFilename: existing?.sourceFilename ?? 'uploaded-prd.txt',
        sourceMimeType: existing?.sourceMimeType ?? 'text/plain',
        sourceSizeBytes: existing?.sourceSizeBytes ?? Buffer.byteLength(parsed.data.text, 'utf-8'),
        parsedText: parsed.data.text,
        attachments: hydratedAttachments.map((a) => ({
          id: a.id,
          filename: a.filename,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          kind: a.kind,
          previewUrl: a.previewUrl,
          base64Data: a.base64Data,
        })),
        items: result.items,
        selectedModelId: result.modelUsed,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        createdBy: existing?.createdBy ?? req.session.user.name,
      };

      dbStore.upsertDocument(nextDoc);
      res.json({
        document: sanitizeDocumentForClient(nextDoc),
        diagramFindings: result.diagramFindings,
        modelUsed: result.modelUsed,
      });
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode ?? 502;
      const message = err instanceof Error ? err.message : 'AI analysis failed.';
      res.status(statusCode).json({ error: message });
    }
  });

  // Document CRUD
  app.get('/api/documents', requireSession, (_req, res) => {
    res.json({
      documents: dbStore.listDocuments().map(sanitizeDocumentForClient),
    });
  });

  app.get('/api/documents/:id', requireSession, (req, res) => {
    const doc = dbStore.getDocument(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ document: sanitizeDocumentForClient(doc) });
  });

  app.put('/api/documents/:id', requireSession, (req, res) => {
    if (checkCreditLockHeader(req, res)) return;
    if (!req.session?.permissions.canEditTree) {
      res.status(403).json({ error: 'Your role cannot edit documents.' });
      return;
    }
    const parsed = saveDocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid document payload.' });
      return;
    }
    const existing = dbStore.getDocument(req.params.id);
    const now = new Date().toISOString();
    const existingById = new Map(
      (existing?.attachments ?? []).map((att) => [att.id, att]),
    );
    const nextAttachments: DocumentAttachment[] = Array.isArray(parsed.data.attachments)
      ? (parsed.data.attachments as DocumentAttachment[]).map((att) => {
          const prev = existingById.get(att.id);
          return {
            id: att.id,
            filename: att.filename,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            kind: att.kind,
            previewUrl: att.previewUrl ?? prev?.previewUrl,
            base64Data: att.base64Data ?? prev?.base64Data,
          };
        })
      : existing?.attachments ?? [];
    const saved: DocumentRecord = {
      id: req.params.id,
      title: parsed.data.title,
      projectKey: parsed.data.projectKey.trim().toUpperCase(),
      sourceFilename: parsed.data.sourceFilename,
      sourceMimeType: parsed.data.sourceMimeType,
      sourceSizeBytes: parsed.data.sourceSizeBytes,
      parsedText: parsed.data.parsedText,
      attachments: nextAttachments,
      items: parsed.data.items,
      selectedModelId: parsed.data.selectedModelId,
      lastTrackerTool: parsed.data.items.length > 0 ? existing?.lastTrackerTool : undefined,
      lastSyncedAt: parsed.data.items.length > 0 ? existing?.lastSyncedAt : undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      createdBy: existing?.createdBy ?? req.session.user.name,
    };
    dbStore.upsertDocument(saved);
    res.json({ document: sanitizeDocumentForClient(saved) });
  });

  app.delete('/api/documents/:id', requireSession, (req, res) => {
    if (checkCreditLockHeader(req, res)) return;
    if (!req.session?.permissions.canDeleteItems) {
      res.status(403).json({ error: 'Only Admin or Manager roles can delete saved documents.' });
      return;
    }
    const removed = dbStore.deleteDocument(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.status(204).send();
  });

  // Idempotent Submit to JIRA / configured issue tracker
  app.post('/api/documents/:id/submit', requireSession, async (req, res) => {
    if (checkCreditLockHeader(req, res)) return;
    if (!req.session?.permissions.canSubmitToTracker) {
      res.status(403).json({
        error: 'Only Admin or Manager roles can submit items to the issue tracker.',
      });
      return;
    }

    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Project Key is required before submitting.' });
      return;
    }

    const keyValidation = validateProjectKey(parsed.data.projectKey);
    if (!keyValidation.ok) {
      res.status(400).json({ error: keyValidation.error });
      return;
    }

    if (parsed.data.selectedItemIds !== undefined && parsed.data.selectedItemIds.length === 0) {
      res.status(400).json({ error: 'Select at least one hierarchy item to sync.' });
      return;
    }

    const doc = dbStore.getDocument(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found. Save or analyze first.' });
      return;
    }

    const cfg = dbStore.getConfig();
    const resolvedTool = parsed.data.tool ?? cfg.issueTracker.activeTool;
    if (!resolvedTool) {
      res.status(400).json({ error: 'Select an Issue Tracker in Settings before submitting.' });
      return;
    }
    const tool: IssueTrackerId = resolvedTool;

    try {
      const outcome = await executeIdempotentSync({
        document: doc,
        projectKey: keyValidation.normalized,
        tool,
        actorName: req.session.user.name,
        actorRole: req.session.user.role,
        config: cfg,
        requestId: req.requestId,
        selectedItemIds: parsed.data.selectedItemIds,
      });
      res.json({
        document: sanitizeDocumentForClient(outcome.document),
        syncLog: outcome.logEntry,
        mode: outcome.mode,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Issue tracker sync failed.';
      logEvent('ERROR', 'tracker.sync.failed', { error: message, tool }, req.requestId);
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/sync-logs', requireSession, (_req, res) => {
    res.json({ logs: dbStore.listSyncLogs() });
  });

  const jiraLookupSchema = z.object({
    keys: z
      .array(z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{0,19}-\d{1,10}$/, 'Invalid JIRA issue key.'))
      .min(1, 'Provide at least one JIRA issue key.')
      .max(500, 'You can view up to 500 JIRA issues at a time.'),
  });

  // Read-only in-app JIRA issue viewer using server-side API token (no user JIRA login required)
  app.post('/api/tracker/jira/issues', requireSession, async (req, res) => {
    const parsed = jiraLookupSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid JIRA issue keys.' });
      return;
    }
    try {
      const result = await fetchJiraIssuesByKeys(parsed.data.keys, req.requestId);
      res.json(result);
    } catch (err) {
      const statusCode = (err as Error & { statusCode?: number }).statusCode ?? 502;
      const message = err instanceof Error ? err.message : 'Unable to fetch JIRA issues.';
      logEvent('ERROR', 'tracker.jira.issues.failed', { error: message }, req.requestId);
      res.status(statusCode).json({ error: message });
    }
  });

  // Handle Multer upload errors gracefully
  app.use((err: Error, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'File exceeds the 10 MB maximum upload size.' });
        return;
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        res.status(400).json({
          error: `You can upload up to ${MAX_UPLOAD_FILES} files at a time.`,
        });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  });

  return app;
}

async function start() {
  const app = createApp();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(process.cwd(), 'vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    logEvent('INFO', 'server.started', {
      port,
      mode: isProd ? 'production' : 'development',
      redisConfigured: sessionStore.getStatus().configured,
    });
    void sessionStore.probeConnection();
  });
}

const isDirectEntrypoint =
  !process.env.AWS_LAMBDA_FUNCTION_NAME &&
  typeof process.argv[1] === 'string' &&
  /[\\/]server\.(ts|js|mjs|cjs)$/.test(path.resolve(process.argv[1]));

if (isDirectEntrypoint) {
  start().catch((err) => {
    logEvent('ERROR', 'server.fatal', { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  });
}
