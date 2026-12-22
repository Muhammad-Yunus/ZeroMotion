import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FluentProvider,
  Spinner,
  webDarkTheme,
  webLightTheme,
} from '@fluentui/react-components';
import {
  ArrowDownloadRegular,
  ArrowRedoRegular,
  ArrowUndoRegular,
  ArrowUploadRegular,
  AlertRegular,
  FlashFilled,
  LockClosedRegular,
  SparkleRegular,
  WeatherSunnyRegular,
  WeatherMoonRegular,
} from '@fluentui/react-icons';
import {
  USER_AVATAR_URL,
  type AspectRatio,
  type ExportLog,
  type MediaAsset,
  type NavSection,
  type Project,
  type ProjectSettings,
  type TransitionType,
} from './types/studio';
import { studioApi } from './lib/api';
import { clientLogger } from './lib/clientLogger';
import { audioEngine, decodeAudioWaveformPeaks, snapSlidesToBeats } from './lib/audioEngine';
import { findActiveSlideAtTime } from './lib/canvasRenderer';
import { generateRealSamplePptxFile } from './lib/pptxGenerator';
import { StudioLogo } from './components/StudioLogo';
import { LeftRail } from './components/LeftRail';
import { StoryboardPanel } from './components/StoryboardPanel';
import { PreviewCanvas } from './components/PreviewCanvas';
import { TimelinePanel } from './components/TimelinePanel';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel';
import { UploadPptxModal } from './components/UploadPptxModal';
import { ExportModal } from './components/ExportModal';
import {
  ExportHistoryView,
  HelpModal,
  MediaAssetsView,
  ProjectsView,
  SettingsView,
} from './components/SecondaryViews';

