import type { RolePermissions, UserRole } from './types';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_UPLOAD_FILES = 10;

export const ALLOWED_EXTENSIONS = [
  '.doc',
  '.docx',
  '.pdf',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
] as const;

export const ALLOWED_MIME_TYPES = new Set<string>([
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'image/png',
  'image/jpeg',
]);

export function getFileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0) return '';
  return clean.slice(lastDot);
}

export function validateUploadFile(file: {
  name: string;
  size: number;
  type?: string;
}): { ok: boolean; error?: string; kind?: 'document' | 'image' } {
  const ext = getFileExtension(file.name);
  if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
    return {
      ok: false,
      error: `Unsupported file type "${ext || 'unknown'}". Allowed types: doc, docx, pdf, txt, md, png, jpg.`,
    };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: `File exceeds the 10 MB limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`,
    };
  }
  const kind = ext === '.png' || ext === '.jpg' || ext === '.jpeg' ? 'image' : 'document';
  return { ok: true, kind };
}

export function formatSourceSummary(filenames: string[], fallback = 'draft-prd.txt'): string {
  const clean = filenames.map((name) => name.trim()).filter(Boolean);
  if (clean.length === 0) return fallback;
  if (clean.length === 1) return clean[0];
  return `${clean[0]} + ${clean.length - 1} more`;
}

export function validateProjectKey(key: string): { ok: boolean; normalized: string; error?: string } {
  const normalized = key.trim().toUpperCase();
  if (!normalized) {
    return { ok: false, normalized: '', error: 'Project Key is required before submitting.' };
  }
  if (!/^[A-Z][A-Z0-9_]{1,14}$/.test(normalized)) {
    return {
      ok: false,
      normalized,
      error: 'Project Key must start with a letter and use 2–15 uppercase letters, numbers, or underscores (e.g., PLAT).',
    };
  }
  return { ok: true, normalized };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function canPerformAction(
  role: UserRole,
  permissions: RolePermissions,
  action: keyof RolePermissions,
  creditsExhausted: boolean,
): boolean {
  if (creditsExhausted) {
    // Requirement 15: When AI credits are exhausted, user can ONLY view previously created items.
    return false;
  }
  if (!role) return false;
  return Boolean(permissions[action]);
}

export function validateEmail(email: string): { ok: boolean; normalized: string; error?: string } {
  const normalized = email.trim().toLowerCase();
  if (!normalized) {
    return { ok: false, normalized: '', error: 'Please enter your email address.' };
  }
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)) {
    return { ok: false, normalized, error: 'Please enter a valid email address.' };
  }
  return { ok: true, normalized };
}

export function deriveDisplayNameFromEmail(email: string): string {
  const localPart = email.trim().toLowerCase().split('@')[0] ?? '';
  const cleaned = localPart.replace(/[._+-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return email.trim();
  return cleaned
    .split(' ')
    .slice(0, 3)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
