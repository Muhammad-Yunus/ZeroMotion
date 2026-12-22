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

export function buildLocalMotionPlan(slides: ParsedPptxSlide[], bpm = 124): MotionDirectorResult {
  const directed: DirectedSlidePlan[] = slides.map((slide, idx) => {
    const lower = `${slide.title} ${slide.rawText}`.toLowerCase();
    let sceneRole: SceneRole = 'architecture';
    let motionType: MotionType = 'Bento Grid Bounce';
    let transition: TransitionType = 'morph-fade';
    let durationSec = 3.8;
    let cameraTarget: CameraTarget = { zoom: 1.05, panX: 0, panY: 0, tiltX: 2, tiltY: -4 };

    if (idx === 0 || lower.includes('problem') || lower.includes('hook') || lower.includes('why')) {
      sceneRole = 'hook';
      motionType = 'Kinetic Typography';
      transition = 'cross-zoom';
      durationSec = 3.0;
      cameraTarget = { zoom: 1.06, panX: 0, panY: -8, tiltX: 0, tiltY: 0 };
    } else if (
      (idx === slides.length - 1 && slides.length > 1) ||
      lower.includes('thank') ||
      lower.includes('get started') ||
      lower.includes('contact') ||
      lower.includes('q&a')
    ) {
      sceneRole = idx === slides.length - 1 ? 'cta' : 'reveal';
      motionType = idx === slides.length - 1 ? 'Logo Reveal' : '3D Mockup Zoom';
      transition = 'cross-zoom';
      durationSec = 4.0;
      cameraTarget = { zoom: 1.03, panX: 0, panY: 0, tiltX: 0, tiltY: 0 };
    } else if (
      slide.chartSeries ||
      slide.metricValue ||
      lower.includes('metric') ||
      lower.includes('performance') ||
      lower.includes('growth') ||
      lower.includes('revenue') ||
      lower.includes('kpi')
    ) {
      sceneRole = 'metrics';
      motionType = 'Metric Pop-up';
      transition = 'kinetic-wipe';
      durationSec = 4.2;
      cameraTarget = { zoom: 1.08, panX: 6, panY: 0, tiltX: -2, tiltY: -5 };
    } else if (slide.mediaUrl || idx === 1 || lower.includes('product') || lower.includes('reveal') || lower.includes('overview')) {
      sceneRole = 'reveal';
      motionType = '3D Mockup Zoom';
      transition = 'spring-slide';
      durationSec = 4.3;
      cameraTarget = { zoom: 1.1, panX: 10, panY: -4, tiltX: 4, tiltY: -6 };
    }

    return {
      index: idx,
      title: slide.title,
      sceneRole,
      motionType,
      durationSec,
      transition,
      backgroundTint: TINT_POOL[idx % TINT_POOL.length],
      highlightText: slide.title.split(' ').slice(0, 5).join(' '),
      cameraTarget,
    };
  });

  const beatCount = directed.length;
  return {
    source: 'local',
    summary: `Extracted ${slides.length} slide${slides.length === 1 ? '' : 's'}, applied local motion choreography across ${beatCount} scene${beatCount === 1 ? '' : 's'} at ${bpm} BPM. • Output: 1080p 60fps MP4`,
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
        ? 'GEMINI_API_KEY is not configured; used deterministic local motion choreography.'
        : undefined,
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
