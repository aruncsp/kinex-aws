import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTrackerErrorBody,
  resolveTrackerIssueType,
  sanitizeTrackerLabels,
} from './trackerHelpers';

test('formatTrackerErrorBody extracts errorMessages and field errors', () => {
  const body = JSON.stringify({
    errorMessages: ['Cannot create issue in this project.'],
    errors: {
      issuetype: 'Specify a valid issue type',
      customfield_10011: 'Epic Name is required.',
    },
  });
  const formatted = formatTrackerErrorBody(body);
  assert.match(formatted, /Cannot create issue/);
  assert.match(formatted, /issuetype: Specify a valid issue type/);
  assert.match(formatted, /customfield_10011: Epic Name is required/);
});

test('resolveTrackerIssueType matches exact configured type or falls back to project types', () => {
  const standardProject = [
    { name: 'Epic', subtask: false },
    { name: 'Story', subtask: false },
    { name: 'Task', subtask: false },
    { name: 'Subtask', subtask: true },
  ];

  assert.equal(resolveTrackerIssueType('Epic', 'EPIC', standardProject), 'Epic');
  assert.equal(resolveTrackerIssueType('Capability', 'Capability', standardProject), 'Epic');
  assert.equal(resolveTrackerIssueType('Feature', 'Feature', standardProject), 'Story');
  assert.equal(resolveTrackerIssueType('Story', 'Story', standardProject), 'Story');

  const safeProject = [
    { name: 'Epic', subtask: false },
    { name: 'Capability', subtask: false },
    { name: 'Feature', subtask: false },
    { name: 'Story', subtask: false },
  ];
  assert.equal(resolveTrackerIssueType('Capability', 'Capability', safeProject), 'Capability');
  assert.equal(resolveTrackerIssueType('Feature', 'Feature', safeProject), 'Feature');
});

test('sanitizeTrackerLabels strips spaces and deduplicates labels', () => {
  assert.deepEqual(
    sanitizeTrackerLabels(['api gateway', 'api-gateway', '  auth! ', '']),
    ['api-gateway', 'auth'],
  );
});
