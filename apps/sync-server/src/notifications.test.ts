import { describe, expect, it } from 'vitest';
import { NotificationHub, type NotificationSubscriber } from './notifications.js';

function subscriber(
  accountId: string,
  deviceId: string,
): NotificationSubscriber & {
  sent: Array<{ at: number; from: string }>;
  closed: boolean;
} {
  const state = {
    accountId,
    deviceId,
    sent: [] as Array<{ at: number; from: string }>,
    closed: false,
    send(payload: { at: number; from: string }) {
      state.sent.push(payload);
    },
    close() {
      state.closed = true;
    },
  };
  return state;
}

describe('NotificationHub', () => {
  it('notifies the other devices on the account, not the sender', () => {
    const hub = new NotificationHub();
    const laptop = subscriber('account', 'laptop');
    const phone = subscriber('account', 'phone');
    hub.add(laptop);
    hub.add(phone);

    expect(hub.publish('account', 'laptop', 100)).toBe(1);
    expect(phone.sent).toEqual([{ at: 100, from: 'laptop' }]);
    expect(laptop.sent).toEqual([]);
  });

  it('does not cross accounts', () => {
    const hub = new NotificationHub();
    const mine = subscriber('account-a', 'a1');
    const theirs = subscriber('account-b', 'b1');
    hub.add(mine);
    hub.add(theirs);

    hub.publish('account-a', 'x', 1);
    expect(mine.sent).toHaveLength(1);
    expect(theirs.sent).toHaveLength(0);
  });

  it('drops a subscriber whose socket throws', () => {
    const hub = new NotificationHub();
    const broken = subscriber('account', 'phone');
    broken.send = () => {
      throw new Error('broken pipe');
    };
    hub.add(broken);

    expect(hub.publish('account', 'laptop', 1)).toBe(0);
    expect(hub.size).toBe(0);
  });

  it('closes every stream of a revoked device and leaves the others alone', () => {
    const hub = new NotificationHub();
    const revoked = subscriber('account', 'stolen');
    const kept = subscriber('account', 'laptop');
    hub.add(revoked);
    hub.add(kept);

    expect(hub.closeDevice('stolen')).toBe(1);
    expect(revoked.closed).toBe(true);
    expect(kept.closed).toBe(false);
    expect(hub.size).toBe(1);
  });

  it('closes everything on shutdown', () => {
    const hub = new NotificationHub();
    const a = subscriber('account', 'a');
    const b = subscriber('account', 'b');
    hub.add(a);
    hub.add(b);

    hub.closeAll();
    expect(a.closed && b.closed).toBe(true);
    expect(hub.size).toBe(0);
  });

  it('removing a subscriber twice is harmless', () => {
    const hub = new NotificationHub();
    const one = subscriber('account', 'a');
    hub.add(one);
    hub.remove(one);
    expect(() => hub.remove(one)).not.toThrow();
    expect(hub.size).toBe(0);
  });
});
