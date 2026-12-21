const DRAFT_KEY = 'stream.homeDraft.v1';

export interface HomeDraft {
  text: string;
  pending: { id: string; text: string } | null;
}

export function readHomeDraft(): { draft: HomeDraft; available: boolean } {
  const empty = { text: '', pending: null };
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return { draft: empty, available: true };
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || !('text' in value) || typeof value.text !== 'string')
      return { draft: empty, available: false };
    const pending = 'pending' in value ? value.pending : null;
    if (
      pending &&
      typeof pending === 'object' &&
      'id' in pending &&
      typeof pending.id === 'string' &&
      'text' in pending &&
      typeof pending.text === 'string'
    ) {
      return {
        draft: { text: value.text, pending: { id: pending.id, text: pending.text } },
        available: true,
      };
    }
    return { draft: { text: value.text, pending: null }, available: true };
  } catch {
    return { draft: empty, available: false };
  }
}

/** An unsent draft belongs to this local app profile, outside the sync operation log. */
export function writeHomeDraft(draft: HomeDraft): boolean {
  try {
    if (draft.text || draft.pending) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
    return true;
  } catch {
    return false;
  }
}
