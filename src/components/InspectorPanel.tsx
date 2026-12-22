import { useRef, useState } from 'react';
import {
  OptionsRegular,
  ColorRegular,
  MusicNote2Regular,
  ZoomInRegular,
  SparkleRegular,
  ShieldCheckmarkRegular,
  AddRegular,
  DeleteRegular,
  PlayRegular,
  PauseRegular,
  ArrowUploadRegular,
} from '@fluentui/react-icons';
import {
  BUILTIN_TRACKS,
  MOTION_PRESETS,
  type MotionPresetId,
  type ProjectSettings,
  type TypographyOption,
} from '../types/studio';
import { ToggleSwitch } from './ToggleSwitch';
import { audioEngine } from '../lib/audioEngine';

export type InspectorTab = 'motion' | 'brand' | 'audio';

interface InspectorPanelProps {
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  settings: ProjectSettings;
  activeSlideTitle?: string;
  activeSlideSubtitle?: string;
  onUpdateSettings: (patch: Partial<ProjectSettings>) => void;
  onUploadAudio: (file: File) => Promise<void>;
  onRunAiDirector: () => void;
  aiBusy: boolean;
}

export function InspectorPanel({
  tab,
  onTabChange,
  settings,
  activeSlideTitle,
  activeSlideSubtitle,
  onUpdateSettings,
  onUploadAudio,
  onRunAiDirector,
  aiBusy,
}: InspectorPanelProps) {
  const [newColor, setNewColor] = useState('#14B8A6');
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [auditionTrackId, setAuditionTrackId] = useState<string | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  const selectPreset = (presetId: MotionPresetId) => {
    const preset = MOTION_PRESETS.find((p) => p.id === presetId);
    onUpdateSettings({
      preset: presetId,
      cameraPanSpeed: preset?.defaultPanSpeed ?? settings.cameraPanSpeed,
      springEasing: presetId !== 'minimal-eng',
    });
  };

  const addBrandColor = (hex: string) => {
    const normalized = hex.toUpperCase();
    if (!settings.brand.colors.includes(normalized)) {
      onUpdateSettings({
        brand: {
          ...settings.brand,
          colors: [...settings.brand.colors.slice(0, 7), normalized],
        },
      });
    }
    setShowColorPicker(false);
  };

  const removeBrandColor = (hex: string) => {
    if (settings.brand.colors.length <= 2) return;
    onUpdateSettings({
      brand: {
        ...settings.brand,
        colors: settings.brand.colors.filter((c) => c !== hex),
      },
    });
  };

  const toggleAudition = (trackId: string, bpm: number) => {
    if (auditionTrackId === trackId) {
      audioEngine.stop();
      setAuditionTrackId(null);
    } else {
      audioEngine.start(trackId, bpm, settings.audio.volume);
      setAuditionTrackId(trackId);
    }
  };

  const tabs: Array<{ id: InspectorTab; label: string; Icon: typeof OptionsRegular }> = [
    { id: 'motion', label: 'Motion', Icon: OptionsRegular },
    { id: 'brand', label: 'Brand', Icon: ColorRegular },
    { id: 'audio', label: 'Audio', Icon: MusicNote2Regular },
  ];

  return (
    <aside className="zm-panel rounded-[22px] flex flex-col min-h-0 h-full overflow-hidden">
      {/* Top Tabs matching mockup */}
      <div className="px-2.5 pt-1.5 flex items-center gap-0.5 border-b border-slate-200/70 dark:border-slate-700/60 shrink-0">
        {tabs.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              className={`flex-1 flex items-center justify-center gap-1 py-2 text-[11.5px] font-semibold relative transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'text-purple-600 dark:text-pink-300'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
              {active && (
                <span
                  className="absolute bottom-0 left-2.5 right-2.5 h-[2px] rounded-full"
                  style={{ background: 'linear-gradient(90deg, #EC4899, #8B5CF6)' }}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Body — compact balanced rhythm so every section fits cleanly without vertical clipping */}
      <div className="flex-1 overflow-y-auto zm-scroll px-3.5 py-2.5 space-y-2.5">
        {tab === 'motion' && (
          <>
            {/* Motion Style Preset 2x2 Grid */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
                  Motion Style Preset
                </h3>
                <button
                  type="button"
                  onClick={onRunAiDirector}
                  disabled={aiBusy}
                  className="text-[10px] font-semibold text-purple-600 dark:text-pink-300 hover:underline cursor-pointer disabled:opacity-50"
                >
                  {aiBusy ? 'Directing...' : 'AI Re-direct'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {MOTION_PRESETS.map((preset) => {
                  const active = settings.preset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => selectPreset(preset.id)}
                      className={`rounded-xl px-2 py-2 text-center flex flex-col items-center justify-center min-h-[52px] transition-all cursor-pointer ${
                        active
                          ? 'zm-active-card text-slate-900 dark:text-slate-100'
                          : 'bg-white/75 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="text-[11px] font-semibold leading-tight">{preset.title}</span>
                      {preset.matchBadge && active && (
                        <span className="text-[9.5px] font-semibold text-purple-600 dark:text-pink-300 mt-0.5 tabular-nums">
                          {preset.matchBadge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Camera & Pacing */}
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/50 space-y-2">
              <div className="leading-tight">
                <h3 className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
                  Camera & Pacing
                </h3>
                <p className="text-[10.5px] font-medium text-slate-400 dark:text-slate-500">
                  Camera Options
                </p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700 dark:text-slate-300">
                  <ZoomInRegular className="w-3.5 h-3.5 text-slate-500" />
                  <span>Auto Zoom on Mockup</span>
                </div>
                <ToggleSwitch
                  checked={settings.autoZoomMockup}
                  onChange={(v) => onUpdateSettings({ autoZoomMockup: v })}
                  label="Auto Zoom on Mockup"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700 dark:text-slate-300">
                  <SparkleRegular className="w-3.5 h-3.5 text-slate-500" />
                  <span>Spring / Bounce Easing</span>
                </div>
                <ToggleSwitch
                  checked={settings.springEasing}
                  onChange={(v) => onUpdateSettings({ springEasing: v })}
                  label="Spring / Bounce Easing"
                />
              </div>

              <div className="pt-0.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  <span>Camera Pan Speed</span>
                  <span className="tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                    {settings.cameraPanSpeed.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.6}
                  step={0.05}
                  value={settings.cameraPanSpeed}
                  onChange={(e) => onUpdateSettings({ cameraPanSpeed: Number(e.target.value) })}
                  className="zm-slider w-full cursor-pointer"
                />
              </div>
            </div>

            {/* Brand & Assets */}
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/50 space-y-2">
              <h3 className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
                Brand & Assets
              </h3>

              <div>
                <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Extracted PPT Colors
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {settings.brand.colors.slice(0, 5).map((hex) => (
                    <div key={hex} className="flex flex-col items-center gap-0.5">
                      <div
                        title={hex}
                        className="w-full h-7 rounded-md border border-slate-200/90 dark:border-slate-600/70 shadow-xs"
                        style={{ backgroundColor: hex }}
                      />
                      <span className="text-[8.5px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {hex}
                      </span>
                    </div>
                  ))}
                </div>

                {showColorPicker ? (
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      type="color"
                      value={newColor}
                      onChange={(e) => setNewColor(e.target.value)}
                      className="w-7 h-6 rounded cursor-pointer border-0 bg-transparent"
                    />
                    <span className="text-[10.5px] font-mono text-slate-600 dark:text-slate-300 flex-1">
                      {newColor.toUpperCase()}
                    </span>
                    <button
                      type="button"
                      onClick={() => addBrandColor(newColor)}
                      className="px-2 py-0.5 rounded-md bg-purple-600 text-white text-[10.5px] font-semibold cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowColorPicker(true)}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-purple-600 dark:text-pink-300 hover:underline cursor-pointer"
                  >
                    <AddRegular className="w-3 h-3" />
                    <span>Add Brand Color</span>
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Typography
                </label>
                <select
                  value={settings.brand.typography}
                  onChange={(e) =>
                    onUpdateSettings({
                      brand: { ...settings.brand, typography: e.target.value as TypographyOption },
                    })
                  }
                  className="w-full rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-600 px-2.5 py-1.5 text-[11.5px] font-medium text-slate-800 dark:text-slate-100 outline-none focus:border-purple-400 cursor-pointer"
                >
                  <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                  <option value="Space Grotesk">Space Grotesk</option>
                  <option value="Segoe UI">Segoe UI</option>
                </select>
              </div>

              <div className="pt-0.5">
                <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Watermark / Logo
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700 dark:text-slate-300">
                    <ShieldCheckmarkRegular className="w-3.5 h-3.5 text-slate-500" />
                    <span>Show Product Logo on CTA</span>
                  </div>
                  <ToggleSwitch
                    checked={settings.brand.showLogoOnCta}
                    onChange={(v) => onUpdateSettings({ brand: { ...settings.brand, showLogoOnCta: v } })}
                    label="Show Product Logo on CTA"
                  />
                </div>
              </div>
            </div>
          </>
        )}

        {tab === 'brand' && (
          <div className="space-y-4 py-1">
            <div>
              <h3 className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100 mb-1">
                Product Wordmark
              </h3>
              <input
                type="text"
                value={settings.brand.logoText}
                onChange={(e) =>
                  onUpdateSettings({ brand: { ...settings.brand, logoText: e.target.value } })
                }
                placeholder="ZeroMotion"
                className="w-full rounded-xl bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-600 px-3 py-2 text-[12px] font-semibold text-slate-900 dark:text-slate-100 outline-none focus:border-purple-400"
              />
            </div>

            <div>
              <h3 className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Active Palette ({settings.brand.colors.length})
              </h3>
              <div className="space-y-1.5">
                {settings.brand.colors.map((hex, i) => (
                  <div
                    key={`${hex}-${i}`}
                    className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl bg-white/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60"
                  >
                    <input
                      type="color"
                      value={hex}
                      onChange={(e) => {
                        const updated = [...settings.brand.colors];
                        updated[i] = e.target.value.toUpperCase();
                        onUpdateSettings({ brand: { ...settings.brand, colors: updated } });
                      }}
                      className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                    />
                    <span className="text-[11.5px] font-mono font-medium text-slate-700 dark:text-slate-200 flex-1">
                      {hex}
                    </span>
                    <button
                      type="button"
                      disabled={settings.brand.colors.length <= 2}
                      onClick={() => removeBrandColor(hex)}
                      className="p-1 text-slate-400 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
                    >
                      <DeleteRegular className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => addBrandColor('#F43F5E')}
                className="mt-2.5 w-full py-1.5 rounded-xl border border-dashed border-purple-300 dark:border-purple-700 text-[11.5px] font-semibold text-purple-600 dark:text-pink-300 hover:bg-purple-50/60 dark:hover:bg-purple-950/30 transition-colors cursor-pointer"
              >
                + Add Accent Swatch
              </button>
            </div>

            <div>
              <h3 className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100 mb-1.5">
                Typography Specimen
              </h3>
              <div
                className="rounded-xl p-3 bg-white/85 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60"
                style={{ fontFamily: `"${settings.brand.typography}", sans-serif` }}
              >
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {activeSlideTitle || settings.brand.logoText || 'ZeroMotion'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                  {activeSlideSubtitle || 'Live preview typography synced to your imported PowerPoint deck.'}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'audio' && (
          <div className="space-y-3 py-1">
            <div>
              <h3 className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100 mb-2">
                Built-in Synthesized Beats
              </h3>
              <div className="space-y-1.5">
                {BUILTIN_TRACKS.map((track) => {
                  const selected = settings.audio.trackId === track.id && !settings.audio.customAudioUrl;
                  const playing = auditionTrackId === track.id;
                  return (
                    <div
                      key={track.id}
                      onClick={() =>
                        onUpdateSettings({
                          audio: {
                            ...settings.audio,
                            trackId: track.id,
                            trackName: track.name,
                            bpm: track.bpm,
                            customAudioUrl: undefined,
                            customWaveformPeaks: undefined,
                          },
                        })
                      }
                      className={`rounded-xl p-2 cursor-pointer transition-all ${
                        selected
                          ? 'zm-active-card'
                          : 'bg-white/75 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {track.name}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {track.genre} · {track.bpm} BPM
                          </div>
                        </div>
                        <button
                          type="button"
                          title={playing ? 'Stop preview' : 'Audition track'}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleAudition(track.id, track.bpm);
                          }}
                          className="w-6.5 h-6.5 rounded-full bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-pink-300 flex items-center justify-center shrink-0 cursor-pointer hover:bg-purple-200"
                        >
                          {playing ? <PauseRegular className="w-3 h-3" /> : <PlayRegular className="w-3 h-3" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <input
                ref={audioInputRef}
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp3,audio/ogg"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    await onUploadAudio(file);
                  } catch {
                    // Handled and logged by parent uploader
                  }
                }}
              />
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="w-full py-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center gap-1.5 text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:border-purple-400 cursor-pointer"
              >
                <ArrowUploadRegular className="w-3.5 h-3.5" />
                <span>Upload Custom .mp3 / .wav</span>
              </button>
            </div>

            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/50 space-y-2.5">
              <div>
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  <span>Volume</span>
                  <span className="tabular-nums font-semibold">{Math.round(settings.audio.volume * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.audio.volume}
                  onChange={(e) => {
                    const vol = Number(e.target.value);
                    audioEngine.setVolume(vol);
                    onUpdateSettings({ audio: { ...settings.audio, volume: vol } });
                  }}
                  className="zm-slider w-full cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-slate-700 dark:text-slate-300">
                  Sync Motion to Beat
                </span>
                <ToggleSwitch
                  checked={settings.audio.syncMotionToBeat}
                  onChange={(v) =>
                    onUpdateSettings({ audio: { ...settings.audio, syncMotionToBeat: v } })
                  }
                  label="Sync Motion to Beat"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-slate-700 dark:text-slate-300">
                  Snap Slides to BPM
                </span>
                <ToggleSwitch
                  checked={settings.audio.autoBeatSync}
                  onChange={(v) =>
                    onUpdateSettings({ audio: { ...settings.audio, autoBeatSync: v } })
                  }
                  label="Snap Slides to BPM"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
