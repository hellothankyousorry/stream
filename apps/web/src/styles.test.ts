import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guards the text scale against the failure this project already shipped twice.
 *
 * Both earlier attempts measured contrast against one convenient background
 * (`--bg` or the note paper) and passed, while the same token was also painted
 * on `--bg-sunken` and `--bg-raised`, where it did not. So this test measures
 * every text token against every surface it can land on, and takes the worst.
 *
 * The values themselves are a design decision (docs/WP7_TOKEN_DECISIONS.md);
 * what is asserted here is the invariant that decision must keep: information
 * text reaches AA, decoration is not information.
 */
const CSS = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');

const DARK_AT = CSS.indexOf('@media (prefers-color-scheme: dark)');
if (DARK_AT < 0) throw new Error('styles.css no longer has a dark block');
const LIGHT_CSS = CSS.slice(0, DARK_AT);
const DARK_CSS = CSS.slice(DARK_AT);

function token(name: string, source: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(source);
  if (!match?.[1]) throw new Error(`token --${name} not found`);
  return match[1].toLowerCase();
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map(
    (offset) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255,
  );
  const [r, g, b] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

/** Every surface a text token can be painted on, per theme. */
const SURFACES = {
  light: ['bg', 'bg-raised', 'bg-sunken', 'note-paper'],
  dark: ['bg', 'bg-raised', 'bg-sunken', 'note-paper'],
} as const;

function worstContrast(name: string, theme: 'light' | 'dark'): { ratio: number; surface: string } {
  const source = theme === 'light' ? LIGHT_CSS : DARK_CSS;
  const fg = token(name, source);
  let worst = { ratio: Number.POSITIVE_INFINITY, surface: '' };
  for (const surface of SURFACES[theme]) {
    const ratio = contrast(fg, token(surface, source));
    if (ratio < worst.ratio) worst = { ratio, surface };
  }
  return worst;
}

describe('text tokens', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const name of ['ink', 'ink-soft', 'ink-muted', 'ink-faint']) {
      it(`${theme}: --${name} reaches AA on every surface`, () => {
        const { ratio, surface } = worstContrast(name, theme);
        expect(ratio, `--${name} on ${surface} (${theme})`).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  for (const [theme, source] of [
    ['light', LIGHT_CSS],
    ['dark', DARK_CSS],
  ] as const) {
    it(`${theme}: rail labels and active controls have sufficient contrast`, () => {
      expect(contrast(token('rail-ink', source), token('rail-bg', source))).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        contrast(token('rail-ink-strong', source), token('rail-bg', source)),
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(token('accent-ink', source), token('accent', source))).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(worstContrast('accent', theme).ratio).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('defines a ghost tier in both themes', () => {
    expect(token('ink-ghost', LIGHT_CSS)).toMatch(/^#[0-9a-f]{6}$/);
    expect(token('ink-ghost', DARK_CSS)).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('keeps the ghost tier below AA so it cannot be used for information', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(worstContrast('ink-ghost', theme).ratio).toBeLessThan(4.5);
    }
  });

  it('keeps the tiers distinguishable rather than collapsing them', () => {
    for (const theme of ['light', 'dark'] as const) {
      const muted = worstContrast('ink-muted', theme).ratio;
      const faint = worstContrast('ink-faint', theme).ratio;
      // If these ever meet, the scale has lost a level and the hierarchy is
      // being carried by colour alone.
      expect(muted).toBeGreaterThan(faint + 0.4);
    }
  });
});

/**
 * `--ink-ghost` is allowed only where removing the element would not remove
 * information. Adding a use means editing this list on purpose, which is the
 * point: the rule is executable instead of a paragraph nobody re-reads.
 */
const GHOST_SELECTORS = new Set([
  '.dot',
  '.breadcrumb__sep',
  '.note-drag-handle',
  '.attachment-row__icon',
  ".note-prose ul[data-type='taskList'] li[data-checked='true'] > div",
]);

describe('ghost tier usage', () => {
  it('is never painted on anything outside the decorative allow-list', () => {
    const lines = CSS.split('\n');
    const offenders: string[] = [];
    let selector = '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.endsWith('{') && !trimmed.startsWith('@') && !trimmed.startsWith('/*')) {
        selector = trimmed.slice(0, -1).trim();
      }
      if (trimmed.includes('var(--ink-ghost)') && !GHOST_SELECTORS.has(selector)) {
        offenders.push(selector || '(unknown)');
      }
    }
    expect(offenders).toEqual([]);
  });
});
