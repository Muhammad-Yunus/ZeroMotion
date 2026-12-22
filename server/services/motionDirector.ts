import { GoogleGenAI } from '@google/genai';
import { logger } from '../utils/logger.ts';
import type { MotionType, SceneRole, TransitionType, CameraTarget } from '../../src/types/studio.ts';
import type { ParsedPptxSlide } from './pptxParser.ts';

export interface DirectedSlidePlan {
  index: number;
  title: string;
  sceneRole: SceneRole;
  motionType: MotionType;
  durationSec: number;
  transition: TransitionType;
  backgroundTint: string;
  highlightText: string;
  cameraTarget: CameraTarget;
}

export interface MotionDirectorResult {
  source: 'gemini' | 'local';
  summary: string;
  slides: DirectedSlidePlan[];
  warning?: string;
}

const VALID_ROLES: SceneRole[] = ['hook', 'reveal', 'architecture', 'metrics', 'cta'];
const VALID_MOTIONS: MotionType[] = [
  'Kinetic Typography',
  '3D Mockup Zoom',
  'Bento Grid Bounce',
  'Metric Pop-up',
  'Logo Reveal',
];
const VALID_TRANSITIONS: TransitionType[] = [
  'cross-zoom',
  'spring-slide',
  'morph-fade',
  'kinetic-wipe',
];
const TINT_POOL = ['#FDF2F8', '#F5F3FF', '#F0F9FF', '#EEF2FF', '#FAF5FF'];

const GEMINI_TIMEOUT_MS = 22_000;
const MAX_RETRIES = 2;
const GEMINI_BILLING_COOLDOWN_MS = 10 * 60 * 1000;
let geminiCooldownUntil = 0;
let geminiCooldownReason = '';

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|500|502|503|504|timeout|ETIMEDOUT|ECONNRESET|fetch failed/i.test(msg);
}

function isBillingOrPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  return name === 'PermissionDeniedError' || /\b403\b|free tier is not available|billing/i.test(msg);
}

