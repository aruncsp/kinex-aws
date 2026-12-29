import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type { DocumentAttachment, IssueType, PriorityLevel, WorkItemNode } from '../../shared/types';
import { formatBytes } from '../../shared/validation';
import { logEvent } from './logger';
import { dbStore } from './store';

let cachedClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getAiClient(apiKey: string): GoogleGenAI {
  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = {
      apiKey,
      client: new GoogleGenAI({ apiKey }),
    };
  }
  return cachedClient.client;
}

const SUPPORTED_GEMINI_MODELS = new Set([
  'gemini-helium',
  'gemini-3.5-flash-lite',
]);

export type AnalysisContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string }
  | { type: 'document'; mime_type: string; data: string };

interface RawModelItem {
  id: string;
  parentId: string | null;
  type: IssueType;
  title: string;
  description: string;
  acceptanceCriteria?: string[];
  storyPoints?: number;
  priority?: PriorityLevel;
  labels?: string[];
  sourceRef?: string;
}

const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    documentTitle: {
      type: 'string',
      description: 'Short title for the analyzed PRD and architecture document set.',
    },
    diagramFindings: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Components, services, flows, or integrations identified from attached image, PDF, or text-format architecture diagrams (prefixed with source filename when known).',
    },
    items: {
      type: 'array',
      description: 'Flat list of hierarchical work items linked by parentId.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Unique slug ID such as epic-1, cap-1, feat-1, story-1.' },
          parentId: {
            type: 'string',
            description: 'ID of parent item, or empty string for top-level EPICs.',
          },
          type: {
            type: 'string',
            enum: ['EPIC', 'Capability', 'Feature', 'Story'],
          },
          title: { type: 'string', description: 'Concise action-oriented summary title.' },
          description: { type: 'string', description: 'Detailed scope or user story narrative.' },
          acceptanceCriteria: {
            type: 'array',
            items: { type: 'string' },
          },
          storyPoints: { type: 'integer', description: 'Fibonacci estimate (0 for EPIC/Capability, 1-13 for Story).' },
          priority: {
            type: 'string',
            enum: ['High', 'Medium', 'Low'],
          },
          labels: {
            type: 'array',
            items: { type: 'string' },
          },
          sourceRef: {
            type: 'string',
            description: 'Exact source filename(s) and section or diagram component reference.',
          },
        },
        required: ['id', 'parentId', 'type', 'title', 'description', 'priority'],
      },
    },
  },
  required: ['documentTitle', 'items'],
} as const;

export interface AnalyzePrdResult {
  documentTitle: string;
  diagramFindings: string[];
  items: WorkItemNode[];
  modelUsed: string;
}

