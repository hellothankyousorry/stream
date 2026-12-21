import { describe, expect, it } from 'vitest';
import { SyncHttpError } from '@stream/sync/service';
import { describeError } from './sync.js';

describe('sync failure messages', () => {
  it('keeps expired authentication and revoked device responses distinct', () => {
    const expired = describeError(
      new SyncHttpError(401, 'unauthorized', 'expired'),
      'http://relay.test',
    );
    const revoked = describeError(
      new SyncHttpError(403, 'revoked', 'revoked'),
      'http://relay.test',
    );
    expect(expired.kind).toBe('auth');
    expect(expired.action?.key).toBe('authAction');
    expect(revoked.kind).toBe('revoked');
    expect(revoked.action?.key).toBe('revokedAction');
  });

  it('passes the endpoint as structured interpolation data and keeps raw diagnostics', () => {
    const offline = describeError(
      new SyncHttpError(0, 'network_error', 'timeout'),
      'http://relay.test',
    );
    expect(offline.detail).toEqual({
      key: 'networkDetail',
      values: { endpoint: 'http://relay.test' },
    });
    const unknown = describeError(new Error('technical failure'), 'http://relay.test');
    expect(unknown.detail).toBe('technical failure');
  });
});
