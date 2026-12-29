import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronUp, Cpu, Search, Settings2 } from 'lucide-react';
import type { AIModelOption, AIProviderId } from '../../../shared/types';

interface ModelPickerProps {
  models: AIModelOption[];
  selectedModelId: string;
  defaultModelId?: string;
  deploymentMode: 'enterprise' | 'personal';
  disabled?: boolean;
  onSelectModel: (modelId: string) => void;
  onManageModels?: () => void;
}

const PROVIDER_LABEL: Record<AIProviderId, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

const PROVIDER_ORDER: AIProviderId[] = ['gemini', 'openai', 'anthropic'];

export function ModelPicker({
  models,
  selectedModelId,
  defaultModelId,
  deploymentMode,
  disabled = false,
  onSelectModel,
  onManageModels,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const enabledModels = useMemo(
    () => models.filter((model) => model.enabled !== false),
    [models],
  );

  const selectedModel = useMemo(
    () =>
      enabledModels.find((m) => m.id === selectedModelId) ??
      models.find((m) => m.id === selectedModelId) ??
      enabledModels[0] ??
      models[0] ??
      null,
    [enabledModels, models, selectedModelId],
  );

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enabledModels.length > 0 ? enabledModels : models;
    if (!q) return list;
    return list.filter(
      (model) =>
        model.label.toLowerCase().includes(q) ||
        model.id.toLowerCase().includes(q) ||
        model.provider.toLowerCase().includes(q) ||
        (model.description ?? '').toLowerCase().includes(q),
    );
  }, [enabledModels, models, query]);

  const groupedModels = useMemo(() => {
    const groups: Array<{ provider: AIProviderId; label: string; items: AIModelOption[] }> = [];
    for (const provider of PROVIDER_ORDER) {
      const items = filteredModels.filter((m) => m.provider === provider);
      if (items.length > 0) {
        groups.push({ provider, label: PROVIDER_LABEL[provider], items });
      }
    }
    const others = filteredModels.filter((m) => !PROVIDER_ORDER.includes(m.provider));
    if (others.length > 0) {
      groups.push({ provider: others[0].provider, label: 'Other', items: others });
    }
    return groups;
  }, [filteredModels]);

  const flatFiltered = useMemo(
    () => groupedModels.flatMap((group) => group.items),
    [groupedModels],
  );

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      const currentIdx = flatFiltered.findIndex((m) => m.id === selectedModelId);
      setActiveIndex(currentIdx >= 0 ? currentIdx : 0);
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    }
  }, [open, selectedModelId]);

  useEffect(() => {
    if (activeIndex >= flatFiltered.length) {
      setActiveIndex(0);
    }
  }, [flatFiltered.length, activeIndex]);

  const handleSelect = (modelId: string) => {
    onSelectModel(modelId);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (flatFiltered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatFiltered.length);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (flatFiltered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatFiltered.length) % flatFiltered.length);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = flatFiltered[activeIndex];
      if (target) {
        handleSelect(target.id);
      }
    }
  };

  let runningIndex = 0;

  return (
    <div ref={containerRef} className="relative min-w-0" onKeyDown={handleKeyDown}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={deploymentMode === 'enterprise' ? 'Select organization AI model' : 'Select AI model'}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-1.5 max-w-full px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        <Cpu className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        <span className="truncate max-w-[180px] sm:max-w-[220px]">
          {selectedModel?.label ?? 'Select model'}
        </span>
        <ChevronUp
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
            open ? 'rotate-180 text-slate-700' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose AI model"
          className="absolute bottom-full left-0 mb-2 w-[356px] max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-lg shadow-xl z-40 overflow-hidden"
        >
          {/* Search Header */}
          <div className="p-2 border-b border-slate-100 bg-slate-50/60">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder={
                  deploymentMode === 'enterprise'
                    ? 'Search organization models…'
                    : 'Search available models…'
                }
                aria-label="Filter models"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Model List */}
          <div
            role="listbox"
            aria-label={deploymentMode === 'enterprise' ? 'Organization AI models' : 'AI models'}
            className="max-h-72 overflow-y-auto py-1"
          >
            {groupedModels.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-slate-500">
                No matching models in your organization catalog.
              </div>
            ) : (
              groupedModels.map((group) => (
                <div key={group.label} className="pb-1 last:pb-0">
                  <div className="px-3 pt-2 pb-1 text-[10px] font-semibold tracking-wider uppercase text-slate-400">
                    {group.label}
                  </div>
                  {group.items.map((model) => {
                    const itemIndex = runningIndex++;
                    const isSelected = model.id === selectedModel?.id;
                    const isActive = itemIndex === activeIndex;
                    const isDefault = model.id === defaultModelId;
                    const capabilities = [
                      model.supportsVision ? 'Vision' : null,
                      model.supportsPdf ? 'PDF' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <button
                        key={model.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-model-option={model.id}
                        onMouseEnter={() => setActiveIndex(itemIndex)}
                        onClick={() => handleSelect(model.id)}
                        className={`w-full px-3 py-2 flex items-start gap-2.5 text-left transition-colors ${
                          isActive ? 'bg-slate-100' : 'hover:bg-slate-50'
                        }`}
                      >
                        <span className="w-4 h-4 mt-0.5 flex items-center justify-center shrink-0">
                          {isSelected && <Check className="w-3.5 h-3.5 text-blue-700" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-xs truncate ${
                                isSelected ? 'font-semibold text-slate-950' : 'font-medium text-slate-800'
                              }`}
                            >
                              {model.label}
                            </span>
                            <span
                              className={`text-[10px] font-medium whitespace-nowrap shrink-0 ${
                                model.runtimeAvailable ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {isDefault
                                ? 'Default'
                                : model.runtimeAvailable
                                  ? 'Ready'
                                  : 'Key unset'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                            <span className="truncate">
                              {model.description || model.id}
                            </span>
                            {capabilities && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                                  {capabilities}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          {/* Footer Management Link (VS Code style) */}
          {onManageModels && (
            <div className="border-t border-slate-100 p-1 bg-slate-50/50">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setQuery('');
                  onManageModels();
                }}
                className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              >
                <Settings2 className="w-3.5 h-3.5 text-slate-400" />
                <span>Manage Models…</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
