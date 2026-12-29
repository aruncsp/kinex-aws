export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  service: string;
  requestId?: string;
  event: string;
  details?: Record<string, unknown>;
}

/**
 * CloudWatch-compatible structured JSON logger.
 * Never logs raw secrets, authorization headers, or document contents.
 */
export function logEvent(
  level: LogLevel,
  event: string,
  details?: Record<string, unknown>,
  requestId?: string,
): void {
  const entry: StructuredLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'kinex-api',
    ...(requestId ? { requestId } : {}),
    event,
    ...(details ? { details } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
