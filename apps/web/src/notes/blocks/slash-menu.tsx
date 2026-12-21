/**
 * The `/` menu.
 *
 * Two rules shaped this:
 *
 *  - it is a *keyboard* surface first. Arrow keys move, Enter inserts, Escape
 *    leaves the text alone. A menu that only works with a mouse is slower than
 *    typing the Markdown.
 *  - it does not become a toolbar. Each entry performs one command; there are no
 *    nested submenus and no settings inside it.
 *
 * `@tiptap/suggestion` owns the hard part (matching the typed text, tracking the
 * range to replace, dismissing). The list itself is React so it can be
 * translated, styled with the same tokens as the rest of the app, and tested by
 * role rather than by class name.
 */
import { Extension, type Editor, type Range } from '@tiptap/core';
import { Suggestion, type SuggestionProps } from '@tiptap/suggestion';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export type SlashGroup = 'basic' | 'block' | 'media' | 'math';

export interface SlashItem {
  id: string;
  group: SlashGroup;
  /** i18n key under `editor.slash`. */
  labelKey: string;
  /** Extra match terms, both languages, so `/biaoti` and `/head` both work. */
  keywords: string[];
  icon: ReactNode;
  run: (editor: Editor, range: Range) => void;
}

interface MenuState {
  open: boolean;
  items: SlashItem[];
  index: number;
  rect: { left: number; top: number; bottom: number } | null;
}

const CLOSED: MenuState = { open: false, items: [], index: 0, rect: null };

let state: MenuState = CLOSED;
const listeners = new Set<() => void>();
/** The suggestion plugin's own command, kept so a click can insert. */
let commit: ((item: SlashItem) => void) | null = null;

function publish(next: MenuState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): MenuState {
  return state;
}

function move(delta: number): void {
  if (state.items.length === 0) return;
  const index = (state.index + delta + state.items.length) % state.items.length;
  publish({ ...state, index });
}

function choose(): void {
  const item = state.items[state.index];
  if (item && commit) commit(item);
}

/** The rendered menu. Mounted once, inside the editor container. */
export function SlashMenu() {
  const menu = useSyncExternalStore(subscribe, snapshot);
  const { t } = useTranslation();

  if (!menu.open || !menu.rect) return null;

  // Keep the panel on screen when the caret is near the bottom edge.
  const spaceBelow = window.innerHeight - menu.rect.bottom;
  const flip = spaceBelow < 300 && menu.rect.top > spaceBelow;
  const style = {
    left: Math.min(menu.rect.left, window.innerWidth - 300),
    top: flip ? undefined : menu.rect.bottom + 6,
    bottom: flip ? window.innerHeight - menu.rect.top + 6 : undefined,
  };

  const groups: SlashGroup[] = ['basic', 'block', 'math', 'media'];

  return (
    <div className="slash-menu" style={style} role="listbox" aria-label={t('editor.placeholder')}>
      {menu.items.length === 0 && <p className="slash-menu__empty">{t('editor.slash.empty')}</p>}
      {groups.map((group) => {
        const items = menu.items.filter((item) => item.group === group);
        if (items.length === 0) return null;
        return (
          <div className="slash-menu__group" key={group}>
            <p className="slash-menu__title">{t(`editor.slash.${group}`)}</p>
            {items.map((item) => {
              const index = menu.items.indexOf(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={index === menu.index}
                  className={`slash-menu__item${index === menu.index ? ' is-active' : ''}`}
                  // mousedown, not click: the editor loses focus on mousedown and
                  // the suggestion range disappears before click would fire.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    if (commit) commit(item);
                  }}
                  onMouseEnter={() => publish({ ...state, index })}
                >
                  <span className="slash-menu__icon" aria-hidden>
                    {item.icon}
                  </span>
                  <span className="slash-menu__label">{t(`editor.slash.${item.labelKey}`)}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/** True inside a code block, where `/` is just a slash. */
function inCodeBlock(props: { editor: Editor; range: Range }): boolean {
  const { $from } = props.editor.state.selection;
  return $from.parent.type.name === 'codeBlock';
}

/**
 * The extension. `items` is read through a ref because the list is rebuilt when
 * the note's callbacks change (insert image, link to a note), and rebuilding the
 * plugin on every render would drop the open menu.
 */
export function SlashMenuExtension(getItems: () => SlashItem[]): Extension {
  return Extension.create({
    name: 'slashMenu',
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem>({
          editor: this.editor,
          char: '/',
          allowSpaces: false,
          startOfLine: false,
          allow: (props) => !inCodeBlock(props),
          items: ({ query }) => {
            const needle = query.trim().toLowerCase();
            const all = getItems();
            if (!needle) return all;
            return all.filter(
              (item) =>
                item.labelKey.toLowerCase().includes(needle) ||
                item.keywords.some((word) => word.toLowerCase().includes(needle)),
            );
          },
          command: ({
            editor,
            range,
            props,
          }: {
            editor: Editor;
            range: Range;
            props: SlashItem;
          }) => {
            props.run(editor, range);
          },
          render: () => ({
            onStart: (props: SuggestionProps<SlashItem>) => {
              commit = props.command;
              publish({
                open: true,
                items: props.items,
                index: 0,
                rect: rectOf(props),
              });
            },
            onUpdate: (props: SuggestionProps<SlashItem>) => {
              commit = props.command;
              publish({
                open: true,
                items: props.items,
                index: Math.min(state.index, Math.max(0, props.items.length - 1)),
                rect: rectOf(props),
              });
            },
            onKeyDown: ({ event }) => {
              if (event.isComposing) return false;
              if (event.key === 'Escape') {
                publish(CLOSED);
                commit = null;
                return true;
              }
              if (event.key === 'ArrowDown') {
                move(1);
                return true;
              }
              if (event.key === 'ArrowUp') {
                move(-1);
                return true;
              }
              if (event.key === 'Enter') {
                choose();
                return true;
              }
              return false;
            },
            onExit: () => {
              publish(CLOSED);
              commit = null;
            },
          }),
        }),
      ];
    },
  });
}

function rectOf(props: SuggestionProps<SlashItem>): MenuState['rect'] {
  const rect = props.clientRect?.();
  if (!rect) return null;
  return { left: rect.left, top: rect.top, bottom: rect.bottom };
}

/** Closes the menu when the editor unmounts mid-suggestion. */
export function useCloseSlashMenuOnUnmount(): void {
  useEffect(() => () => publish(CLOSED), []);
}
