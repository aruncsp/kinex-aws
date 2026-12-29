import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalysisContentBlocks, formatAiApiError, resolveProvider } from './aiAnalyzer';
import type { DocumentAttachment } from '../../shared/types';

test('resolveProvider maps model IDs to generic providers', () => {
  assert.equal(resolveProvider('gemini-helium'), 'gemini');
  assert.equal(resolveProvider('gpt-4o'), 'openai');
  assert.equal(resolveProvider('claude-3.7-sonnet'), 'anthropic');
});

test('buildAnalysisContentBlocks labels every multimodal attachment and lists all source files', () => {
  const attachments: DocumentAttachment[] = [
    {
      id: 'att-1',
      filename: 'payments-prd.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 24576,
      kind: 'document',
    },
    {
      id: 'att-2',
      filename: 'architecture.md',
      mimeType: 'text/markdown',
      sizeBytes: 2048,
      kind: 'document',
    },
    {
      id: 'att-3',
      filename: 'checkout-flow.png',
      mimeType: 'image/png',
      sizeBytes: 120000,
      kind: 'image',
      base64Data: 'iVBORw0KGgo=',
    },
    {
      id: 'att-4',
      filename: 'system-spec.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 85000,
      kind: 'document',
      base64Data: 'JVBERi0xLjQ=',
    },
  ];

  const { contentBlocks, multimodalCount } = buildAnalysisContentBlocks({
    text: '=== Source File: payments-prd.docx ===\nCheckout service requirements.\n\n=== Source File: architecture.md ===\nAPI Gateway -> Orders Service',
    attachments,
  });

  assert.equal(multimodalCount, 2);
  // 2 label text blocks + 2 binary blocks + 1 prompt block
  assert.equal(contentBlocks.length, 5);
  assert.deepEqual(contentBlocks[0], {
    type: 'text',
    text: 'Attached diagram image: "checkout-flow.png" (image/png, 117.2 KB)',
  });
  assert.equal(contentBlocks[1].type, 'image');
  assert.deepEqual(contentBlocks[2], {
    type: 'text',
    text: 'Attached PDF document: "system-spec.pdf" (application/pdf, 83.0 KB)',
  });
  assert.equal(contentBlocks[3].type, 'document');

  const promptBlock = contentBlocks[4];
  assert.equal(promptBlock.type, 'text');
  if (promptBlock.type === 'text') {
    assert.match(promptBlock.text, /ATTACHED SOURCE FILES \(4\):/);
    assert.match(promptBlock.text, /1\. "payments-prd\.docx" \(Word document/);
    assert.match(promptBlock.text, /2\. "architecture\.md" \(text document \/ spec/);
    assert.match(promptBlock.text, /3\. "checkout-flow\.png" \(diagram image/);
    assert.match(promptBlock.text, /4\. "system-spec\.pdf" \(PDF document/);
    assert.match(promptBlock.text, /Mermaid, PlantUML, ASCII/);
  }
});

test('buildAnalysisContentBlocks handles image-only uploads without text', () => {
  const { contentBlocks, multimodalCount } = buildAnalysisContentBlocks({
    text: '   ',
    attachments: [
      {
        id: 'att-img',
        filename: 'cloud-diagram.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 51200,
        kind: 'image',
        previewUrl: '/src/assets/images/cloud-diagram.jpg',
      },
    ],
    loadLocalAsset: () => ({ base64: 'AAAA', mimeType: 'image/jpeg' }),
  });

  assert.equal(multimodalCount, 1);
  assert.equal(contentBlocks.length, 3);
  const promptBlock = contentBlocks[2];
  assert.equal(promptBlock.type, 'text');
  if (promptBlock.type === 'text') {
    assert.match(promptBlock.text, /No additional text provided/);
  }
});

test('formatAiApiError extracts actionable messages from SDK error bodies', () => {
  const invalidKeyErr = {
    name: 'BadRequestError',
    statusCode: 400,
    message: '400 API error occurred: {"httpMeta":{"response":{},"request":{}}}',
    body: JSON.stringify([
      {
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          status: 'INVALID_ARGUMENT',
          details: [{ reason: 'API_KEY_INVALID' }],
        },
      },
    ]),
  };
  const formattedKey = formatAiApiError(invalidKeyErr);
  assert.equal(formattedKey.statusCode, 400);
  assert.match(formattedKey.message, /Invalid API key/i);
  assert.doesNotMatch(formattedKey.message, /httpMeta/);

  const quotaErr = {
    statusCode: 429,
    message: '429 API error occurred: {"httpMeta":{"response":{},"request":{}}}',
    body: JSON.stringify({
      error: {
        code: 429,
        message: 'Quota exceeded for this model.',
        status: 'RESOURCE_EXHAUSTED',
      },
    }),
  };
  assert.deepEqual(formatAiApiError(quotaErr), {
    statusCode: 429,
    message: 'AI provider quota or rate limit exceeded: Quota exceeded for this model.',
  });

  const opaqueErr = new Error('400 API error occurred: {"httpMeta":{"response":{},"request":{}}}');
  const formattedOpaque = formatAiApiError(opaqueErr);
  assert.doesNotMatch(formattedOpaque.message, /httpMeta/);
  assert.match(formattedOpaque.message, /HTTP 502|request failed/i);
});
