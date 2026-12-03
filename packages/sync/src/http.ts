/**
 * Minimal typed HTTP client for the sync service.
 *
 * `fetch` is injectable so tests can force failures (offline, 500, slow) without
 * a proxy, and so a desktop shell can supply its own transport later.
 */
export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'SyncHttpError';
  }

  /** True for failures where retrying later is the right answer. */
  get isTransient(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export interface SyncHttpOptions {
  endpoint: string;
  token?: string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

interface ErrorBody {
  error?: string;
  message?: string;
}

export class SyncHttp {
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private token: string | null;

  constructor(options: SyncHttpOptions) {
    this.endpoint = options.endpoint.replace(/\/+$/, '');
    this.token = options.token ?? null;
    const injected = options.fetch ?? globalThis.fetch;
    this.fetchImpl = injected.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  get baseUrl(): string {
    return this.endpoint;
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', path, body);
  }

  async get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  async del<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.endpoint}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      // Network-level failure: status 0 so callers can treat it like a 5xx.
      const message = error instanceof Error ? error.message : 'network request failed';
      throw new SyncHttpError(0, 'network_error', message);
    }

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    const parse = (): unknown => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return null;
      }
    };

    if (!response.ok) {
      const errorBody = parse() as ErrorBody | null;
      throw new SyncHttpError(
        response.status,
        errorBody?.error ?? `http_${response.status}`,
        errorBody?.message ?? `request failed with status ${response.status}`,
      );
    }

    const parsed = parse();
    if (parsed === null) {
      throw new SyncHttpError(response.status, 'bad_response', 'service returned a non-JSON body');
    }
    return parsed as T;
  }
}
