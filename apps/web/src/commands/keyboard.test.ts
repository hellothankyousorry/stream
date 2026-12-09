// @vitest-environment jsdom
/**
 * The keyboard layer is the part most likely to break quietly: a global listener
 * that eats a keystroke in the editor looks like "typing is broken" and gets
 * blamed on the editor. So these tests dispatch real KeyboardEvents at real
 * elements and check both whether the command ran and whether the event was
 * left alone.
 */
import type { SqlStore } from '@stream/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comboFromEvent, createKeyDispatcher, isEditableTarget } from './keyboard.js';
import { createCommandRegistry, type CommandRegistry } from './registry.js';
import type { CommandContext } from './types.js';

let registry: CommandRegistry;
let detach: (() => void) | null = null;

const noopMutate = (async <T>(fn: (store: SqlStore) => Promise<T>): Promise<T> =>
  fn({} as SqlStore)) as CommandContext['mutate'];

const context = (overrides: Partial<CommandContext> = {}): CommandContext => ({
  route: 'notes',
  arg: null,
  navigate: vi.fn(),
  mutate: noopMutate,
  ...overrides,
});

function mount(contextFactory: () => CommandContext = () => context()): void {
  document.body.innerHTML = `
    <div class="ProseMirror" contenteditable="true"><p id="para">正文</p></div>
    <input id="field" />
    <textarea id="area"></textarea>
    <button id="button">go</button>
  `;
  const dispatcher = createKeyDispatcher(registry, contextFactory);
  window.addEventListener('keydown', dispatcher);
  detach = () => window.removeEventListener('keydown', dispatcher);
}

function press(selector: string, init: KeyboardEventInit): KeyboardEvent {
  const target = document.querySelector(selector);
  if (!target) throw new Error(`missing ${selector}`);
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  registry = createCommandRegistry();
});

afterEach(() => {
  detach?.();
  detach = null;
  document.body.innerHTML = '';
});

describe('comboFromEvent', () => {
  it('normalises modifiers into a stable order', () => {
    const event = new KeyboardEvent('keydown', { key: 'K', ctrlKey: true, shiftKey: true });
    expect(comboFromEvent(event)).toBe('mod+shift+k');
  });

  it('treats meta as mod so the same binding works on macOS', () => {
    const event = new KeyboardEvent('keydown', { key: 'k', metaKey: true });
    expect(comboFromEvent(event)).toBe('mod+k');
  });

  it('returns null for modifier-only presses', () => {
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }))).toBe(
      null,
    );
  });

  it('returns null for a bare key, which is what keeps typing out of the layer', () => {
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: 'a' }))).toBe(null);
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: '/' }))).toBe(null);
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }))).toBe(
      null,
    );
  });
});

describe('isEditableTarget', () => {
  it('recognises the editor, inputs and textareas', () => {
    mount();
    expect(isEditableTarget(document.querySelector('#para'))).toBe(true);
    expect(isEditableTarget(document.querySelector('#field'))).toBe(true);
    expect(isEditableTarget(document.querySelector('#area'))).toBe(true);
    expect(isEditableTarget(document.querySelector('#button'))).toBe(false);
  });
});

describe('dispatch in real events', () => {
  it('does not fire a command for a bare letter typed in the editor', () => {
    const run = vi.fn();
    registry.register({
      id: 'test.letter',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'a',
      run,
    });
    mount();

    const event = press('#para', { key: 'a' });

    expect(run).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('does not fire a command for a bare letter anywhere else either', () => {
    const run = vi.fn();
    registry.register({
      id: 'test.letter',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'a',
      run,
    });
    mount();

    const event = press('#button', { key: 'a' });

    expect(run).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('does not fire while typing in an input or a textarea', () => {
    const run = vi.fn();
    registry.register({
      id: 'test.mod',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'alt+p',
      run,
    });
    mount();

    const inInput = press('#field', { key: 'p', altKey: true });
    const inArea = press('#area', { key: 'p', altKey: true });

    expect(run).not.toHaveBeenCalled();
    expect(inInput.defaultPrevented).toBe(false);
    expect(inArea.defaultPrevented).toBe(false);
  });

  it('lets mod+k through the editor', () => {
    const run = vi.fn();
    registry.register({
      id: 'palette.open',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'mod+k',
      run,
    });
    mount();

    const event = press('#para', { key: 'k', ctrlKey: true });

    expect(run).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('lets mod+k through on meta as well', () => {
    const run = vi.fn();
    registry.register({
      id: 'palette.open',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'mod+k',
      run,
    });
    mount();

    press('#para', { key: 'k', metaKey: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('leaves the slash key to the editor', () => {
    const run = vi.fn();
    registry.register({
      id: 'test.slash',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: '/',
      run,
    });
    mount();

    const event = press('#para', { key: '/' });

    expect(run).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('does not swallow a combination it has no command for', () => {
    mount();
    const event = press('#button', { key: 'y', ctrlKey: true, shiftKey: true });
    expect(event.defaultPrevented).toBe(false);
  });

  it('does not swallow the key when the command is unavailable', () => {
    const run = vi.fn();
    registry.register({
      id: 'notes.only',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'module',
      shortcut: 'mod+k',
      when: (ctx) => ctx.route === 'notes',
      run,
    });
    mount(() => context({ route: 'library' }));

    const event = press('#para', { key: 'k', ctrlKey: true });

    expect(run).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('follows the context when the route changes', () => {
    const run = vi.fn();
    let route: CommandContext['route'] = 'library';
    registry.register({
      id: 'notes.only',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'module',
      shortcut: 'mod+k',
      when: (ctx) => ctx.route === 'notes',
      run,
    });
    mount(() => context({ route }));

    press('#para', { key: 'k', ctrlKey: true });
    expect(run).not.toHaveBeenCalled();

    route = 'notes';
    press('#para', { key: 'k', ctrlKey: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('ignores keys during IME composition', () => {
    const run = vi.fn();
    registry.register({
      id: 'palette.open',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'mod+k',
      run,
    });
    mount();

    const event = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, 'isComposing', { value: true });
    document.querySelector('#para')?.dispatchEvent(event);

    expect(run).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('ignores events something closer to the DOM already handled', () => {
    const run = vi.fn();
    registry.register({
      id: 'palette.open',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'mod+k',
      run,
    });
    mount();

    const event = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    event.preventDefault();
    document.querySelector('#para')?.dispatchEvent(event);

    expect(run).not.toHaveBeenCalled();
  });

  it('survives a command that throws and still dispatches the next one', () => {
    registry.register({
      id: 'explodes',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'mod+k',
      run: () => {
        throw new Error('write failed');
      },
    });
    mount();

    expect(() => press('#para', { key: 'k', ctrlKey: true })).not.toThrow();

    const survivor = vi.fn();
    registry.unregister('explodes');
    registry.register({
      id: 'survivor',
      titleKey: 'command.notesCreate',
      group: 'view',
      scope: 'global',
      shortcut: 'mod+k',
      run: survivor,
    });

    press('#para', { key: 'k', ctrlKey: true });
    expect(survivor).toHaveBeenCalledTimes(1);
  });
});
