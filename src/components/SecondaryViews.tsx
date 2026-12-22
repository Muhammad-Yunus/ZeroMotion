import { useRef, useState } from 'react';
import {
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowDownloadRegular,
  ArrowUploadRegular,
  DeleteRegular,
  DismissRegular,
  SlideLayoutRegular,
  ImageRegular,
  MusicNote2Regular,
  HistoryRegular,
  SparkleRegular,
} from '@fluentui/react-icons';
import type { ExportLog, MediaAsset, Project } from '../types/studio';
import { studioApi } from '../lib/api';
import { clientLogger } from '../lib/clientLogger';
import { downloadBlob } from '../lib/videoExporter';
import { ToggleSwitch } from './ToggleSwitch';

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ProjectsView({
  projects,
  activeProjectId,
  onSelectProject,
  onDeleteProject,
  onOpenUpload,
  onGenerateSamplePptx,
}: {
  projects: Project[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onOpenUpload: () => void;
  onGenerateSamplePptx: () => void;
}) {
  return (
    <section className="zm-panel rounded-[22px] p-6 flex-1 min-h-0 overflow-y-auto zm-scroll">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Projects</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Stored locally in SQLite · Click any deck to open it in the studio storyboard
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onGenerateSamplePptx}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-800/70 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-purple-400 cursor-pointer"
          >
            <SparkleRegular className="w-4 h-4 text-purple-500" />
            <span>Generate Sample .pptx</span>
          </button>
          <button
            type="button"
            onClick={onOpenUpload}
            className="zm-brand-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
          >
            <AddRegular className="w-4 h-4" />
            <span>Import .pptx</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {projects.map((p) => {
          const isCurrent = p.id === activeProjectId;
          const totalDur = p.slides.reduce((a, s) => a + s.durationSec, 0);
          return (
            <div
              key={p.id}
              onClick={() => onSelectProject(p.id)}
              className={`rounded-2xl p-4 cursor-pointer transition-all ${
                isCurrent
                  ? 'zm-active-card'
                  : 'bg-white/75 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 hover:border-purple-300'
              }`}
            >
              <div className="h-24 rounded-xl mb-3 flex items-center justify-center border border-white/70 dark:border-slate-700/50"
                style={{
                  background: `linear-gradient(135deg, ${p.settings.brand.colors[0] || '#EC4899'}26, ${p.settings.brand.colors[1] || '#8B5CF6'}24, ${p.settings.brand.colors[4] || '#38BDF8'}28)`,
                }}
              >
                <SlideLayoutRegular className="w-8 h-8 text-purple-600/80 dark:text-pink-300/80" />
              </div>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    {p.fileName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                    {p.slides.length} slides · {totalDur.toFixed(1)}s · {p.settings.aspectRatio}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Delete project"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteProject(p.id);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  <DeleteRegular className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function MediaAssetsView({
  assets,
  onUploadAsset,
  onApplyToActiveSlide,
}: {
  assets: MediaAsset[];
  onUploadAsset: (file: File) => Promise<void>;
  onApplyToActiveSlide: (url: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <section className="zm-panel rounded-[22px] p-6 flex-1 min-h-0 overflow-y-auto zm-scroll">
      <div className="flex items-center justify-between gap-3 mb-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">Media Assets</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Extracted PowerPoint images and uploaded media ready for scene mockups
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*,audio/*"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              await onUploadAsset(f);
            } catch (err) {
              clientLogger.error('media-assets', 'Asset upload handler failed', { error: err });
            }
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="zm-brand-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
        >
          <ArrowUploadRegular className="w-4 h-4" />
          <span>Upload Asset</span>
        </button>
      </div>

      {assets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 p-10 text-center text-sm text-slate-500">
          No extracted media assets yet. Upload a .pptx or add an image above.
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {assets.map((asset) => (
            <div
              key={asset.id}
              className="rounded-2xl overflow-hidden bg-white/80 dark:bg-slate-800/55 border border-slate-200/80 dark:border-slate-700/60"
            >
              <div className="aspect-[4/3] bg-slate-100 dark:bg-slate-900 flex items-center justify-center overflow-hidden">
                {asset.kind === 'image' ? (
                  <img
                    src={asset.url}
                    alt={asset.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <MusicNote2Regular className="w-10 h-10 text-purple-500" />
                )}
              </div>
              <div className="p-3">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  {asset.kind === 'image' ? (
                    <ImageRegular className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                  ) : (
                    <MusicNote2Regular className="w-3.5 h-3.5 text-pink-500 shrink-0" />
                  )}
                  <span className="truncate">{asset.name}</span>
                </div>
                <div className="flex items-center justify-between mt-1.5">
                  <span className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {formatBytes(asset.sizeBytes)}
                  </span>
                  {asset.kind === 'image' && (
                    <button
                      type="button"
                      onClick={() => onApplyToActiveSlide(asset.url)}
                      className="text-[10.5px] font-semibold text-purple-600 dark:text-pink-300 hover:underline cursor-pointer"
                    >
                      Use on Scene
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function ExportHistoryView({ logs }: { logs: ExportLog[] }) {
  return (
    <section className="zm-panel rounded-[22px] p-6 flex-1 min-h-0 overflow-y-auto zm-scroll">
      <div className="mb-5">
        <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <HistoryRegular className="w-5 h-5 text-purple-500" />
          <span>Export History</span>
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Every local MP4, WebM, and timeline render job logged to SQLite
        </p>
      </div>

      {logs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 p-10 text-center text-sm text-slate-500">
          No exports recorded yet. Click Export MP4 in the toolbar to render your first intro video.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-4">Deck</th>
                <th className="py-2.5 pr-4">Format</th>
                <th className="py-2.5 pr-4">Resolution</th>
                <th className="py-2.5 pr-4">FPS</th>
                <th className="py-2.5 pr-4">Duration</th>
                <th className="py-2.5 pr-4">Size</th>
                <th className="py-2.5 pr-4">Engine</th>
                <th className="py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-700/50 text-xs">
              {logs.map((log) => (
                <tr key={log.id} className="hover:bg-white/60 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-slate-100">
                    {log.projectName}
                  </td>
                  <td className="py-3 pr-4 font-medium text-slate-700 dark:text-slate-300">{log.format}</td>
                  <td className="py-3 pr-4 tabular-nums text-slate-600 dark:text-slate-400">{log.resolution}</td>
                  <td className="py-3 pr-4 tabular-nums text-slate-600 dark:text-slate-400">{log.fps}</td>
                  <td className="py-3 pr-4 tabular-nums text-slate-600 dark:text-slate-400">
                    {log.durationSec.toFixed(1)}s
                  </td>
                  <td className="py-3 pr-4 tabular-nums text-slate-600 dark:text-slate-400">
                    {formatBytes(log.fileSizeBytes)}
                  </td>
                  <td className="py-3 pr-4 text-slate-600 dark:text-slate-400">{log.engine}</td>
                  <td className="py-3 text-right font-semibold text-emerald-600 dark:text-emerald-400">
                    {log.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function SettingsView({
  darkMode,
  onToggleDark,
  health,
}: {
  darkMode: boolean;
  onToggleDark: (v: boolean) => void;
  health: { dbOk?: boolean; ffmpegAvailable: boolean; geminiConfigured: boolean } | null;
}) {
  const [logStatus, setLogStatus] = useState<string | null>(null);

  const handleDownloadLogs = async () => {
    setLogStatus('Collecting...');
    try {
      const server = await studioApi.fetchLogs(250).catch(() => ({ logs: [] }));
      const payload = {
        exportedAt: new Date().toISOString(),
        health,
        clientLogs: clientLogger.recent(),
        serverLogs: server.logs,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      downloadBlob(blob, `zeromotion-diagnostics-${new Date().toISOString().slice(0, 10)}.json`);
      setLogStatus(`Downloaded (${payload.clientLogs.length} client / ${payload.serverLogs.length} server)`);
    } catch (err) {
      clientLogger.error('settings', 'Failed to download trace logs', { error: err });
      setLogStatus('Failed to export logs');
    }
  };

  return (
    <section className="zm-panel rounded-[22px] p-6 flex-1 min-h-0 overflow-y-auto zm-scroll max-w-3xl">
      <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mb-1">Studio Settings</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
        Configure local workspace preferences and inspect rendering capabilities
      </p>

      <div className="space-y-4">
        <div className="flex items-center justify-between py-3 border-b border-slate-200/70 dark:border-slate-700/60">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Dark Workspace Theme</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Switch between frosted light glass and twilight slate</div>
          </div>
          <ToggleSwitch checked={darkMode} onChange={onToggleDark} label="Toggle dark mode" />
        </div>

        <div className="flex items-center justify-between py-3 border-b border-slate-200/70 dark:border-slate-700/60">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">SQLite Database</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {health?.dbOk === false
                ? 'Database health check reported an issue'
                : 'Persistent local storage for projects, slides, assets, and exports'}
            </div>
          </div>
          <span
            className={`text-xs font-semibold ${
              health?.dbOk === false ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {health?.dbOk === false ? 'Degraded' : 'Healthy'}
          </span>
        </div>

        <div className="flex items-center justify-between py-3 border-b border-slate-200/70 dark:border-slate-700/60">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Client-Side Video Encoder</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {typeof window !== 'undefined' && 'VideoEncoder' in window
                ? 'WebCodecs API available — direct H.264 MP4 muxing enabled'
                : 'Using MediaRecorder WebM fallback on this browser'}
            </div>
          </div>
          <span className="text-xs font-semibold text-purple-600 dark:text-pink-300">Active</span>
        </div>

        <div className="flex items-center justify-between py-3 border-b border-slate-200/70 dark:border-slate-700/60">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">AI Motion Director</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {health?.geminiConfigured
                ? 'Connected to Gemini for automated storyboard pacing and scene roles'
                : 'Local heuristic storyboard director active (no API key configured)'}
            </div>
          </div>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            {health?.geminiConfigured ? 'Gemini Ready' : 'Local Mode'}
          </span>
        </div>

        <div className="flex items-center justify-between py-3 border-b border-slate-200/70 dark:border-slate-700/60">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Server FFmpeg Fallback</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {health?.ffmpegAvailable
                ? 'FFmpeg binary detected for server timeline jobs'
                : 'Unavailable in sandbox — client GPU export and JSON timeline spec active'}
            </div>
          </div>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            {health?.ffmpegAvailable ? 'Available' : 'Fallback'}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4 py-3">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Diagnostic Trace Logs</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {logStatus ?? 'Export redacted client & server runtime logs for troubleshooting'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleDownloadLogs()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-800/70 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-purple-400 cursor-pointer shrink-0"
          >
            <ArrowDownloadRegular className="w-3.5 h-3.5" />
            <span>Download Logs</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function HelpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const shortcuts = [
    ['Space', 'Play / Pause timeline preview'],
    ['Left / Right Arrow', 'Jump to previous / next scene'],
    ['Ctrl / Cmd + Z', 'Undo last studio change'],
    ['Ctrl / Cmd + Shift + Z', 'Redo change'],
  ];

  return (
    <Dialog open={open} onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface className="!rounded-3xl !max-w-md !p-6">
        <DialogBody>
          <DialogTitle
            action={
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <DismissRegular className="w-5 h-5" />
              </button>
            }
          >
            ZeroMotion Shortcuts & Privacy
          </DialogTitle>
          <DialogContent className="space-y-4 mt-2">
            <div className="space-y-2">
              {shortcuts.map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center justify-between text-xs py-1.5 border-b border-slate-200/70 dark:border-slate-700/60"
                >
                  <span className="font-semibold text-slate-800 dark:text-slate-100">{desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Video rendering executes entirely on your device using WebCodecs / Canvas capture so sensitive product launch decks stay private.
            </p>
          </DialogContent>
          <DialogActions className="mt-4">
            <Button appearance="primary" onClick={onClose}>
              Got it
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
