export type AspectRatio = '16:9' | '9:16' | '1:1';

export type MotionPresetId = 'tech-launch' | 'apple-keynote' | 'cyber-pop' | 'minimal-eng';

export type MotionType =
  | 'Kinetic Typography'
  | '3D Mockup Zoom'
  | 'Bento Grid Bounce'
  | 'Metric Pop-up'
  | 'Logo Reveal';

export type SceneRole = 'hook' | 'reveal' | 'architecture' | 'metrics' | 'cta';

export type TransitionType = 'cross-zoom' | 'spring-slide' | 'morph-fade' | 'kinetic-wipe';

export type TypographyOption = 'Plus Jakarta Sans' | 'Space Grotesk' | 'Segoe UI';

export type NavSection =
  | 'home'
  | 'storyboard'
  | 'assets'
  | 'audio'
  | 'brand'
  | 'exports'
  | 'settings';

export interface ChartSeries {
  title: string;
  labels: string[];
  values: number[];
}

export interface SlideElement {
  id: string;
  type: 'title' | 'mockup' | 'cards' | 'metric' | 'logo' | 'bullet';
  label: string;
  content: string;
  visible: boolean;
  imageUrl?: string;
}

export interface CameraTarget {
  zoom: number;
  panX: number;
  panY: number;
  tiltX: number;
  tiltY: number;
}

export interface SlideData {
  id: string;
  projectId: string;
  orderIndex: number;
  title: string;
  subtitle: string;
  durationSec: number;
  motionType: MotionType;
  sceneRole: SceneRole;
  transition: TransitionType;
  backgroundTint: string;
  elements: SlideElement[];
  bullets: string[];
  metricValue?: string;
  metricLabel?: string;
  ctaLabel?: string;
  mediaUrl?: string;
  notes?: string;
  chartSeries?: ChartSeries;
  cameraTarget: CameraTarget;
}

export interface BrandConfig {
  colors: string[];
  typography: TypographyOption;
  showLogoOnCta: boolean;
  logoText: string;
}

export interface AudioConfig {
  trackId: string;
  trackName: string;
  bpm: number;
  autoBeatSync: boolean;
  syncMotionToBeat: boolean;
  volume: number;
  customAudioUrl?: string;
  customWaveformPeaks?: number[];
}

export interface ProjectSettings {
  aspectRatio: AspectRatio;
  preset: MotionPresetId;
  autoZoomMockup: boolean;
  springEasing: boolean;
  cameraPanSpeed: number; // 0.2 to 1.6
  brand: BrandConfig;
  audio: AudioConfig;
}

export interface Project {
  id: string;
  name: string;
  fileName: string;
  assetCount: number;
  aiSummary: string;
  aiSource: 'gemini' | 'local';
  createdAt: string;
  updatedAt: string;
  settings: ProjectSettings;
  slides: SlideData[];
}

export interface ExportLog {
  id: string;
  projectId: string;
  projectName: string;
  format: 'MP4' | 'WebM' | 'JSON';
  resolution: string;
  fps: number;
  durationSec: number;
  fileSizeBytes: number;
  engine: string;
  status: 'Completed' | 'Ready';
  createdAt: string;
}

export interface MediaAsset {
  id: string;
  projectId: string;
  name: string;
  kind: 'image' | 'audio';
  mimeType: string;
  url: string;
  sizeBytes: number;
  createdAt: string;
}

export interface AudioTrackPreset {
  id: string;
  name: string;
  bpm: number;
  genre: string;
  description: string;
}

export const BUILTIN_TRACKS: AudioTrackPreset[] = [
  {
    id: 'future-bass-04',
    name: 'Future Bass Intro 04',
    bpm: 124,
    genre: 'Electronic',
    description: 'Real-time Web Audio synthesized launch chords with sidechain pulse',
  },
  {
    id: 'keynote-ambient',
    name: 'Ambient Keynote Pulse',
    bpm: 96,
    genre: 'Cinematic',
    description: 'Warm airy Web Audio pad with subtle precision tick',
  },
  {
    id: 'cyber-pop-drive',
    name: 'SaaS Cyber Pop Drive',
    bpm: 132,
    genre: 'Upbeat Synth',
    description: 'Energetic synthesized arpeggios for rapid product reels',
  },
  {
    id: 'minimal-eng',
    name: 'Minimal Precision',
    bpm: 110,
    genre: 'Minimal',
    description: 'Clean sub-bass clicks and soft glass tones',
  },
];

export const MOTION_PRESETS: Array<{
  id: MotionPresetId;
  title: string;
  matchBadge?: string;
  description: string;
  springStiffness: number;
  defaultPanSpeed: number;
}> = [
  {
    id: 'tech-launch',
    title: 'Tech Launch / Kinetic',
    matchBadge: '90% Match',
    description: 'Dynamic 3D mockup tilt with energetic kinetic type reveals',
    springStiffness: 1.0,
    defaultPanSpeed: 0.72,
  },
  {
    id: 'apple-keynote',
    title: 'Apple Keynote',
    description: 'Silky slow zoom curves with luminous breathing gradients',
    springStiffness: 0.55,
    defaultPanSpeed: 0.48,
  },
  {
    id: 'cyber-pop',
    title: 'SaaS Cyber Pop',
    description: 'Snappy overshooting bounces synchronized tightly to BPM',
    springStiffness: 1.35,
    defaultPanSpeed: 0.92,
  },
  {
    id: 'minimal-eng',
    title: 'Minimal Engineering',
    description: 'Crisp linear glides and disciplined geometric framing',
    springStiffness: 0.4,
    defaultPanSpeed: 0.38,
  },
];

export const PRISM_HERO_URL = '/src/assets/images/prism_crystal_hero_1797899618335.jpg';
export const USER_AVATAR_URL = '/src/assets/images/user_avatar_alex_1797899618643.jpg';
