/**
 * The client half of the "something changed" channel.
 *
 * Two decisions worth stating:
 *
 *  - **`fetch` streaming, not `EventSource`.** The device token is a bearer
 *    header; `EventSource` cannot send headers, and putting a token in a query
 *    string writes it into every access log on the way.
 *  - **A notification carries no data.** The only thing this class does with a
 *    frame is call `onNotify`; the caller then runs the ordinary handshake and
 *    exchange. That is what keeps a lost, duplicated or reordered frame from
 *    ever affecting consistency.
 *
 * Reconnection is unbounded with exponential backoff: a relay that is down for an
 * hour should not need a page reload, and the polling fallback covers the gap
 * while this is retrying.
 */

export type NotificationStreamState = 'idle' | 'connecting' | 'open' | 'closed';

export interface StreamNotification {
  at: number;
  from: string;
}

export interface NotificationStreamOptions {
  url: string;
  token: string;
  onNotify: (notification: StreamNotification) => void;
  onState?: (state: NotificationStreamState) => void;
  /** Injected in tests; defaults to the global fetch. */
  fetch?: typeof fetch;
  backoff?: { initialMs?: number; maxMs?: number };
  /** Injected in tests so backoff is deterministic. */
  random?: () => number;
  /** Stops the stream; the same as calling `stop()`. */
  signal?: AbortSignal;
}

interface SseFrame {
  event: string;
  data: string;
  id: string | null;
}

/**
 * Pulls complete frames out of an accumulating buffer.
 *
 * SSE frames end with a blank line; `\r\n` is normalised first because proxies
 * rewrite line endings. Returns the leftover partial frame untouched — a chunk
 * boundary is not a frame boundary, and treating it as one is the classic way to
 * lose the last event of a connection.
 */
export function drainFrames(buffer: string): { frames: SseFrame[]; rest: string } {
  const normalised = buffer.replace(/\r\n/g, '\n');
  const parts = normalised.split('\n\n');
  const rest = parts.pop() ?? '';
  const frames: SseFrame[] = [];

  for (const part of parts) {
    if (part.trim() === '') continue;
    let event = 'message';
    let id: string | null = null;
    const data: string[] = [];
    for (const line of part.split('\n')) {
      if (line.startsWith(':')) continue; // comment / heartbeat
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'id') id = value;
    }
    frames.push({ event, data: data.join('\n'), id });
  }

  return { frames, rest };
}

export class NotificationStream {
  private readonly options: NotificationStreamOptions;
  private controller: AbortController | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private current: NotificationStreamState = 'idle';

  constructor(options: NotificationStreamOptions) {
    this.options = options;
  }

  get state(): NotificationStreamState {
    return this.current;
  }

  /** Exposed so a test can assert that reconnection actually backed off. */
  get retryCount(): number {
    return this.attempts;
  }

  start(): void {
    if (this.controller) return;
    this.options.signal?.addEventListener('abort', () => this.stop(), { once: true });
    void this.connect();
  }

  stop(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.controller?.abort();
    this.controller = null;
    this.setState('closed');
  }

  private setState(state: NotificationStreamState): void {
    if (this.current === state) return;
    this.current = state;
    this.options.onState?.(state);
  }

  private async connect(): Promise<void> {
    const controller = new AbortController();
    this.controller = controller;
    this.setState('connecting');

    try {
      const fetchImpl = this.options.fetch ?? globalThis.fetch;
      const response = await fetchImpl(this.options.url, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${this.options.token}`,
          accept: 'text/event-stream',
        },
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`notification stream rejected: ${response.status}`);
      }

      this.attempts = 0;
      this.setState('open');
      await this.read(response.body, controller);
    } catch (error) {
      // An abort is a deliberate stop, not a failure to retry.
      if (controller.signal.aborted) return;
      if (this.options.signal?.aborted) return;
      void error;
    }

    if (controller.signal.aborted) return;
    this.scheduleReconnect();
  }

  private async read(body: ReadableStream<Uint8Array>, controller: AbortController): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { frames, rest } = drainFrames(buffer);
      buffer = rest;
      for (const frame of frames) {
        if (frame.event === 'changed') {
          this.options.onNotify(parseNotification(frame.data));
        }
        // `ping` and anything unknown are deliberately ignored: the stream's
        // only job is to say "look again", and a frame that cannot be parsed
        // still means something happened.
        else if (frame.event === 'ping') {
          continue;
        }
      }
    }

    // The server closed the stream (restart, revoke, idle timeout).
    if (!controller.signal.aborted) this.setState('closed');
  }

  private scheduleReconnect(): void {
    const initial = this.options.backoff?.initialMs ?? 1_000;
    const max = this.options.backoff?.maxMs ?? 30_000;
    const exponential = Math.min(max, initial * 2 ** this.attempts);
    const random = this.options.random ?? Math.random;
    // Jitter keeps a fleet of devices from reconnecting in lockstep after a
    // restart; without it the relay gets a thundering herd at t+1s.
    const delay = Math.round(exponential * (0.75 + random() * 0.5));
    this.attempts += 1;
    this.setState('closed');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.controller = null;
      void this.connect();
    }, delay);
  }
}

function parseNotification(data: string): StreamNotification {
  try {
    const parsed = JSON.parse(data) as { at?: unknown; from?: unknown };
    return {
      at: typeof parsed.at === 'number' ? parsed.at : Date.now(),
      from: typeof parsed.from === 'string' ? parsed.from : '',
    };
  } catch {
    return { at: Date.now(), from: '' };
  }
}
