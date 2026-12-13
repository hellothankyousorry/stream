/**
 * The notification stream, tested without a server.
 *
 * What is worth testing here is not "does fetch work" but the two things this
 * class owns: turning a byte stream into frames without losing the last event of
 * a connection, and reconnecting without hammering the relay.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationStream, drainFrames } from './stream.js';

describe('drainFrames', () => {
  it('parses one frame', () => {
    const { frames, rest } = drainFrames('event: changed\ndata: {"at":1}\n\n');
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ event: 'changed', data: '{"at":1}' });
    expect(rest).toBe('');
  });

  it('parses several frames from one chunk', () => {
    const { frames } = drainFrames('event: changed\ndata: a\n\nevent: ping\ndata: b\n\n');
    expect(frames.map((frame) => frame.event)).toEqual(['changed', 'ping']);
  });

  it('keeps an incomplete frame in the buffer', () => {
    // A chunk boundary is not a frame boundary. Splitting here is how the last
    // event of a connection gets lost.
    const { frames, rest } = drainFrames('event: changed\ndata: {"at":');
    expect(frames).toHaveLength(0);
    expect(rest).toBe('event: changed\ndata: {"at":');
  });

  it('joins multi-line data with newlines', () => {
    const { frames } = drainFrames('event: changed\ndata: one\ndata: two\n\n');
    expect(frames[0]?.data).toBe('one\ntwo');
  });

  it('ignores comment lines used as heartbeats', () => {
    const { frames, rest } = drainFrames(': ping\n\n');
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ event: 'message', data: '' });
    expect(rest).toBe('');
  });

  it('normalises CRLF', () => {
    const { frames } = drainFrames('event: changed\r\ndata: x\r\n\r\n');
    expect(frames[0]).toMatchObject({ event: 'changed', data: 'x' });
  });

  it('keeps the frame id separate from the data', () => {
    const { frames } = drainFrames('id: 42\nevent: changed\ndata: {}\n\n');
    expect(frames[0]?.id).toBe('42');
  });
});

/** A fetch that answers with a controllable stream. */
function streamFetch(chunks: string[], options: { status?: number } = {}) {
  return vi.fn(async () => {
    const encoder = new TextEncoder();
    let index = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index >= chunks.length) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(chunks[index] ?? ''));
        index += 1;
      },
    });
    return new Response(body, { status: options.status ?? 200 });
  }) as unknown as typeof fetch;
}

/** Lets the async read loop drain before the assertion. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe('NotificationStream', () => {
  it('reports a change frame and ignores pings', async () => {
    const onNotify = vi.fn();
    const stream = new NotificationStream({
      url: 'http://relay/v1/sync/stream',
      token: 'token',
      fetch: streamFetch([
        'event: ping\ndata: 1\n\n',
        'event: changed\ndata: {"at":5,"from":"laptop"}\n\n',
      ]),
      onNotify,
    });

    stream.start();
    await flush();

    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith({ at: 5, from: 'laptop' });
    stream.stop();
  });

  it('reconnects after the server closes the stream, with growing delay', async () => {
    vi.useFakeTimers();
    const onNotify = vi.fn();
    const fetchImpl = streamFetch(['event: changed\ndata: {}\n\n']);
    const stream = new NotificationStream({
      url: 'http://relay/v1/sync/stream',
      token: 'token',
      fetch: fetchImpl,
      onNotify,
      backoff: { initialMs: 1000, maxMs: 8000 },
      random: () => 0.5, // 0.75 + 0.5*0.5 = 1.0 → exact exponential
    });

    stream.start();
    await vi.advanceTimersByTimeAsync(0);
    // First connection delivered one frame, then the body ended.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(999);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(stream.retryCount).toBe(1);

    stream.stop();
  });

  it('stops reconnecting once stopped', async () => {
    vi.useFakeTimers();
    const fetchImpl = streamFetch([': ping\n\n']);
    const stream = new NotificationStream({
      url: 'http://relay/v1/sync/stream',
      token: 'token',
      fetch: fetchImpl,
      onNotify: () => {},
      backoff: { initialMs: 100, maxMs: 100 },
      random: () => 0.5,
    });

    stream.start();
    await vi.advanceTimersByTimeAsync(0);
    stream.stop();
    await vi.advanceTimersByTimeAsync(5000);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(stream.state).toBe('closed');
  });

  it('treats a rejected connection as a retry, not a crash', async () => {
    vi.useFakeTimers();
    const stream = new NotificationStream({
      url: 'http://relay/v1/sync/stream',
      token: 'bad',
      fetch: streamFetch([], { status: 401 }),
      onNotify: () => {},
      backoff: { initialMs: 100, maxMs: 100 },
      random: () => 0.5,
    });

    stream.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(stream.state).toBe('closed');

    await vi.advanceTimersByTimeAsync(100);
    expect(stream.retryCount).toBeGreaterThanOrEqual(1);
    stream.stop();
  });
});
