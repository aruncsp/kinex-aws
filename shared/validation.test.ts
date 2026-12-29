import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPerformAction,
  deriveDisplayNameFromEmail,
  formatBytes,
  formatSourceSummary,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  validateEmail,
  validateProjectKey,
  validateUploadFile,
} from './validation';
import type { RolePermissions } from './types';

test('validateUploadFile accepts allowed doc/image/markdown types under 10MB', () => {
  assert.deepEqual(validateUploadFile({ name: 'prd.docx', size: 42000 }), {
    ok: true,
    kind: 'document',
  });
  assert.deepEqual(validateUploadFile({ name: 'arch.PNG', size: 200000 }), {
    ok: true,
    kind: 'image',
  });
  assert.deepEqual(validateUploadFile({ name: 'spec.pdf', size: MAX_UPLOAD_BYTES }), {
    ok: true,
    kind: 'document',
  });
  assert.deepEqual(validateUploadFile({ name: 'architecture.md', size: 4096 }), {
    ok: true,
    kind: 'document',
  });
  assert.equal(MAX_UPLOAD_FILES, 10);
});

test('validateUploadFile rejects oversized, empty, or disallowed files', () => {
  assert.equal(validateUploadFile({ name: 'malware.exe', size: 100 }).ok, false);
  assert.equal(validateUploadFile({ name: 'empty.txt', size: 0 }).ok, false);
  assert.equal(validateUploadFile({ name: 'huge.pdf', size: MAX_UPLOAD_BYTES + 1 }).ok, false);
});

test('formatSourceSummary summarizes single and multi-file sets', () => {
  assert.equal(formatSourceSummary([]), 'draft-prd.txt');
  assert.equal(formatSourceSummary(['requirements.docx']), 'requirements.docx');
  assert.equal(
    formatSourceSummary(['requirements.docx', 'arch.png', 'flows.txt']),
    'requirements.docx + 2 more',
  );
});

test('validateProjectKey enforces uppercase key format', () => {
  assert.deepEqual(validateProjectKey(' plat '), { ok: true, normalized: 'PLAT' });
  assert.equal(validateProjectKey('').ok, false);
  assert.equal(validateProjectKey('123').ok, false);
  assert.equal(validateProjectKey('A').ok, false);
  assert.equal(validateProjectKey('PLAT-TEAM!').ok, false);
});

test('canPerformAction blocks all actions when AI credits are exhausted', () => {
  const adminPerms: RolePermissions = {
    canAnalyze: true,
    canEditTree: true,
    canDeleteItems: true,
    canExport: true,
    canSubmitToTracker: true,
    canManageConfig: true,
    canManageOrgModels: true,
  };
  assert.equal(canPerformAction('admin', adminPerms, 'canSubmitToTracker', false), true);
  assert.equal(canPerformAction('admin', adminPerms, 'canSubmitToTracker', true), false);
  assert.equal(canPerformAction('admin', adminPerms, 'canEditTree', true), false);
  assert.equal(canPerformAction('admin', adminPerms, 'canExport', true), false);
});

test('formatBytes formats B, KB, and MB cleanly', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');
});

test('validateEmail accepts standard emails and rejects invalid input', () => {
  assert.deepEqual(validateEmail('  Alice.Smith@Acme.COM '), {
    ok: true,
    normalized: 'alice.smith@acme.com',
  });
  assert.equal(validateEmail('').ok, false);
  assert.equal(validateEmail('not-an-email').ok, false);
  assert.equal(validateEmail('user@domain').ok, false);
});

test('deriveDisplayNameFromEmail formats local part into readable name', () => {
  assert.equal(deriveDisplayNameFromEmail('alice.smith@acme.com'), 'Alice Smith');
  assert.equal(deriveDisplayNameFromEmail('dev_ops-lead@acme.com'), 'Dev Ops Lead');
  assert.equal(deriveDisplayNameFromEmail('sam@acme.com'), 'Sam');
});
