import { useState } from 'react';
import {
  AddRegular,
  TextTRegular,
  WindowRegular,
  FlashRegular,
  DataBarVerticalRegular,
  SparkleRegular,
  EyeRegular,
  EyeOffRegular,
  DeleteRegular,
  MoreHorizontalRegular,
} from '@fluentui/react-icons';
import { motion, AnimatePresence } from 'framer-motion';
import type { SlideData, SlideElement } from '../types/studio';

interface StoryboardPanelProps {
  slides: SlideData[];
  activeSlideId: string | null;
  brandColors: string[];
  onSelectSlide: (slideId: string) => void;
  onOpenUpload: () => void;
  onToggleElement: (slideId: string, elementId: string) => void;
  onDeleteSlide: (slideId: string) => void;
}

function SlideMiniThumb({ slide, colors }: { slide: SlideData; colors: string[] }) {
  const [imgFailed, setImgFailed] = useState(false);
  const c1 = colors[0] || '#EC4899';
  const c2 = colors[1] || '#8B5CF6';
  const c3 = colors[4] || '#38BDF8';

  if (slide.mediaUrl && slide.sceneRole === 'reveal' && !imgFailed) {
    return (
      <div
        className="w-[62px] h-[38px] rounded-md overflow-hidden border border-slate-200/80 dark:border-slate-600/60 shrink-0 relative flex items-center justify-center"
        style={{ background: `linear-gradient(135deg, ${c1}14, ${c2}18, ${c3}20)` }}
      >
        <div className="w-[48px] h-[28px] rounded bg-white shadow-xs flex items-center justify-between px-1 overflow-hidden">
          <div className="flex flex-col gap-0.5 w-1/2">
            <div className="h-[2px] w-full rounded bg-slate-700" />
            <div className="h-[2px] w-3/4 rounded bg-slate-400" />
            <div className="h-[3px] w-3 rounded mt-0.5" style={{ background: c1 }} />
          </div>
          <img
            key={slide.mediaUrl}
            src={slide.mediaUrl}
            alt={slide.title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-[20px] h-[20px] object-contain rounded-full"
            style={{
              filter: 'contrast(1.06) saturate(1.12)',
              maskImage: 'radial-gradient(circle, black 55%, transparent 88%)',
              WebkitMaskImage: 'radial-gradient(circle, black 55%, transparent 88%)',
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-[62px] h-[38px] rounded-md border border-slate-200/80 dark:border-slate-600/60 shrink-0 p-1 flex flex-col justify-between overflow-hidden"
      style={{
        background: `linear-gradient(135deg, ${c1}18 0%, ${c2}1c 52%, ${c3}22 100%)`,
      }}
    >
      {slide.sceneRole === 'architecture' ? (
        <div className="grid grid-cols-2 gap-0.5 h-full">
          <div className="rounded-[2px] bg-white/90" />
          <div className="rounded-[2px] bg-white/80" />
          <div className="rounded-[2px] bg-white/75" />
          <div className="rounded-[2px] bg-white/90" />
        </div>
      ) : slide.sceneRole === 'metrics' ? (
        <div className="flex items-end gap-0.5 h-full px-0.5">
          {[32, 48, 42, 76, 92].map((h, i) => (
            <div
              key={i}
              className="flex-1 rounded-t-[2px]"
              style={{ height: `${h}%`, background: i > 2 ? c1 : c2, opacity: 0.45 + i * 0.12 }}
            />
          ))}
        </div>
      ) : slide.sceneRole === 'cta' ? (
        <div className="flex items-center justify-center gap-1 h-full">
          <div className="w-2.5 h-2.5 rounded-full" style={{ background: `linear-gradient(135deg, ${c1}, ${c2})` }} />
          <div className="h-[3px] w-7 rounded-full bg-slate-800/75" />
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center gap-0.5 h-full px-1">
          <div className="h-[3px] w-4/5 rounded-full bg-slate-800/75" />
          <div className="h-[2px] w-3/5 rounded-full" style={{ background: c2, opacity: 0.65 }} />
        </div>
      )}
    </div>
  );
}

function elementIcon(type: SlideElement['type']) {
  switch (type) {
    case 'title':
      return <TextTRegular className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />;
    case 'mockup':
      return <WindowRegular className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />;
    case 'cards':
      return <FlashRegular className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />;
    case 'metric':
      return <DataBarVerticalRegular className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />;
    case 'logo':
      return <SparkleRegular className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />;
    default:
      return <TextTRegular className="w-3.5 h-3.5 shrink-0 text-slate-400" />;
  }
}

export function StoryboardPanel({
  slides,
  activeSlideId,
  brandColors,
  onSelectSlide,
  onOpenUpload,
  onToggleElement,
  onDeleteSlide,
}: StoryboardPanelProps) {
  return (
    <section className="zm-panel rounded-[22px] flex flex-col min-h-0 h-full overflow-hidden">
      <div className="px-3.5 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 leading-tight">
          <h2 className="text-[13.5px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Storyboard
          </h2>
          <p className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            ({slides.length} {slides.length === 1 ? 'Slide' : 'Slides'})
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenUpload}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-white dark:bg-slate-800/90 border border-slate-200/90 dark:border-slate-600/80 text-slate-700 dark:text-slate-200 hover:border-purple-400/70 hover:text-purple-600 dark:hover:text-pink-300 transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
        >
          <AddRegular className="w-3 h-3" />
          <span>Add Slide / PPT</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto zm-scroll px-2.5 pb-2.5 space-y-2">
        {slides.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 p-5 text-center">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
              No slides yet. Upload a PowerPoint deck or generate a sample .pptx deck.
            </p>
            <button
              type="button"
              onClick={onOpenUpload}
              className="zm-brand-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
            >
              Upload .pptx
            </button>
          </div>
        ) : (
          slides.map((slide, idx) => {
            const isActive = slide.id === activeSlideId;
            return (
              <div
                key={slide.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectSlide(slide.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSlide(slide.id);
                  }
                }}
                className={`group w-full text-left rounded-2xl px-2.5 py-2 transition-all duration-150 cursor-pointer ${
                  isActive
                    ? 'zm-active-card'
                    : 'bg-white/70 dark:bg-slate-800/45 border border-slate-200/80 dark:border-slate-700/60 hover:bg-white dark:hover:bg-slate-800/80 hover:border-purple-300/60'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-0.5">
                  <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  {isActive && slides.length > 1 ? (
                    <button
                      type="button"
                      title="Delete slide"
                      aria-label="Delete slide"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSlide(slide.id);
                      }}
                      className="p-0.5 rounded text-slate-400 opacity-60 hover:opacity-100 hover:text-rose-500 transition-all cursor-pointer"
                    >
                      <DeleteRegular className="w-3 h-3" />
                    </button>
                  ) : (
                    <MoreHorizontalRegular className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1 leading-snug">
                    <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {slide.title}
                    </div>
                    <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                      {slide.durationSec.toFixed(1)}s
                    </div>
                    <div className="text-[10px] font-medium text-slate-400 dark:text-slate-500 truncate">
                      {slide.motionType}
                    </div>
                  </div>

                  <SlideMiniThumb slide={slide} colors={brandColors} />
                </div>

                {/* Expandable extracted elements list for active card */}
                <AnimatePresence initial={false}>
                  {isActive && slide.elements.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/60 space-y-1">
                        {slide.elements.map((el) => (
                          <div
                            key={el.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleElement(slide.id, el.id);
                            }}
                            className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border text-[11px] transition-all cursor-pointer ${
                              el.visible
                                ? 'bg-slate-50/90 dark:bg-slate-900/55 border-slate-200/80 dark:border-slate-700/70 text-slate-700 dark:text-slate-200'
                                : 'bg-slate-100/40 dark:bg-slate-900/25 border-slate-200/40 dark:border-slate-700/40 text-slate-400 line-through opacity-70'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {elementIcon(el.type)}
                              <span className="truncate font-medium">{el.label}</span>
                            </div>
                            <button
                              type="button"
                              aria-label={el.visible ? `Hide ${el.label}` : `Show ${el.label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleElement(slide.id, el.id);
                              }}
                              className="p-0.5 rounded text-slate-400 hover:text-purple-600 transition-colors cursor-pointer shrink-0"
                            >
                              {el.visible ? (
                                <EyeRegular className="w-3 h-3" />
                              ) : (
                                <EyeOffRegular className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
