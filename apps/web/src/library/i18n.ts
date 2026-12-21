import { useTranslation } from 'react-i18next';
import type { Node } from '@stream/core';
import { nodeTypes, origins } from './model';

export type LibraryTranslate = (zh: string, en: string) => string;

const typeEnglish: Record<Node['type'], string> = {
  note: 'Note',
  article: 'Article',
  canvas: 'Whiteboard',
  attachment: 'Attachment',
  resource: 'Resource',
  collection: 'Collection',
};
const originEnglish: Record<Node['origin'], string> = {
  library: 'Library',
  notes: 'Notes',
  world: 'World',
  capture: 'Capture',
  import: 'Import',
};

export function useLibraryText() {
  const { i18n } = useTranslation();
  const english = i18n.language === 'en';
  const tr: LibraryTranslate = (zh, en) => (english ? en : zh);
  return {
    tr,
    english,
    typeName: (type: Node['type']) => tr(nodeTypes[type], typeEnglish[type]),
    originName: (origin: Node['origin']) => tr(origins[origin], originEnglish[origin]),
    title: (node: Node) => node.title || tr('未命名', 'Untitled'),
  };
}

export function relationKind(kind: string, tr: LibraryTranslate): string {
  if (kind === 'references') return tr('显式关联', 'Explicit relation');
  if (kind === '正文链接') return tr('正文链接', 'Note link');
  return kind;
}
