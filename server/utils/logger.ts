export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  scope: string;
  message: string;
  requestId?: string;
  meta?: Record<string, unknown>;
}

const MAX_BUFFER = 500;
const logBuffer: LogEntry[] = [];

const SENSITIVE_KEY_PATTERN = /api.?key|secret|token|password|authorization|cookie|credential|private.?key/i;

function sanitizeValue(val: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    // Redact anything resembling a raw Gemini/Google API key even inside plain text
    const scrubbed = val.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]');
    return scrubbed.length > 600 ? `${scrubbed.slice(0, 600)}…` : scrubbed;
  }
  if (val instanceof Error) {
    const stackLines = typeof val.stack === 'string'
      ? val.stack.split('\n').slice(0, 8).map((l) => l.trim()).join(' | ')
      : undefined;
    return {
      name: val.name,
      message: sanitizeValue(val.message, seen, depth + 1),
      ...(stackLines ? { stack: sanitizeValue(stackLines, seen, depth + 1) } : {}),
    };
  }
  if (typeof val === 'object') {
    if (seen.has(val as object)) return '[Circular]';
    if (depth >= 4) return '[MaxDepth]';
    seen.add(val as object);

    if (Array.isArray(val)) {
      return val.slice(0, 25).map((item) => sanitizeValue(item, seen, depth + 1));
    }

    const out: Record<string, unknown> = {};
    const entries = Object.entries(val as Record<string, unknown>).slice(0, 30);
    for (const [k, v] of entries) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v, seen, depth + 1);
      }
    }
    return out;
  }
  return String(val);
}

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const seen = new WeakSet<object>();
  return sanitizeValue(meta, seen, 0) as Record<string, unknown>;
}

function record(
  level: LogLevel,
  scope: string,
  message: string,
  meta?: Record<string, unknown>,
  requestId?: string
) {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    scope: scope.slice(0, 48),
    message: typeof message === 'string'
      ? message.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]').slice(0, 500)
      : String(message),
    ...(requestId ? { requestId: String(requestId).slice(0, 32) } : {}),
    ...(meta ? { meta: sanitizeMeta(meta) } : {}),
  };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_BUFFER) {
    logBuffer.shift();
  }

  let line: string;
  try {
    line = JSON.stringify(entry);
  } catch {
    line = JSON.stringify({
      timestamp: entry.timestamp,
      level: entry.level,
      scope: entry.scope,
      message: entry.message,
      meta: { note: 'Unserializable metadata omitted' },
    });
  }

  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export interface LogFilter {
  limit?: number;
  level?: LogLevel;
  scope?: string;
  requestId?: string;
}

export const logger = {
  debug: (scope: string, message: string, meta?: Record<string, unknown>, requestId?: string) =>
    record('debug', scope, message, meta, requestId),
  info: (scope: string, message: string, meta?: Record<string, unknown>, requestId?: string) =>
    record('info', scope, message, meta, requestId),
  warn: (scope: string, message: string, meta?: Record<string, unknown>, requestId?: string) =>
    record('warn', scope, message, meta, requestId),
  error: (scope: string, message: string, meta?: Record<string, unknown>, requestId?: string) =>
    record('error', scope, message, meta, requestId),
  recent: (filterOrLimit: number | LogFilter = 100): LogEntry[] => {
    const filter: LogFilter =
      typeof filterOrLimit === 'number' ? { limit: filterOrLimit } : filterOrLimit;
    const limit = Math.max(1, Math.min(MAX_BUFFER, filter.limit ?? 100));
    let items = logBuffer;
    if (filter.level) {
      items = items.filter((e) => e.level === filter.level);
    }
    if (filter.scope) {
      const s = filter.scope.toLowerCase();
      items = items.filter((e) => e.scope.toLowerCase().includes(s));
    }
    if (filter.requestId) {
      items = items.filter((e) => e.requestId === filter.requestId);
    }
    return items.slice(-limit).reverse();
  },
};
