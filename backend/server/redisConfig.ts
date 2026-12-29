export interface ParsedRedisConfig {
  url: string;
  tls: boolean;
  isAwsElasticache: boolean;
  isPlaceholder: boolean;
}

const PLACEHOLDER_VALUES = new Set([
  'MY_REDIS_URL',
  'REDIS_URL',
  'CHANGEME',
  'TODO',
]);

/**
 * Safely parses process.env.REDIS_URL (supports full redis:// / rediss:// URLs
 * as well as bare AWS ElastiCache endpoints like "host.cache.amazonaws.com:6379").
 * Never logs or returns secrets separately.
 */
export function parseRedisEndpoint(raw: string | undefined): ParsedRedisConfig | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed.toUpperCase())) {
    return null;
  }

  let normalized = trimmed;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  if (!hasScheme) {
    // Reject obvious invalid multi-word prose values
    if (/\s/.test(trimmed)) {
      return null;
    }
    const isServerlessAws = /\.serverless\./i.test(trimmed);
    const scheme = isServerlessAws ? 'rediss://' : 'redis://';
    const hasPort = /:\d+$/.test(trimmed);
    normalized = hasPort ? `${scheme}${trimmed}` : `${scheme}${trimmed}:6379`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    return null;
  }

  if (!parsed.hostname) {
    return null;
  }

  const isAwsElasticache = /\.amazonaws\.com$/i.test(parsed.hostname);
  const tls = parsed.protocol === 'rediss:' || /\.serverless\./i.test(parsed.hostname);

  return {
    url: parsed.toString(),
    tls,
    isAwsElasticache,
    isPlaceholder: false,
  };
}
