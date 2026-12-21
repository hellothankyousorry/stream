import { Extension, InputRule, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { Suggestion, type SuggestionProps } from '@tiptap/suggestion';
import { useTranslation } from 'react-i18next';
import { matchNoteTitles } from '../links';
import type { NoteCandidateView } from './BlockEditor';

interface WikiMenuState {
  candidates: NoteCandidateView[];
  index: number;
  rect: DOMRect;
  choose: (candidate: NoteCandidateView) => void;
}

function insertLink(editor: Editor, range: Range, candidate: NoteCandidateView, fallback: string) {
  editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent({
      type: 'text',
      text: candidate.title || fallback,
      marks: [{ type: 'link', attrs: { href: `stream://note/${candidate.id}` } }],
    })
    .run();
}

export function WikiLinks(
  getCandidates: () => ReadonlyArray<NoteCandidateView>,
  publish: (state: WikiMenuState | null) => void,
  untitled: () => string,
) {
  return Extension.create({
    name: 'wikiLinks',
    addInputRules() {
      return [
        new InputRule({
          find: /(?<!\\)\[\[([^[\]\n]+)\]\]$/,
          handler: ({ state, range, match }) => {
            const query = match[1];
            if (!query || !query.trim() || query !== query.trim()) return null;
            const matches = getCandidates().filter(
              (candidate) => candidate.title.toLocaleLowerCase() === query.toLocaleLowerCase(),
            );
            if (matches.length !== 1 || !matches[0]) return null;
            const link = state.schema.marks.link;
            if (!link) return null;
            state.tr.replaceWith(
              range.from,
              range.to,
              state.schema.text(matches[0].title, [
                link.create({ href: `stream://note/${matches[0].id}` }),
              ]),
            );
          },
        }),
      ];
    },
    addProseMirrorPlugins() {
      let current: WikiMenuState | null = null;
      const update = (next: WikiMenuState | null) => {
        current = next;
        publish(next);
      };
      const show = (props: SuggestionProps<NoteCandidateView>) => {
        const rect = props.clientRect?.();
        if (!rect) return update(null);
        update({ candidates: props.items, index: 0, rect, choose: props.command });
      };
      return [
        Suggestion<NoteCandidateView, NoteCandidateView>({
          editor: this.editor,
          pluginKey: new PluginKey('wikiLinkSuggestion'),
          char: '[[',
          allowedPrefixes: null,
          allow: ({ state }) =>
            state.selection.$from.parent.type.name !== 'codeBlock' && !this.editor.isActive('code'),
          findSuggestionMatch: ({ $position }) => {
            const before = $position.nodeBefore;
            if (!before?.isText) return null;
            const match = /(?<!\\)\[\[([^[\]\n]*)$/.exec(before.text ?? '');
            if (!match || match[1]?.startsWith(' ')) return null;
            return {
              range: { from: $position.pos - match[0].length, to: $position.pos },
              query: match[1] ?? '',
              text: match[0],
            };
          },
          items: ({ query }) => matchNoteTitles(query, getCandidates()),
          command: ({ editor, range, props }) => insertLink(editor, range, props, untitled()),
          render: () => ({
            onStart: show,
            onUpdate: show,
            onExit: () => update(null),
            onKeyDown: ({ event }) => {
              if (!current || event.isComposing) return false;
              if (event.key === 'Escape') {
                update(null);
                return true;
              }
              if (event.key === 'Enter' && current.candidates[current.index]) {
                current.choose(current.candidates[current.index]!);
                return true;
              }
              if (
                (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
                current.candidates.length
              ) {
                update({
                  ...current,
                  index:
                    (current.index +
                      (event.key === 'ArrowDown' ? 1 : -1) +
                      current.candidates.length) %
                    current.candidates.length,
                });
                return true;
              }
              return false;
            },
          }),
        }),
      ];
    },
  });
}

export function WikiLinkMenu({ menu }: { menu: WikiMenuState | null }) {
  const { t } = useTranslation();
  if (!menu) return null;
  return (
    <div
      role="listbox"
      aria-label={t('editor.notePicker.title')}
      className="wiki-link-menu"
      style={{
        left: Math.max(8, Math.min(menu.rect.left, window.innerWidth - 280)),
        top: menu.rect.bottom + 6,
      }}
    >
      {menu.candidates.length ? (
        menu.candidates.map((candidate, index) => (
          <button
            type="button"
            key={candidate.id}
            role="option"
            aria-selected={index === menu.index}
            className={`note-picker__item${index === menu.index ? ' is-active' : ''}`}
            onMouseDown={(event) => {
              event.preventDefault();
              menu.choose(candidate);
            }}
          >
            {candidate.title || t('common.untitled')}
          </button>
        ))
      ) : (
        <p className="empty">{t('editor.notePicker.empty')}</p>
      )}
    </div>
  );
}

export type { WikiMenuState };
