import { type Editor, useEditorState } from '@tiptap/react';
import { useTranslation } from 'react-i18next';

/** Derive headings from the actual Markdown document tree, including Setext headings. */
export function NoteOutline({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation();
  const headings = useEditorState({
    editor,
    selector: ({ editor: instance }) => {
      const result: Array<{ pos: number; level: number; title: string }> = [];
      instance?.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading' && node.textContent.trim())
          result.push({ pos, level: Number(node.attrs.level), title: node.textContent });
      });
      return result;
    },
  });
  if (!editor || !headings?.length) return null;
  const base = Math.min(...headings.map((heading) => heading.level));
  return (
    <details className="note-outline">
      <summary>
        {t('notes.outline')} <span>{headings.length}</span>
      </summary>
      <nav aria-label={t('notes.outline')}>
        {headings.map((heading) => (
          <button
            key={heading.pos}
            type="button"
            style={{
              paddingInlineStart: `calc(var(--space-2) + ${heading.level - base} * var(--space-3))`,
            }}
            onClick={() => {
              const element = editor.view.nodeDOM(heading.pos);
              if (element instanceof Element) element.scrollIntoView({ block: 'center' });
              if (editor.isEditable) editor.commands.setTextSelection(heading.pos + 1);
            }}
          >
            {heading.title}
          </button>
        ))}
      </nav>
    </details>
  );
}
