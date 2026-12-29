import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCreditBalanceTooltip,
  isDemoModeEnabled,
  normalizeProviderCreditPayload,
} from './credits';

test('isDemoModeEnabled defaults to true and respects false flags', () => {
  assert.equal(isDemoModeEnabled(undefined), true);
  assert.equal(isDemoModeEnabled(''), true);
  assert.equal(isDemoModeEnabled('true'), true);
  assert.equal(isDemoModeEnabled('1'), true);
  assert.equal(isDemoModeEnabled('false'), false);
  assert.equal(isDemoModeEnabled('FALSE'), false);
  assert.equal(isDemoModeEnabled('0'), false);
  assert.equal(isDemoModeEnabled('off'), false);
});

test('normalizeProviderCreditPayload parses currency and credit quota shapes', () => {
  const usd = normalizeProviderCreditPayload({
    remaining: 142.5,
    total: 200,
    currency: 'usd',
  });
  assert.deepEqual(usd, {
    available: true,
    remaining: 142.5,
    total: 200,
    percentRemaining: 71,
    currency: 'USD',
    unit: undefined,
  });

  const exhausted = normalizeProviderCreditPayload({
    remainingCredits: 0,
    totalCredits: 10000,
    unit: 'credits',
  });
  assert.equal(exhausted?.available, false);
  assert.equal(exhausted?.percentRemaining, 0);

  assert.equal(normalizeProviderCreditPayload({ foo: 'bar' }), null);
});

test('formatCreditBalanceTooltip formats currency, units, and unavailable state clearly', () => {
  assert.equal(
    formatCreditBalanceTooltip({
      demoMode: false,
      available: true,
      source: 'provider',
      remaining: 142.5,
      total: 200,
      percentRemaining: 71,
      currency: 'USD',
    }),
    'Credit balance: $142.50 / $200.00 (71%)',
  );
  assert.equal(
    formatCreditBalanceTooltip({
      demoMode: false,
      available: true,
      source: 'provider',
      remaining: 7500,
      total: 10000,
      percentRemaining: 75,
      unit: 'credits',
    }),
    'Credit balance: 7,500 credits / 10,000 credits (75%)',
  );
  assert.match(
    formatCreditBalanceTooltip({
      demoMode: false,
      available: true,
      source: 'unavailable',
    }),
    /AI_CREDITS_BALANCE_URL/,
  );
});
