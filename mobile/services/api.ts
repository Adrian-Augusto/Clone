import type { AnalysisResponse, JobResponse } from '../types/api';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    /** Mensagem amigável pronta para exibir. */
    public readonly userMessage: string,
  ) {
    super(`${code} (${status})`);
    this.name = 'ApiError';
  }
}

const FALLBACK: Record<string, string> = {
  NETWORK: 'Não foi possível conectar ao servidor. Verifique sua internet e o endereço da API nas configurações.',
  TIMEOUT: 'O servidor demorou demais para responder. Tente novamente.',
  NOT_CONFIGURED: 'Configure o endereço do servidor em Configurações antes de começar.',
  CANCELED: 'Operação cancelada.',
  INTERNAL: 'Algo deu errado. Tente novamente em instantes.',
};

export function normalizeBaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return null;
  }
}

export interface ApiClientOptions {
  getBaseUrl: () => string;
  getDeviceId: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

export class ApiClient {
  constructor(private readonly o: ApiClientOptions) {}

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    opts: { body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
  ): Promise<T> {
    const base = normalizeBaseUrl(this.o.getBaseUrl());
    if (!base) throw new ApiError('NOT_CONFIGURED', 0, FALLBACK.NOT_CONFIGURED as string);

    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', onAbort);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, opts.timeoutMs ?? 30_000);

    try {
      const res = await (this.o.fetchImpl ?? fetch)(`${base}${path}`, {
        method,
        signal: ctrl.signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-device-id': await this.o.getDeviceId(),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        /* corpo vazio ou não-JSON */
      }
      if (!res.ok) {
        const e = (json as { error?: { code?: string; message?: string } } | null)?.error;
        const code = e?.code ?? 'INTERNAL';
        throw new ApiError(code, res.status, e?.message ?? (FALLBACK[code] as string | undefined) ?? (FALLBACK.INTERNAL as string));
      }
      return json as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (opts.signal?.aborted) throw new ApiError('CANCELED', 0, FALLBACK.CANCELED as string);
      if (timedOut) throw new ApiError('TIMEOUT', 0, FALLBACK.TIMEOUT as string);
      throw new ApiError('NETWORK', 0, FALLBACK.NETWORK as string);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  analyze(url: string, signal?: AbortSignal): Promise<AnalysisResponse> {
    return this.request('POST', '/api/v1/media/analyze', { body: { url }, signal, timeoutMs: 60_000 });
  }

  startDownload(analysisId: string, quality: string, signal?: AbortSignal): Promise<JobResponse> {
    return this.request('POST', '/api/v1/media/download', { body: { analysisId, format: 'mp4', quality }, signal });
  }

  getJob(id: string, signal?: AbortSignal): Promise<JobResponse> {
    return this.request('GET', `/api/v1/media/jobs/${encodeURIComponent(id)}`, { signal, timeoutMs: 15_000 });
  }

  async listJobs(signal?: AbortSignal): Promise<JobResponse[]> {
    const r = await this.request<{ jobs: JobResponse[] }>('GET', '/api/v1/media/jobs', { signal, timeoutMs: 15_000 });
    return r.jobs;
  }

  cancelJob(id: string): Promise<JobResponse> {
    return this.request('DELETE', `/api/v1/media/jobs/${encodeURIComponent(id)}`, { timeoutMs: 15_000 });
  }

  async health(signal?: AbortSignal): Promise<boolean> {
    try {
      await this.request('GET', '/health/ready', { signal, timeoutMs: 8_000 });
      return true;
    } catch {
      return false;
    }
  }
}
