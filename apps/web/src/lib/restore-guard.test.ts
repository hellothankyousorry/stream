import { expect, it } from 'vitest';
import { freezePersistence, persistUnlessFrozen, unfreezePersistence } from './restore-guard';

it('drains issued writes in order before allowing a restore to replace the snapshot', async () => {
  const writes: string[] = [];
  let completeFirst!: () => void;
  const firstWrite = new Promise<void>((resolve) => {
    completeFirst = resolve;
  });

  try {
    const first = persistUnlessFrozen(async () => {
      await firstWrite;
      writes.push('first');
    });
    const second = persistUnlessFrozen(async () => {
      writes.push('second');
    });
    const freeze = freezePersistence();
    await persistUnlessFrozen(async () => {
      writes.push('stale');
    });
    expect(writes).toEqual([]);
    completeFirst();
    await Promise.all([first, second, freeze]);
    writes.push('restore');
    expect(writes).toEqual(['first', 'second', 'restore']);
  } finally {
    completeFirst();
    unfreezePersistence();
  }

  await persistUnlessFrozen(async () => {
    writes.push('next');
  });
  expect(writes.at(-1)).toBe('next');
});

it('reports failed writes without blocking queued writes or the restore fence', async () => {
  const first = persistUnlessFrozen(async () => {
    throw new Error('disk full');
  });
  const writes: string[] = [];
  const second = persistUnlessFrozen(async () => {
    writes.push('next');
  });
  try {
    const freeze = freezePersistence();
    await expect(first).rejects.toThrow('disk full');
    await Promise.all([second, freeze]);
    expect(writes).toEqual(['next']);
  } finally {
    unfreezePersistence();
  }
});
