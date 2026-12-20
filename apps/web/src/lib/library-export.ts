import { zipSync, type Zippable } from 'fflate';
import { extractNoteLinks } from '@stream/core';
import { tableSpec, type SqlDriver, type SqlStore } from '@stream/db';
import type { AppPlatform } from '../platform/types.js';
import { contentHash } from '../notes/attachments.js';

type ExportPlatform = Pick<AppPlatform, 'database' | 'attachments'>;
type ExportRow = Record<string, unknown>;

export const LIBRARY_EXPORT_FORMAT = 'stream-library/1';

interface NoteRow extends ExportRow {
  nodeId: string;
  text: string;
}
interface NodeRow extends ExportRow {
  id: string;
  title: string;
}
interface CanvasRow extends ExportRow {
  id: string;
  nodeId: string;
  document: unknown;
}
interface AttachmentRow extends ExportRow {
  id: string;
  fileName: string;
  byteSize: number;
  sha256: string;
}

/**
 * Read an explicitly permitted projection from a detached DB. The mapping
 * comes from the existing storage schema, never from user-provided SQL.
 * Every field must be selected explicitly so new credential or sync fields
 * cannot accidentally become part of the portable format.
 */
function rows<T extends ExportRow = ExportRow>(
  driver: SqlDriver,
  entity: string,
  fields: string[],
): T[] {
  const spec = tableSpec(entity);
  if (!spec) throw new Error('Unknown library entity');
  const columns = fields.map((field) => {
    if (field === spec.idField) return { field, column: spec.idColumn, type: 'text' };
    const column = spec.columns[field];
    if (!column) throw new Error('Unknown library field');
    return { field, ...column };
  });
  const projection = columns.map(({ field, column }) => `"${column}" AS "${field}"`).join(', ');
  const records = driver.all<ExportRow>(
    `SELECT ${projection} FROM ${spec.table} WHERE deleted_at IS NULL ORDER BY ${spec.idColumn}`,
  );
  for (const record of records) {
    for (const { field, type } of columns) {
      const value = record[field];
      if (type === 'json' && typeof value === 'string')
        record[field] = JSON.parse(value) as unknown;
      if (type === 'bool' && value !== null) record[field] = value === 1 || value === true;
    }
  }
  return records as T[];
}

const dates = ['createdAt', 'updatedAt'];

function readSnapshot(driver: SqlDriver) {
  return {
    spaces: rows(driver, 'space', [
      'id',
      'name',
      'description',
      'parentId',
      'orderKey',
      'icon',
      'color',
      'templateId',
      'container',
      'workspace',
      'view',
      ...dates,
    ]),
    nodes: rows<NodeRow>(driver, 'node', [
      'id',
      'type',
      'title',
      'summary',
      'icon',
      'color',
      'origin',
      'originRef',
      'archivedAt',
      ...dates,
    ]),
    notes: rows<NoteRow>(driver, 'note', ['nodeId', 'format', 'text', 'wordCount', ...dates]),
    canvases: rows<CanvasRow>(driver, 'canvas', ['id', 'nodeId', 'document', 'revision', ...dates]),
    attachments: rows<AttachmentRow>(driver, 'attachment', [
      'id',
      'nodeId',
      'fileName',
      'mimeType',
      'byteSize',
      'sha256',
      ...dates,
    ]),
    memberships: rows(driver, 'membership', [
      'id',
      'nodeId',
      'spaceId',
      'orderKey',
      'pinned',
      'addedAt',
      ...dates,
    ]),
    relations: rows(driver, 'relation', [
      'id',
      'fromNodeId',
      'toNodeId',
      'kind',
      'label',
      'weight',
      ...dates,
    ]),
    templates: rows(driver, 'template', [
      'id',
      'name',
      'description',
      'appliesTo',
      'nodeType',
      'definition',
      'revision',
      ...dates,
    ]),
    fieldDefinitions: rows(driver, 'field_definition', [
      'id',
      'spaceId',
      'key',
      'label',
      'dataType',
      'options',
      'required',
      ...dates,
    ]),
    fieldValues: rows(driver, 'field_value', ['id', 'nodeId', 'fieldId', 'value', ...dates]),
    sources: rows(driver, 'source', [
      'id',
      'kind',
      'url',
      'canonicalUrl',
      'format',
      'title',
      'siteUrl',
      'description',
      'connectorId',
      ...dates,
    ]),
    articles: rows(driver, 'feed_item', [
      'id',
      'sourceId',
      'externalId',
      'title',
      'link',
      'author',
      'summary',
      'contentHtml',
      'contentType',
      'publishedAt',
      'sourceTitle',
      'sourceUrl',
      ...dates,
    ]),
    articleStates: rows(driver, 'article_state', [
      'id',
      'sourceId',
      'externalId',
      'read',
      'saved',
      'readAt',
      'savedAt',
      'savedNodeId',
      ...dates,
    ]),
    captures: rows(driver, 'capture', [
      'id',
      'url',
      'title',
      'note',
      'status',
      'capturedAt',
      ...dates,
    ]),
  };
}

