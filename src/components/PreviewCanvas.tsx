import { useEffect, useRef, useState } from 'react';
import {
  PlayFilled,
  PauseFilled,
  PreviousFilled,
  NextFilled,
} from '@fluentui/react-icons';
import type { Project } from '../types/studio';
import {
  findActiveSlideAtTime,
  getLogicalDimensions,
  renderStudioFrame,
  subscribeImageLoad,
} from '../lib/canvasRenderer';

interface PreviewCanvasProps {
  project: Project;
  currentTime: number;
  totalDuration: number;
  isPlaying: boolean;
  measuredFps: number;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onPrevScene: () => void;
  onNextScene: () => void;
}

function formatTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.floor((rem - whole) * 100);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function PreviewCanvas({
  project,
  currentTime,
  totalDuration,
  isPlaying,
  measuredFps,
  onTogglePlay,
  onSeek,
  onPrevScene,
  onNextScene,
}: PreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [imageTick, setImageTick] = useState(0);
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 640, h: 360 });

  const active = findActiveSlideAtTime(project.slides, currentTime);
  const ratio = project.settings.aspectRatio;
  const dims = getLogicalDimensions(ratio, '720p');
  const targetAspect = ratio === '16:9' ? 16 / 9 : ratio === '9:16' ? 9 / 16 : 1;

  // Trigger instant redraw when async prism / PPTX images finish loading
  useEffect(() => {
    return subscribeImageLoad(() => setImageTick((t) => t + 1));
  }, []);

  // Measure available container space so the canvas strictly preserves 16:9 / 9:16 / 1:1 with zero squish!
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const recompute = () => {
      const availW = Math.max(120, el.clientWidth - 4);
      const availH = Math.max(100, el.clientHeight - 4);
      let w = availW;
      let h = w / targetAspect;
      if (h > availH) {
        h = availH;
        w = h * targetAspect;
      }
      setBoxSize({ w: Math.round(w), h: Math.round(h) });
    };

    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [targetAspect]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active.slide) return;
    if (canvas.width !== dims.width || canvas.height !== dims.height) {
      canvas.width = dims.width;
      canvas.height = dims.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderStudioFrame(
      ctx,
      dims.width,
      dims.height,
      project,
      active.slide,
      active.localTime,
      active.progress,
      currentTime
    );
  }, [project, active.slide, active.localTime, active.progress, currentTime, dims.width, dims.height, imageTick]);

  const fpsDisplay = isPlaying
    ? Math.max(1, Math.min(120, Math.round(measuredFps || 60)))
    : 60;
  const currentFrame = Math.min(Math.round(totalDuration * 60), Math.floor(currentTime * 60));
  const totalFrames = Math.max(1, Math.round(totalDuration * 60));
  const progressPct = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;

  return (
    <section className="zm-panel rounded-[22px] p-4 flex flex-col min-h-0 flex-1 overflow-hidden">
      {/* Viewport header */}
      <div className="flex items-center justify-between gap-3 mb-2.5 shrink-0">
        <h2 className="text-[14px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
          {active.slide
            ? `Scene ${String(active.index + 1).padStart(2, '0')}: ${active.slide.title} `
            : 'Viewport Preview'}
          {active.slide && (
            <span className="font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              ({active.startSec.toFixed(1)}s - {active.endSec.toFixed(1)}s)
            </span>
          )}
        </h2>

        <div className="px-2.5 py-1 rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 text-[11px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap shrink-0">
          {dims.width}×{dims.height} · {ratio}
        </div>
      </div>

      {/* Responsive live canvas area with seamless ambient gradient matching mockup */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 rounded-2xl overflow-hidden flex items-center justify-center relative border border-white/85 dark:border-slate-700/55 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.65)] bg-gradient-to-br from-[#F6DFEE] via-[#ECE6FC] to-[#D4EBFA] dark:from-slate-900 dark:via-purple-950/60 dark:to-slate-900"
      >
        <div
          className="relative flex items-center justify-center"
          style={{ width: `${boxSize.w}px`, height: `${boxSize.h}px` }}
        >
          <canvas
            ref={canvasRef}
            onClick={onTogglePlay}
            className="w-full h-full block cursor-pointer"
          />
        </div>
      </div>

      {/* Scrubber bar matching mockup */}
      <div className="mt-2.5 px-0.5 shrink-0">
        <div
          className="relative h-3.5 flex items-center cursor-pointer group"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
            onSeek(frac * totalDuration);
          }}
        >
          <div className="w-full h-[3.5px] rounded-full bg-slate-200/90 dark:bg-slate-700/80 overflow-hidden">
            <div
              className="h-full rounded-full"
              style={{
                width: `${progressPct}%`,
                background: 'linear-gradient(90deg, #EC4899 0%, #A855F7 55%, #8B5CF6 100%)',
              }}
            />
          </div>
          <div
            className="absolute w-3 h-3 rounded-full bg-gradient-to-br from-pink-500 to-purple-600 border-2 border-white shadow-md -translate-x-1/2 pointer-events-none transition-transform group-hover:scale-115"
            style={{ left: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Clean transport controls row matching mockup */}
      <div className="mt-1 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            title="Previous scene"
            aria-label="Previous scene"
            onClick={onPrevScene}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-700/50 transition-colors cursor-pointer"
          >
            <PreviousFilled className="w-4 h-4" />
          </button>

          <button
            type="button"
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
            onClick={onTogglePlay}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-900 dark:text-white hover:bg-slate-200/50 dark:hover:bg-slate-700/50 transition-colors cursor-pointer"
          >
            {isPlaying ? <PauseFilled className="w-[18px] h-[18px]" /> : <PlayFilled className="w-[18px] h-[18px]" />}
          </button>

          <button
            type="button"
            title="Next scene"
            aria-label="Next scene"
            onClick={onNextScene}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-700/50 transition-colors cursor-pointer"
          >
            <NextFilled className="w-4 h-4" />
          </button>

          <div className="ml-2 text-[12.5px] font-semibold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
            {formatTime(currentTime)}
            <span className="text-slate-400 dark:text-slate-500 font-medium"> / {formatTime(totalDuration)}</span>
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-2 text-[11.5px] font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
          <span>
            {currentFrame} / {totalFrames} frames
          </span>
          <span aria-hidden="true">·</span>
          <span>{fpsDisplay} FPS (Client GPU)</span>
        </div>
      </div>
    </section>
  );
}
