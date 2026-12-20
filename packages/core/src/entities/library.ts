import { z } from 'zod';
import { deterministicId, newId } from '../ids.js';
import { entityMetaSchema, idSchema, jsonObjectSchema, timestampSchema } from './common.js';

/** Shared factory context so tests can make construction deterministic. */
export interface FactoryContext {
  id?: string;
  now?: number;
}

function metaFor(ctx: FactoryContext = {}) {
  const now = ctx.now ?? Date.now();
  return {
    id: ctx.id ?? newId(now),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

/* ------------------------------------------------------------------ */
/* Space                                                              */
/* ------------------------------------------------------------------ */

export const viewModeSchema = z.enum(['list', 'board', 'gallery', 'graph', 'canvas', 'timeline']);

export const filterOperatorSchema = z.enum([
  'eq',
  'neq',
  'contains',
  'greaterThan',
  'lessThan',
  'isSet',
  'isEmpty',
]);

export const viewFilterSchema = z.object({
  field: z.string().min(1),
  operator: filterOperatorSchema,
  value: z.unknown().optional(),
});

export const sortSpecSchema = z.object({
  field: z.string().min(1),
  direction: z.enum(['asc', 'desc']).default('asc'),
});

/**
 * View configuration is part of the Space, not of the Node. The same set of
 * nodes can therefore be presented differently in two spaces at once.
 */
export const viewConfigSchema = z.object({
  mode: viewModeSchema.default('list'),
  sorts: z.array(sortSpecSchema).default([]),
  filters: z.array(viewFilterSchema).default([]),
  groupBy: z.string().nullable().default(null),
  visibleFields: z.array(z.string()).default([]),
  cardField: z.string().nullable().default(null),
  density: z.enum(['comfortable', 'compact']).default('comfortable'),
});

export const containerConfigSchema = z.object({
  acceptsSpaces: z.boolean().default(true),
  acceptsNodes: z.boolean().default(true),
  defaultNodeType: z.string().default('note'),
  inheritTemplate: z.boolean().default(true),
});

export const workspaceConfigSchema = z.object({
  defaultTemplateId: idSchema.nullable().default(null),
  aiAssist: z.boolean().default(false),
  pinnedNodeIds: z.array(idSchema).default([]),
});

export const spaceSchema = entityMetaSchema.extend({
  name: z.string().min(1).max(200),
  description: z.string().default(''),
  parentId: idSchema.nullable().default(null),
  orderKey: z.string().min(1),
  icon: z.string().nullable().default(null),
  color: z.string().nullable().default(null),
  templateId: idSchema.nullable().default(null),
  /** Container facet: what this space may hold. */
  container: containerConfigSchema,
  /** Workspace facet: behaviour of the space as a working area. */
  workspace: workspaceConfigSchema,
  /** View facet: how content is presented. */
  view: viewConfigSchema,
});

export type Space = z.infer<typeof spaceSchema>;
export type SpaceInput = Omit<
  z.input<typeof spaceSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'container' | 'workspace' | 'view'
> & {
  container?: z.input<typeof containerConfigSchema>;
  workspace?: z.input<typeof workspaceConfigSchema>;
  view?: z.input<typeof viewConfigSchema>;
};

export function makeSpace(input: SpaceInput, ctx: FactoryContext = {}): Space {
  return spaceSchema.parse({
    ...metaFor(ctx),
    container: {},
    workspace: {},
    view: {},
    ...input,
  });
}

/* ------------------------------------------------------------------ */
/* Node                                                               */
/* ------------------------------------------------------------------ */

export const nodeTypeSchema = z.enum([
  'note',
  'article',
  'canvas',
  'attachment',
  'resource',
  'collection',
]);

/** Which surface originally produced the node. Used for provenance, never for access control. */
export const nodeOriginSchema = z.enum(['library', 'notes', 'world', 'capture', 'import']);

/**
 * A Node is the addressable unit of Library. It has no parent pointer: placement
 * is expressed through Membership, so one node can live in several spaces and
 * cannot be "lost" by moving a folder (ADR-0003).
 */
export const nodeSchema = entityMetaSchema.extend({
  type: nodeTypeSchema,
  title: z.string().default(''),
  summary: z.string().default(''),
  icon: z.string().nullable().default(null),
  color: z.string().nullable().default(null),
  origin: nodeOriginSchema.default('library'),
  /** Opaque reference back to the producing surface, e.g. a feed item id or a URL. */
  originRef: z.string().nullable().default(null),
  archivedAt: timestampSchema.nullable().default(null),
});

export type Node = z.infer<typeof nodeSchema>;
export type NodeInput = Omit<
  z.input<typeof nodeSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function makeNode(input: NodeInput, ctx: FactoryContext = {}): Node {
  return nodeSchema.parse({ ...metaFor(ctx), ...input });
}

/* ------------------------------------------------------------------ */
/* Membership                                                         */
/* ------------------------------------------------------------------ */

/**
 * Membership is containment ("this node appears in this space").
 * It is deliberately separate from Relation ("this node references that node").
 */
export const membershipSchema = entityMetaSchema.extend({
  nodeId: idSchema,
  spaceId: idSchema,
  orderKey: z.string().min(1),
  pinned: z.boolean().default(false),
  addedAt: timestampSchema,
});

export type Membership = z.infer<typeof membershipSchema>;
export type MembershipInput = Omit<
  z.input<typeof membershipSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function makeMembership(input: MembershipInput, ctx: FactoryContext = {}): Membership {
  return membershipSchema.parse({ ...metaFor(ctx), ...input });
}

/* ------------------------------------------------------------------ */
/* Relation                                                           */
/* ------------------------------------------------------------------ */

export const relationSchema = entityMetaSchema.extend({
  fromNodeId: idSchema,
  toNodeId: idSchema,
  kind: z.string().min(1).default('references'),
  label: z.string().nullable().default(null),
  weight: z.number().default(1),
});

export type Relation = z.infer<typeof relationSchema>;
export type RelationInput = Omit<
  z.input<typeof relationSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function makeRelation(input: RelationInput, ctx: FactoryContext = {}): Relation {
  return relationSchema.parse({ ...metaFor(ctx), ...input });
}

/* ------------------------------------------------------------------ */
/* Note                                                               */
/* ------------------------------------------------------------------ */

/**
 * A Note is the body of a `node` whose type is `note`. Notes owns creation and
 * editing; Library owns placement, relations and views (ADR-0003).
 */
export const noteFormatSchema = z.enum(['markdown', 'richtext']);

export const noteSchema = z.object({
  nodeId: idSchema,
  format: noteFormatSchema.default('markdown'),
  text: z.string().default(''),
  wordCount: z.number().int().nonnegative().default(0),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Note = z.infer<typeof noteSchema>;
export type NoteInput = Omit<z.input<typeof noteSchema>, 'id' | 'createdAt' | 'updatedAt'>;

export function makeNote(input: NoteInput, ctx: FactoryContext = {}): Note {
  const now = ctx.now ?? Date.now();
  return noteSchema.parse({ createdAt: now, updatedAt: now, ...input });
}

export function countWords(text: string): number {
  const matches = text.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return matches ? matches.length : 0;
}

/* ------------------------------------------------------------------ */
/* Canvas                                                             */
/* ------------------------------------------------------------------ */

/**
 * Canvas keeps the editable original document (shapes, ids, references) rather
 * than a rendered image, so it can be re-opened and evolved. `revision` is a
 * local counter used to detect stale tabs; it is not the sync version.
 */
export const canvasSchema = z.object({
  id: idSchema,
  nodeId: idSchema,
  document: jsonObjectSchema,
  revision: z.number().int().nonnegative().default(1),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type Canvas = z.infer<typeof canvasSchema>;

/**
 * One canvas per node, with an id derived from the node id.
 *
 * Two devices that both create a whiteboard for the same note must not end up
 * with two canvases that then sync as siblings; a name-based id makes the second
 * creation a no-op merge instead of a duplicate (same reasoning as ADR-0025's
 * article state).
 */
export function canvasIdFor(nodeId: string): string {
  return deterministicId(`canvas:${nodeId}`);
}

export type CanvasInput = Omit<z.input<typeof canvasSchema>, 'id' | 'createdAt' | 'updatedAt'>;

export function makeCanvas(input: CanvasInput, ctx: FactoryContext = {}): Canvas {
  return canvasSchema.parse({ ...metaFor(ctx), ...input });
}

/* ------------------------------------------------------------------ */
/* Attachment                                                         */
/* ------------------------------------------------------------------ */

/**
 * Attachment metadata is synced; the bytes are not. Bytes are content-addressed
 * by sha256 and transferred separately (ADR-0006), so a lost blob can always be
 * re-fetched and a duplicate is stored once.
 */
export const attachmentSchema = entityMetaSchema.extend({
  nodeId: idSchema.nullable().default(null),
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  byteSize: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'expected lowercase sha256 hex'),
  blobKey: z.string().min(1),
});

export type Attachment = z.infer<typeof attachmentSchema>;
export type AttachmentInput = Omit<
  z.input<typeof attachmentSchema>,
  'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export function makeAttachment(input: AttachmentInput, ctx: FactoryContext = {}): Attachment {
  return attachmentSchema.parse({ ...metaFor(ctx), ...input });
}

export type CreateAttachmentInput = AttachmentInput;

/* ------------------------------------------------------------------ */
/* Templates & fields                                                 */
/* ------------------------------------------------------------------ */

export const templateSchema = entityMetaSchema.extend({
  name: z.string().min(1).max(120),
  description: z.string().default(''),
  appliesTo: z.enum(['space', 'node']),
  nodeType: z.string().nullable().default(null),
  /** Arbitrary, versioned template payload: default view, field set, layout. */
  definition: jsonObjectSchema.default({}),
  /** Monotonic integer bumped on every structural change of `definition`. */
  revision: z.number().int().nonnegative().default(1),
});

export type Template = z.infer<typeof templateSchema>;

export const fieldDataTypeSchema = z.enum([
  'text',
  'number',
  'date',
  'checkbox',
  'select',
  'multiSelect',
  'url',
  'relation',
]);

export const fieldDefinitionSchema = entityMetaSchema.extend({
  spaceId: idSchema.nullable().default(null),
  key: z.string().min(1).max(80),
  label: z.string().min(1).max(120),
  dataType: fieldDataTypeSchema,
  options: z.array(z.object({ id: z.string(), label: z.string() })).default([]),
  required: z.boolean().default(false),
});

export type FieldDefinition = z.infer<typeof fieldDefinitionSchema>;

/** Value of a custom field on a node. One row per (nodeId, fieldId). */
export const fieldValueSchema = entityMetaSchema.extend({
  nodeId: idSchema,
  fieldId: idSchema,
  value: z.unknown(),
});

export type FieldValue = z.infer<typeof fieldValueSchema>;

export type ViewConfig = z.infer<typeof viewConfigSchema>;
export type ViewFilter = z.infer<typeof viewFilterSchema>;
export type FieldDefinitionInput = Omit<
  z.input<typeof fieldDefinitionSchema>,
  keyof z.infer<typeof entityMetaSchema>
>;
export type FieldValueInput = Omit<
  z.input<typeof fieldValueSchema>,
  keyof z.infer<typeof entityMetaSchema>
>;
export type TemplateInput = Omit<
  z.input<typeof templateSchema>,
  keyof z.infer<typeof entityMetaSchema>
>;

export function makeFieldDefinition(
  input: FieldDefinitionInput,
  ctx: FactoryContext = {},
): FieldDefinition {
  return fieldDefinitionSchema.parse({ ...metaFor(ctx), ...input });
}

export function fieldValueIdFor(nodeId: string, fieldId: string): string {
  return deterministicId(`field-value:${nodeId}:${fieldId}`);
}

export function makeFieldValue(input: FieldValueInput, ctx: FactoryContext = {}): FieldValue {
  return fieldValueSchema.parse({
    ...metaFor({ ...ctx, id: fieldValueIdFor(input.nodeId, input.fieldId) }),
    ...input,
  });
}

export function makeTemplate(input: TemplateInput, ctx: FactoryContext = {}): Template {
  return templateSchema.parse({ ...metaFor(ctx), ...input });
}

/** Template field ids identify source columns so copied views can remap references. */
export const spaceTemplateDefinitionSchema = z.object({
  version: z.literal(1),
  view: viewConfigSchema,
  fields: z.array(
    fieldDefinitionSchema.pick({
      id: true,
      key: true,
      label: true,
      dataType: true,
      options: true,
      required: true,
    }),
  ),
});

export function isFieldValueValid(field: FieldDefinition, value: unknown): boolean {
  switch (field.dataType) {
    case 'text':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'date':
      return typeof value === 'string' && z.iso.date().safeParse(value).success;
    case 'checkbox':
      return typeof value === 'boolean';
    case 'select':
      return field.options.some((option) => option.id === value);
    case 'multiSelect':
      return (
        Array.isArray(value) &&
        value.every((id) => field.options.some((option) => option.id === id))
      );
    case 'url':
      return typeof value === 'string' && z.url({ protocol: /^https?$/ }).safeParse(value).success;
    case 'relation':
      return typeof value === 'string' && idSchema.safeParse(value).success;
  }
}