const encoder = new TextEncoder();
const json = (value: unknown) => encoder.encode(JSON.stringify(value, null, 2) + '\n');

/** A sequential prefix is unique even on case-insensitive filesystems. */
function safeName(value: string | null | undefined, fallback: string): string {
  const sanitized = (value ?? '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  // ZIP extractors run on filesystems with byte and UTF-16 component limits.
  let name = '';
  let length = 0;
  for (const character of sanitized || fallback) {
    length += encoder.encode(character).length;
    if (length > 180) break;
    name += character;
  }
  return name.replace(/[.\s]+$/g, '') || fallback;
}

function filePath(folder: string, ordinal: number, name: string): string {
  return `Stream-export/${folder}/${String(ordinal + 1).padStart(6, '0')}-${name}`;
}

function attachmentName(name: string): string {
  const cleaned = safeName(name, 'attachment');
  // Keep the original short extension even when a long stem was truncated.
  const extension = /\.[a-z0-9]{1,12}$/i.exec(name)?.[0];
  return extension && !cleaned.endsWith(extension) ? cleaned + extension : cleaned;
}

export interface LibraryExportResult {
  bytes: Uint8Array;
  counts: { notes: number; canvases: number; attachments: number; missingAttachments: number };
}

export async function buildLibraryExport(
  store: Pick<SqlStore, 'export'>,
  platform: ExportPlatform,
  now = Date.now(),
): Promise<LibraryExportResult> {
  const live = store.export();
  if (!live) throw new Error('Library snapshot unavailable');
  const scratch = await platform.database.scratch(live);
  let snapshot: ReturnType<typeof readSnapshot>;
  try {
    snapshot = readSnapshot(scratch);
  } finally {
    scratch.close();
  }

  const { notes, canvases, attachments, ...metadata } = snapshot;
  const titles = new Map(metadata.nodes.map((node) => [node.id, node.title]));
  const files: Zippable = {};
  const noteFiles = notes
    .filter((note) => titles.has(note.nodeId))
    .map(({ text, ...note }, index) => {
      const title = titles.get(note.nodeId) || '未命名笔记';
      const path = filePath('notes', index, safeName(title, 'note') + '.md');
      files[path] = encoder.encode(`# ${title.replace(/[\r\n]+/g, ' ')}\n\n${text ?? ''}\n`);
      return { ...note, path, references: extractNoteLinks(text ?? '') };
    });
  const canvasFiles = canvases
    .filter((canvas) => titles.has(canvas.nodeId))
    .map(({ document, ...canvas }, index) => {
      const path = filePath(
        'canvases',
        index,
        safeName(titles.get(canvas.nodeId), 'canvas') + '.json',
      );
      files[path] = json(document);
      return { ...canvas, path };
    });

  const attachmentFiles = [];
  for (const [index, attachment] of attachments.entries()) {
    const { id, fileName, byteSize, sha256 } = attachment;
    let status: 'available' | 'missing' | 'unreadable' | 'invalid' = 'missing';
    let path: string | null = null;
    try {
      const bytes = await platform.attachments.bytes(id);
      if (bytes) {
        if (bytes.length === byteSize && (await contentHash(bytes)) === sha256) {
          path = filePath('attachments', index, attachmentName(fileName));
          files[path] = [bytes, { level: 0 }];
          status = 'available';
        } else {
          status = 'invalid';
        }
      }
    } catch {
      status = 'unreadable';
    }
    attachmentFiles.push({ ...attachment, path, status });
  }

  const missing = attachmentFiles.filter((attachment) => attachment.status !== 'available');
  const counts = {
    notes: noteFiles.length,
    canvases: canvasFiles.length,
    attachments: attachmentFiles.length - missing.length,
    missingAttachments: missing.length,
  };
  files['Stream-export/metadata.json'] = json({
    format: LIBRARY_EXPORT_FORMAT,
    createdAt: now,
    counts,
    ...metadata,
    notes: noteFiles,
    canvases: canvasFiles,
    attachments: attachmentFiles,
  });
  files['Stream-export/README.md'] = encoder.encode(
    [
      '# 回流整库可读导出 / Readable library export',
      '',
      'notes/ 为 Markdown，canvases/ 为原始可编辑 JSON，attachments/ 为本机附件字节。',
      'metadata.json 保存 ID、路径、来源、空间归属、关系及原始 stream:// 引用的解析信息。',
      'Markdown 正文保留原始内部链接，可在 metadata.json 中查询对应的文件路径。',
      '',
      `笔记 / Notes: ${counts.notes}`,
      `白板 / Canvases: ${counts.canvases}`,
      `附件 / Attachments: ${counts.attachments}`,
      `缺失或不可用附件 / Unavailable attachments: ${counts.missingAttachments}`,
      ...missing.map(
        (attachment) =>
          `- ${JSON.stringify(attachment.fileName)} (${attachment.id}): ${attachment.status}`,
      ),
      '',
    ].join('\n'),
  );
  return { bytes: zipSync(files, { level: 6 }), counts };
}

export function libraryExportFileName(at = new Date()): string {
  return `stream-export-${at.toISOString().replace(/[:.]/g, '-')}.zip`;
}
