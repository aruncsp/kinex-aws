import { useRef, useState } from 'react';
import { Upload, Plus, Trash2, Maximize2, FileText, Loader2, ArrowRight } from 'lucide-react';
import type { AIModelOption, DocumentAttachment } from '../../../shared/types';
import { formatBytes, MAX_UPLOAD_FILES, validateUploadFile } from '../../../shared/validation';
import { ModelPicker } from './ModelPicker';

interface DocumentPaneProps {
  title: string;
  onChangeTitle: (value: string) => void;
  sourceFilename: string;
  sourceSizeBytes: number;
  parsedText: string;
  onChangeParsedText: (value: string) => void;
  attachments: DocumentAttachment[];
  onRemoveAttachment: (id: string) => void;
  onClearAttachments: () => void;
  onUploadFiles: (files: File[], mode: 'replace' | 'append') => Promise<void>;
  uploading: boolean;
  uploadError: string | null;
  uploadWarnings: string[];
  models: AIModelOption[];
  selectedModelId: string;
  defaultModelId?: string;
  onChangeModel: (modelId: string) => void;
  onManageModels?: () => void;
  onAnalyze: () => Promise<void>;
  analyzing: boolean;
  analyzeError: string | null;
  diagramFindings: string[];
  readOnly: boolean;
  deploymentMode: 'enterprise' | 'personal';
  onPreviewImage: (att: DocumentAttachment) => void;
}

function attachmentTypeLabel(att: DocumentAttachment): string {
  if (att.kind === 'image') return 'Diagram';
  if (att.mimeType === 'application/pdf') return 'PDF';
  if (att.mimeType === 'text/markdown' || att.mimeType === 'text/plain') return 'Text / Spec';
  return 'Document';
}

