import type { IssueType } from '../../shared/types';

export interface TrackerIssueType {
  id?: string;
  name: string;
  subtask?: boolean;
}

const FALLBACK_CANDIDATES: Record<IssueType, string[]> = {
  EPIC: ['epic', 'initiative', 'project', 'task'],
  Capability: ['capability', 'feature', 'milestone', 'epic', 'story', 'task'],
  Feature: ['feature', 'story', 'issue', 'task', 'epic'],
  Story: ['story', 'user story', 'product backlog item', 'sub-issue', 'task'],
};

/**
 * Extracts readable error diagnostics from external issue tracker REST API JSON bodies.
 */
export function formatTrackerErrorBody(rawBody: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) return '';

  try {
    const parsed = JSON.parse(trimmed) as {
      errorMessages?: unknown[];
      errors?: Record<string, unknown>;
      error?: string;
      message?: string;
    };
    const parts: string[] = [];
    if (Array.isArray(parsed.errorMessages)) {
      for (const msg of parsed.errorMessages) {
        if (typeof msg === 'string' && msg.trim()) {
          parts.push(msg.trim());
        }
      }
    }
    if (parsed.errors && typeof parsed.errors === 'object') {
      for (const [field, msg] of Object.entries(parsed.errors)) {
        if (typeof msg === 'string' && msg.trim()) {
          parts.push(`${field}: ${msg.trim()}`);
        }
      }
    }
    if (parts.length === 0 && typeof parsed.error === 'string' && parsed.error.trim()) {
      parts.push(parsed.error.trim());
    }
    if (parts.length === 0 && typeof parsed.message === 'string' && parsed.message.trim()) {
      parts.push(parsed.message.trim());
    }
    return parts.join('; ').slice(0, 400);
  } catch {
    return trimmed.slice(0, 240);
  }
}

/**
 * Resolves a valid issue type name against the target tracker project's actual
 * non-subtask issue types so projects without "Capability" or "Feature" still sync cleanly.
 */
export function resolveTrackerIssueType(
  configuredName: string,
  hierarchyType: IssueType,
  availableIssueTypes: TrackerIssueType[],
): string {
  const usable = availableIssueTypes.filter((t) => t && t.name && !t.subtask);
  if (usable.length === 0) return configuredName;

  const byLower = new Map<string, string>();
  for (const t of usable) {
    byLower.set(t.name.trim().toLowerCase(), t.name.trim());
  }

  const exactConfigured = byLower.get(configuredName.trim().toLowerCase());
  if (exactConfigured) return exactConfigured;

  for (const candidate of FALLBACK_CANDIDATES[hierarchyType]) {
    const match = byLower.get(candidate);
    if (match) return match;
  }

  return usable[0].name.trim();
}

/**
 * Normalizes labels for external issue trackers (removes spaces, invalid chars, and duplicates).
 */
export function sanitizeTrackerLabels(labels: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of labels) {
    const clean = raw
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 255);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
    if (result.length >= 10) break;
  }
  return result;
}