function getSceneStartTime(project: Project, slideId: string): number {
  let cursor = 0;
  for (const s of project.slides) {
    if (s.id === slideId) return cursor;
    cursor += s.durationSec;
  }
  return 0;
}

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [exportLogs, setExportLogs] = useState<ExportLog[]>([]);
  const [health, setHealth] = useState<{ dbOk?: boolean; ffmpegAvailable: boolean; geminiConfigured: boolean } | null>(null);

  const [navSection, setNavSection] = useState<NavSection>('storyboard');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('motion');

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [measuredFps, setMeasuredFps] = useState(60);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<string[]>([]);
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'warning' | 'error' } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [emptyDragging, setEmptyDragging] = useState(false);
  const [emptyBusy, setEmptyBusy] = useState(false);
  const emptyInputRef = useRef<HTMLInputElement | null>(null);

  // Undo / Redo snapshots
  const [undoStack, setUndoStack] = useState<Project[]>([]);
  const [redoStack, setRedoStack] = useState<Project[]>([]);

  const toastTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const fpsFramesRef = useRef(0);
  const fpsTimerRef = useRef(0);
  const settingsDebounceRef = useRef<number | null>(null);
  const pendingSettingsRef = useRef<{ projectId: string; settings: ProjectSettings } | null>(null);

  const showToast = useCallback((text: string, tone: 'info' | 'warning' | 'error' = 'info') => {
    setToast({ text, tone });
    setNotifications((prev) => [text, ...prev.slice(0, 14)]);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), tone === 'error' ? 5000 : 3600);
  }, []);

  // Sync Tailwind .dark class with darkMode state
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId]
  );

  const totalDuration = useMemo(
    () => activeProject?.slides.reduce((acc, s) => acc + s.durationSec, 0) ?? 0,
    [activeProject]
  );

  const activeSlideInfo = useMemo(
    () => (activeProject ? findActiveSlideAtTime(activeProject.slides, currentTime) : null),
    [activeProject, currentTime]
  );

  const refreshAuxData = useCallback(async (projectId?: string) => {
    try {
      const [allAssets, allExports] = await Promise.all([
        studioApi.listAssets(projectId),
        studioApi.listExports(),
      ]);
      setAssets(allAssets);
      setExportLogs(allExports);
    } catch (err) {
      clientLogger.warn('app', 'Failed to refresh assets/exports', { error: err });
    }
  }, []);

  // Initial load from SQLite backend (zero mock/seed fallback)
  const loadInitialWorkspace = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [projList, hRes, allExports] = await Promise.all([
        studioApi.listProjects(),
        studioApi.fetchHealth().catch(() => null),
        studioApi.listExports().catch(() => []),
      ]);
      setProjects(projList);
      setExportLogs(allExports);
      if (hRes) {
        setHealth({
          dbOk: hRes.dbOk !== false,
          ffmpegAvailable: Boolean(hRes.ffmpegAvailable),
          geminiConfigured: Boolean(hRes.geminiConfigured),
        });
      }
      const first = projList[0];
      if (first) {
        setActiveProjectId(first.id);
        if (first.slides.length >= 2) {
          setCurrentTime(Number((first.slides[0].durationSec + 1.0).toFixed(2)));
        } else {
          setCurrentTime(0.6);
        }
        await refreshAuxData(first.id);
      } else {
        setActiveProjectId(null);
        setAssets([]);
      }
    } catch (err) {
      clientLogger.error('app', 'Failed to load workspace', { error: err });
      setLoadError(err instanceof Error ? err.message : 'Failed to connect to studio server.');
    } finally {
      setLoading(false);
    }
  }, [refreshAuxData]);

  useEffect(() => {
    void loadInitialWorkspace();
    const flushPending = () => {
      const pending = pendingSettingsRef.current;
      if (!pending) return;
      pendingSettingsRef.current = null;
      if (settingsDebounceRef.current) {
        window.clearTimeout(settingsDebounceRef.current);
        settingsDebounceRef.current = null;
      }
      void fetch(`/api/projects/${encodeURIComponent(pending.projectId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({ settings: pending.settings }),
      }).catch(() => {});
    };
    window.addEventListener('beforeunload', flushPending);
    return () => {
      window.removeEventListener('beforeunload', flushPending);
      flushPending();
      audioEngine.stop();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (settingsDebounceRef.current) window.clearTimeout(settingsDebounceRef.current);
    };
  }, [loadInitialWorkspace]);

  // 60 FPS playback loop
  useEffect(() => {
    if (!isPlaying || !activeProject || totalDuration <= 0) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      audioEngine.stop();
      lastFrameRef.current = null;
      return;
    }

    audioEngine.start(
      activeProject.settings.audio.trackId,
      activeProject.settings.audio.bpm,
      activeProject.settings.audio.volume,
      activeProject.settings.audio.customAudioUrl,
      currentTime
    );

    fpsFramesRef.current = 0;
    fpsTimerRef.current = performance.now();

    const step = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const dt = Math.min(0.1, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;

      fpsFramesRef.current += 1;
      if (now - fpsTimerRef.current >= 450) {
        const fps = (fpsFramesRef.current * 1000) / (now - fpsTimerRef.current);
        setMeasuredFps(fps);
        fpsFramesRef.current = 0;
        fpsTimerRef.current = now;
      }

      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          return 0;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      audioEngine.stop();
      lastFrameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, activeProject?.id, totalDuration, activeProject?.settings.audio.trackId, activeProject?.settings.audio.bpm, activeProject?.settings.audio.customAudioUrl]);

  // Keep active project state updated + push undo snapshot
  const mutateActiveProject = useCallback(
    (updater: (prev: Project) => Project, recordUndo = true) => {
      setProjects((prevList) =>
        prevList.map((p) => {
          if (p.id !== activeProjectId) return p;
          if (recordUndo) {
            setUndoStack((u) => [...u.slice(-19), p]);
            setRedoStack([]);
          }
          return updater(p);
        })
      );
    },
    [activeProjectId]
  );

  const persistSettings = useCallback(
    (projectId: string, settings: ProjectSettings, immediate = false) => {
      if (settingsDebounceRef.current) {
        window.clearTimeout(settingsDebounceRef.current);
        settingsDebounceRef.current = null;
      }
      const runSave = () => {
        pendingSettingsRef.current = null;
        studioApi.updateProject(projectId, { settings }).catch((err) => {
          clientLogger.error('app', 'Settings save failed', { error: err, projectId });
          showToast(
            err instanceof Error ? `Failed to save settings: ${err.message}` : 'Failed to save settings.',
            'error'
          );
        });
      };
      if (immediate) {
        runSave();
      } else {
        pendingSettingsRef.current = { projectId, settings };
        settingsDebounceRef.current = window.setTimeout(runSave, 180);
      }
    },
    [showToast]
  );

  const handleUpdateSettings = useCallback(
    (patch: Partial<ProjectSettings>) => {
      if (!activeProject) return;
      const merged: ProjectSettings = {
        ...activeProject.settings,
        ...patch,
        brand: patch.brand ? { ...activeProject.settings.brand, ...patch.brand } : activeProject.settings.brand,
        audio: patch.audio ? { ...activeProject.settings.audio, ...patch.audio } : activeProject.settings.audio,
      };
      mutateActiveProject((p) => ({ ...p, settings: merged }));
      persistSettings(activeProject.id, merged);
    },
    [activeProject, mutateActiveProject, persistSettings]
  );

  const persistSnapshotDiff = useCallback(
    (fromProject: Project, toProject: Project) => {
      persistSettings(toProject.id, toProject.settings, true);

      // Persist reverted slide order if changed
      const fromIds = fromProject.slides.map((s) => s.id);
      const toIds = toProject.slides.map((s) => s.id);
      if (fromIds.length === toIds.length && fromIds.some((id, i) => id !== toIds[i])) {
        studioApi.reorderSlides(toProject.id, toIds).catch((err) => {
          clientLogger.error('app', 'Undo/redo slide reorder save failed', { error: err });
          showToast('Could not persist restored slide order.', 'error');
        });
      }

      // Persist reverted slide fields (duration, transition, elements, mediaUrl)
      const fromMap = new Map(fromProject.slides.map((s) => [s.id, s]));
      for (const s of toProject.slides) {
        const old = fromMap.get(s.id);
        if (!old) continue;
        const patch: Partial<typeof s> = {};
        if (old.durationSec !== s.durationSec) patch.durationSec = s.durationSec;
        if (old.transition !== s.transition) patch.transition = s.transition;
        if (old.mediaUrl !== s.mediaUrl) patch.mediaUrl = s.mediaUrl;
        if (JSON.stringify(old.elements) !== JSON.stringify(s.elements)) patch.elements = s.elements;
        if (Object.keys(patch).length > 0) {
          studioApi.updateSlide(s.id, patch).catch((err) => {
            clientLogger.error('app', 'Undo/redo slide restore failed', { error: err, slideId: s.id });
            showToast('Could not persist restored slide properties.', 'error');
          });
        }
      }
    },
    [persistSettings, showToast]
  );

  const handleUndo = useCallback(() => {
    if (!activeProject || undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, activeProject]);
    setProjects((list) => list.map((p) => (p.id === prev.id ? prev : p)));
    persistSnapshotDiff(activeProject, prev);
    showToast('Undid last change');
  }, [activeProject, undoStack, persistSnapshotDiff, showToast]);

  const handleRedo = useCallback(() => {
    if (!activeProject || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, activeProject]);
    setProjects((list) => list.map((p) => (p.id === next.id ? next : p)));
    persistSnapshotDiff(activeProject, next);
    showToast('Redid change');
  }, [activeProject, redoStack, persistSnapshotDiff, showToast]);

  const handleSelectSlide = useCallback(
    (slideId: string) => {
      if (!activeProject) return;
      const start = getSceneStartTime(activeProject, slideId);
      setCurrentTime(start + 0.95);
    },
    [activeProject]
  );

  const handlePrevScene = useCallback(() => {
    if (!activeProject || !activeSlideInfo) return;
    const targetIdx = Math.max(0, activeSlideInfo.index - 1);
    const target = activeProject.slides[targetIdx];
    if (target) setCurrentTime(getSceneStartTime(activeProject, target.id) + 0.75);
  }, [activeProject, activeSlideInfo]);

  const handleNextScene = useCallback(() => {
    if (!activeProject || !activeSlideInfo) return;
    const targetIdx = Math.min(activeProject.slides.length - 1, activeSlideInfo.index + 1);
    const target = activeProject.slides[targetIdx];
    if (target) setCurrentTime(getSceneStartTime(activeProject, target.id) + 0.75);
  }, [activeProject, activeSlideInfo]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft') {
        handlePrevScene();
      } else if (e.key === 'ArrowRight') {
        handleNextScene();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePrevScene, handleNextScene, handleUndo, handleRedo]);

  const handleToggleElement = useCallback(
    async (slideId: string, elementId: string) => {
      if (!activeProject) return;
      const targetSlide = activeProject.slides.find((s) => s.id === slideId);
      if (!targetSlide) return;

      const prevElements = targetSlide.elements;
      const updatedElements = targetSlide.elements.map((el) =>
        el.id === elementId ? { ...el, visible: !el.visible } : el
      );
      mutateActiveProject((p) => ({
        ...p,
        slides: p.slides.map((s) => (s.id === slideId ? { ...s, elements: updatedElements } : s)),
      }));
      try {
        await studioApi.updateSlide(slideId, { elements: updatedElements });
      } catch (err) {
        clientLogger.error('app', 'Toggle element failed', { error: err, slideId });
        mutateActiveProject(
          (p) => ({
            ...p,
            slides: p.slides.map((s) => (s.id === slideId ? { ...s, elements: prevElements } : s)),
          }),
          false
        );
        showToast(err instanceof Error ? err.message : 'Could not update element visibility.', 'error');
      }
    },
    [activeProject, mutateActiveProject, showToast]
  );

  const handleUpdateDuration = useCallback(
    async (slideId: string, nextSec: number) => {
      const clamped = Math.min(15, Math.max(0.5, Number(nextSec.toFixed(2))));
      const prevDur = activeProject?.slides.find((s) => s.id === slideId)?.durationSec;
      mutateActiveProject((p) => ({
        ...p,
        slides: p.slides.map((s) => (s.id === slideId ? { ...s, durationSec: clamped } : s)),
      }));
      try {
        await studioApi.updateSlide(slideId, { durationSec: clamped });
      } catch (err) {
        clientLogger.error('app', 'Update duration failed', { error: err, slideId });
        if (prevDur !== undefined) {
          mutateActiveProject(
            (p) => ({
              ...p,
              slides: p.slides.map((s) => (s.id === slideId ? { ...s, durationSec: prevDur } : s)),
            }),
            false
          );
        }
        showToast(err instanceof Error ? err.message : 'Could not update slide duration.', 'error');
      }
    },
    [activeProject, mutateActiveProject, showToast]
  );

  const handleCycleTransition = useCallback(
    async (slideId: string, next: TransitionType) => {
      const prevTransition = activeProject?.slides.find((s) => s.id === slideId)?.transition;
      mutateActiveProject((p) => ({
        ...p,
        slides: p.slides.map((s) => (s.id === slideId ? { ...s, transition: next } : s)),
      }));
      try {
        await studioApi.updateSlide(slideId, { transition: next });
        showToast(`Transition switched to ${next.replace('-', ' ')}`);
      } catch (err) {
        clientLogger.error('app', 'Cycle transition failed', { error: err, slideId });
        if (prevTransition) {
          mutateActiveProject(
            (p) => ({
              ...p,
              slides: p.slides.map((s) => (s.id === slideId ? { ...s, transition: prevTransition } : s)),
            }),
            false
          );
        }
        showToast(err instanceof Error ? err.message : 'Could not update transition.', 'error');
      }
    },
    [activeProject, mutateActiveProject, showToast]
  );

  const handleReorderSlides = useCallback(
    async (fromId: string, toId: string) => {
      if (!activeProject) return;
      const prevSlides = activeProject.slides;
      const list = [...activeProject.slides];
      const fromIdx = list.findIndex((s) => s.id === fromId);
      const toIdx = list.findIndex((s) => s.id === toId);
      if (fromIdx < 0 || toIdx < 0) return;

      const [moved] = list.splice(fromIdx, 1);
      list.splice(toIdx, 0, moved);
      const reindexed = list.map((s, idx) => ({ ...s, orderIndex: idx }));

      mutateActiveProject((p) => ({ ...p, slides: reindexed }));
      try {
        await studioApi.reorderSlides(activeProject.id, reindexed.map((s) => s.id));
        showToast('Slide order updated');
      } catch (err) {
        clientLogger.error('app', 'Reorder slides failed', { error: err });
        mutateActiveProject((p) => ({ ...p, slides: prevSlides }), false);
        showToast(err instanceof Error ? err.message : 'Could not save new slide order.', 'error');
      }
    },
    [activeProject, mutateActiveProject, showToast]
  );

  const handleToggleAutoBeatSync = useCallback(
    async (enabled: boolean) => {
      if (!activeProject) return;
      const nextSettings: ProjectSettings = {
        ...activeProject.settings,
        audio: { ...activeProject.settings.audio, autoBeatSync: enabled },
      };

      if (enabled) {
        const prevSlides = activeProject.slides;
        const snapped = snapSlidesToBeats(activeProject.slides, activeProject.settings.audio.bpm);
        mutateActiveProject((p) => ({ ...p, settings: nextSettings, slides: snapped }));
        try {
          await Promise.all([
            studioApi.updateProject(activeProject.id, { settings: nextSettings }),
            ...snapped.map((s) => studioApi.updateSlide(s.id, { durationSec: s.durationSec })),
          ]);
          showToast(`Snapped all slides to ${activeProject.settings.audio.bpm} BPM beat grid`);
        } catch (err) {
          clientLogger.error('app', 'Beat sync save failed', { error: err });
          mutateActiveProject((p) => ({ ...p, slides: prevSlides }), false);
          showToast(err instanceof Error ? err.message : 'Failed to persist beat sync durations.', 'error');
        }
      } else {
        handleUpdateSettings({ audio: nextSettings.audio });
      }
    },
    [activeProject, mutateActiveProject, handleUpdateSettings, showToast]
  );

  const handleDeleteSlide = useCallback(
    async (slideId: string) => {
      if (!activeProject || activeProject.slides.length <= 1) {
        showToast('A project must keep at least one slide.', 'warning');
        return;
      }
      try {
        const updated = await studioApi.deleteSlide(slideId);
        setProjects((list) => list.map((p) => (p.id === updated.id ? updated : p)));
        setCurrentTime(0.4);
        showToast('Slide removed from storyboard');
      } catch (err) {
        clientLogger.error('app', 'Delete slide failed', { error: err, slideId });
        showToast(err instanceof Error ? err.message : 'Could not delete slide.', 'error');
      }
    },
    [activeProject, showToast]
  );

  const handleUploadPptx = useCallback(
    async (file: File) => {
      setIsPlaying(false);
      const result = await studioApi.uploadPptx(file);
      setProjects((prev) => [result.project, ...prev]);
      setActiveProjectId(result.project.id);
      setNavSection('storyboard');
      setCurrentTime(
        result.project.slides.length >= 2
          ? Number((result.project.slides[0].durationSec + 0.9).toFixed(2))
          : 0.6
      );
      await refreshAuxData(result.project.id);
      if (result.warning) {
        showToast(result.warning, 'warning');
      } else {
        showToast(
          `Extracted ${result.extractedSlides} slides & ${result.extractedAssets} assets from ${file.name}`
        );
      }
    },
    [refreshAuxData, showToast]
  );

  const handleGenerateSamplePptx = useCallback(async () => {
    setIsPlaying(false);
    const sampleFile = await generateRealSamplePptxFile('Product_Launch_Deck.pptx');
    await handleUploadPptx(sampleFile);
  }, [handleUploadPptx]);

  const handleAddBlankSlide = useCallback(
    async (title: string) => {
      if (!activeProject) return;
      const updated = await studioApi.addSlide(activeProject.id, { title });
      setProjects((list) => list.map((p) => (p.id === updated.id ? updated : p)));
      const last = updated.slides[updated.slides.length - 1];
      if (last) setCurrentTime(getSceneStartTime(updated, last.id) + 0.6);
      showToast(`Added scene "${title}"`);
    },
    [activeProject, showToast]
  );

  const handleRunAiDirector = useCallback(async () => {
    if (!activeProject) return;
    setAiBusy(true);
    try {
      const res = await studioApi.runAiDirector(activeProject.id);
      setProjects((list) => list.map((p) => (p.id === res.project.id ? res.project : p)));
      if (res.warning) {
        showToast(res.warning, 'warning');
      } else {
        showToast(
          res.source === 'gemini'
            ? 'AI Motion Director refreshed scene pacing via Gemini'
            : 'Refreshed scene choreography with local motion director'
        );
      }
    } catch (err) {
      clientLogger.error('app', 'AI director failed', { error: err });
      showToast(err instanceof Error ? err.message : 'Motion director failed', 'error');
    } finally {
      setAiBusy(false);
    }
  }, [activeProject, showToast]);

  const handleUploadAsset = useCallback(
    async (file: File) => {
      if (!activeProject) return;
      try {
        let decodedPeaks: number[] | undefined;
        if (file.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a)$/i.test(file.name)) {
          try {
            const decoded = await decodeAudioWaveformPeaks(file, 116);
            decodedPeaks = decoded.peaks;
          } catch (decodeErr) {
            clientLogger.warn('app', 'Could not decode PCM waveform peaks', { error: decodeErr });
          }
        }

        const asset = await studioApi.uploadAsset(activeProject.id, file);
        setAssets((prev) => [asset, ...prev]);
        // Keep assetCount synced accurately with server DB
        setProjects((prev) =>
          prev.map((p) => (p.id === activeProject.id ? { ...p, assetCount: p.assetCount + 1 } : p))
        );

        if (asset.kind === 'audio') {
          handleUpdateSettings({
            audio: {
              ...activeProject.settings.audio,
              trackName: file.name.replace(/\.[^.]+$/, ''),
              customAudioUrl: asset.url,
              customWaveformPeaks: decodedPeaks,
            },
          });
          showToast(
            decodedPeaks
              ? `Loaded custom audio & decoded waveform: ${file.name}`
              : `Loaded custom audio: ${file.name}`
          );
        } else {
          showToast(`Uploaded asset: ${file.name}`);
        }
      } catch (err) {
        clientLogger.error('app', 'Asset upload failed', { error: err });
        showToast(err instanceof Error ? err.message : 'Asset upload failed.', 'error');
      }
    },
    [activeProject, handleUpdateSettings, showToast]
  );

  const handleApplyAssetToActiveSlide = useCallback(
    async (url: string) => {
      if (!activeProject || !activeSlideInfo?.slide) return;
      const sid = activeSlideInfo.slide.id;
      const prevUrl = activeSlideInfo.slide.mediaUrl;
      mutateActiveProject((p) => ({
        ...p,
        slides: p.slides.map((s) => (s.id === sid ? { ...s, mediaUrl: url } : s)),
      }));
      try {
        await studioApi.updateSlide(sid, { mediaUrl: url });
        setNavSection('storyboard');
        showToast('Applied image to current scene');
      } catch (err) {
        clientLogger.error('app', 'Apply asset failed', { error: err });
        mutateActiveProject(
          (p) => ({
            ...p,
            slides: p.slides.map((s) => (s.id === sid ? { ...s, mediaUrl: prevUrl } : s)),
          }),
          false
        );
        showToast(err instanceof Error ? err.message : 'Could not apply image.', 'error');
      }
    },
    [activeProject, activeSlideInfo, mutateActiveProject, showToast]
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      try {
        await studioApi.deleteProject(id);
        let nextActiveId: string | null = null;
        setProjects((prev) => {
          const next = prev.filter((p) => p.id !== id);
          if (activeProjectId === id) {
            nextActiveId = next[0]?.id ?? null;
            setActiveProjectId(nextActiveId);
          } else {
            nextActiveId = activeProjectId;
          }
          return next;
        });
        if (nextActiveId) {
          await refreshAuxData(nextActiveId);
        } else {
          setAssets([]);
        }
        showToast('Project deleted');
      } catch (err) {
        clientLogger.error('app', 'Delete project failed', { error: err, projectId: id });
        showToast(err instanceof Error ? err.message : 'Could not delete project.', 'error');
      }
    },
    [activeProjectId, refreshAuxData, showToast]
  );

  const handleSelectNav = (section: NavSection) => {
    setNavSection(section);
    if (section === 'audio') {
      setNavSection('storyboard');
      setInspectorTab('audio');
    } else if (section === 'brand') {
      setNavSection('storyboard');
      setInspectorTab('brand');
    }
  };

  if (loading) {
    return (
      <FluentProvider theme={darkMode ? webDarkTheme : webLightTheme}>
        <div className="zm-ambient-bg min-h-screen flex items-center justify-center p-6">
          <div className="zm-glass-shell rounded-[28px] px-10 py-8 flex items-center gap-4">
            <Spinner size="medium" />
            <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Loading ZeroMotion Studio...
            </span>
          </div>
        </div>
      </FluentProvider>
    );
  }

  if (loadError) {
    return (
      <FluentProvider theme={darkMode ? webDarkTheme : webLightTheme}>
        <div className="zm-ambient-bg min-h-screen flex items-center justify-center p-6">
          <div className="zm-glass-shell rounded-[28px] p-8 text-center max-w-md space-y-3">
            <div className="flex justify-center">
              <StudioLogo size={42} />
            </div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Could not connect to workspace
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadInitialWorkspace()}
              className="zm-brand-btn px-5 py-2.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
            >
              Retry Connection
            </button>
          </div>
        </div>
      </FluentProvider>
    );
  }

  // Empty state when SQLite has 0 projects (zero mock/seed data!)
  if (!activeProject) {
    return (
      <FluentProvider theme={darkMode ? webDarkTheme : webLightTheme} style={{ background: 'transparent' }}>
        <div className="zm-ambient-bg h-screen w-screen overflow-hidden p-3 lg:p-5 flex items-center justify-center">
          <div className="zm-glass-shell w-full h-full max-w-[1480px] rounded-[28px] flex flex-col overflow-hidden px-4 lg:px-5 pt-2.5 pb-4 gap-4">
            <header className="flex items-center justify-between gap-4 shrink-0 min-h-[44px] pb-1.5 border-b border-slate-200/60 dark:border-slate-700/50">
              <div className="flex items-center gap-2.5 min-w-0 shrink-0">
                <StudioLogo size={32} />
                <div className="leading-tight">
                  <div className="text-[16.5px] font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    ZeroMotion
                  </div>
                  <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    PPT to Animated Product Intro
                  </div>
                </div>
              </div>

              <div className="hidden md:flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/85 dark:bg-slate-800/75 border border-white/95 dark:border-slate-700/60 text-[11.5px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                <FlashFilled className="w-3.5 h-3.5 text-purple-500" />
                <span>Local WebGPU / WebCodecs Engine</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">•</span>
                <span>SQLite Persistent Workspace</span>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={darkMode}
                  aria-label="Toggle theme"
                  onClick={() => setDarkMode((d) => !d)}
                  className="relative w-12 h-7 rounded-full bg-slate-200/70 dark:bg-slate-800 border border-white/90 dark:border-slate-700/80 shadow-inner transition-colors cursor-pointer shrink-0 flex items-center px-1"
                >
                  <span
                    className="w-5 h-5 rounded-full bg-white dark:bg-slate-700 shadow-xs flex items-center justify-center transition-transform duration-200"
                    style={{ transform: darkMode ? 'translateX(19px)' : 'translateX(0px)' }}
                  >
                    {darkMode ? (
                      <WeatherMoonRegular className="w-3.5 h-3.5 text-purple-300" />
                    ) : (
                      <WeatherSunnyRegular className="w-3.5 h-3.5 text-slate-600" />
                    )}
                  </span>
                </button>
              </div>
            </header>

            <main className="flex-1 flex items-center justify-center p-4">
              <div className="zm-panel rounded-[26px] p-8 lg:p-10 max-w-xl w-full text-center space-y-5">
                <div className="flex justify-center">
                  <StudioLogo size={48} />
                </div>
                <div>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                    Import your PowerPoint (.pptx) deck
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                    ZeroMotion parses slide XML, theme colors, tables, notes, charts, and embedded images into a 60 FPS animated storyboard stored locally in SQLite.
                  </p>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setEmptyDragging(true);
                  }}
                  onDragLeave={() => setEmptyDragging(false)}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setEmptyDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (!file) return;
                    setEmptyBusy(true);
                    try {
                      await handleUploadPptx(file);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
                    } finally {
                      setEmptyBusy(false);
                    }
                  }}
                  onClick={() => !emptyBusy && emptyInputRef.current?.click()}
                  className={`rounded-2xl border-2 border-dashed p-8 transition-all cursor-pointer ${
                    emptyDragging
                      ? 'border-purple-500 bg-purple-50/70 dark:bg-purple-950/30'
                      : 'border-slate-300 dark:border-slate-600 hover:border-purple-400 bg-white/60 dark:bg-slate-900/40'
                  }`}
                >
                  <input
                    ref={emptyInputRef}
                    type="file"
                    accept=".pptx"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setEmptyBusy(true);
                      try {
                        await handleUploadPptx(file);
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
                      } finally {
                        setEmptyBusy(false);
                      }
                    }}
                  />

                  {emptyBusy ? (
                    <div className="flex flex-col items-center gap-2 py-2">
                      <Spinner size="medium" />
                      <span className="text-xs font-semibold text-purple-600 dark:text-pink-300">
                        Parsing .pptx XML & directing animated scenes...
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="w-12 h-12 rounded-2xl mx-auto mb-3 bg-gradient-to-br from-pink-500/15 to-purple-500/20 flex items-center justify-center text-purple-600 dark:text-pink-300">
                        <ArrowUploadRegular className="w-6 h-6" />
                      </div>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Drop your .pptx file here, or click to browse
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        On-device rendering • Zero cloud video uploads • Max 40 MB
                      </p>
                    </>
                  )}
                </div>

                <div className="flex items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={emptyBusy}
                    onClick={async () => {
                      setEmptyBusy(true);
                      try {
                        await handleGenerateSamplePptx();
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Sample generation failed.', 'error');
                      } finally {
                        setEmptyBusy(false);
                      }
                    }}
                    className="zm-brand-btn inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    <SparkleRegular className="w-4 h-4" />
                    <span>Generate & Import Sample .pptx</span>
                  </button>
                </div>
              </div>
            </main>
          </div>

          {toast && (
            <div
              className={`fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-2xl text-xs font-semibold shadow-xl max-w-md ${
                toast.tone === 'error'
                  ? 'bg-rose-600 text-white'
                  : toast.tone === 'warning'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-900/92 dark:bg-white text-white dark:text-slate-900'
              }`}
            >
              {toast.text}
            </div>
          )}
        </div>
      </FluentProvider>
    );
  }

  const aspectOptions: Array<{ id: AspectRatio; label: string; sub: string }> = [
    { id: '16:9', label: '16:9', sub: 'Landscape' },
    { id: '9:16', label: '9:16', sub: 'Portrait' },
    { id: '1:1', label: '1:1', sub: 'Square' },
  ];

  return (
    <FluentProvider theme={darkMode ? webDarkTheme : webLightTheme} style={{ background: 'transparent' }}>
      <div className="zm-ambient-bg h-screen w-screen overflow-hidden p-3 lg:p-5 flex items-center justify-center">
        {/* Main Frosted Glass Window Shell */}
        <div className="zm-glass-shell w-full h-full max-w-[1480px] rounded-[28px] flex flex-col overflow-hidden px-4 lg:px-5 pt-2.5 pb-2.5 gap-2">
          {/* 1. Top Header Bar */}
          <header className="flex items-center justify-between gap-4 shrink-0 min-h-[44px] pb-1.5 border-b border-slate-200/60 dark:border-slate-700/50">
            {/* Left: Brand Lockup */}
            <div className="flex items-center gap-2.5 min-w-0 shrink-0">
              <StudioLogo size={32} />
              <div className="leading-tight">
                <div className="text-[16.5px] font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  ZeroMotion
                </div>
                <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  PPT to Animated Product Intro
                </div>
              </div>
            </div>

            {/* Center: Render Engine Status Pill */}
            <div className="hidden md:flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/85 dark:bg-slate-800/75 border border-white/95 dark:border-slate-700/60 shadow-[0_2px_10px_-4px_rgba(139,92,246,0.16)] text-[11.5px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
              <FlashFilled className="w-3.5 h-3.5 text-purple-500" />
              <span>Local WebGPU / WebCodecs Engine</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">•</span>
              <span className="tabular-nums">60 FPS Client Render</span>
            </div>

            {/* Right: Pill Theme Toggle Switch, Notifications, User Avatar Chip */}
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                role="switch"
                aria-checked={darkMode}
                title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                aria-label="Toggle theme"
                onClick={() => setDarkMode((d) => !d)}
                className="relative w-12 h-7 rounded-full bg-slate-200/70 dark:bg-slate-800 border border-white/90 dark:border-slate-700/80 shadow-inner transition-colors cursor-pointer shrink-0 flex items-center px-1"
              >
                <span
                  className="w-5 h-5 rounded-full bg-white dark:bg-slate-700 shadow-xs flex items-center justify-center transition-transform duration-200"
                  style={{ transform: darkMode ? 'translateX(19px)' : 'translateX(0px)' }}
                >
                  {darkMode ? (
                    <WeatherMoonRegular className="w-3.5 h-3.5 text-purple-300" />
                  ) : (
                    <WeatherSunnyRegular className="w-3.5 h-3.5 text-slate-600" />
                  )}
                </span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  title="Notifications"
                  aria-label="Notifications"
                  onClick={() => setNotifOpen((o) => !o)}
                  className="w-8 h-8 rounded-full bg-white/85 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-center text-slate-600 dark:text-slate-200 hover:border-purple-300 transition-colors cursor-pointer"
                >
                  <AlertRegular className="w-4 h-4" />
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-72 zm-panel rounded-2xl p-3 z-50 shadow-xl">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 mb-2">
                      Recent Activity
                    </div>
                    <ul className="space-y-1.5 max-h-48 overflow-y-auto zm-scroll">
                      {notifications.length === 0 ? (
                        <li className="text-[11px] text-slate-400 py-2 text-center">
                          No recent activity yet.
                        </li>
                      ) : (
                        notifications.map((note, idx) => (
                          <li
                            key={idx}
                            className="text-[11px] text-slate-600 dark:text-slate-300 py-1 border-b border-slate-200/50 dark:border-slate-700/50 last:border-0"
                          >
                            {note}
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                )}
              </div>

              <div className="hidden sm:flex items-center gap-2 pl-1 pr-3 py-1 rounded-full bg-white/88 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70">
                <img
                  src={USER_AVATAR_URL}
                  alt="Alex Rivera"
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full object-cover"
                />
                <span className="text-[12px] font-medium text-slate-800 dark:text-slate-100 whitespace-nowrap">
                  Alex Rivera
                </span>
              </div>
            </div>
          </header>

          {/* 2. Project Sub-Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 shrink-0 px-1 py-0.5">
            <div className="min-w-0">
              <h1 className="text-[17px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {activeProject.fileName}
              </h1>
              <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 flex-wrap">
                <span>{activeProject.slides.length} Slides</span>
                <span aria-hidden="true">•</span>
                <span>{activeProject.assetCount} Assets</span>
                <span className="inline-flex items-center gap-1 ml-1 px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-800/70 border border-slate-200/75 dark:border-slate-700/60 text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                  <LockClosedRegular className="w-3 h-3 text-slate-500" />
                  <span>On-Device Processing • 100% Private</span>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {/* Separate Undo / Redo square buttons matching mockup */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  className="w-8.5 h-8.5 rounded-xl bg-white/85 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer shadow-xs"
                >
                  <ArrowUndoRegular className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Redo (Ctrl+Shift+Z)"
                  aria-label="Redo"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  className="w-8.5 h-8.5 rounded-xl bg-white/85 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/60 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 cursor-pointer shadow-xs"
                >
                  <ArrowRedoRegular className="w-4 h-4" />
                </button>
              </div>

              {/* Aspect Ratio Pill Switcher */}
              <div className="flex items-center gap-0.5 p-1 rounded-2xl bg-white/85 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/60">
                {aspectOptions.map((opt) => {
                  const active = activeProject.settings.aspectRatio === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleUpdateSettings({ aspectRatio: opt.id })}
                      className={`px-3 py-1 rounded-xl text-center transition-all cursor-pointer whitespace-nowrap leading-tight ${
                        active
                          ? 'bg-gradient-to-br from-pink-500/18 to-purple-500/20 text-purple-700 dark:text-pink-200 shadow-[inset_0_0_0_1px_rgba(168,85,247,0.3)]'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <div className="text-[11px] font-semibold tabular-nums">{opt.label}</div>
                      <div className="text-[9px] font-medium opacity-80">{opt.sub}</div>
                    </button>
                  );
                })}
              </div>

              {/* Primary Export MP4 CTA */}
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setExportOpen(true);
                }}
                className="zm-brand-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[12.5px] font-semibold text-white cursor-pointer whitespace-nowrap shrink-0 transition-transform active:scale-[0.98]"
              >
                <ArrowDownloadRegular className="w-4 h-4" />
                <span>Export MP4</span>
              </button>
            </div>
          </div>

          {/* 3. Main Multi-Panel Studio Body */}
          <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
            <LeftRail
              active={navSection}
              onSelect={handleSelectNav}
              onOpenHelp={() => setHelpOpen(true)}
            />

            {navSection === 'storyboard' ? (
              <div className="flex-1 min-w-0 min-h-0 grid grid-cols-1 lg:grid-cols-[268px_1fr_276px] gap-3 overflow-hidden">
                {/* Left Storyboard Panel */}
                <StoryboardPanel
                  slides={activeProject.slides}
                  activeSlideId={activeSlideInfo?.slide?.id ?? null}
                  brandColors={activeProject.settings.brand.colors}
                  onSelectSlide={handleSelectSlide}
                  onOpenUpload={() => setUploadOpen(true)}
                  onToggleElement={(sid, eid) => void handleToggleElement(sid, eid)}
                  onDeleteSlide={(sid) => void handleDeleteSlide(sid)}
                />

                {/* Center Canvas + Compact Timeline */}
                <div className="flex flex-col min-w-0 min-h-0 gap-3 overflow-hidden">
                  <PreviewCanvas
                    project={activeProject}
                    currentTime={currentTime}
                    totalDuration={totalDuration}
                    isPlaying={isPlaying}
                    measuredFps={measuredFps}
                    onTogglePlay={() => setIsPlaying((p) => !p)}
                    onSeek={(t) => setCurrentTime(t)}
                    onPrevScene={handlePrevScene}
                    onNextScene={handleNextScene}
                  />

                  <TimelinePanel
                    slides={activeProject.slides}
                    activeSlideId={activeSlideInfo?.slide?.id ?? null}
                    currentTime={currentTime}
                    totalDuration={totalDuration}
                    audio={activeProject.settings.audio}
                    onSelectSlide={handleSelectSlide}
                    onSeek={(t) => setCurrentTime(t)}
                    onUpdateDuration={(sid, sec) => void handleUpdateDuration(sid, sec)}
                    onCycleTransition={(sid, tr) => void handleCycleTransition(sid, tr)}
                    onReorderSlides={(from, to) => void handleReorderSlides(from, to)}
                    onToggleAutoBeatSync={(v) => void handleToggleAutoBeatSync(v)}
                  />
                </div>

                {/* Right Inspector Panel */}
                <InspectorPanel
                  tab={inspectorTab}
                  onTabChange={setInspectorTab}
                  settings={activeProject.settings}
                  activeSlideTitle={activeSlideInfo?.slide?.title}
                  activeSlideSubtitle={activeSlideInfo?.slide?.subtitle}
                  onUpdateSettings={handleUpdateSettings}
                  onUploadAudio={handleUploadAsset}
                  onRunAiDirector={() => void handleRunAiDirector()}
                  aiBusy={aiBusy}
                />
              </div>
            ) : navSection === 'home' ? (
              <ProjectsView
                projects={projects}
                activeProjectId={activeProject.id}
                onSelectProject={async (id) => {
                  try {
                    setActiveProjectId(id);
                    setNavSection('storyboard');
                    const target = projects.find((p) => p.id === id);
                    setCurrentTime(target?.slides[1] ? target.slides[0].durationSec + 1.0 : 0.6);
                    await refreshAuxData(id);
                  } catch (err) {
                    clientLogger.error('app', 'Failed to switch project', { error: err, projectId: id });
                    showToast('Could not open selected project.', 'error');
                  }
                }}
                onDeleteProject={(id) => void handleDeleteProject(id)}
                onOpenUpload={() => setUploadOpen(true)}
                onGenerateSamplePptx={async () => {
                  try {
                    await handleGenerateSamplePptx();
                  } catch (err) {
                    clientLogger.error('app', 'Sample .pptx generation failed', { error: err });
                    showToast(err instanceof Error ? err.message : 'Sample generation failed.', 'error');
                  }
                }}
              />
            ) : navSection === 'assets' ? (
              <MediaAssetsView
                assets={assets}
                onUploadAsset={handleUploadAsset}
                onApplyToActiveSlide={(url) => void handleApplyAssetToActiveSlide(url)}
              />
            ) : navSection === 'exports' ? (
              <ExportHistoryView logs={exportLogs} />
            ) : (
              <SettingsView
                darkMode={darkMode}
                onToggleDark={setDarkMode}
                health={health}
              />
            )}
          </div>

          {/* 4. Compact Bottom AI Motion Director Status Bar */}
          <footer className="shrink-0 pl-[64px]">
            <div className="rounded-full bg-white/80 dark:bg-slate-800/75 border border-white/90 dark:border-slate-700/60 px-4 py-1.5 flex items-center gap-2 text-[11.5px] text-slate-600 dark:text-slate-300 shadow-[0_2px_10px_-4px_rgba(79,70,229,0.14)] overflow-hidden">
              <FlashFilled className="w-3.5 h-3.5 text-purple-500 shrink-0" />
              <span className="truncate">
                <strong className="font-bold text-slate-900 dark:text-slate-100">AI Motion Director:</strong>{' '}
                {activeProject.aiSummary}
              </span>
            </div>
          </footer>
        </div>

        {/* Modals */}
        <UploadPptxModal
          open={uploadOpen}
          onClose={() => setUploadOpen(false)}
          onUploadFile={handleUploadPptx}
          onGenerateSamplePptx={handleGenerateSamplePptx}
          onAddBlankSlide={handleAddBlankSlide}
        />

        <ExportModal
          open={exportOpen}
          project={activeProject}
          onClose={() => setExportOpen(false)}
          onExportComplete={() => void refreshAuxData(activeProject.id)}
        />

        <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />

        {/* Transient Toast */}
        {toast && (
          <div
            className={`fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-2xl text-xs font-semibold shadow-xl max-w-md ${
              toast.tone === 'error'
                ? 'bg-rose-600 text-white'
                : toast.tone === 'warning'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-slate-900/92 dark:bg-white text-white dark:text-slate-900'
            }`}
          >
            {toast.text}
          </div>
        )}
      </div>
    </FluentProvider>
  );
}