export function DocumentPane({
  title = '',
  onChangeTitle,
  sourceFilename = 'draft-prd.txt',
  sourceSizeBytes = 0,
  parsedText = '',
  onChangeParsedText,
  attachments = [],
  onRemoveAttachment,
  onClearAttachments,
  onUploadFiles,
  uploading,
  uploadError,
  uploadWarnings = [],
  models = [],
  selectedModelId,
  defaultModelId,
  onChangeModel,
  onManageModels,
  onAnalyze,
  analyzing,
  analyzeError,
  diagramFindings = [],
  readOnly,
  deploymentMode,
  onPreviewImage,
}: DocumentPaneProps) {
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const appendInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);

  const safeText = typeof parsedText === 'string' ? parsedText : '';
  const safeAttachments = Array.isArray(attachments) ? attachments : [];
  const trimmedText = safeText.trim();
  const wordCount = trimmedText ? trimmedText.split(/\s+/).length : 0;
  const charCount = safeText.length;
  const hasMultimodalAttachment = safeAttachments.some(
    (att) => att.kind === 'image' || att.mimeType === 'application/pdf',
  );
  const canAnalyze = trimmedText.length >= 10 || hasMultimodalAttachment;

  const handleFiles = async (fileList: FileList | null, mode: 'replace' | 'append') => {
    if (!fileList || fileList.length === 0 || readOnly) return;
    setClientError(null);
    const arr = Array.from(fileList);
    const resultingCount = mode === 'append' ? attachments.length + arr.length : arr.length;
    if (resultingCount > MAX_UPLOAD_FILES) {
      setClientError(
        `You can include up to ${MAX_UPLOAD_FILES} files in one document set (currently ${attachments.length}, adding ${arr.length}).`,
      );
      return;
    }
    for (const file of arr) {
      const check = validateUploadFile({ name: file.name, size: file.size, type: file.type });
      if (!check.ok) {
        setClientError(check.error ?? 'Invalid file.');
        return;
      }
    }
    await onUploadFiles(arr, mode);
  };

  return (
    <section
      aria-label="Source Document"
      className="flex flex-col bg-white border-b lg:border-b-0 lg:border-r border-slate-200 min-w-0 h-full overflow-hidden"
    >
      {/* Document Title & Upload Row */}
      <div className="px-5 py-4 border-b border-slate-200 space-y-2.5 shrink-0">
        <div>
          <label htmlFor="doc-title-input" className="sr-only">
            Document title
          </label>
          <input
            id="doc-title-input"
            type="text"
            value={title}
            disabled={readOnly}
            onChange={(e) => onChangeTitle(e.target.value)}
            placeholder="Untitled PRD"
            className="w-full text-base font-display font-semibold text-slate-900 bg-transparent border border-transparent hover:border-slate-200 focus:border-blue-600 focus:bg-white rounded px-1.5 py-0.5 -ml-1.5 disabled:opacity-60"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 text-xs text-slate-500 font-mono tabular-nums">
            <span className="truncate">{sourceFilename}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">{formatBytes(sourceSizeBytes)}</span>
          </div>

          <input
            ref={replaceInputRef}
            type="file"
            accept=".doc,.docx,.pdf,.txt,.md,.png,.jpg,.jpeg"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files, 'replace');
              e.target.value = '';
            }}
          />
          <input
            ref={appendInputRef}
            type="file"
            accept=".doc,.docx,.pdf,.txt,.md,.png,.jpg,.jpeg"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files, 'append');
              e.target.value = '';
            }}
          />
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={readOnly || uploading || attachments.length >= MAX_UPLOAD_FILES}
              onClick={() => appendInputRef.current?.click()}
              title="Add supporting docs, text specs, or diagram images without clearing current items"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Files</span>
            </button>
            <button
              type="button"
              disabled={readOnly || uploading}
              onClick={() => replaceInputRef.current?.click()}
              title="Start fresh: clears existing attachments, requirement text, and hierarchy"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{uploading ? 'Parsing…' : 'Upload New'}</span>
            </button>
          </div>
        </div>

        {/* Drop hint */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!readOnly) setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleFiles(e.dataTransfer.files, 'replace');
          }}
          className={`flex items-center justify-between gap-2 px-3 py-2 text-xs rounded-md border border-dashed transition-colors ${
            dragActive
              ? 'border-blue-600 bg-blue-50 text-blue-800'
              : 'border-slate-200 bg-slate-50/70 text-slate-500'
          }`}
        >
          <span className="truncate">Drop docs, PDFs, MD/TXT, or PNG/JPG</span>
          <span className="font-mono tabular-nums shrink-0">
            Max {MAX_UPLOAD_FILES} · 10 MB each
          </span>
        </div>

        {(clientError || uploadError) && (
          <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
            {clientError || uploadError}
          </div>
        )}

        {uploadWarnings.length > 0 && (
          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
            {uploadWarnings.join(' ')}
          </div>
        )}
      </div>

      {/* Scrollable Body: Attachments + Editable Parsed Textarea */}
      <div className="flex-1 flex flex-col min-h-0 px-5 py-4 gap-4 overflow-y-auto">
        {attachments.length > 0 && (
          <div className="space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium text-slate-600">
                Attached diagrams & documents ({attachments.length})
              </div>
              {!readOnly && attachments.length > 1 && (
                <button
                  type="button"
                  onClick={onClearAttachments}
                  className="text-[11px] font-medium text-slate-500 hover:text-red-600 transition-colors"
                >
                  Clear all
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-2.5 px-2.5 py-2 border border-slate-200 rounded-md bg-slate-50"
                >
                  {att.kind === 'image' && att.previewUrl ? (
                    <button
                      type="button"
                      onClick={() => onPreviewImage(att)}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-left group"
                      aria-label={`Inspect ${att.filename}`}
                    >
                      <div className="w-16 h-10 bg-white rounded border border-slate-200 overflow-hidden shrink-0">
                        <img
                          src={att.previewUrl}
                          alt={att.filename}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-slate-800 group-hover:text-blue-700 truncate">
                          {att.filename}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {attachmentTypeLabel(att)} · {formatBytes(att.sizeBytes)}
                        </div>
                      </div>
                      <Maximize2 className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-700 shrink-0" />
                    </button>
                  ) : (
                    <div className="flex-1 min-w-0 flex items-center gap-2 text-xs text-slate-700">
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{att.filename}</div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {attachmentTypeLabel(att)} · {formatBytes(att.sizeBytes)}
                        </div>
                      </div>
                    </div>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(att.id)}
                      aria-label={`Remove attachment ${att.filename}`}
                      className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Parsed Editable Textarea (Requirement 5) */}
        <div className="flex-1 flex flex-col min-h-[260px]">
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="parsed-prd-textarea" className="text-xs font-medium text-slate-700">
              Parsed Requirement Text (editable)
            </label>
            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
              {wordCount.toLocaleString()} words · {charCount.toLocaleString()} chars
            </span>
          </div>
          <textarea
            id="parsed-prd-textarea"
            value={safeText}
            readOnly={readOnly}
            onChange={(e) => onChangeParsedText(e.target.value)}
            placeholder="Upload a PRD file or paste requirements text here to analyze into EPIC, Capability, Feature, and Story items…"
            className="flex-1 w-full resize-none rounded-md border border-slate-200 bg-white px-3.5 py-3 text-[13px] leading-relaxed text-slate-800 font-sans focus:border-blue-600 read-only:bg-slate-50 read-only:text-slate-600"
          />
        </div>

        {diagramFindings.length > 0 && (
          <div className="border border-slate-200 rounded-md bg-slate-50 p-3 space-y-1.5 shrink-0">
            <div className="text-xs font-semibold text-slate-800">
              Diagram findings included in analysis
            </div>
            <ul className="text-xs text-slate-600 space-y-1 list-disc list-inside">
              {diagramFindings.map((finding, idx) => (
                <li key={idx}>{finding}</li>
              ))}
            </ul>
          </div>
        )}

        {analyzeError && (
          <div role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 shrink-0">
            {analyzeError}
          </div>
        )}
      </div>

      {/* Model Picker (VS Code style) & Analyze Action Footer */}
      <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ModelPicker
            models={models}
            selectedModelId={selectedModelId}
            defaultModelId={defaultModelId}
            deploymentMode={deploymentMode}
            disabled={readOnly || analyzing}
            onSelectModel={onChangeModel}
            onManageModels={onManageModels}
          />
        </div>

        <button
          type="button"
          disabled={readOnly || analyzing || !canAnalyze}
          onClick={() => void onAnalyze()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
        >
          {analyzing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Analyzing…</span>
            </>
          ) : (
            <>
              <span>Analyze Requirements</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>
    </section>
  );
}
