import { useRef, useState } from 'react';
import {
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
} from '@fluentui/react-components';
import {
  ArrowDownloadRegular,
  CheckmarkCircleFilled,
  DismissRegular,
  DocumentCodeRegular,
  VideoRegular,
} from '@fluentui/react-icons';
import type { Project } from '../types/studio';
import { downloadBlob, exportProjectVideo, type ExportProgress, type ExportResult } from '../lib/videoExporter';
import { studioApi } from '../lib/api';
import { clientLogger } from '../lib/clientLogger';

interface ExportModalProps {
  open: boolean;
  project: Project;
  onClose: () => void;
  onExportComplete: () => void;
}

export function ExportModal({ open, project, onClose, onExportComplete }: ExportModalProps) {
  const [resolution, setResolution] = useState<'1080p' | '720p'>('1080p');
  const [fps, setFps] = useState<30 | 60>(60);
  const [running, setRunning] = useState(false);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [serverNote, setServerNote] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const totalDuration = project.slides.reduce((acc, s) => acc + s.durationSec, 0);

  const handleStartExport = async () => {
    setError(null);
    setResult(null);
    setServerNote(null);
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await exportProjectVideo(
        project,
        { resolution, fps },
        (p) => setProgress(p),
        controller.signal
      );
      setResult(res);

      const safeName = `${project.name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'ZeroMotion'}_${resolution}_${fps}fps.${res.extension}`;
      downloadBlob(res.blob, safeName);

      try {
        await studioApi.recordExport({
          projectId: project.id,
          projectName: project.fileName,
          format: res.format,
          resolution: res.resolution,
          fps: res.fps,
          durationSec: Number(res.durationSec.toFixed(2)),
          fileSizeBytes: res.blob.size,
          engine: res.engine,
          status: 'Completed',
        });
        onExportComplete();
      } catch (logErr) {
        clientLogger.warn('export-modal', 'Video downloaded, but failed to record export log in SQLite', {
          error: logErr,
        });
        setServerNote('Video downloaded successfully, though saving the entry to Export History failed.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Export cancelled.');
      } else {
        clientLogger.error('export-modal', 'Video export failed', { error: err });
        setError(err instanceof Error ? err.message : 'Video export failed.');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleServerTimeline = async () => {
    if (timelineBusy) return;
    setError(null);
    setServerNote(null);
    setTimelineBusy(true);
    try {
      const resp = await studioApi.requestServerRender(project.id, resolution, fps);
      const blob = new Blob([JSON.stringify(resp.timelineSpec, null, 2)], { type: 'application/json' });
      downloadBlob(blob, `${project.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_render_timeline.json`);
      setServerNote(resp.message);
      onExportComplete();
    } catch (err) {
      clientLogger.error('export-modal', 'Server timeline export failed', { error: err });
      setError(err instanceof Error ? err.message : 'Failed to build render timeline.');
    } finally {
      setTimelineBusy(false);
    }
  };

  const handleClose = () => {
    if (running) {
      abortRef.current?.abort();
    }
    setProgress(null);
    setResult(null);
    setError(null);
    setServerNote(null);
    onClose();
  };

  const totalFrames = Math.max(1, Math.round(totalDuration * fps));
  const outputDims = (() => {
    const base = resolution === '1080p' ? 1080 : 720;
    const ratio = project.settings.aspectRatio;
    if (ratio === '9:16') return `${base}×${Math.round((base * 16) / 9)}`;
    if (ratio === '1:1') return `${base}×${base}`;
    return `${Math.round((base * 16) / 9)}×${base}`;
  })();

  return (
    <Dialog open={open} onOpenChange={(_, data) => !data.open && handleClose()}>
      <DialogSurface className="!rounded-3xl !max-w-[540px] !w-[calc(100%-2rem)] !p-6 !overflow-hidden">
        <DialogBody className="!block !space-y-5">
          <DialogTitle
            className="!text-[18px] !font-bold !leading-snug !text-slate-900 dark:!text-slate-100 !pr-8"
            action={
              <button
                type="button"
                aria-label="Close"
                onClick={handleClose}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <DismissRegular className="w-4.5 h-4.5" />
              </button>
            }
          >
            Export Launch Video
          </DialogTitle>

          <DialogContent className="!p-0 !m-0 space-y-4">
            {/* Summary strip */}
            <div className="rounded-2xl bg-gradient-to-br from-pink-50/90 via-purple-50/80 to-sky-50/90 dark:from-slate-800 dark:to-purple-950/30 border border-slate-200/80 dark:border-slate-700/60 p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl zm-brand-btn flex items-center justify-center text-white shrink-0 shadow-xs">
                  <VideoRegular className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {project.fileName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {project.slides.length} scenes · {totalDuration.toFixed(1)}s · {project.settings.aspectRatio}
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white/80 dark:bg-slate-900/60 border border-purple-200/60 dark:border-purple-700/50 text-purple-600 dark:text-pink-300 whitespace-nowrap shrink-0">
                100% On-Device
              </span>
            </div>

            {/* Resolution & FPS Selectors */}
            {!running && !result && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Resolution
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60">
                      {(['1080p', '720p'] as const).map((res) => (
                        <button
                          key={res}
                          type="button"
                          onClick={() => setResolution(res)}
                          className={`h-8 rounded-lg text-xs font-semibold cursor-pointer transition-all ${
                            resolution === res
                              ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-pink-300 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {res}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Frame Rate
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700/60">
                      {([60, 30] as const).map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setFps(rate)}
                          className={`h-8 rounded-lg text-xs font-semibold tabular-nums cursor-pointer transition-all ${
                            fps === rate
                              ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-pink-300 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {rate} FPS
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11.5px] text-slate-500 dark:text-slate-400 px-1 tabular-nums">
                  <span>Output: {outputDims} · MP4 / WebM</span>
                  <span>{totalFrames} frames total</span>
                </div>
              </div>
            )}

            {/* Progress panel */}
            {progress && (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    {result && <CheckmarkCircleFilled className="w-4 h-4 text-emerald-500 shrink-0" />}
                    {result
                      ? `Rendered ${result.format} (${(result.blob.size / (1024 * 1024)).toFixed(2)} MB)`
                      : `${progress.engine} · ${progress.phase}`}
                  </span>
                  <span className="tabular-nums text-purple-600 dark:text-pink-300">
                    {progress.percent}%
                  </span>
                </div>

                <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-150"
                    style={{
                      width: `${progress.percent}%`,
                      background: 'linear-gradient(90deg, #EC4899 0%, #8B5CF6 100%)',
                    }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>
                    Frame {progress.frame} / {progress.totalFrames}
                  </span>
                  <span>
                    {resolution} · {fps} FPS
                  </span>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            {serverNote && (
              <div className="rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 px-3 py-2.5 text-xs font-medium text-sky-700 dark:text-sky-300">
                {serverNote}
              </div>
            )}
          </DialogContent>

          <DialogActions
            fluid
            className="!flex !flex-wrap !items-center !justify-between !gap-2.5 !w-full !pt-4 !mt-5 border-t border-slate-200/80 dark:border-slate-700/60"
          >
            <button
              type="button"
              disabled={running || timelineBusy}
              onClick={handleServerTimeline}
              className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <DocumentCodeRegular className="w-4 h-4 shrink-0" />
              <span>{timelineBusy ? 'Building JSON...' : 'Export Timeline JSON'}</span>
            </button>

            <div className="flex items-center gap-2 ml-auto shrink-0">
              <button
                type="button"
                onClick={handleClose}
                className="h-9 inline-flex items-center justify-center px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {running ? 'Cancel' : 'Close'}
              </button>
              {result ? (
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      result.blob,
                      `${project.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_${resolution}_${fps}fps.${result.extension}`
                    )
                  }
                  className="zm-brand-btn h-9 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ArrowDownloadRegular className="w-4 h-4 shrink-0" />
                  <span>Download Again</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={running || project.slides.length === 0}
                  onClick={handleStartExport}
                  className="zm-brand-btn h-9 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <ArrowDownloadRegular className="w-4 h-4 shrink-0" />
                  <span>{running ? 'Rendering...' : 'Render Video'}</span>
                </button>
              )}
            </div>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
