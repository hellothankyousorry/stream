import { z } from 'zod';

/** Epoch milliseconds. All timestamps in Stream are UTC millis, never local dates. */
export const timestampSchema = z.number().int().nonnegative();

export const idSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    'expected uuid',
  );

export const jsonObjectSchema = z.record(z.string(), z.unknown());

/**
 * Sync-relevant metadata carried by every entity.
 *
 * `deletedAt` is a tombstone, never a physical delete: a row must survive long
 * enough to propagate the deletion to every device (see ADR-0004).
 */
export const entityMetaSchema = z.object({
  id: idSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  deletedAt: timestampSchema.nullable().default(null),
});

export type EntityMeta = z.infer<typeof entityMetaSchema>;

/** Names of the tables/entities known to the sync layer. */
export const entityNameSchema = z.enum([
  'space',
  'node',
  'note',
  'canvas',
  'attachment',
  'membership',
  'relation',
  'template',
  'field_definition',
  'field_value',
  'source',
  'feed_item',
  'article_state',
  'connector',
  'capture',
  'setting',
]);

export type EntityName = z.infer<typeof entityNameSchema>;

export const ENTITY_NAMES = entityNameSchema.options;
