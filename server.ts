import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { and, asc, eq } from 'drizzle-orm';
import {
  checkDbHealth,
  db,
  getAllProjects,
  getExportLogs,
  getMediaAssets,
  getProjectById,
  mapSlideRow,
  runInTransaction,
} from './server/db/index.ts';
import * as schema from './server/db/schema.ts';
import { parsePptxBuffer, PptxParseError } from './server/services/pptxParser.ts';
import { runAiMotionDirector } from './server/services/motionDirector.ts';
import { logger, type LogLevel } from './server/utils/logger.ts';
import type { MotionType, ProjectSettings, SceneRole, SlideElement, TransitionType } from './src/types/studio.ts';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';
const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const ALLOWED_ASSET_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
]);

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
};

const VALID_ROLES = new Set<SceneRole>(['hook', 'reveal', 'architecture', 'metrics', 'cta']);
const VALID_MOTIONS = new Set<MotionType>([
  'Kinetic Typography',
  '3D Mockup Zoom',
  'Bento Grid Bounce',
  'Metric Pop-up',
  'Logo Reveal',
]);
const VALID_TRANSITIONS = new Set<TransitionType>(['cross-zoom', 'spring-slide', 'morph-fade', 'kinetic-wipe']);
const VALID_ASPECT_RATIOS = new Set(['16:9', '9:16', '1:1']);
const VALID_PRESETS = new Set(['tech-launch', 'apple-keynote', 'cyber-pop', 'minimal-eng']);
const VALID_LOG_LEVELS = new Set<LogLevel>(['debug', 'info', 'warn', 'error']);

function resolveSafeAssetMime(file: Express.Multer.File): string | null {
  if (ALLOWED_ASSET_MIME.has(file.mimetype)) return file.mimetype;
  if (file.mimetype === 'application/octet-stream' || !file.mimetype) {
    const ext = path.extname(file.originalname).toLowerCase();
    return MIME_BY_EXT[ext] ?? null;
  }
  return null;
}

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

const uploadPptx = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 45 * 1024 * 1024, files: 1 },
});

const uploadMedia = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