export function buildLocalMotionPlan(slides: ParsedPptxSlide[], bpm = 124): MotionDirectorResult {
  const roleDefaults: Record<SceneRole, { motionType: MotionType; transition: TransitionType; durationSec: number; cameraTarget: CameraTarget }> = {
    hook: {
      motionType: 'Kinetic Typography',
      transition: 'cross-zoom',
      durationSec: 3.0,
      cameraTarget: { zoom: 1.06, panX: 0, panY: -8, tiltX: 0, tiltY: 0 },
    },
    reveal: {
      motionType: '3D Mockup Zoom',
      transition: 'spring-slide',
      durationSec: 4.2,
      cameraTarget: { zoom: 1.1, panX: 10, panY: -4, tiltX: 4, tiltY: -6 },
    },
    architecture: {
      motionType: 'Bento Grid Bounce',
      transition: 'morph-fade',
      durationSec: 4.0,
      cameraTarget: { zoom: 1.05, panX: -6, panY: 2, tiltX: 2, tiltY: -3 },
    },
    metrics: {
      motionType: 'Metric Pop-up',
      transition: 'kinetic-wipe',
      durationSec: 4.1,
      cameraTarget: { zoom: 1.08, panX: 6, panY: 0, tiltX: -2, tiltY: -5 },
    },
    cta: {
      motionType: 'Logo Reveal',
      transition: 'cross-zoom',
      durationSec: 3.8,
      cameraTarget: { zoom: 1.03, panX: 0, panY: 0, tiltX: 0, tiltY: 0 },
    },
  };

  let prevRole: SceneRole | null = null;
  const directed: DirectedSlidePlan[] = slides.map((slide, idx) => {
    const titleLower = slide.title.toLowerCase();
    const lower = `${titleLower} ${slide.rawText.toLowerCase()}`;
    const isFirst = idx === 0;
    const isLast = idx === slides.length - 1 && slides.length > 1;

    let sceneRole: SceneRole;
    if (isFirst) {
      sceneRole = 'hook';
    } else if (isLast) {
      sceneRole = 'cta';
    } else if (
      /architect|arsitektur|workflow|alur|skenario|pipeline|diagram|proses|flow|integrasi|topologi|sistem kerja|cara kerja/.test(titleLower) ||
      /architect|arsitektur|skenario alur|workflow|pipeline/.test(lower)
    ) {
      sceneRole = 'architecture';
    } else if (
      Boolean(slide.chartSeries) ||
      Boolean(slide.metricValue) ||
      /metric|metrik|performance|performa|growth|revenue|kpi|bukti|hasil|pengujian|uji|benchmark|keunggulan|dampak|statistik|dashboard|grafik|roi|efisiensi|real-?time/.test(titleLower)
    ) {
      sceneRole = 'metrics';
    } else if (/problem|masalah|tantangan|hook|why|mengapa|latar belakang/.test(titleLower)) {
      sceneRole = 'hook';
    } else if (/product|produk|solusi|reveal|overview|demo|fitur|preview|mockup|showcase/.test(titleLower)) {
      sceneRole = 'reveal';
    } else {
      // Rotate naturally across content layouts so decks never look monotonous
      const cycle: SceneRole[] = ['reveal', 'architecture', 'metrics'];
      sceneRole = cycle[(idx - 1) % cycle.length];
    }

    // Prevent consecutive duplicate non-boundary layouts for visual rhythm
    if (!isFirst && !isLast && sceneRole === prevRole) {
      const alternates: SceneRole[] = ['architecture', 'metrics', 'reveal'];
      sceneRole = alternates.find((r) => r !== prevRole) ?? 'architecture';
    }
    prevRole = sceneRole;

    const preset = roleDefaults[sceneRole];
    // Vary transition subtly on consecutive slides even if role cycles
    const transitionPool: TransitionType[] = ['cross-zoom', 'spring-slide', 'morph-fade', 'kinetic-wipe'];
    const transition = idx > 0 && idx % 2 === 1 ? transitionPool[idx % transitionPool.length] : preset.transition;

    return {
      index: idx,
      title: slide.title,
      sceneRole,
      motionType: preset.motionType,
      durationSec: preset.durationSec,
      transition,
      backgroundTint: TINT_POOL[idx % TINT_POOL.length],
      highlightText: slide.title.split(' ').slice(0, 5).join(' '),
      cameraTarget: preset.cameraTarget,
    };
  });

  const uniqueRoles = new Set(directed.map((d) => d.sceneRole)).size;
  return {
    source: 'local',
    summary: `Extracted ${slides.length} slide${slides.length === 1 ? '' : 's'} with ${uniqueRoles} varied scene styles at ${bpm} BPM (local choreographer). • Output: 1080p 60fps MP4`,
    slides: directed,
  };
}

