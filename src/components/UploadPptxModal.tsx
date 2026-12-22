import { useRef, useState } from 'react';
import {
  Dialog,
  DialogSurface,
  DialogBody,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Spinner,
} from '@fluentui/react-components';
import {
  ArrowUploadRegular,
  DocumentRegular,
  AddRegular,
  SparkleRegular,
  DismissRegular,
} from '@fluentui/react-icons';

interface UploadPptxModalProps {
  open: boolean;
  onClose: () => void;
  onUploadFile: (file: File) => Promise<void>;
  onGenerateSamplePptx: () => Promise<void>;
  onAddBlankSlide?: (title: string) => Promise<void>;
}

export function UploadPptxModal({
  open,
  onClose,
  onUploadFile,
  onGenerateSamplePptx,
  onAddBlankSlide,
}: UploadPptxModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newSlideTitle, setNewSlideTitle] = useState('');

  const handleFile = async (file: File) => {
    setError(null);
    if (!file.name.toLowerCase().endsWith('.pptx')) {
      setError('Please select a valid .pptx PowerPoint file.');
      return;
    }
    setBusy(true);
    setStatusMsg('Extracting slide XML, images, and theme palette...');
    try {
      await onUploadFile(file);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusy(false);
      setStatusMsg(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, data) => !data.open && !busy && onClose()}>
      <DialogSurface className="!rounded-3xl !max-w-lg !p-6">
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
            Add Slide or Import PowerPoint (.pptx)
          </DialogTitle>

          <DialogContent className="space-y-4 mt-2">
            {/* Drag & Drop PPTX Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFile(f);
              }}
              onClick={() => !busy && inputRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-7 text-center transition-all cursor-pointer ${
                dragging
                  ? 'border-purple-500 bg-purple-50/70 dark:bg-purple-950/30'
                  : 'border-slate-300 dark:border-slate-600 hover:border-purple-400 bg-slate-50/70 dark:bg-slate-900/40'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".pptx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFile(f);
                  e.target.value = '';
                }}
              />

              {busy ? (
                <div className="flex flex-col items-center gap-2 py-2">
                  <Spinner size="medium" />
                  <p className="text-sm font-semibold text-purple-600 dark:text-pink-300">
                    {statusMsg || 'Processing deck...'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="w-12 h-12 rounded-2xl mx-auto mb-3 bg-gradient-to-br from-pink-500/15 to-purple-500/20 flex items-center justify-center text-purple-600 dark:text-pink-300">
                    <ArrowUploadRegular className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Drop your .pptx file here, or click to browse
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Extracts slides, titles, bullets, embedded media, and theme colors directly with zero LibreOffice dependency.
                  </p>
                </>
              )}
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            {/* Quick Add Single Slide (only when a project is active) */}
            {onAddBlankSlide && (
              <div className="rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 p-3.5">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200 mb-2 flex items-center gap-1.5">
                  <DocumentRegular className="w-4 h-4 text-purple-500" />
                  <span>Or append a new scene to the current deck</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newSlideTitle}
                    onChange={(e) => setNewSlideTitle(e.target.value)}
                    placeholder="e.g. Enterprise Security Overview"
                    className="flex-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 px-3 py-1.5 text-xs outline-none focus:border-purple-400"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setError(null);
                      setBusy(true);
                      try {
                        await onAddBlankSlide(newSlideTitle.trim() || 'Feature Spotlight');
                        setNewSlideTitle('');
                        onClose();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Failed to add scene.');
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <AddRegular className="w-3.5 h-3.5" />
                    <span>Add Scene</span>
                  </button>
                </div>
              </div>
            )}
          </DialogContent>

          <DialogActions className="mt-4 flex items-center justify-between w-full">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setError(null);
                setBusy(true);
                setStatusMsg('Building real .pptx archive & running XML/AI pipeline...');
                try {
                  await onGenerateSamplePptx();
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to generate sample .pptx.');
                } finally {
                  setBusy(false);
                  setStatusMsg(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-purple-200 dark:border-purple-700 text-xs font-semibold text-purple-600 dark:text-pink-300 hover:bg-purple-50 dark:hover:bg-purple-950/30 cursor-pointer"
            >
              <SparkleRegular className="w-4 h-4" />
              <span>Generate & Import Sample .pptx</span>
            </button>

            <Button appearance="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