function loadLocalAssetBase64(previewUrl: string): { base64: string; mimeType: string } | null {
  if (!previewUrl.startsWith('/src/assets/images/')) return null;
  const assetsRoot = path.resolve(process.cwd(), 'frontend', 'src', 'assets', 'images');
  const fileName = path.basename(previewUrl);
  const resolved = path.resolve(assetsRoot, fileName);
  if (!resolved.startsWith(assetsRoot + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  const bytes = fs.readFileSync(resolved);
  const ext = path.extname(resolved).toLowerCase();
  const mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
  return { base64: bytes.toString('base64'), mimeType };
}

export type AnalyzerProvider = 'gemini' | 'openai' | 'anthropic';

export function resolveProvider(modelId: string): AnalyzerProvider {
  const id = modelId.trim().toLowerCase();
  if (id.startsWith('gpt-') || id.startsWith('o1') || id.startsWith('o3') || id.startsWith('o4')) {
    return 'openai';
  }
  if (id.startsWith('claude-')) {
    return 'anthropic';
  }
  return 'gemini';
}

export function buildAnalysisContentBlocks(params: {
  text: string;
  attachments: DocumentAttachment[];
  loadLocalAsset?: (previewUrl: string) => { base64: string; mimeType: string } | null;
}): { contentBlocks: AnalysisContentBlock[]; multimodalCount: number } {
  const loader = params.loadLocalAsset ?? loadLocalAssetBase64;
  const contentBlocks: AnalysisContentBlock[] = [];
  let multimodalCount = 0;

  for (const attachment of params.attachments) {
    const sizeLabel = formatBytes(attachment.sizeBytes);
    if (attachment.base64Data) {
      if (attachment.kind === 'image') {
        const mimeType = attachment.mimeType || 'image/png';
        contentBlocks.push({
          type: 'text',
          text: `Attached diagram image: "${attachment.filename}" (${mimeType}, ${sizeLabel})`,
        });
        contentBlocks.push({
          type: 'image',
          mime_type: mimeType,
          data: attachment.base64Data,
        });
        multimodalCount += 1;
      } else if (attachment.mimeType === 'application/pdf') {
        contentBlocks.push({
          type: 'text',
          text: `Attached PDF document: "${attachment.filename}" (application/pdf, ${sizeLabel})`,
        });
        contentBlocks.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: attachment.base64Data,
        });
        multimodalCount += 1;
      }
    } else if (attachment.kind === 'image' && attachment.previewUrl) {
      const local = loader(attachment.previewUrl);
      if (local) {
        contentBlocks.push({
          type: 'text',
          text: `Attached diagram image: "${attachment.filename}" (${local.mimeType}, ${sizeLabel})`,
        });
        contentBlocks.push({
          type: 'image',
          mime_type: local.mimeType,
          data: local.base64,
        });
        multimodalCount += 1;
      }
    }
  }

  const manifestLines = params.attachments.map((att, index) => {
    const role =
      att.kind === 'image'
        ? 'diagram image'
        : att.mimeType === 'application/pdf'
          ? 'PDF document'
          : att.mimeType === 'text/markdown' || att.mimeType === 'text/plain'
            ? 'text document / spec'
            : 'Word document';
    return `${index + 1}. "${att.filename}" (${role}, ${formatBytes(att.sizeBytes)})`;
  });

  const manifestSection =
    manifestLines.length > 0
      ? `\nATTACHED SOURCE FILES (${manifestLines.length}):\n${manifestLines.join('\n')}\n`
      : '';

  const textBody = params.text.trim().slice(0, 60000) || '[No additional text provided — analyze the attached image/PDF files directly.]';

  contentBlocks.push({
    type: 'text',
    text: `Analyze all provided Project Requirement Documents (PRDs), text specifications/architecture diagrams (including Mermaid, PlantUML, ASCII, or Markdown diagrams), PDFs, and attached diagram images together as one unified source set.
Produce a realistic, well-structured, comprehensive Project Management hierarchy strictly following:
EPIC -> Capability -> Feature -> Story.

Guidelines:
- Cross-reference every attached file and reconcile requirements with architecture components, services, APIs, databases, and data flows from both visual diagrams and text-format diagrams.
- Generate 2 to 4 EPICs, each with nested Capabilities, Features, and actionable User Stories.
- Use parentId="" (empty string) for EPICs and set parentId to the parent item's exact "id" for Capability, Feature, and Story items.
- In "diagramFindings", list concrete architectural components, flows, and integration points extracted from visual images, PDFs, or text-format diagrams (prefix each finding with its filename when clear).
- In each item's "sourceRef", cite the exact source filename(s) and relevant section or diagram component.
- Write clear acceptance criteria (2-3 items per Story) and realistic Fibonacci story points (0 for EPIC/Capability, 5-13 for Feature, 1-8 for Story).
- Do not invent billing or credit storage items unless requested by the PRD.
${manifestSection}
DOCUMENT & TEXT SPEC CONTENT:
${textBody}`,
  });

  return { contentBlocks, multimodalCount };
}

export interface FormattedAiError {
  statusCode: number;
  message: string;
}

