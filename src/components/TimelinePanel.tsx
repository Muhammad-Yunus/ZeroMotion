import { useMemo, useState } from 'react';
import { ArrowSwapRegular } from '@fluentui/react-icons';
import type { AudioConfig, SlideData, TransitionType } from '../types/studio';
import { computeBeatTimes, generateSynthEnvelope } from '../lib/audioEngine';
import { ToggleSwitch } from './ToggleSwitch';

interface TimelinePanelProps {
  slides: SlideData[];
  activeSlideId: string | null;
  currentTime: number;
  totalDuration: number;
  audio: AudioConfig;
  onSelectSlide: (slideId: string) => void;
  onSeek: (timeSec: number) => void;
  onUpdateDuration: (slideId: string, nextSec: number) => void;
  onCycleTransition: (slideId: string, next: TransitionType) => void;
  onReorderSlides: (fromId: string, toId: string) => void;
  onToggleAutoBeatSync: (next: boolean) => void;
}

const TRANSITION_ORDER: TransitionType[] = ['cross-zoom', 'spring-slide', 'morph-fade', 'kinetic-wipe'];
const TRANSITION_LABEL: Record<TransitionType, string> = {
  'cross-zoom': 'Cross Zoom',
  'spring-slide': 'Spring Slide',
  'morph-fade': 'Morph Fade',
  'kinetic-wipe': 'Kinetic Wipe',
};

