import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { asc, eq } from 'drizzle-orm';
import * as schema from './schema.ts';
import { logger } from '../utils/logger.ts';
import type {
  CameraTarget,
  ChartSeries,
  ExportLog,
  MediaAsset,
  Project,
  ProjectSettings,
  SlideData,
  SlideElement,
} from '../../src/types/studio.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'zeromotion.db');
export const sqlite = new Database(DB_PATH);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    file_name TEXT NOT NULL,
    asset_count INTEGER NOT NULL DEFAULT 0,
    ai_summary TEXT NOT NULL DEFAULT '',
    ai_source TEXT NOT NULL DEFAULT 'local',
    settings_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS slides (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    duration_sec REAL NOT NULL DEFAULT 4.0,
    motion_type TEXT NOT NULL,
    scene_role TEXT NOT NULL,
    transition TEXT NOT NULL DEFAULT 'cross-zoom',
    background_tint TEXT NOT NULL DEFAULT '#F5F3FF',
    elements_json TEXT NOT NULL,
    bullets_json TEXT NOT NULL,
    metric_value TEXT,
    metric_label TEXT,
    cta_label TEXT,
    media_url TEXT,
    notes TEXT,
    chart_series_json TEXT,
    camera_target_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS export_logs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    project_name TEXT NOT NULL,
    format TEXT NOT NULL,
    resolution TEXT NOT NULL,
    fps INTEGER NOT NULL,
    duration_sec REAL NOT NULL,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    engine TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    url TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

// Idempotent schema migrations for existing DB files
function ensureColumn(table: string, column: string, definition: string) {
  const cols = sqlite.pragma(`table_info(${table})`) as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    logger.info('db', `Added missing column ${table}.${column}`);
  }
}

ensureColumn('slides', 'notes', 'TEXT');
ensureColumn('slides', 'chart_series_json', 'TEXT');

// Remove any legacy pre-seeded mock project/export rows so the database contains strictly real data
function purgeLegacySeedRows() {
  try {
    const removedExports = sqlite
      .prepare("DELETE FROM export_logs WHERE id = 'demo-export-1'")
      .run().changes;
    const removedDemo = sqlite
      .prepare("DELETE FROM projects WHERE id = 'demo-saas-launch'")
      .run().changes;
    if (removedExports > 0 || removedDemo > 0) {
      logger.info('db', 'Removed legacy mock seed records', { removedExports, removedDemo });
    }
  } catch (err) {
    logger.warn('db', 'Failed legacy cleanup check', { error: err });
  }
}

purgeLegacySeedRows();

export const db = drizzle(sqlite, { schema });

function safeJsonParse<T>(raw: string | null | undefined, fallback: T, context?: string): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    logger.warn('db', 'Failed to parse JSON column; using fallback', { context, error: err });
    return fallback;
  }
}

export function checkDbHealth(): boolean {
  try {
    const row = sqlite.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch (err) {
    logger.error('db', 'SQLite health check failed', { error: err });
    return false;
  }
}

export function mapSlideRow(row: typeof schema.slides.$inferSelect): SlideData {
  return {
    id: row.id,
    projectId: row.projectId,
    orderIndex: row.orderIndex,
    title: row.title,
    subtitle: row.subtitle,
    durationSec: Number.isFinite(row.durationSec) && row.durationSec > 0 ? row.durationSec : 3.5,
    motionType: row.motionType as SlideData['motionType'],
    sceneRole: row.sceneRole as SlideData['sceneRole'],
    transition: row.transition as SlideData['transition'],
    backgroundTint: row.backgroundTint,
    elements: safeJsonParse<SlideElement[]>(row.elementsJson, [], `slides.${row.id}.elements`),
    bullets: safeJsonParse<string[]>(row.bulletsJson, [], `slides.${row.id}.bullets`),
    metricValue: row.metricValue ?? undefined,
    metricLabel: row.metricLabel ?? undefined,
    ctaLabel: row.ctaLabel ?? undefined,
    mediaUrl: row.mediaUrl ?? undefined,
    notes: row.notes ?? undefined,
    chartSeries: safeJsonParse<ChartSeries | undefined>(row.chartSeriesJson, undefined, `slides.${row.id}.chartSeries`),
    cameraTarget: safeJsonParse<CameraTarget>(
      row.cameraTargetJson,
      {
        zoom: 1.05,
        panX: 0,
        panY: 0,
        tiltX: 0,
        tiltY: 0,
      },
      `slides.${row.id}.cameraTarget`
    ),
  };
}

export function getProjectById(id: string): Project | null {
  const row = db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
  if (!row) return null;

  const slideRows = db
    .select()
    .from(schema.slides)
    .where(eq(schema.slides.projectId, id))
    .orderBy(asc(schema.slides.orderIndex))
    .all();

  const realAssets = db
    .select()
    .from(schema.mediaAssets)
    .where(eq(schema.mediaAssets.projectId, id))
    .all();

  const defaultSettings: ProjectSettings = {
    aspectRatio: '16:9',
    preset: 'tech-launch',
    autoZoomMockup: true,
    springEasing: true,
    cameraPanSpeed: 0.72,
    brand: {
      colors: ['#EC4899', '#8B5CF6', '#0F172A', '#FFFFFF', '#38BDF8'],
      typography: 'Plus Jakarta Sans',
      showLogoOnCta: true,
      logoText: row.name.slice(0, 20) || 'ZeroMotion',
    },
    audio: {
      trackId: 'future-bass-04',
      trackName: 'Future Bass Intro 04',
      bpm: 124,
      autoBeatSync: true,
      syncMotionToBeat: true,
      volume: 0.65,
    },
  };

  return {
    id: row.id,
    name: row.name,
    fileName: row.fileName,
    // Always compute real asset count from actual stored media_assets rows
    assetCount: realAssets.length,
    aiSummary: row.aiSummary,
    aiSource: row.aiSource === 'gemini' ? 'gemini' : 'local',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    settings: safeJsonParse<ProjectSettings>(row.settingsJson, defaultSettings, `projects.${row.id}.settings`),
    slides: slideRows.map(mapSlideRow),
  };
}

export function getAllProjects(): Project[] {
  const rows = db.select().from(schema.projects).all();
  return rows
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((row) => getProjectById(row.id))
    .filter((p): p is Project => p !== null);
}

export function getExportLogs(projectId?: string): ExportLog[] {
  const rows = projectId
    ? db.select().from(schema.exportLogs).where(eq(schema.exportLogs.projectId, projectId)).all()
    : db.select().from(schema.exportLogs).all();

  return rows
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((r) => ({
      ...r,
      format: r.format as ExportLog['format'],
      status: r.status as ExportLog['status'],
    }));
}

export function getMediaAssets(projectId?: string): MediaAsset[] {
  const rows = projectId
    ? db.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.projectId, projectId)).all()
    : db.select().from(schema.mediaAssets).all();

  return rows
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((r) => ({
      ...r,
      kind: r.kind as MediaAsset['kind'],
    }));
}

export function runInTransaction<T>(fn: () => T): T {
  const tx = sqlite.transaction(fn);
  return tx();
}

logger.info('db', 'SQLite database initialized', { dbPath: DB_PATH });
