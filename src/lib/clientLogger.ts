export type ClientLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface ClientLogEvent {
  timestamp: string;
  level: ClientLogLevel;
  scope: string;
  message: string;
  requestId?: string;
  meta?: Record<string, unknown>;
}

const MAX_CLIENT_RING = 120;
const ring: ClientLogEvent[] = [];

// Simple client-side rate limiter so a runaway loop can never flood the server
let forwardedWindowStart = 0;
let forwardedInWindow = 0;
const MAX_FORWARD_PER_10S = 20;

function serializeError(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      stack: err.stack?.split('\n').slice(0, 6).join(' | '),
    };
  }
  return { value: String(err) };
}

function forwardToServer(event: ClientLogEvent) {
  const now = Date.now();
  if (now - forwardedWindowStart > 10_000) {
    forwardedWindowStart = now;
    forwardedInWindow = 0;
  }
  if (forwardedInWindow >= MAX_FORWARD_PER_10S) return;
  forwardedInWindow += 1;

  try {
    void fetch('/api/logs/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify(event),
    }).catch(() => {
      // Never throw or recursively log telemetry transport failures
    });
  } catch {
    // ignore
  }
}

function emit(
  level: ClientLogLevel,
  scope: string,
  message: string,
  meta?: Record<string, unknown>,
  requestId?: string
) {
  const normalizedMeta = meta
    ? Object.fromEntries(
        Object.entries(meta).map(([k, v]) => [k, v instanceof Error ? serializeError(v) : v])
      )
    : undefined;

  const event: ClientLogEvent = {
    timestamp: new Date().toISOString(),
    level,
    scope,
    message: message.slice(0, 400),
    ...(requestId ? { requestId } : {}),
    ...(normalizedMeta ? { meta: normalizedMeta } : {}),
  };

  ring.push(event);
  if (ring.length > MAX_CLIENT_RING) ring.shift();

  const prefix = `[ZeroMotion:${scope}] ${message}`;
  if (level === 'error') {
    console.error(prefix, normalizedMeta ?? '');
    forwardToServer(event);
  } else if (level === 'warn') {
    console.warn(prefix, normalizedMeta ?? '');
    forwardToServer(event);
  } else if (level === 'info') {
    console.info(prefix, normalizedMeta ?? '');
  }
}

export const clientLogger = {
  info: (scope: string, message: string, meta?: Record<string, unknown>, requestId?: string) =>
    emit('info', scope, message, meta, requestId),
  warn: (scope: string, message: string, meta?: Record<string, unknown>, requestId?: string) =>
    emit('warn', scope, message, meta, requestId),
  error: (scope: string, message: string, meta?: Record<string, unknown>, requestId?: string) =>
    emit('error', scope, message, meta, requestId),
  recent: (): ClientLogEvent[] => [...ring].reverse(),
};

let globalHandlersInstalled = false;

export function installGlobalErrorHandlers() {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (ev) => {
    clientLogger.error('window', ev.message || 'Unhandled runtime error', {
      filename: ev.filename,
      lineno: ev.lineno,
      colno: ev.colno,
      error: ev.error,
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    const msg = reason instanceof Error ? reason.message : String(reason ?? 'Unhandled promise rejection');
    const stack = reason instanceof Error ? (reason.stack ?? '') : '';

    // Suppress Vite dev-client WebSocket noise when HMR is disabled in hosted preview iframes
    if (
      /WebSocket closed without opened/i.test(msg) ||
      (/@vite\/client/.test(stack) && /WebSocket/i.test(msg))
    ) {
      ev.preventDefault();
      return;
    }

    const isAbort =
      (reason instanceof DOMException && reason.name === 'AbortError') ||
      (reason instanceof Error && reason.name === 'AbortError');
    if (isAbort) {
      ev.preventDefault();
      clientLogger.warn('promise', `Aborted async operation: ${msg}`, { error: reason });
      return;
    }
    clientLogger.error('promise', msg, { error: reason });
  });
}
