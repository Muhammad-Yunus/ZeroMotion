import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type { Project } from '../types/studio';
import {
  ensureAllSlideImagesLoaded,
  findActiveSlideAtTime,
  getLogicalDimensions,
  renderStudioFrame,
} from './canvasRenderer';
import { clientLogger } from './clientLogger';

export interface ExportProgress {
  frame: number;
  totalFrames: number;
  percent: number;
  engine: string;
  phase: 'preparing' | 'rendering' | 'finalizing' | 'done';
}

export interface ExportResult {
  blob: Blob;
  format: 'MP4' | 'WebM';
  extension: string;
  resolution: string;
  fps: number;
  durationSec: number;
  engine: string;
}

const WEBCODECS_PROFILES = ['avc1.64002a', 'avc1.4d002a', 'avc1.42001f'];
const MEDIARECORDER_MIMES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export async function exportProjectVideo(
  project: Project,
  options: { resolution: '1080p' | '720p'; fps: 30 | 60 },
  onProgress: (progress: ExportProgress) => void,
  signal?: AbortSignal
): Promise<ExportResult> {
  if (!project.slides || project.slides.length === 0) {
    throw new Error('Cannot export a project with no slides.');
  }

  const rawDims = getLogicalDimensions(project.settings.aspectRatio, options.resolution);
  // H.264 (avc1) strictly requires even width and height
  const width = Math.max(2, Math.floor(rawDims.width / 2) * 2);
  const height = Math.max(2, Math.floor(rawDims.height / 2) * 2);
  const fps = options.fps;
  const durationSec = Math.max(1, project.slides.reduce((acc, s) => acc + Math.max(0.5, s.durationSec), 0));
  const totalFrames = Math.max(1, Math.ceil(durationSec * fps));
  const resolutionLabel = `${width}x${height}`;

  clientLogger.info('video-export', 'Starting video export', {
    projectId: project.id,
    resolution: resolutionLabel,
    fps,
    durationSec: Number(durationSec.toFixed(2)),
    totalFrames,
  });

  onProgress({ frame: 0, totalFrames, percent: 0, engine: 'Preparing assets', phase: 'preparing' });
  // Ensure every extracted slide image is loaded before rendering frame 0
  await ensureAllSlideImagesLoaded(project.slides, 6000);

  if (signal?.aborted) {
    throw new DOMException('Export cancelled', 'AbortError');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize 2D canvas context for export.');
  }

  const canUseWebCodecs =
    typeof window !== 'undefined' &&
    'VideoEncoder' in window &&
    'VideoFrame' in window;

  if (canUseWebCodecs) {
    for (const codec of WEBCODECS_PROFILES) {
      let encoder: VideoEncoder | null = null;
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate: options.resolution === '1080p' ? 8_000_000 : 4_500_000,
          framerate: fps,
        });

        if (!support.supported) continue;

        onProgress({ frame: 0, totalFrames, percent: 2, engine: 'WebCodecs H.264', phase: 'preparing' });

        const frameDurationUs = Math.max(1, Math.round(1_000_000 / fps));
        const target = new ArrayBufferTarget();
        const muxer = new Muxer({
          target,
          video: { codec: 'avc', width, height, frameRate: fps },
          fastStart: 'in-memory',
        });

        let encoderError: Error | null = null;
        encoder = new VideoEncoder({
          output: (chunk, meta) => {
            try {
              const data = new Uint8Array(chunk.byteLength);
              chunk.copyTo(data);
              const safeTimestamp =
                typeof chunk.timestamp === 'number' && Number.isFinite(chunk.timestamp) && chunk.timestamp >= 0
                  ? chunk.timestamp
                  : 0;
              const safeDuration =
                typeof chunk.duration === 'number' && Number.isFinite(chunk.duration) && chunk.duration >= 0
                  ? chunk.duration
                  : frameDurationUs;
              muxer.addVideoChunkRaw(data, chunk.type, safeTimestamp, safeDuration, meta);
            } catch (muxErr) {
              encoderError = muxErr instanceof Error ? muxErr : new Error(String(muxErr));
            }
          },
          error: (e) => {
            encoderError = e instanceof Error ? e : new Error(String(e));
          },
        });

        encoder.configure({
          codec,
          width,
          height,
          bitrate: options.resolution === '1080p' ? 8_000_000 : 4_500_000,
          framerate: fps,
        });

        for (let frame = 0; frame < totalFrames; frame++) {
          if (signal?.aborted) {
            throw new DOMException('Export cancelled', 'AbortError');
          }
          if (encoderError) throw encoderError;

          const t = frame / fps;
          const active = findActiveSlideAtTime(project.slides, t);
          if (active.slide) {
            renderStudioFrame(ctx, width, height, project, active.slide, active.localTime, active.progress, t);
          }

          // Backpressure guard so slower GPUs do not OOM queued VideoFrames
          while (encoder.encodeQueueSize > 6) {
            if (signal?.aborted) {
              throw new DOMException('Export cancelled', 'AbortError');
            }
            if (encoderError) throw encoderError;
            await new Promise((r) => setTimeout(r, 8));
          }

          const timestampUs = Math.round((frame * 1_000_000) / fps);
          const videoFrame = new VideoFrame(canvas, {
            timestamp: timestampUs,
            duration: frameDurationUs,
          });
          try {
            encoder.encode(videoFrame, { keyFrame: frame % (fps * 2) === 0 });
          } finally {
            videoFrame.close();
          }

          if (frame % 3 === 0 || frame === totalFrames - 1) {
            onProgress({
              frame: frame + 1,
              totalFrames,
              percent: Math.round(((frame + 1) / totalFrames) * 95),
              engine: 'WebCodecs H.264',
              phase: 'rendering',
            });
            await new Promise((r) => setTimeout(r, 0));
          }
        }

        onProgress({ frame: totalFrames, totalFrames, percent: 98, engine: 'WebCodecs H.264', phase: 'finalizing' });
        await encoder.flush();
        if (encoderError) throw encoderError;
        encoder.close();
        encoder = null;
        muxer.finalize();

        const blob = new Blob([target.buffer], { type: 'video/mp4' });
        if (blob.size === 0) {
          throw new Error('Generated MP4 buffer was empty.');
        }

        onProgress({ frame: totalFrames, totalFrames, percent: 100, engine: 'WebCodecs H.264', phase: 'done' });
        clientLogger.info('video-export', 'WebCodecs MP4 export complete', {
          codec,
          sizeBytes: blob.size,
          totalFrames,
        });
        return {
          blob,
          format: 'MP4',
          extension: 'mp4',
          resolution: resolutionLabel,
          fps,
          durationSec,
          engine: 'WebCodecs H.264',
        };
      } catch (err) {
        if (encoder) {
          try {
            encoder.close();
          } catch {
            // ignore close error
          }
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          clientLogger.info('video-export', 'Export cancelled by user');
          throw err;
        }
        clientLogger.warn('video-export', `WebCodecs codec ${codec} failed, trying fallback`, { error: err });
      }
    }
  }

  // Fallback: MediaRecorder WebM capture
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    throw new Error('This browser does not support WebCodecs or MediaRecorder video export. Please use Timeline JSON export.');
  }

  const mimeType = MEDIARECORDER_MIMES.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const engine = 'MediaRecorder WebM';
  onProgress({ frame: 0, totalFrames, percent: 2, engine, phase: 'preparing' });

  const stream = canvas.captureStream(fps);
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: options.resolution === '1080p' ? 6_000_000 : 3_200_000,
    });
  } catch (mimeErr) {
    clientLogger.warn('video-export', `MediaRecorder rejected mimeType "${mimeType}", using browser default`, {
      error: mimeErr,
    });
    recorder = new MediaRecorder(stream);
  }
  const actualMime = recorder.mimeType || mimeType || 'video/webm';

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = (ev) => reject(new Error(`MediaRecorder error: ${String((ev as any)?.error?.message || 'unknown')}`));
  });
  // Ensure teardown errors during abort/cancel never surface as unhandled rejections
  stopped.catch(() => {});

  recorder.start(250);
  const startWall = performance.now();

  try {
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (signal?.aborted) {
          reject(new DOMException('Export cancelled', 'AbortError'));
          return;
        }
        const elapsed = (performance.now() - startWall) / 1000;
        const clampedT = Math.min(durationSec, elapsed);
        const active = findActiveSlideAtTime(project.slides, clampedT);
        if (active.slide) {
          renderStudioFrame(ctx, width, height, project, active.slide, active.localTime, active.progress, clampedT);
        }
        const frame = Math.min(totalFrames, Math.floor(clampedT * fps));
        onProgress({
          frame,
          totalFrames,
          percent: Math.round((clampedT / durationSec) * 96),
          engine,
          phase: 'rendering',
        });

        if (elapsed >= durationSec) {
          resolve();
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    });
  } finally {
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    stream.getTracks().forEach((t) => t.stop());
  }

  onProgress({ frame: totalFrames, totalFrames, percent: 99, engine, phase: 'finalizing' });
  await stopped;

  const blob = new Blob(chunks, { type: actualMime });
  if (blob.size === 0) {
    throw new Error('Recorded video buffer was empty.');
  }

  onProgress({ frame: totalFrames, totalFrames, percent: 100, engine, phase: 'done' });
  clientLogger.info('video-export', 'MediaRecorder WebM export complete', {
    mimeType: actualMime,
    sizeBytes: blob.size,
  });
  return {
    blob,
    format: 'WebM',
    extension: 'webm',
    resolution: resolutionLabel,
    fps,
    durationSec,
    engine,
  };
}

export function downloadBlob(blob: Blob, filename: string) {
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    clientLogger.error('download', `Failed to trigger download for ${filename}`, { error: err });
    throw err;
  }
}