export async function runAiMotionDirector(
  slides: ParsedPptxSlide[],
  bpm = 124,
  requestId?: string
): Promise<MotionDirectorResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || slides.length === 0) {
    logger.info('motion-director', 'Using local choreography (API key unavailable or empty slide list)', { slideCount: slides.length }, requestId);
    return {
      ...buildLocalMotionPlan(slides, bpm),
      warning: !apiKey || apiKey === 'MY_GEMINI_API_KEY'
        ? 'GEMINI_API_KEY is not configured; used local motion choreography.'
        : undefined,
    };
  }

  if (Date.now() < geminiCooldownUntil) {
    logger.info('motion-director', 'Skipping Gemini call during billing/403 cooldown; using local choreographer', {
      retryInSec: Math.round((geminiCooldownUntil - Date.now()) / 1000),
    }, requestId);
    return {
      ...buildLocalMotionPlan(slides, bpm),
      warning: `Gemini Motion Director unavailable (${geminiCooldownReason}). Applied local motion choreography.`,
    };
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const compactSlides = slides.map((s, idx) => ({
    index: idx,
    title: s.title,
    subtitle: s.subtitle,
    bullets: s.bullets.slice(0, 4),
    metricValue: s.metricValue ?? null,
    hasChart: Boolean(s.chartSeries),
    hasImage: Boolean(s.mediaUrl),
  }));

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const startedAt = Date.now();
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            'You are the ZeroMotion AI Motion Director. Convert raw PowerPoint slide JSON into a crisp product launch video storyboard plan. Assign pacing durations between 2.4 and 5.2 seconds, pick accurate sceneRole/motionType/transition values, and write one concise summary sentence starting with "Extracted". Do not invent metrics or facts not present in the slides.',
          input: JSON.stringify({ bpm, slides: compactSlides }),
          generation_config: { thinking_level: 'low' },
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                summary: { type: 'string' },
                scenes: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      index: { type: 'integer' },
                      sceneRole: { type: 'string', enum: VALID_ROLES },
                      motionType: { type: 'string', enum: VALID_MOTIONS },
                      durationSec: { type: 'number' },
                      transition: { type: 'string', enum: VALID_TRANSITIONS },
                      highlightText: { type: 'string' },
                      zoom: { type: 'number' },
                      panX: { type: 'number' },
                      panY: { type: 'number' },
                      tiltX: { type: 'number' },
                      tiltY: { type: 'number' },
                    },
                    required: ['index', 'sceneRole', 'motionType', 'durationSec', 'transition', 'highlightText'],
                  },
                },
              },
              required: ['summary', 'scenes'],
            },
          },
        }),
        GEMINI_TIMEOUT_MS,
        'Gemini AI Motion Director'
      );

      const raw = interaction.output_text?.trim();
      if (!raw) throw new Error('Empty JSON response returned by Gemini.');

      const parsed = JSON.parse(raw) as {
        summary: string;
        scenes: Array<{
          index: number;
          sceneRole: string;
          motionType: string;
          durationSec: number;
          transition: string;
          highlightText?: string;
          zoom?: number;
          panX?: number;
          panY?: number;
          tiltX?: number;
          tiltY?: number;
        }>;
      };

      const localFallback = buildLocalMotionPlan(slides, bpm);
      const directed: DirectedSlidePlan[] = slides.map((slide, idx) => {
        const match = parsed.scenes?.find((s) => s.index === idx) ?? parsed.scenes?.[idx];
        const fb = localFallback.slides[idx];
        if (!match) return fb;

        return {
          index: idx,
          title: slide.title,
          sceneRole: VALID_ROLES.includes(match.sceneRole as SceneRole)
            ? (match.sceneRole as SceneRole)
            : fb.sceneRole,
          motionType: VALID_MOTIONS.includes(match.motionType as MotionType)
            ? (match.motionType as MotionType)
            : fb.motionType,
          durationSec: Math.min(8, Math.max(1.8, Number(match.durationSec) || fb.durationSec)),
          transition: VALID_TRANSITIONS.includes(match.transition as TransitionType)
            ? (match.transition as TransitionType)
            : fb.transition,
          backgroundTint: TINT_POOL[idx % TINT_POOL.length],
          highlightText: match.highlightText || fb.highlightText,
          cameraTarget: {
            zoom: Math.min(1.22, Math.max(0.96, Number(match.zoom) || fb.cameraTarget.zoom)),
            panX: Math.min(28, Math.max(-28, Number(match.panX) || 0)),
            panY: Math.min(18, Math.max(-18, Number(match.panY) || 0)),
            tiltX: Math.min(10, Math.max(-10, Number(match.tiltX) || 0)),
            tiltY: Math.min(12, Math.max(-12, Number(match.tiltY) || 0)),
          },
        };
      });

      const cleanSummary = parsed.summary
        ? `${parsed.summary.replace(/\s*•\s*Output:.*$/i, '').trim()} • Output: 1080p 60fps MP4`
        : localFallback.summary;

      logger.info(
        'motion-director',
        'Gemini storyboard direction succeeded',
        { slideCount: slides.length, attempt: attempt + 1, durationMs: Date.now() - startedAt },
        requestId
      );

      return {
        source: 'gemini',
        summary: cleanSummary,
        slides: directed,
      };
    } catch (err) {
      lastError = err;
      if (isBillingOrPermissionError(err)) {
        geminiCooldownUntil = Date.now() + GEMINI_BILLING_COOLDOWN_MS;
        geminiCooldownReason = 'Gemini API billing tier is not enabled for this project (403)';
        logger.info(
          'motion-director',
          'Gemini API returned 403 (billing unavailable); enabling 10m cooldown and falling back to local choreographer',
          { durationMs: Date.now() - startedAt },
          requestId
        );
        break;
      }
      logger.warn(
        'motion-director',
        `Gemini request attempt ${attempt + 1} failed`,
        { error: err, durationMs: Date.now() - startedAt, retryable: isRetryableError(err) },
        requestId
      );
      if (attempt < MAX_RETRIES && isRetryableError(err)) {
        const backoffMs = 500 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      break;
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'Gemini request failed';
  return {
    ...buildLocalMotionPlan(slides, bpm),
    warning: `Gemini Motion Director unavailable (${message}). Applied deterministic local choreography instead.`,
  };
}
