import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  fileName: text('file_name').notNull(),
  assetCount: integer('asset_count').notNull().default(0),
  aiSummary: text('ai_summary').notNull().default(''),
  aiSource: text('ai_source').notNull().default('local'),
  settingsJson: text('settings_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const slides = sqliteTable('slides', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  orderIndex: integer('order_index').notNull(),
  title: text('title').notNull(),
  subtitle: text('subtitle').notNull().default(''),
  durationSec: real('duration_sec').notNull().default(4.0),
  motionType: text('motion_type').notNull(),
  sceneRole: text('scene_role').notNull(),
  transition: text('transition').notNull().default('cross-zoom'),
  backgroundTint: text('background_tint').notNull().default('#F5F3FF'),
  elementsJson: text('elements_json').notNull(),
  bulletsJson: text('bullets_json').notNull(),
  metricValue: text('metric_value'),
  metricLabel: text('metric_label'),
  ctaLabel: text('cta_label'),
  mediaUrl: text('media_url'),
  notes: text('notes'),
  chartSeriesJson: text('chart_series_json'),
  cameraTargetJson: text('camera_target_json').notNull(),
});

export const exportLogs = sqliteTable('export_logs', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  projectName: text('project_name').notNull(),
  format: text('format').notNull(),
  resolution: text('resolution').notNull(),
  fps: integer('fps').notNull(),
  durationSec: real('duration_sec').notNull(),
  fileSizeBytes: integer('file_size_bytes').notNull().default(0),
  engine: text('engine').notNull(),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
});

export const mediaAssets = sqliteTable('media_assets', {
  id: text('id').primaryKey(),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  mimeType: text('mime_type').notNull(),
  url: text('url').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  createdAt: text('created_at').notNull(),
});
