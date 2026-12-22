import type { ExportLog, MediaAsset, Project, ProjectSettings, SlideData } from '../types/studio';
import { clientLogger } from './clientLogger';

export class StudioApiError extends Error {
  public readonly status: number;
  public readonly requestId?: string;

  constructor(message: string, status: number, requestId?: string) {
    super(message);
    this.name = 'StudioApiError';
    this.status = status;
    this.requestId = requestId;
  }
}

interface FetchOpts extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

function makeRequestId(): string {
  try {
    return crypto.randomUUID().slice(0, 8);
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
}

async function resilientFetch<T>(url: string, opts: FetchOpts = {}): Promise<T> {
  const method = (opts.method ?? 'GET').toUpperCase();
  const isIdempotent = method === 'GET' || method === 'HEAD';
  const { timeoutMs = 30_000, retries = isIdempotent ? 1 : 0, ...init } = opts;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    const clientRequestId = makeRequestId();
    const headers = new Headers(init.headers);
    if (!headers.has('X-Request-Id')) {
      headers.set('X-Request-Id', clientRequestId);
    }

    try {
      const res = await fetch(url, { ...init, headers, signal: controller.signal });
      window.clearTimeout(timer);

      const requestId = res.headers.get('X-Request-Id') ?? clientRequestId;
      const contentType = res.headers.get('content-type') || '';

      if (!res.ok) {
        let msg = `Request failed (${res.status})`;
        if (contentType.includes('application/json')) {
          const body = await res.json().catch(() => ({}));
          if (typeof body?.error === 'string') msg = body.error;
        }
        const err = new StudioApiError(msg, res.status, requestId);
        // Retry only idempotent requests on transient gateway errors
        if (isIdempotent && attempt < retries && res.status >= 502 && res.status <= 504) {
          clientLogger.warn('api', `Retrying ${method} ${url} after ${res.status}`, { attempt, status: res.status }, requestId);
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
        if (res.status >= 500) {
          clientLogger.error('api', `${method} ${url} failed (${res.status}): ${msg}`, { status: res.status }, requestId);
        } else {
          clientLogger.warn('api', `${method} ${url} rejected (${res.status}): ${msg}`, { status: res.status }, requestId);
        }
        throw err;
      }

      if (res.status === 204) {
        return undefined as T;
      }
      if (!contentType.includes('application/json')) {
        const err = new StudioApiError(
          `Unexpected server response format (${contentType || 'unknown'})`,
          res.status,
          requestId
        );
        clientLogger.error('api', err.message, { url, method }, requestId);
        throw err;
      }

      return (await res.json()) as T;
    } catch (err) {
      window.clearTimeout(timer);
      lastError = err;
      if (err instanceof StudioApiError) throw err;
      if (err instanceof DOMException && err.name === 'AbortError') {
        const timeoutErr = new StudioApiError(`Request to ${url} timed out. Please retry.`, 408, clientRequestId);
        clientLogger.warn('api', `${method} ${url} timed out after ${timeoutMs}ms`, undefined, clientRequestId);
        throw timeoutErr;
      }
      if (isIdempotent && attempt < retries) {
        clientLogger.warn('api', `Retrying ${method} ${url} after network error`, { attempt, error: err }, clientRequestId);
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
      const netErr = new StudioApiError(
        err instanceof Error ? err.message : 'Network error connecting to studio server.',
        0,
        clientRequestId
      );
      clientLogger.error('api', `${method} ${url} network error: ${netErr.message}`, { error: err }, clientRequestId);
      throw netErr;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new StudioApiError('Request failed after retries.', 0);
}

export const studioApi = {
  async listProjects(): Promise<Project[]> {
    return resilientFetch<Project[]>('/api/projects', { retries: 2 });
  },

  async getProject(id: string): Promise<Project> {
    return resilientFetch<Project>(`/api/projects/${encodeURIComponent(id)}`);
  },

  async uploadPptx(file: File): Promise<{
    project: Project;
    warning?: string;
    extractedSlides: number;
    extractedAssets: number;
  }> {
    const form = new FormData();
    form.append('file', file);
    return resilientFetch('/api/projects/upload-pptx', {
      method: 'POST',
      body: form,
      timeoutMs: 60_000,
      retries: 0,
    });
  },

  async updateProject(
    id: string,
    patch: Partial<{ name: string; fileName: string; aiSummary: string; settings: ProjectSettings }>
  ): Promise<Project> {
    return resilientFetch<Project>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  async deleteProject(id: string): Promise<void> {
    await resilientFetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async runAiDirector(id: string): Promise<{ project: Project; source: 'gemini' | 'local'; warning?: string }> {
    return resilientFetch(`/api/projects/${encodeURIComponent(id)}/ai-direct`, {
      method: 'POST',
      timeoutMs: 45_000,
      retries: 0,
    });
  },

  async addSlide(projectId: string, payload?: Partial<SlideData>): Promise<Project> {
    return resilientFetch<Project>(`/api/projects/${encodeURIComponent(projectId)}/slides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    });
  },

  async updateSlide(slideId: string, patch: Partial<SlideData>): Promise<SlideData> {
    return resilientFetch<SlideData>(`/api/slides/${encodeURIComponent(slideId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  },

  async reorderSlides(projectId: string, slideIds: string[]): Promise<SlideData[]> {
    return resilientFetch<SlideData[]>(`/api/projects/${encodeURIComponent(projectId)}/reorder-slides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slideIds }),
    });
  },

  async deleteSlide(slideId: string): Promise<Project> {
    return resilientFetch<Project>(`/api/slides/${encodeURIComponent(slideId)}`, { method: 'DELETE' });
  },

  async listAssets(projectId?: string): Promise<MediaAsset[]> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return resilientFetch<MediaAsset[]>(`/api/assets${query}`);
  },

  async uploadAsset(projectId: string, file: File): Promise<MediaAsset> {
    const form = new FormData();
    form.append('file', file);
    return resilientFetch<MediaAsset>(`/api/projects/${encodeURIComponent(projectId)}/assets`, {
      method: 'POST',
      body: form,
      timeoutMs: 45_000,
      retries: 0,
    });
  },

  async listExports(projectId?: string): Promise<ExportLog[]> {
    const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    return resilientFetch<ExportLog[]>(`/api/exports${query}`);
  },

  async recordExport(log: Omit<ExportLog, 'id' | 'createdAt' | 'status'> & { status?: string }): Promise<ExportLog> {
    return resilientFetch<ExportLog>('/api/exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(log),
    });
  },

  async requestServerRender(projectId: string, resolution: '1080p' | '720p', fps: number) {
    return resilientFetch<{
      status: string;
      ffmpegAvailable: boolean;
      message: string;
      timelineSpec: Record<string, unknown>;
    }>('/api/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, resolution, fps }),
    });
  },

  async fetchHealth(): Promise<{ ok?: boolean; dbOk?: boolean; ffmpegAvailable: boolean; geminiConfigured: boolean; uptimeSec?: number }> {
    return resilientFetch('/api/health', { retries: 1 });
  },

  async fetchLogs(limit = 200): Promise<{ logs: Array<Record<string, unknown>> }> {
    return resilientFetch(`/api/logs?limit=${encodeURIComponent(String(limit))}`, { retries: 0 });
  },
};
