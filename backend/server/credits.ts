import type { CreditStatus } from '../../shared/types';

export function isDemoModeEnabled(rawValue: string | undefined = process.env.DEMO_MODE): boolean {
  if (rawValue === undefined || rawValue.trim() === '') return true;
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  return true;
}

function validateExternalHttpsUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('AI credits balance URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Disallowed private or loopback host for AI credits endpoint.');
  }
  return parsed;
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function normalizeProviderCreditPayload(
  raw: unknown,
): Omit<CreditStatus, 'demoMode' | 'source' | 'updatedAt'> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const remaining =
    toFiniteNumber(obj.remaining) ??
    toFiniteNumber(obj.remainingCredits) ??
    toFiniteNumber(obj.available) ??
    toFiniteNumber(obj.balance);
  const total =
    toFiniteNumber(obj.total) ??
    toFiniteNumber(obj.totalCredits) ??
    toFiniteNumber(obj.limit) ??
    toFiniteNumber(obj.quota);

  if (remaining === undefined) return null;

  const currency = typeof obj.currency === 'string' && obj.currency.trim() ? obj.currency.trim().toUpperCase() : undefined;
  const unit = typeof obj.unit === 'string' && obj.unit.trim() ? obj.unit.trim() : undefined;
  const percentRemaining =
    total !== undefined && total > 0
      ? Math.max(0, Math.min(100, Math.round((remaining / total) * 100)))
      : undefined;

  return {
    available: remaining > 0,
    remaining,
    total,
    percentRemaining,
    currency,
    unit,
  };
}

export function formatCreditAmount(amount: number, currency?: string, unit?: string): string {
  if (currency) {
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        maximumFractionDigits: 2,
      }).format(amount);
    } catch {
      return `${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;
    }
  }
  const formatted = amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return unit ? `${formatted} ${unit}` : formatted;
}

export function formatCreditBalanceTooltip(status: CreditStatus): string {
  if (status.demoMode) {
    return status.available
      ? 'Demo mode: click to simulate exhausted AI credits lock'
      : 'Demo mode: click to restore available AI credits';
  }
  if (status.source === 'provider' && status.remaining !== undefined) {
    const remainingText = formatCreditAmount(status.remaining, status.currency, status.unit);
    if (status.total !== undefined && status.total > 0) {
      const totalText = formatCreditAmount(status.total, status.currency, status.unit);
      const pct = status.percentRemaining ?? Math.round((status.remaining / status.total) * 100);
      return `Credit balance: ${remainingText} / ${totalText} (${pct}%)`;
    }
    return `Credit balance: ${remainingText}`;
  }
  return (
    status.message ??
    'Live credit balance is not exposed by the active model provider. Configure AI_CREDITS_BALANCE_URL to display live quota.'
  );
}

export async function fetchLiveCreditStatus(): Promise<CreditStatus> {
  if (isDemoModeEnabled()) {
    return {
      demoMode: true,
      available: true,
      source: 'demo',
    };
  }

  const rawUrl = process.env.AI_CREDITS_BALANCE_URL?.trim();
  if (!rawUrl) {
    return {
      demoMode: false,
      available: true,
      source: 'unavailable',
      message:
        'Live credit balance is not exposed by the active model provider. Configure AI_CREDITS_BALANCE_URL in .env to display live quota.',
    };
  }

  try {
    const url = validateExternalHttpsUrl(rawUrl);
    const token = process.env.AI_CREDITS_BALANCE_TOKEN?.trim();
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        demoMode: false,
        available: true,
        source: 'unavailable',
        message: `Balance endpoint responded with HTTP ${res.status}.`,
      };
    }
    const payload = await res.json();
    const normalized = normalizeProviderCreditPayload(payload);
    if (!normalized) {
      return {
        demoMode: false,
        available: true,
        source: 'unavailable',
        message: 'Balance endpoint response did not include remaining/total credit fields.',
      };
    }
    return {
      demoMode: false,
      source: 'provider',
      updatedAt: new Date().toISOString(),
      ...normalized,
    };
  } catch {
    return {
      demoMode: false,
      available: true,
      source: 'unavailable',
      message: 'Unable to reach AI credits balance endpoint.',
    };
  }
}
