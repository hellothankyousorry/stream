import { z } from 'zod';
import { entityMetaSchema } from './common.js';

/** Single-row table. Stable id so settings sync as an ordinary entity. */
export const SETTINGS_ID = '00000000-0000-7000-8000-000000000001';

export const aiModeSchema = z.enum(['local', 'cloud', 'hybrid']);

/**
 * AI is a capability layer, not a core dependency (ADR-0008). Every field here
 * defaults to the most conservative behaviour: off, and never autonomous.
 */
export const aiPolicySchema = z.object({
  /** AI may propose a reorganisation, but never write it without confirmation. */
  suggestOrganization: z.boolean().default(false),
  /** Reserved: no code path may set this without an explicit user gesture. */
  autoApplySuggestions: z.boolean().default(false),
  allowCloudInference: z.boolean().default(false),
  allowNoteContext: z.boolean().default(false),
});

export const settingsSchema = entityMetaSchema.extend({
  aiEnabled: z.boolean().default(false),
  aiMode: aiModeSchema.default('hybrid'),
  aiPolicy: aiPolicySchema,
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  locale: z.string().default('zh-CN'),
  /** Sync endpoint. Null keeps the app purely local. */
  syncEndpoint: z.string().nullable().default(null),
  telemetry: z.boolean().default(false),
});

export type Settings = z.infer<typeof settingsSchema>;

export function defaultSettings(now: number = Date.now()): Settings {
  return settingsSchema.parse({
    id: SETTINGS_ID,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    aiPolicy: {},
  });
}

/**
 * Device identity is local-only: it is created once per installation, never
 * synced, and used as the tie-breaker in the sync layer.
 */
export interface LocalDevice {
  id: string;
  name: string;
  platform: 'web' | 'desktop' | 'mobile';
  createdAt: number;
  lastOpenedAt: number;
  lastSyncedAt: number | null;
}