function extractApiErrorPayload(rawBody: unknown): {
  message?: string;
  status?: string;
  reason?: string;
} | null {
  if (!rawBody || typeof rawBody !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    const root = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!root || typeof root !== 'object') return null;
    const errObj = (root as { error?: unknown }).error;
    if (!errObj || typeof errObj !== 'object') return null;
    const record = errObj as {
      message?: unknown;
      status?: unknown;
      details?: unknown;
    };
    const details = Array.isArray(record.details) ? record.details : [];
    const reasonEntry = details.find(
      (entry): entry is { reason: string } =>
        Boolean(entry && typeof entry === 'object' && typeof (entry as { reason?: unknown }).reason === 'string'),
    );
    return {
      message: typeof record.message === 'string' ? record.message.trim() : undefined,
      status: typeof record.status === 'string' ? record.status.trim() : undefined,
      reason: reasonEntry?.reason,
    };
  } catch {
    return null;
  }
}

export function formatAiApiError(err: unknown): FormattedAiError {
  const errObj = (err && typeof err === 'object' ? err : {}) as {
    message?: unknown;
    statusCode?: unknown;
    status?: unknown;
    body?: unknown;
  };
  const statusCode =
    typeof errObj.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj.status === 'number'
        ? errObj.status
        : 502;
  const parsed = extractApiErrorPayload(errObj.body);

  if (parsed?.reason === 'API_KEY_INVALID' || /api key not valid/i.test(parsed?.message ?? '')) {
    return {
      statusCode: 400,
      message:
        'Invalid API key. Check GEMINI_API_KEY in your local .env file (or Settings > Secrets) for typos, extra spaces, or restrictions, then restart the server.',
    };
  }

  if (statusCode === 403 || parsed?.status === 'PERMISSION_DENIED') {
    return {
      statusCode: 403,
      message: parsed?.message
        ? `Access denied by the AI provider: ${parsed.message} Check GEMINI_API_KEY permissions in your .env file or Settings > Secrets.`
        : 'Access denied by the AI provider. Check GEMINI_API_KEY permissions and billing in your .env file or Settings > Secrets.',
    };
  }

  if (statusCode === 429 || parsed?.status === 'RESOURCE_EXHAUSTED') {
    return {
      statusCode: 429,
      message: parsed?.message
        ? `AI provider quota or rate limit exceeded: ${parsed.message}`
        : 'AI provider quota or rate limit exceeded. Wait a moment or check your billing tier.',
    };
  }

  if (statusCode === 404 || parsed?.status === 'NOT_FOUND') {
    return {
      statusCode: 404,
      message: parsed?.message
        ? `Requested AI model was not found: ${parsed.message}`
        : 'Requested AI model was not found or is unavailable for your API key.',
    };
  }

  if (parsed?.message) {
    return { statusCode, message: parsed.message };
  }

  const rawMessage = err instanceof Error ? err.message : String(err);
  if (/httpMeta/i.test(rawMessage)) {
    return {
      statusCode,
      message: `AI provider request failed (HTTP ${statusCode}). Check your model selection and GEMINI_API_KEY configuration, then restart the server.`,
    };
  }

  return { statusCode, message: rawMessage || 'AI analysis failed.' };
}