function checkFfmpegAvailable(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

function safelyRemoveUploadFile(urlPath: string) {
  if (!urlPath || !urlPath.startsWith('/uploads/')) return;
  const rel = path.basename(urlPath);
  const resolved = path.resolve(UPLOADS_DIR, rel);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return;
  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch (err) {
    logger.warn('fs', 'Failed to remove orphaned upload file', { file: rel, error: err });
  }
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Request correlation ID & status-aware structured HTTP access log
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = typeof req.headers['x-request-id'] === 'string'
      ? req.headers['x-request-id'].replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)
      : '';
    const reqId = incomingId || crypto.randomUUID().slice(0, 8);
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    const start = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api/') && req.path !== '/api/logs/client') {
        const durationMs = Date.now() - start;
        const msg = `${req.method} ${req.path} -> ${res.statusCode}`;
        const meta = { durationMs, status: res.statusCode };
        if (res.statusCode >= 500) {
          logger.error('http', msg, meta, reqId);
        } else if (res.statusCode >= 400) {
          logger.warn('http', msg, meta, reqId);
        } else {
          logger.info('http', msg, meta, reqId);
        }
      }
    });
    next();
  });

  // Serve extracted PPTX images and uploaded audio/media safely
  app.use(
    '/uploads',
    express.static(UPLOADS_DIR, {
      dotfiles: 'ignore',
      index: false,
      fallthrough: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.svg')) {
          res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        }
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  // ---- Health & Diagnostics ----
  app.get('/api/health', (_req: Request, res: Response) => {
    const dbOk = checkDbHealth();
    res.status(dbOk ? 200 : 503).json({
      ok: dbOk,
      dbOk,
      ffmpegAvailable: checkFfmpegAvailable(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.get('/api/logs', (req: Request, res: Response) => {
    const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 80));
    const levelParam = typeof req.query.level === 'string' ? req.query.level : '';
    const level = VALID_LOG_LEVELS.has(levelParam as LogLevel) ? (levelParam as LogLevel) : undefined;
    const scope = typeof req.query.scope === 'string' && req.query.scope.trim() ? req.query.scope.trim() : undefined;
    const requestId = typeof req.query.requestId === 'string' && req.query.requestId.trim() ? req.query.requestId.trim() : undefined;
    res.json({ logs: logger.recent({ limit, level, scope, requestId }) });
  });

  // Capture structured browser runtime warnings/errors into the unified server trace buffer
  app.post('/api/logs/client', (req: Request, res: Response) => {
    const body = req.body as {
      level?: string;
      scope?: string;
      message?: string;
      requestId?: string;
      meta?: Record<string, unknown>;
    };
    const level = body?.level === 'error' ? 'error' : body?.level === 'warn' ? 'warn' : 'info';
    const scope = `client:${String(body?.scope || 'app').slice(0, 32)}`;
    const message = String(body?.message || 'Client event').slice(0, 400);
    const meta = body?.meta && typeof body.meta === 'object' ? body.meta : undefined;
    const traceId = typeof body?.requestId === 'string' ? body.requestId.slice(0, 24) : req.requestId;

    logger[level](scope, message, meta, traceId);
    res.status(204).end();
  });

  // ---- Projects ----
  app.get('/api/projects', (_req: Request, res: Response) => {
    res.json(getAllProjects());
  });

  app.get('/api/projects/:id', (req: Request, res: Response) => {
    const id = String(req.params.id).trim();
    const project = getProjectById(id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    res.json(project);
  });

  app.post('/api/projects/upload-pptx', uploadPptx.single('file'), async (req: Request, res: Response) => {
    const reqId = req.requestId;
    let extractedDiskFiles: string[] = [];
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a .pptx PowerPoint file to upload.' });
        return;
      }

      const lowerName = file.originalname.toLowerCase();
      if (!lowerName.endsWith('.pptx')) {
        res.status(400).json({
          error: lowerName.endsWith('.ppt')
            ? 'Legacy binary .ppt is unsupported. Please re-save as .pptx and upload again.'
            : 'Only .pptx PowerPoint files are supported.',
        });
        return;
      }

      logger.info('upload', 'Parsing uploaded PPTX file', { fileName: file.originalname, sizeBytes: file.size }, reqId);

      const parsed = await parsePptxBuffer(file.buffer, reqId);
      extractedDiskFiles = parsed.assets.map((a) => a.diskPath);
      const bpm = 124;
      const director = await runAiMotionDirector(parsed.slides, bpm, reqId);

      const projectId = `proj-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const baseName = file.originalname
        .replace(/\.pptx$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim()
        .slice(0, 80);

      const settings: ProjectSettings = {
        aspectRatio: '16:9',
        preset: 'tech-launch',
        autoZoomMockup: true,
        springEasing: true,
        cameraPanSpeed: 0.72,
        brand: {
          colors: parsed.themeColors,
          typography: 'Plus Jakarta Sans',
          showLogoOnCta: true,
          logoText: baseName.slice(0, 22) || 'ZeroMotion',
        },
        audio: {
          trackId: 'future-bass-04',
          trackName: 'Future Bass Intro 04',
          bpm,
          autoBeatSync: true,
          syncMotionToBeat: true,
          volume: 0.65,
        },
      };

      // Atomic transaction guarantees no half-written project rows on failure
      runInTransaction(() => {
        db.insert(schema.projects)
          .values({
            id: projectId,
            name: baseName || file.originalname,
            fileName: file.originalname,
            assetCount: parsed.assets.length,
            aiSummary: director.summary,
            aiSource: director.source,
            settingsJson: JSON.stringify(settings),
            createdAt: now,
            updatedAt: now,
          })
          .run();

        for (const asset of parsed.assets) {
          db.insert(schema.mediaAssets)
            .values({
              id: `asset-${crypto.randomUUID().slice(0, 8)}`,
              projectId,
              name: asset.name,
              kind: 'image',
              mimeType: asset.mimeType,
              url: asset.url,
              sizeBytes: asset.sizeBytes,
              createdAt: now,
            })
            .run();
        }

        for (let i = 0; i < parsed.slides.length; i++) {
          const s = parsed.slides[i];
          const plan = director.slides[i];
          const elements: SlideElement[] = [
            {
              id: `el-${i}-title`,
              type: 'title',
              label: `Title: ${s.title.slice(0, 24)}${s.title.length > 24 ? '…' : ''}`,
              content: s.title,
              visible: true,
            },
          ];

          if (s.mediaUrl) {
            elements.push({
              id: `el-${i}-mockup`,
              type: 'mockup',
              label: `Media: ${path.basename(s.mediaUrl).replace(/^[a-f0-9]{8}-/, '').slice(0, 22)}`,
              content: 'Extracted slide media',
              visible: true,
              imageUrl: s.mediaUrl,
            });
          }

          if (s.metricValue) {
            elements.push({
              id: `el-${i}-metric`,
              type: 'metric',
              label: `Stat: ${s.metricValue}`,
              content: s.metricLabel || s.metricValue,
              visible: true,
            });
          }

          if (s.chartSeries) {
            elements.push({
              id: `el-${i}-chart`,
              type: 'cards',
              label: `Chart: ${s.chartSeries.title.slice(0, 20)}`,
              content: `${s.chartSeries.values.length} data points`,
              visible: true,
            });
          } else if (s.bullets.length > 0) {
            elements.push({
              id: `el-${i}-bullets`,
              type: s.bullets.length >= 3 ? 'cards' : 'bullet',
              label: `${s.bullets.length}x Key Points`,
              content: s.bullets.slice(0, 3).join(' · '),
              visible: true,
            });
          }

          if (plan.sceneRole === 'cta') {
            elements.push({
              id: `el-${i}-logo`,
              type: 'logo',
              label: `Wordmark: ${settings.brand.logoText}`,
              content: settings.brand.logoText,
              visible: true,
            });
          }

          db.insert(schema.slides)
            .values({
              id: `slide-${crypto.randomUUID().slice(0, 8)}`,
              projectId,
              orderIndex: i,
              title: s.title,
              subtitle: s.subtitle,
              durationSec: plan.durationSec,
              motionType: plan.motionType,
              sceneRole: plan.sceneRole,
              transition: plan.transition,
              backgroundTint: plan.backgroundTint,
              elementsJson: JSON.stringify(elements),
              bulletsJson: JSON.stringify(s.bullets),
              metricValue: s.metricValue ?? null,
              metricLabel: s.metricLabel ?? null,
              ctaLabel: plan.sceneRole === 'cta' ? s.title : null,
              mediaUrl: s.mediaUrl ?? null,
              notes: s.notes ?? null,
              chartSeriesJson: s.chartSeries ? JSON.stringify(s.chartSeries) : null,
              cameraTargetJson: JSON.stringify(plan.cameraTarget),
            })
            .run();
        }
      });

      const project = getProjectById(projectId)!;
      logger.info(
        'upload',
        'Project saved to SQLite',
        { projectId, slides: project.slides.length, assets: project.assetCount, aiSource: director.source },
        reqId
      );

      res.status(201).json({
        project,
        warning: [director.warning, ...parsed.warnings].filter(Boolean).join(' ') || undefined,
        extractedSlides: parsed.slides.length,
        extractedAssets: parsed.assets.length,
      });
    } catch (err) {
      // Roll back any extracted disk images if DB transaction or AI step fails
      for (const diskPath of extractedDiskFiles) {
        try {
          if (diskPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(diskPath)) {
            fs.unlinkSync(diskPath);
          }
        } catch (cleanupErr) {
          logger.warn('upload', 'Failed to remove orphaned PPTX asset during rollback', { diskPath, error: cleanupErr }, reqId);
        }
      }
      if (err instanceof PptxParseError) {
        logger.warn('upload', 'Rejected invalid PPTX', { error: err.message }, reqId);
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      logger.error('upload', 'Unhandled PPTX upload error', { error: err }, reqId);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to process PPTX file.' });
    }
  });

  app.patch('/api/projects/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = getProjectById(id);
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const body = (req.body ?? {}) as Partial<{
      name: string;
      fileName: string;
      aiSummary: string;
      settings: Partial<ProjectSettings>;
    }>;

    const updatedName = typeof body.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 100)
      : existing.name;

    const incoming = body.settings && typeof body.settings === 'object' ? body.settings : null;
    const updatedSettings: ProjectSettings = incoming
      ? {
          aspectRatio: VALID_ASPECT_RATIOS.has(String(incoming.aspectRatio))
            ? (incoming.aspectRatio as ProjectSettings['aspectRatio'])
            : existing.settings.aspectRatio,
          preset: VALID_PRESETS.has(String(incoming.preset))
            ? (incoming.preset as ProjectSettings['preset'])
            : existing.settings.preset,
          autoZoomMockup:
            typeof incoming.autoZoomMockup === 'boolean'
              ? incoming.autoZoomMockup
              : existing.settings.autoZoomMockup,
          springEasing:
            typeof incoming.springEasing === 'boolean'
              ? incoming.springEasing
              : existing.settings.springEasing,
          cameraPanSpeed: clampFinite(
            incoming.cameraPanSpeed ?? existing.settings.cameraPanSpeed,
            0.1,
            2,
            existing.settings.cameraPanSpeed
          ),
          brand: incoming.brand && typeof incoming.brand === 'object'
            ? {
                ...existing.settings.brand,
                ...incoming.brand,
                colors: Array.isArray(incoming.brand.colors) && incoming.brand.colors.length >= 2
                  ? incoming.brand.colors
                      .filter((c): c is string => typeof c === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c))
                      .slice(0, 10)
                  : existing.settings.brand.colors,
                logoText: typeof incoming.brand.logoText === 'string'
                  ? incoming.brand.logoText.slice(0, 40)
                  : existing.settings.brand.logoText,
              }
            : existing.settings.brand,
          audio: incoming.audio && typeof incoming.audio === 'object'
            ? {
                ...existing.settings.audio,
                ...incoming.audio,
                bpm: Math.round(clampFinite(incoming.audio.bpm ?? existing.settings.audio.bpm, 60, 220, 124)),
                volume: clampFinite(incoming.audio.volume ?? existing.settings.audio.volume, 0, 1, 0.65),
                customWaveformPeaks: Array.isArray(incoming.audio.customWaveformPeaks)
                  ? incoming.audio.customWaveformPeaks
                      .map((n) => clampFinite(n, 0, 1, 0.1))
                      .slice(0, 256)
                  : incoming.audio.customAudioUrl === undefined && 'customAudioUrl' in incoming.audio
                    ? undefined
                    : existing.settings.audio.customWaveformPeaks,
              }
            : existing.settings.audio,
        }
      : existing.settings;

    db.update(schema.projects)
      .set({
        name: updatedName,
        fileName: typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim().slice(0, 120) : existing.fileName,
        aiSummary: typeof body.aiSummary === 'string' ? body.aiSummary.slice(0, 400) : existing.aiSummary,
        settingsJson: JSON.stringify(updatedSettings),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(schema.projects.id, id))
      .run();

    res.json(getProjectById(id));
  });

  app.delete('/api/projects/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = getProjectById(id);
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const projectAssets = db
      .select()
      .from(schema.mediaAssets)
      .where(eq(schema.mediaAssets.projectId, id))
      .all();

    db.delete(schema.projects).where(eq(schema.projects.id, id)).run();

    for (const asset of projectAssets) {
      safelyRemoveUploadFile(asset.url);
    }

    logger.info('projects', 'Deleted project and associated uploads', { projectId: id, removedFiles: projectAssets.length }, req.requestId);
    res.json({ ok: true });
  });

  // ---- AI Motion Director Re-run ----
  app.post('/api/projects/:id/ai-direct', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }

      const inputSlides = project.slides.map((s, idx) => ({
        index: idx,
        title: s.title,
        subtitle: s.subtitle,
        bullets: s.bullets,
        metricValue: s.metricValue,
        metricLabel: s.metricLabel,
        mediaUrl: s.mediaUrl,
        chartSeries: s.chartSeries,
        notes: s.notes,
        rawText: `${s.title} ${s.subtitle} ${s.bullets.join(' ')}`,
      }));

      const director = await runAiMotionDirector(inputSlides, project.settings.audio.bpm, req.requestId);

      runInTransaction(() => {
        for (let i = 0; i < project.slides.length; i++) {
          const slide = project.slides[i];
          const plan = director.slides[i];
          if (!plan) continue;
          db.update(schema.slides)
            .set({
              sceneRole: plan.sceneRole,
              motionType: plan.motionType,
              durationSec: plan.durationSec,
              transition: plan.transition,
              backgroundTint: plan.backgroundTint,
              cameraTargetJson: JSON.stringify(plan.cameraTarget),
            })
            .where(eq(schema.slides.id, slide.id))
            .run();
        }

        db.update(schema.projects)
          .set({
            aiSummary: director.summary,
            aiSource: director.source,
            updatedAt: new Date().toISOString(),
          })
          .where(eq(schema.projects.id, id))
          .run();
      });

      res.json({
        project: getProjectById(id),
        source: director.source,
        warning: director.warning,
      });
    } catch (err) {
      logger.error('ai-direct', 'Failed to re-run Motion Director', { error: err }, req.requestId);
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI Motion Director failed.' });
    }
  });

  // ---- Slides ----
  app.post('/api/projects/:id/slides', (req: Request, res: Response) => {
    const projectId = String(req.params.id);
    const project = getProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const orderIndex = project.slides.length;
    const title = typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim().slice(0, 90)
      : `Slide ${orderIndex + 1}`;
    const subtitle = typeof req.body?.subtitle === 'string'
      ? req.body.subtitle.trim().slice(0, 240)
      : '';
    const id = `slide-${crypto.randomUUID().slice(0, 8)}`;

    const bullets = Array.isArray(req.body?.bullets)
      ? (req.body.bullets as unknown[]).map((b) => String(b).trim()).filter(Boolean).slice(0, 6)
      : [];

    const elements: SlideElement[] = [
      {
        id: `el-${id}-title`,
        type: 'title',
        label: `Title: ${title.slice(0, 24)}`,
        content: title,
        visible: true,
      },
    ];
    if (bullets.length > 0) {
      elements.push({
        id: `el-${id}-bullets`,
        type: bullets.length >= 3 ? 'cards' : 'bullet',
        label: `${bullets.length}x Key Points`,
        content: bullets.slice(0, 3).join(' · '),
        visible: true,
      });
    }

    const safeMotionType = VALID_MOTIONS.has(req.body?.motionType)
      ? (req.body.motionType as MotionType)
      : 'Kinetic Typography';
    const safeSceneRole = VALID_ROLES.has(req.body?.sceneRole)
      ? (req.body.sceneRole as SceneRole)
      : 'architecture';
    const safeTransition = VALID_TRANSITIONS.has(req.body?.transition)
      ? (req.body.transition as TransitionType)
      : 'cross-zoom';

    db.insert(schema.slides)
      .values({
        id,
        projectId,
        orderIndex,
        title,
        subtitle,
        durationSec: clampFinite(req.body?.durationSec ?? 3.6, 0.5, 15, 3.6),
        motionType: safeMotionType,
        sceneRole: safeSceneRole,
        transition: safeTransition,
        backgroundTint: '#F5F3FF',
        elementsJson: JSON.stringify(elements),
        bulletsJson: JSON.stringify(bullets),
        metricValue: typeof req.body?.metricValue === 'string' ? req.body.metricValue.slice(0, 24) : null,
        metricLabel: typeof req.body?.metricLabel === 'string' ? req.body.metricLabel.slice(0, 60) : null,
        ctaLabel: null,
        mediaUrl: typeof req.body?.mediaUrl === 'string' && req.body.mediaUrl.startsWith('/uploads/') ? req.body.mediaUrl : null,
        notes: null,
        chartSeriesJson: null,
        cameraTargetJson: JSON.stringify({ zoom: 1.05, panX: 0, panY: 0, tiltX: 2, tiltY: -4 }),
      })
      .run();

    db.update(schema.projects)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(schema.projects.id, projectId))
      .run();

    res.status(201).json(getProjectById(projectId));
  });

  app.patch('/api/slides/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = db.select().from(schema.slides).where(eq(schema.slides.id, id)).get();
    if (!existing) {
      res.status(404).json({ error: 'Slide not found.' });
      return;
    }

    const body = (req.body ?? {}) as Partial<{
      title: string;
      subtitle: string;
      durationSec: number;
      motionType: string;
      sceneRole: string;
      transition: string;
      backgroundTint: string;
      elements: SlideElement[];
      bullets: string[];
      metricValue: string | null;
      metricLabel: string | null;
      ctaLabel: string | null;
      mediaUrl: string;
      notes: string | null;
      cameraTarget: Record<string, number>;
    }>;

    const safeMediaUrl = body.mediaUrl !== undefined
      ? (typeof body.mediaUrl === 'string' && (body.mediaUrl === '' || body.mediaUrl.startsWith('/uploads/') || body.mediaUrl.startsWith('/src/assets/'))
          ? body.mediaUrl || null
          : existing.mediaUrl)
      : existing.mediaUrl;

    const safeCameraTarget = body.cameraTarget && typeof body.cameraTarget === 'object'
      ? {
          zoom: clampFinite(body.cameraTarget.zoom, 0.9, 1.35, 1.05),
          panX: clampFinite(body.cameraTarget.panX, -40, 40, 0),
          panY: clampFinite(body.cameraTarget.panY, -30, 30, 0),
          tiltX: clampFinite(body.cameraTarget.tiltX, -15, 15, 0),
          tiltY: clampFinite(body.cameraTarget.tiltY, -15, 15, 0),
        }
      : null;

    db.update(schema.slides)
      .set({
        title: typeof body.title === 'string' ? body.title.slice(0, 120) : existing.title,
        subtitle: typeof body.subtitle === 'string' ? body.subtitle.slice(0, 300) : existing.subtitle,
        durationSec: body.durationSec !== undefined
          ? clampFinite(body.durationSec, 0.5, 15, existing.durationSec)
          : existing.durationSec,
        motionType: typeof body.motionType === 'string' && VALID_MOTIONS.has(body.motionType as MotionType)
          ? body.motionType
          : existing.motionType,
        sceneRole: typeof body.sceneRole === 'string' && VALID_ROLES.has(body.sceneRole as SceneRole)
          ? body.sceneRole
          : existing.sceneRole,
        transition: typeof body.transition === 'string' && VALID_TRANSITIONS.has(body.transition as TransitionType)
          ? body.transition
          : existing.transition,
        backgroundTint: typeof body.backgroundTint === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.backgroundTint)
          ? body.backgroundTint
          : existing.backgroundTint,
        elementsJson: Array.isArray(body.elements) ? JSON.stringify(body.elements.slice(0, 24)) : existing.elementsJson,
        bulletsJson: Array.isArray(body.bullets)
          ? JSON.stringify(body.bullets.map((b) => String(b).slice(0, 300)).slice(0, 12))
          : existing.bulletsJson,
        metricValue: body.metricValue === null
          ? null
          : typeof body.metricValue === 'string'
            ? body.metricValue.slice(0, 24)
            : existing.metricValue,
        metricLabel: body.metricLabel === null
          ? null
          : typeof body.metricLabel === 'string'
            ? body.metricLabel.slice(0, 60)
            : existing.metricLabel,
        ctaLabel: body.ctaLabel === null
          ? null
          : typeof body.ctaLabel === 'string'
            ? body.ctaLabel.slice(0, 60)
            : existing.ctaLabel,
        mediaUrl: safeMediaUrl,
        notes: body.notes === null
          ? null
          : typeof body.notes === 'string'
            ? body.notes.slice(0, 1000)
            : existing.notes,
        cameraTargetJson: safeCameraTarget ? JSON.stringify(safeCameraTarget) : existing.cameraTargetJson,
      })
      .where(eq(schema.slides.id, id))
      .run();

    db.update(schema.projects)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(schema.projects.id, existing.projectId))
      .run();

    const updated = db.select().from(schema.slides).where(eq(schema.slides.id, id)).get()!;
    res.json(mapSlideRow(updated));
  });

  app.post('/api/projects/:id/reorder-slides', (req: Request, res: Response) => {
    const projectId = String(req.params.id);
    if (!getProjectById(projectId)) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const rawIds = Array.isArray(req.body?.slideIds) ? (req.body.slideIds as unknown[]) : [];
    const slideIds = Array.from(
      new Set(rawIds.filter((sid): sid is string => typeof sid === 'string' && sid.trim().length > 0))
    );

    if (slideIds.length === 0) {
      res.status(400).json({ error: 'slideIds array is required.' });
      return;
    }

    runInTransaction(() => {
      slideIds.forEach((sid, idx) => {
        db.update(schema.slides)
          .set({ orderIndex: idx })
          .where(and(eq(schema.slides.id, sid), eq(schema.slides.projectId, projectId)))
          .run();
      });
      db.update(schema.projects)
        .set({ updatedAt: new Date().toISOString() })
        .where(eq(schema.projects.id, projectId))
        .run();
    });

    const rows = db
      .select()
      .from(schema.slides)
      .where(eq(schema.slides.projectId, projectId))
      .orderBy(asc(schema.slides.orderIndex))
      .all();
    res.json(rows.map(mapSlideRow));
  });

  app.delete('/api/slides/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const existing = db.select().from(schema.slides).where(eq(schema.slides.id, id)).get();
    if (!existing) {
      res.status(404).json({ error: 'Slide not found.' });
      return;
    }

    runInTransaction(() => {
      db.delete(schema.slides).where(eq(schema.slides.id, id)).run();
      const remaining = db
        .select()
        .from(schema.slides)
        .where(eq(schema.slides.projectId, existing.projectId))
        .orderBy(asc(schema.slides.orderIndex))
        .all();
      remaining.forEach((row, idx) => {
        db.update(schema.slides).set({ orderIndex: idx }).where(eq(schema.slides.id, row.id)).run();
      });
    });

    res.json(getProjectById(existing.projectId));
  });

  // ---- Assets Upload (image / custom audio) ----
  app.get('/api/assets', (req: Request, res: Response) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    res.json(getMediaAssets(projectId));
  });

  app.post('/api/projects/:id/assets', uploadMedia.single('file'), (req: Request, res: Response) => {
    const projectId = String(req.params.id);
    const project = getProjectById(projectId);
    const file = req.file;
    if (!project || !file) {
      res.status(400).json({ error: 'Project or file missing.' });
      return;
    }

    if (file.size === 0) {
      res.status(400).json({ error: 'Uploaded media file is empty.' });
      return;
    }

    const mimeType = resolveSafeAssetMime(file);
    if (!mimeType) {
      res.status(400).json({ error: `Unsupported media type: ${file.mimetype || path.extname(file.originalname)}` });
      return;
    }

    const safeName = `${crypto.randomUUID().slice(0, 8)}-${path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const diskPath = path.resolve(UPLOADS_DIR, safeName);
    if (!diskPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }

    try {
      fs.writeFileSync(diskPath, file.buffer);
      const url = `/uploads/${safeName}`;
      const kind = mimeType.startsWith('audio/') ? 'audio' : 'image';
      const asset = {
        id: `asset-${crypto.randomUUID().slice(0, 8)}`,
        projectId,
        name: path.basename(file.originalname).slice(0, 120),
        kind,
        mimeType,
        url,
        sizeBytes: file.size,
        createdAt: new Date().toISOString(),
      };

      runInTransaction(() => {
        db.insert(schema.mediaAssets).values(asset).run();
        const realCount = getMediaAssets(projectId).length;
        db.update(schema.projects)
          .set({ assetCount: realCount, updatedAt: new Date().toISOString() })
          .where(eq(schema.projects.id, projectId))
          .run();
      });

      logger.info('assets', 'Uploaded media asset', { projectId, name: asset.name, kind, sizeBytes: file.size }, req.requestId);
      res.status(201).json(asset);
    } catch (err) {
      safelyRemoveUploadFile(`/uploads/${safeName}`);
      logger.error('assets', 'Failed to persist uploaded asset', { projectId, error: err }, req.requestId);
      res.status(500).json({ error: 'Failed to save uploaded media asset.' });
    }
  });

  // ---- Exports & Server Render Fallback ----
  app.get('/api/exports', (req: Request, res: Response) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    res.json(getExportLogs(projectId));
  });

  app.post('/api/exports', (req: Request, res: Response) => {
    const body = req.body as {
      projectId: string;
      projectName: string;
      format: string;
      resolution: string;
      fps: number;
      durationSec: number;
      fileSizeBytes: number;
      engine: string;
      status?: string;
    };

    if (!body?.projectId || !getProjectById(body.projectId)) {
      res.status(404).json({ error: 'Referenced project not found.' });
      return;
    }

    const log = {
      id: `exp-${crypto.randomUUID().slice(0, 8)}`,
      projectId: body.projectId,
      projectName: String(body.projectName || 'export').slice(0, 120),
      format: body.format === 'WebM' ? 'WebM' : body.format === 'JSON' ? 'JSON' : 'MP4',
      resolution: String(body.resolution || '1920x1080').slice(0, 32),
      fps: Math.min(120, Math.max(15, Number(body.fps) || 60)),
      durationSec: Math.max(0, Number(body.durationSec) || 0),
      fileSizeBytes: Math.max(0, Number(body.fileSizeBytes) || 0),
      engine: String(body.engine || 'WebCodecs H.264').slice(0, 60),
      status: body.status === 'Ready' ? 'Ready' : 'Completed',
      createdAt: new Date().toISOString(),
    };

    db.insert(schema.exportLogs).values(log).run();
    logger.info('exports', 'Recorded export job', { format: log.format, resolution: log.resolution, bytes: log.fileSizeBytes }, req.requestId);
    res.status(201).json(log);
  });

  app.post('/api/render', (req: Request, res: Response) => {
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : '';
    const project = getProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (project.slides.length === 0) {
      res.status(400).json({ error: 'Cannot generate render timeline for an empty project.' });
      return;
    }

    const ffmpegAvailable = checkFfmpegAvailable();
    const totalDurationSec = project.slides.reduce((acc, s) => acc + s.durationSec, 0);
    const fps = Math.round(clampFinite(req.body?.fps ?? 60, 24, 60, 60));
    const resolution = req.body?.resolution === '720p' ? '1280x720' : '1920x1080';

    let cursor = 0;
    const timelineSpec = {
      jobId: `render-${crypto.randomUUID().slice(0, 8)}`,
      projectName: project.fileName,
      aspectRatio: project.settings.aspectRatio,
      resolution,
      fps,
      totalDurationSec: Number(totalDurationSec.toFixed(2)),
      totalFrames: Math.round(totalDurationSec * fps),
      preset: project.settings.preset,
      brand: project.settings.brand,
      audio: project.settings.audio,
      ffmpegAvailable,
      scenes: project.slides.map((s) => {
        const start = Number(cursor.toFixed(2));
        cursor += s.durationSec;
        return {
          id: s.id,
          title: s.title,
          subtitle: s.subtitle,
          startSec: start,
          endSec: Number(cursor.toFixed(2)),
          durationSec: s.durationSec,
          motionType: s.motionType,
          sceneRole: s.sceneRole,
          transition: s.transition,
          cameraTarget: s.cameraTarget,
          metricValue: s.metricValue ?? null,
          chartSeries: s.chartSeries ?? null,
          mediaUrl: s.mediaUrl ?? null,
          visibleElements: s.elements.filter((e) => e.visible),
        };
      }),
    };

    const jsonBytes = Buffer.byteLength(JSON.stringify(timelineSpec), 'utf8');
    db.insert(schema.exportLogs)
      .values({
        id: timelineSpec.jobId,
        projectId: project.id,
        projectName: project.fileName,
        format: 'JSON',
        resolution,
        fps,
        durationSec: timelineSpec.totalDurationSec,
        fileSizeBytes: jsonBytes,
        engine: ffmpegAvailable ? 'Server Timeline (FFmpeg Ready)' : 'Server Timeline Spec',
        status: 'Ready',
        createdAt: new Date().toISOString(),
      })
      .run();

    res.json({
      status: 'ready',
      ffmpegAvailable,
      message: ffmpegAvailable
        ? 'FFmpeg is available. Timeline render specification generated and logged.'
        : 'Server FFmpeg is unavailable here. Use on-device WebCodecs MP4 export or this timeline JSON.',
      timelineSpec,
    });
  });

  // Global error middleware including Multer limits & malformed JSON payloads
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      logger.warn('http', 'Rejected malformed JSON body', { path: req.path }, req.requestId);
      res.status(400).json({ error: 'Malformed JSON payload.' });
      return;
    }
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds the maximum allowed size limit.'
        : `Upload error: ${err.message}`;
      logger.warn('upload', msg, { code: err.code }, req.requestId);
      res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: msg });
      return;
    }
    logger.error('server', 'Unhandled Express error', { error: err, path: req.path, method: req.method }, req.requestId);
    res.status(500).json({ error: 'An unexpected server error occurred. Check server logs for details.' });
  });

  // ---- Vite Dev / Static Prod ----
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    logger.info('server', `ZeroMotion studio listening on http://localhost:${PORT}`, {
      mode: isProd ? 'production' : 'development',
      ffmpegAvailable: checkFfmpegAvailable(),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    });
  });
}

process.on('unhandledRejection', (reason) => {
  logger.error('process', 'Unhandled promise rejection', { error: reason });
});

process.on('uncaughtException', (err) => {
  logger.error('process', 'Uncaught exception', { error: err });
});

createApp().catch((err) => {
  logger.error('server', 'Fatal server startup error', { error: err });
  process.exit(1);
});