export function TimelinePanel({
  slides,
  activeSlideId,
  currentTime,
  totalDuration,
  audio,
  onSelectSlide,
  onSeek,
  onUpdateDuration,
  onCycleTransition,
  onReorderSlides,
  onToggleAutoBeatSync,
}: TimelinePanelProps) {
  const [dragSlideId, setDragSlideId] = useState<string | null>(null);

  const waveform = useMemo(() => {
    if (audio.customAudioUrl && audio.customWaveformPeaks && audio.customWaveformPeaks.length > 0) {
      return audio.customWaveformPeaks;
    }
    return generateSynthEnvelope(audio.trackId, audio.bpm, Math.max(4, totalDuration), 116);
  }, [audio.customAudioUrl, audio.customWaveformPeaks, audio.trackId, audio.bpm, totalDuration]);

  const beatTimes = useMemo(
    () => computeBeatTimes(audio.bpm, Math.max(4, totalDuration)),
    [audio.bpm, totalDuration]
  );

  const playheadPct = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;

  return (
    <section className="zm-panel rounded-[22px] px-3.5 py-2.5 shrink-0 flex flex-col gap-2">
      {/* Row 1: Header */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100">Slide Blocks</span>
        <span className="text-[10.5px] font-medium text-slate-400 dark:text-slate-500">
          Compact & functional
        </span>
      </div>

      {/* Row 1: Slide Blocks */}
      <div className="flex items-center gap-1 overflow-x-auto zm-scroll">
        {slides.map((slide, idx) => {
          const isActive = slide.id === activeSlideId;
          const widthWeight = Math.max(98, Math.round(slide.durationSec * 31));
          return (
            <div key={slide.id} className="flex items-center gap-1 shrink-0">
              <div
                draggable
                onDragStart={() => setDragSlideId(slide.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragSlideId && dragSlideId !== slide.id) {
                    onReorderSlides(dragSlideId, slide.id);
                  }
                  setDragSlideId(null);
                }}
                onClick={() => onSelectSlide(slide.id)}
                style={{ width: `${widthWeight}px` }}
                className={`group relative rounded-xl px-2.5 py-1.5 transition-all cursor-pointer select-none ${
                  isActive
                    ? 'zm-active-card'
                    : 'bg-white/75 dark:bg-slate-800/55 border border-slate-200/80 dark:border-slate-700/70 hover:border-purple-300/80'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Slide {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      title="Shorten 0.5s"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateDuration(slide.id, Math.max(1.5, Number((slide.durationSec - 0.5).toFixed(1))));
                      }}
                      className="w-3.5 h-3.5 rounded bg-slate-200/90 dark:bg-slate-700 text-[9px] font-bold flex items-center justify-center hover:bg-purple-200 dark:hover:bg-purple-900 cursor-pointer"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      title="Extend 0.5s"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateDuration(slide.id, Math.min(12, Number((slide.durationSec + 0.5).toFixed(1))));
                      }}
                      className="w-3.5 h-3.5 rounded bg-slate-200/90 dark:bg-slate-700 text-[9px] font-bold flex items-center justify-center hover:bg-purple-200 dark:hover:bg-purple-900 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                  {slide.durationSec.toFixed(1)}s
                </div>
              </div>

              {idx < slides.length - 1 && (
                <button
                  type="button"
                  title={`Transition: ${TRANSITION_LABEL[slide.transition]} (click to cycle)`}
                  onClick={() => {
                    const nextIdx = (TRANSITION_ORDER.indexOf(slide.transition) + 1) % TRANSITION_ORDER.length;
                    onCycleTransition(slide.id, TRANSITION_ORDER[nextIdx]);
                  }}
                  className="w-5 h-5 rounded-md bg-white/80 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-center text-slate-400 dark:text-slate-400 hover:text-purple-600 hover:border-purple-300 transition-colors cursor-pointer shrink-0"
                >
                  <ArrowSwapRegular className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Slim purple timeline progress connector matching mockup */}
      <div
        className="relative h-2 flex items-center cursor-pointer"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
          onSeek(frac * totalDuration);
        }}
      >
        <div className="w-full h-[2.5px] rounded-full bg-slate-200/80 dark:bg-slate-700/70 overflow-hidden">
          <div
            className="h-full rounded-full"
            style={{
              width: `${playheadPct}%`,
              background: 'linear-gradient(90deg, #EC4899 0%, #8B5CF6 100%)',
            }}
          />
        </div>
        <div
          className="absolute w-2.5 h-2.5 rounded-full bg-gradient-to-br from-pink-500 to-purple-600 border-[1.5px] border-white shadow -translate-x-1/2 pointer-events-none"
          style={{ left: `${playheadPct}%` }}
        />
      </div>

      {/* Row 2: Audio Track Waveform & Auto Beat Sync */}
      <div className="rounded-xl bg-white/65 dark:bg-slate-900/55 border border-slate-200/75 dark:border-slate-700/60 px-3 py-1.5">
        <div className="flex items-center justify-between gap-2 mb-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-300 truncate tabular-nums">
            Track: <span className="font-semibold text-slate-700 dark:text-slate-100">{audio.trackName}</span>
            <span className="text-slate-400"> · {audio.bpm} BPM</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">Auto Beat Sync</span>
            <ToggleSwitch
              checked={audio.autoBeatSync}
              onChange={onToggleAutoBeatSync}
              label="Auto Beat Sync"
            />
          </div>
        </div>

        {/* Thinner crisp waveform bars matching mockup */}
        <div
          className="relative h-8 flex items-center gap-[2px] cursor-pointer overflow-visible"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
            onSeek(frac * totalDuration);
          }}
        >
          {audio.autoBeatSync &&
            beatTimes.slice(0, 60).map((bt, idx) => {
              const pct = totalDuration > 0 ? (bt / totalDuration) * 100 : 0;
              if (pct <= 0 || pct >= 100) return null;
              return (
                <div
                  key={idx}
                  className="absolute top-0 bottom-0 w-px bg-purple-400/15 pointer-events-none"
                  style={{ left: `${pct}%` }}
                />
              );
            })}

          {waveform.map((amp, i) => {
            const pct = (i / Math.max(1, waveform.length - 1)) * 100;
            const passed = pct <= playheadPct;
            return (
              <div
                key={i}
                className="flex-1 rounded-full transition-colors duration-100"
                style={{
                  height: `${Math.max(18, Math.round(amp * 100))}%`,
                  minWidth: '1.5px',
                  background: passed
                    ? 'linear-gradient(180deg, #EC4899 0%, #A855F7 100%)'
                    : 'rgba(139, 92, 246, 0.2)',
                }}
              />
            );
          })}

          {/* Crisp playhead vertical needle + dot */}
          <div
            className="absolute -top-1 -bottom-0.5 w-[1.5px] bg-gradient-to-b from-pink-500 to-purple-600 pointer-events-none"
            style={{ left: `${playheadPct}%` }}
          >
            <span className="absolute -top-1 -left-[3px] w-2 h-2 rounded-full bg-purple-600 border border-white shadow-xs" />
          </div>
        </div>
      </div>
    </section>
  );
}