export async function analyzePrd(params: {
  text: string;
  attachments: DocumentAttachment[];
  modelId: string;
  requestId?: string;
}): Promise<AnalyzePrdResult> {
  const requested = params.modelId;
  const provider = resolveProvider(requested);

  if (provider !== 'gemini' || !SUPPORTED_GEMINI_MODELS.has(requested)) {
    const err = new Error(
      `Model "${requested}" (${provider}) is not yet wired to a live server adapter or secret key. Configure the provider adapter and server secret (or choose a ready model from your organization catalog) to run live analysis.`,
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const apiKey = dbStore.getCredential('GEMINI_API_KEY');
  if (!apiKey) {
    const err = new Error(
      'GEMINI_API_KEY is not configured. Enter your key in Settings → API Keys & Integrations to run live AI analysis.',
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const { contentBlocks, multimodalCount } = buildAnalysisContentBlocks({
    text: params.text,
    attachments: params.attachments,
  });

  logEvent(
    'INFO',
    'ai.analyze.start',
    {
      model: requested,
      textLength: params.text.length,
      attachmentCount: params.attachments.length,
      fileNames: params.attachments.map((a) => a.filename),
      multimodalBlocks: multimodalCount,
    },
    params.requestId,
  );

  try {
    const interaction = await getAiClient(apiKey).interactions.create({
      model: requested,
      system_instruction:
        'You are a Principal Technical Product Manager. Decompose Project Requirement Documents and system architecture diagrams into accurate, non-redundant EPIC, Capability, Feature, and Story trees.',
      input: contentBlocks,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: ANALYSIS_SCHEMA,
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      throw new Error('AI model returned an empty response.');
    }

    const parsed = JSON.parse(rawText) as {
      documentTitle?: string;
      diagramFindings?: string[];
      items?: RawModelItem[];
    };

    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const seenIds = new Set<string>();
    const validIds = new Set<string>();

    const normalizedItems: RawModelItem[] = rawItems
      .filter((item) => item && typeof item.title === 'string' && item.title.trim().length > 0)
      .map((item, idx) => {
        let id = (item.id || `item-${idx + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, '-');
        if (seenIds.has(id)) {
          id = `${id}-${idx + 1}`;
        }
        seenIds.add(id);
        validIds.add(id);
        return {
          ...item,
          id,
        };
      });

    const orderByParent = new Map<string, number>();
    const workItems: WorkItemNode[] = normalizedItems.map((item) => {
      const parentKey =
        item.type === 'EPIC' || !item.parentId || !validIds.has(item.parentId) || item.parentId === item.id
          ? null
          : item.parentId;
      const bucket = parentKey ?? '__root__';
      const order = orderByParent.get(bucket) ?? 0;
      orderByParent.set(bucket, order + 1);

      const safeType: IssueType = ['EPIC', 'Capability', 'Feature', 'Story'].includes(item.type)
        ? item.type
        : parentKey === null
          ? 'EPIC'
          : 'Story';
      const safePriority: PriorityLevel = ['High', 'Medium', 'Low'].includes(item.priority ?? '')
        ? (item.priority as PriorityLevel)
        : 'Medium';

      return {
        id: item.id,
        parentId: parentKey,
        type: safeType,
        title: item.title.trim(),
        description: (item.description ?? '').trim(),
        acceptanceCriteria: Array.isArray(item.acceptanceCriteria)
          ? item.acceptanceCriteria.map((c) => String(c).trim()).filter(Boolean)
          : [],
        storyPoints:
          typeof item.storyPoints === 'number' && Number.isFinite(item.storyPoints)
            ? Math.max(0, Math.min(100, Math.round(item.storyPoints)))
            : safeType === 'Story'
              ? 3
              : 0,
        priority: safePriority,
        labels: Array.isArray(item.labels)
          ? item.labels.map((l) => String(l).trim()).filter(Boolean).slice(0, 6)
          : [],
        sourceRef: item.sourceRef ? String(item.sourceRef).trim() : undefined,
        syncStatus: 'unsynced',
        order,
      };
    });

    logEvent(
      'INFO',
      'ai.analyze.complete',
      {
        model: requested,
        itemCount: workItems.length,
        diagramFindings: parsed.diagramFindings?.length ?? 0,
      },
      params.requestId,
    );

    return {
      documentTitle: parsed.documentTitle?.trim() || 'Analyzed PRD',
      diagramFindings: Array.isArray(parsed.diagramFindings)
        ? parsed.diagramFindings.map((f) => String(f).trim()).filter(Boolean)
        : [],
      items: workItems,
      modelUsed: requested,
    };
  } catch (err) {
    const formatted = formatAiApiError(err);
    logEvent(
      'ERROR',
      'ai.analyze.failed',
      { model: requested, statusCode: formatted.statusCode, error: formatted.message },
      params.requestId,
    );
    const wrapped = new Error(formatted.message);
    (wrapped as Error & { statusCode?: number }).statusCode = formatted.statusCode;
    throw wrapped;
  }
}
