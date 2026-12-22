import type { AspectRatio, Project, ProjectSettings, SlideData, TransitionType } from '../types/studio';
import { clientLogger } from './clientLogger';

const imageCache = new Map<string, HTMLImageElement>();
const failedImages = new Set<string>();
const cutoutCache = new Map<string, HTMLCanvasElement>();
const imageLoadListeners = new Set<() => void>();
let renderErrorLogged = false;

// Reusable offscreen buffers for dual-slide transitions (zero per-frame allocation)
let transitionCanvas: HTMLCanvasElement | null = null;
let incomingCanvas: HTMLCanvasElement | null = null;

function getOffscreen(slot: 'out' | 'in', width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const ref = slot === 'out' ? transitionCanvas : incomingCanvas;
  if (ref && ref.width === width && ref.height === height) return ref;
  const next = ref ?? document.createElement('canvas');
  next.width = width;
  next.height = height;
  if (slot === 'out') transitionCanvas = next;
  else incomingCanvas = next;
  return next;
}

export function subscribeImageLoad(cb: () => void): () => void {
  imageLoadListeners.add(cb);
  return () => {
    imageLoadListeners.delete(cb);
  };
}

function createTransparentPrismCutout(img: HTMLImageElement): HTMLCanvasElement {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const octx = off.getContext('2d');
  if (!octx) return off;

  try {
    octx.drawImage(img, 0, 0);
    const imgData = octx.getImageData(0, 0, w, h);
    const d = imgData.data;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      if (sat < 0.14 && lum > 224) {
        d[i + 3] = 0;
      } else if (sat < 0.16 && lum > 202) {
        const fade = 1 - (lum - 202) / 22;
        d[i + 3] = Math.round(d[i + 3] * Math.max(0, Math.min(1, fade)));
      }
    }

    const cx = w / 2;
    const cy = h * 0.49;
    const maxR = Math.min(w, h) * 0.46;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dist = Math.hypot(x - cx, y - cy);
        if (dist > maxR) {
          d[(y * w + x) * 4 + 3] = 0;
        }
      }
    }
    octx.putImageData(imgData, 0, 0);
  } catch (err) {
    clientLogger.warn('canvas', 'Unable to extract transparent cutout (CORS or tainted canvas)', { error: err });
  }
  return off;
}

export function preloadImage(url?: string): HTMLImageElement | null {
  if (!url || failedImages.has(url)) return null;
  const cached = imageCache.get(url);
  if (cached) {
    return cached.complete && cached.naturalWidth > 0 ? cached : null;
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (
      (url.includes('prism_crystal_hero') || url.includes('prism_hero')) &&
      !cutoutCache.has(url)
    ) {
      cutoutCache.set(url, createTransparentPrismCutout(img));
    }
    imageLoadListeners.forEach((fn) => fn());
  };
  img.onerror = () => {
    failedImages.add(url);
    imageCache.delete(url);
    clientLogger.warn('canvas', `Failed to load slide image: ${url}`);
  };
  img.src = url;
  imageCache.set(url, img);
  return null;
}

export async function ensureAllSlideImagesLoaded(slides: SlideData[], timeoutMs = 6000): Promise<void> {
  const uniqueUrls = Array.from(
    new Set(
      slides
        .map((s) => s.mediaUrl)
        .filter((u): u is string => Boolean(u) && !failedImages.has(u!))
    )
  );
  if (uniqueUrls.length === 0) return;

  await Promise.all(
    uniqueUrls.map(
      (url) =>
        new Promise<void>((resolve) => {
          const existing = imageCache.get(url);
          if (existing && existing.complete) {
            resolve();
            return;
          }
          let settled = false;
          const finish = () => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve();
            }
          };
          const timer = window.setTimeout(() => {
            clientLogger.warn('canvas', `Timed out waiting for export image: ${url}`);
            finish();
          }, timeoutMs);

          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            imageCache.set(url, img);
            if (
              (url.includes('prism_crystal_hero') || url.includes('prism_hero')) &&
              !cutoutCache.has(url)
            ) {
              cutoutCache.set(url, createTransparentPrismCutout(img));
            }
            finish();
          };
          img.onerror = () => {
            failedImages.add(url);
            imageCache.delete(url);
            clientLogger.warn('canvas', `Export image failed to load: ${url}`);
            finish();
          };
          img.src = url;
        })
    )
  );
}

export function getLogicalDimensions(aspectRatio: AspectRatio, resolution: '1080p' | '720p' = '1080p') {
  const scale = resolution === '1080p' ? 1.5 : 1;
  if (aspectRatio === '9:16') return { width: Math.round(720 * scale), height: Math.round(1280 * scale) };
  if (aspectRatio === '1:1') return { width: Math.round(720 * scale), height: Math.round(720 * scale) };
  return { width: Math.round(1280 * scale), height: Math.round(720 * scale) };
}

// ---- Math & Easing ----

function clamp(v: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - clamp(t), 3);
}

function easeInCubic(t: number) {
  const x = clamp(t);
  return x * x * x;
}

function easeInOutCubic(t: number) {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutExpo(t: number) {
  const x = clamp(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

function easeOutSpring(t: number, stiffness = 1) {
  const x = clamp(t);
  if (x === 0 || x === 1) return x;
  const c4 = (2 * Math.PI) / (3.1 - Math.min(1.0, stiffness * 0.45));
  return Math.pow(2, -8.5 * x) * Math.sin((x * 9.5 - 0.75) * c4) + 1;
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp((x - edge0) / Math.max(0.0001, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, Math.max(0, w / 2), Math.max(0, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// ---- Color Utilities ----

function parseHex(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return null;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return `rgba(99, 102, 241, ${alpha})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function mixHex(hexA: string, hexB: string, ratio: number): string {
  const a = parseHex(hexA) || [15, 23, 42];
  const b = parseHex(hexB) || [255, 255, 255];
  const t = clamp(ratio, 0, 1);
  return `rgb(${Math.round(a[0] * (1 - t) + b[0] * t)}, ${Math.round(a[1] * (1 - t) + b[1] * t)}, ${Math.round(a[2] * (1 - t) + b[2] * t)})`;
}

function mixWithWhite(hex: string, ratio: number): string {
  return mixHex(hex, '#FFFFFF', ratio);
}

function mixWithDark(hex: string, ratio: number): string {
  return mixHex(hex, '#060A14', ratio);
}

function isNeutralHex(hex: string): boolean {
  const rgb = parseHex(hex);
  if (!rgb) return true;
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  return max === 0 || (max - min) / max < 0.18;
}

function luminance(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) return 0.5;
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

function resolvePalette(settings: ProjectSettings) {
  const colors =
    settings.brand.colors.length >= 2
      ? settings.brand.colors
      : ['#EC4899', '#8B5CF6', '#0F172A', '#FFFFFF', '#38BDF8'];
  const chromatic = colors.filter((c) => !isNeutralHex(c));
  const primary = chromatic[0] || colors[0] || '#EC4899';
  const secondary = chromatic[1] || colors[1] || primary;
  // Pick a bright pop accent for dark cinema highlights
  const sortedByLum = [...chromatic].sort((a, b) => luminance(b) - luminance(a));
  const tertiary = chromatic[2] || sortedByLum[0] || '#38BDF8';
  const highlight = sortedByLum[0] && luminance(sortedByLum[0]) > 0.55 ? sortedByLum[0] : mixWithWhite(secondary, 0.25);
  const darkText = '#0B1120';
  return { primary, secondary, tertiary, highlight, darkText, colors };
}

function resolveSceneTheme(
  slide: SlideData,
  slideIndex: number,
  preset: ProjectSettings['preset']
): 'dark' | 'light' {
  if (preset === 'cyber-pop') return 'dark';
  if (preset === 'apple-keynote') {
    if (slide.sceneRole === 'hook' || slide.sceneRole === 'cta') return 'dark';
    return 'light';
  }
  if (preset === 'minimal-eng') {
    return slide.sceneRole === 'hook' || slide.sceneRole === 'architecture' ? 'dark' : 'light';
  }
  // tech-launch: dramatic alternating launch trailer rhythm (opens dark, breathes light, builds dark, closes dark)
  if (slide.sceneRole === 'hook' || slide.sceneRole === 'architecture' || slide.sceneRole === 'cta') return 'dark';
  if (slide.sceneRole === 'reveal' || slide.sceneRole === 'metrics') return slideIndex % 2 === 1 ? 'light' : 'dark';
  return slideIndex % 2 === 0 ? 'dark' : 'light';
}

// ---- Text & Slide Utilities ----

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 3): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

function isElementVisible(slide: SlideData, type: string): boolean {
  const matching = slide.elements.filter((e) => e.type === type);
  if (matching.length === 0) return true;
  return matching.some((e) => e.visible);
}

function normalizeCmp(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '').trim();
}

function getUniqueBullets(slide: SlideData, max = 4): string[] {
  const subKey = normalizeCmp(slide.subtitle || '');
  const titleKey = normalizeCmp(slide.title || '');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of slide.bullets) {
    const trimmed = b.trim();
    if (!trimmed) continue;
    // Skip stray decorative badge digits or bare punctuation even on legacy imported records
    if (/^#?\d{1,3}[.)]?$/.test(trimmed) || /^\d{1,3}\s*\/\s*\d{1,3}$/.test(trimmed) || !/[\p{L}\p{N}]/u.test(trimmed)) {
      continue;
    }
    const k = normalizeCmp(trimmed);
    if (!k || k === titleKey || (subKey && k === subKey) || seen.has(k)) continue;
    seen.add(k);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

export function findActiveSlideAtTime(slides: SlideData[], globalTime: number) {
  if (slides.length === 0) {
    return { index: 0, slide: null as SlideData | null, startSec: 0, endSec: 0, localTime: 0, progress: 0 };
  }
  let cursor = 0;
  for (let i = 0; i < slides.length; i++) {
    const dur = Math.max(0.5, slides[i].durationSec);
    if (globalTime < cursor + dur || i === slides.length - 1) {
      const localTime = clamp(globalTime - cursor, 0, dur);
      return {
        index: i,
        slide: slides[i],
        startSec: cursor,
        endSec: cursor + dur,
        localTime,
        progress: clamp(localTime / dur, 0, 1),
      };
    }
    cursor += dur;
  }
  const last = slides[slides.length - 1];
  return {
    index: slides.length - 1,
    slide: last,
    startSec: Math.max(0, cursor - last.durationSec),
    endSec: cursor,
    localTime: last.durationSec,
    progress: 1,
  };
}

// Compute which bullet/item currently holds the animated "story spotlight" during Beat B
function getSpotlightState(localTime: number, durationSec: number, itemCount: number) {
  if (itemCount <= 0) return { activeIdx: -1, beatProgress: 0 };
  const start = Math.min(0.65, durationSec * 0.16);
  const end = Math.max(start + 0.5, durationSec - 0.35);
  const span = Math.max(0.4, end - start);
  const clamped = clamp((localTime - start) / span, 0, 0.9999);
  const scaled = clamped * itemCount;
  return {
    activeIdx: Math.floor(scaled),
    beatProgress: scaled - Math.floor(scaled),
  };
}

// ---- Reusable Motion-Graphics Primitives (Zero shadowBlur for 60 FPS!) ----

function drawSoftGlowRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  tintHex: string,
  strength = 1,
  isDark = true
) {
  ctx.save();
  roundRectPath(ctx, x - 3, y + 12, w + 6, h + 4, r + 4);
  ctx.fillStyle = isDark ? `rgba(0, 0, 0, ${0.42 * strength})` : hexToRgba(tintHex, 0.12 * strength);
  ctx.fill();
  roundRectPath(ctx, x - 1, y + 4, w + 2, h + 2, r + 1);
  ctx.fillStyle = isDark ? hexToRgba(tintHex, 0.14 * strength) : `rgba(15, 23, 42, ${0.07 * strength})`;
  ctx.fill();
  ctx.restore();
}

function drawLightSheen(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  globalTime: number,
  speed = 0.42,
  alpha = 0.24
) {
  const phase = ((globalTime * speed) % 1.9) - 0.45;
  if (phase < -0.25 || phase > 1.25) return;
  const cx = x + w * phase;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const grad = ctx.createLinearGradient(cx - w * 0.2, y, cx + w * 0.2, y + h);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

// Giant scrolling kinetic ghost marquee in parallax behind the hero
function drawBackgroundMarquee(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  rawText: string,
  yPos: number,
  fontSize: number,
  fontFamily: string,
  color: string,
  time: number,
  speed: number,
  isDark: boolean,
  direction = -1
) {
  const clean = (rawText || 'ZEROMOTION').toUpperCase().replace(/\s+/g, ' ').trim().slice(0, 42);
  const phrase = `${clean}  •  `;
  ctx.save();
  ctx.font = `900 ${fontSize}px "${fontFamily}", sans-serif`;
  ctx.textBaseline = 'middle';
  const phraseW = Math.max(240, ctx.measureText(phrase).width);
  const offset = (((time * speed * direction) % phraseW) + phraseW) % phraseW;

  ctx.strokeStyle = isDark ? hexToRgba(color, 0.14) : hexToRgba(color, 0.085);
  ctx.fillStyle = isDark ? hexToRgba(color, 0.035) : hexToRgba(color, 0.025);
  ctx.lineWidth = Math.max(1.5, fontSize * 0.015);

  for (let x = -phraseW + offset; x < w + phraseW; x += phraseW) {
    ctx.fillText(phrase, x, yPos);
    ctx.strokeText(phrase, x, yPos);
  }
  ctx.restore();
}

// Cinematic Dark Obsidian Aurora + 3D Perspective Grid OR Luminous Studio Glass Stage
function drawCinematicBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primary: string,
  secondary: string,
  tertiary: string,
  time: number,
  bpm: number,
  isDark: boolean,
  isMinimal: boolean,
  withPerspectiveGrid: boolean,
  titleHint: string,
  fontFamily: string
) {
  const beatPeriod = 60 / Math.max(60, bpm);
  const beatPulse = Math.exp(-((time % beatPeriod) / beatPeriod) * 5.2);

  if (isDark) {
    // Rich deep obsidian gradient tinted by the PPTX deck's real brand hue
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, mixWithDark(primary, 0.87));
    bg.addColorStop(0.52, '#060A15');
    bg.addColorStop(1, mixWithDark(secondary, 0.84));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Saturated volumetric aurora mesh blobs drifting continuously
    const driftX = Math.sin(time * 0.55) * w * 0.1;
    const driftY = Math.cos(time * 0.42) * h * 0.08;
    const rBig = Math.max(w, h) * (0.52 + beatPulse * 0.06);

    const a1 = ctx.createRadialGradient(w * 0.2 + driftX, h * 0.26 + driftY, 0, w * 0.2 + driftX, h * 0.26 + driftY, rBig);
    a1.addColorStop(0, hexToRgba(primary, 0.42 + beatPulse * 0.1));
    a1.addColorStop(0.45, hexToRgba(primary, 0.12));
    a1.addColorStop(1, hexToRgba(primary, 0));
    ctx.fillStyle = a1;
    ctx.fillRect(0, 0, w, h);

    const a2 = ctx.createRadialGradient(w * 0.82 - driftX * 0.8, h * 0.72 - driftY, 0, w * 0.82 - driftX * 0.8, h * 0.72 - driftY, rBig);
    a2.addColorStop(0, hexToRgba(secondary, 0.38 + beatPulse * 0.08));
    a2.addColorStop(0.48, hexToRgba(tertiary, 0.1));
    a2.addColorStop(1, hexToRgba(secondary, 0));
    ctx.fillStyle = a2;
    ctx.fillRect(0, 0, w, h);

    const a3 = ctx.createRadialGradient(w * 0.55 + Math.cos(time * 0.38) * w * 0.15, h * 0.15, 0, w * 0.55, h * 0.15, rBig * 0.65);
    a3.addColorStop(0, hexToRgba(tertiary, 0.22));
    a3.addColorStop(1, hexToRgba(tertiary, 0));
    ctx.fillStyle = a3;
    ctx.fillRect(0, 0, w, h);

    // 3D receding perspective floor grid (real motion-graphics depth!)
    if (withPerspectiveGrid) {
      ctx.save();
      const horizonY = h * 0.66;
      const vpX = w * 0.5 + Math.sin(time * 0.35) * w * 0.05;
      ctx.strokeStyle = hexToRgba(primary, 0.2 + beatPulse * 0.06);
      ctx.lineWidth = 1.1;

      const numRays = 16;
      for (let i = -numRays / 2; i <= numRays / 2; i++) {
        ctx.beginPath();
        ctx.moveTo(vpX + i * (w * 0.03), horizonY);
        ctx.lineTo(vpX + i * (w * 0.22), h + 10);
        ctx.stroke();
      }
      const numRows = 8;
      const scroll = (time * 0.55) % 1;
      for (let r = 0; r < numRows; r++) {
        const depth = (r + scroll) / numRows;
        const y = horizonY + Math.pow(depth, 1.85) * (h - horizonY);
        ctx.strokeStyle = hexToRgba(secondary, 0.06 + depth * 0.24);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      // Glowing horizon line
      const hg = ctx.createLinearGradient(0, horizonY, w, horizonY);
      hg.addColorStop(0, 'rgba(255,255,255,0)');
      hg.addColorStop(0.5, hexToRgba(tertiary, 0.45));
      hg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = hg;
      ctx.fillRect(0, horizonY - 1, w, 2);
      ctx.restore();
    }

    // Subtle rising luminous particles drifting up across the dark stage
    const particleCount = 26;
    ctx.save();
    for (let i = 0; i < particleCount; i++) {
      const seed = i * 97.13;
      const px = (((seed * 0.173) % 1) * w + Math.sin(time * (0.4 + (i % 5) * 0.12) + i) * 26 + w) % w;
      const py = (((1 - ((time * (0.04 + (i % 4) * 0.015) + (seed % 1)) % 1)) * h) + h) % h;
      const pr = 1.2 + (i % 3) * 1.1 + beatPulse * 0.9;
      ctx.fillStyle = hexToRgba(i % 3 === 0 ? '#FFFFFF' : i % 2 === 0 ? primary : secondary, 0.22 + (i % 4) * 0.11);
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Giant kinetic background marquee typography
    if (titleHint && !isMinimal) {
      drawBackgroundMarquee(ctx, w, h, titleHint, h * 0.16, Math.round(Math.min(w, h) * 0.13), fontFamily, primary, time, 54, true, -1);
      drawBackgroundMarquee(ctx, w, h, titleHint, h * 0.88, Math.round(Math.min(w, h) * 0.1), fontFamily, secondary, time, 38, true, 1);
    }

    // Subtle vignette framing edges for filmic focus
    const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.78);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(2,6,23,0.52)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  } else {
    // Luminous Apple-Keynote / Linear light glass stage (not flat white PPT!)
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, mixWithWhite(primary, 0.88));
    bg.addColorStop(0.48, '#F8FAFC');
    bg.addColorStop(1, mixWithWhite(secondary, 0.85));
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const driftX = Math.sin(time * 0.5) * w * 0.08;
    const driftY = Math.cos(time * 0.4) * h * 0.06;
    const r = Math.max(w, h) * (0.48 + beatPulse * 0.04);

    const o1 = ctx.createRadialGradient(w * 0.12 + driftX, h * 0.18 + driftY, 0, w * 0.12 + driftX, h * 0.18 + driftY, r);
    o1.addColorStop(0, hexToRgba(primary, 0.24));
    o1.addColorStop(1, hexToRgba(primary, 0));
    ctx.fillStyle = o1;
    ctx.fillRect(0, 0, w, h);

    const o2 = ctx.createRadialGradient(w * 0.88 - driftX, h * 0.84 - driftY, 0, w * 0.88 - driftX, h * 0.84 - driftY, r);
    o2.addColorStop(0, hexToRgba(secondary, 0.24));
    o2.addColorStop(1, hexToRgba(secondary, 0));
    ctx.fillStyle = o2;
    ctx.fillRect(0, 0, w, h);

    // Moving architectural hairline grid
    if (!isMinimal) {
      const step = Math.round(Math.min(w, h) * 0.075);
      const sx = (time * 18) % step;
      const sy = (time * 10) % step;
      ctx.save();
      ctx.strokeStyle = hexToRgba(primary, 0.07);
      ctx.lineWidth = 1;
      for (let gx = -step + sx; gx < w + step; gx += step) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      for (let gy = -step + sy; gy < h + step; gy += step) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (titleHint && !isMinimal) {
      drawBackgroundMarquee(ctx, w, h, titleHint, h * 0.88, Math.round(Math.min(w, h) * 0.12), fontFamily, primary, time, 40, false, -1);
    }
  }
}

// Fast glowing orbital rings with traveling comet sparks
function drawOrbitTrails(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primary: string,
  secondary: string,
  time: number,
  isDark: boolean,
  opacity = 1
) {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(w * 0.5, h * 0.5);

  for (let i = 0; i < 2; i++) {
    ctx.save();
    ctx.rotate(-0.26 + i * 0.42 + Math.sin(time * 0.46 + i) * 0.07);
    const rx = w * (0.4 + i * 0.07);
    const ry = h * (0.28 + i * 0.06);

    const grad = ctx.createLinearGradient(-rx, -ry, rx, ry);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.28, hexToRgba(i === 0 ? primary : secondary, isDark ? 0.55 : 0.4));
    grad.addColorStop(0.55, isDark ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.82, hexToRgba(i === 0 ? secondary : primary, isDark ? 0.48 : 0.35));
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = i === 0 ? 2.4 : 1.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Comet spark traveling smoothly around orbit
    const angle = time * (1.05 + i * 0.32) + i * 2.4;
    const cx = Math.cos(angle) * rx;
    const cy = Math.sin(angle) * ry;
    const spark = ctx.createRadialGradient(cx, cy, 0, cx, cy, 20);
    spark.addColorStop(0, '#FFFFFF');
    spark.addColorStop(0.32, hexToRgba(i === 0 ? primary : secondary, 0.9));
    spark.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = spark;
    ctx.beginPath();
    ctx.arc(cx, cy, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

// Word-by-word masked kinetic typography reveal with gradient power word & laser underline
function drawKineticHeadline(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  fontSize: number,
  fontFamily: string,
  textColor: string,
  accentA: string,
  accentB: string,
  localTime: number,
  exitT: number,
  align: CanvasTextAlign = 'left',
  maxLines = 3,
  underline = true,
  easeFn: (t: number) => number = easeOutExpo
) {
  ctx.save();
  ctx.font = `800 ${fontSize}px "${fontFamily}", sans-serif`;
  ctx.textBaseline = 'alphabetic';
  const lines = wrapTextLines(ctx, text, maxWidth, maxLines);
  const lineH = fontSize * 1.12;
  let globalWordIdx = 0;

  lines.forEach((line, li) => {
    const words = line.split(/\s+/).filter(Boolean);
    const totalLineW = ctx.measureText(line).width;
    let cursorX =
      align === 'center'
        ? x - totalLineW / 2
        : align === 'right'
          ? x - totalLineW
          : x;
    const baseY = y + li * lineH;

    ctx.save();
    ctx.beginPath();
    ctx.rect(
      align === 'center' ? x - maxWidth * 0.62 : align === 'right' ? x - maxWidth - 20 : x - 14,
      baseY - fontSize * 1.18,
      maxWidth * 1.28,
      fontSize * 1.52
    );
    ctx.clip();

    words.forEach((word, wi) => {
      const wordStr = wi < words.length - 1 ? `${word} ` : word;
      const wordW = ctx.measureText(wordStr).width;
      const delay = 0.04 + globalWordIdx * 0.06;
      const enterT = easeFn(clamp((localTime - delay) / 0.48));
      const yOffset = (1 - enterT) * fontSize * 1.05 - exitT * fontSize * 0.75;

      ctx.globalAlpha = clamp(enterT * 1.3) * (1 - exitT);
      const isHighlight = words.length >= 2 && li === lines.length - 1 && wi === words.length - 1;
      if (isHighlight) {
        const g = ctx.createLinearGradient(cursorX, baseY - fontSize, cursorX + wordW, baseY);
        g.addColorStop(0, accentA);
        g.addColorStop(1, accentB);
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = textColor;
      }
      ctx.fillText(word, cursorX, baseY + yOffset);
      cursorX += wordW;
      globalWordIdx += 1;
    });
    ctx.restore();
  });

  if (underline && lines.length > 0) {
    const uT = easeOutExpo(clamp((localTime - 0.25) / 0.56)) * (1 - exitT);
    if (uT > 0.01) {
      const barW = Math.min(maxWidth * 0.48, fontSize * 3.6) * uT;
      const barY = y + (lines.length - 1) * lineH + fontSize * 0.28;
      const barX = align === 'center' ? x - barW / 2 : align === 'right' ? x - barW : x;
      const uGrad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
      uGrad.addColorStop(0, accentA);
      uGrad.addColorStop(1, accentB);
      roundRectPath(ctx, barX, barY, barW, Math.max(4, fontSize * 0.095), 99);
      ctx.fillStyle = uGrad;
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawCrystalBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  primary: string,
  secondary: string,
  tertiary: string,
  time: number,
  mediaImg: HTMLImageElement | null,
  blendMode: GlobalCompositeOperation = 'screen'
) {
  ctx.save();
  ctx.translate(cx, cy + Math.sin(time * 2.2) * (size * 0.032));

  const halo = ctx.createRadialGradient(0, 0, size * 0.06, 0, 0, size * 0.78);
  halo.addColorStop(0, hexToRgba(primary, 0.5));
  halo.addColorStop(0.42, hexToRgba(secondary, 0.25));
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.78, 0, Math.PI * 2);
  ctx.fill();

  if (mediaImg) {
    const fileKey = mediaImg.src.split('/').pop() || '';
    const sprite = Array.from(cutoutCache.entries()).find(([k]) => fileKey && k.includes(fileKey))?.[1];
    const drawSize = size * 1.12;
    if (sprite && sprite.width > 0 && sprite.height > 0) {
      ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
    } else {
      ctx.save();
      ctx.globalCompositeOperation = blendMode;
      ctx.drawImage(mediaImg, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
      ctx.restore();
    }
  } else {
    ctx.rotate(Math.sin(time * 0.85) * 0.14);
    const r = size * 0.42;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.86, -r * 0.12);
    ctx.lineTo(r * 0.62, r * 0.72);
    ctx.lineTo(-r * 0.62, r * 0.72);
    ctx.lineTo(-r * 0.86, -r * 0.12);
    ctx.closePath();
    const g = ctx.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, primary);
    g.addColorStop(0.5, secondary);
    g.addColorStop(1, tertiary);
    ctx.fillStyle = g;
    ctx.fill();
  }
  ctx.restore();
}

// Cinematic framed PPTX image/diagram with Ken Burns zoom, sweeping HUD scanline & glowing border
function drawCinematicMediaStage(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  img: HTMLImageElement,
  accent: string,
  secondary: string,
  reveal: number,
  progress: number,
  globalTime: number,
  isDark: boolean,
  tilt = 0,
  focused = false
) {
  const natW = Math.max(1, img.naturalWidth);
  const natH = Math.max(1, img.naturalHeight);
  const pad = Math.min(w, h) * 0.032;
  const innerW = Math.max(10, w - pad * 2);
  const innerH = Math.max(10, h - pad * 2);
  const scale = Math.min(innerW / natW, innerH / natH);
  const baseDrawW = natW * scale;
  const baseDrawH = natH * scale;
  // Stronger perceptible Ken Burns motion (1.00 -> 1.13 zoom + smooth pan!)
  const kbZoom = 1.0 + easeInOutCubic(progress) * (focused ? 0.14 : 0.09);
  const panX = Math.sin(progress * Math.PI * 1.15) * (w * 0.022);
  const panY = Math.cos(progress * Math.PI * 0.9) * (h * 0.016);

  ctx.save();
  ctx.globalAlpha = clamp(reveal);
  const floatY = Math.sin(globalTime * 1.8) * 4.5;
  ctx.translate(x + w / 2, y + h / 2 + (1 - reveal) * 32 + floatY);
  ctx.rotate(tilt * (1 - progress * 0.55));
  const stageScale = (0.9 + reveal * 0.1) * (focused ? 1.035 : 1);
  ctx.scale(stageScale, stageScale);
  ctx.translate(-w / 2, -h / 2);

  // Colored backplate rim glow
  if (isDark) {
    roundRectPath(ctx, -6, -6, w + 12, h + 12, 24);
    const aura = ctx.createLinearGradient(0, 0, w, h);
    aura.addColorStop(0, hexToRgba(accent, focused ? 0.45 : 0.25));
    aura.addColorStop(1, hexToRgba(secondary, focused ? 0.4 : 0.22));
    ctx.fillStyle = aura;
    ctx.fill();
  }

  drawSoftGlowRect(ctx, 0, 0, w, h, 20, accent, 1.35, isDark);
  roundRectPath(ctx, 0, 0, w, h, 20);
  ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255, 255, 255, 0.97)';
  ctx.fill();

  // Animated border highlight
  const borderGrad = ctx.createLinearGradient(0, 0, w, h);
  borderGrad.addColorStop(0, hexToRgba(accent, focused ? 0.95 : 0.55));
  borderGrad.addColorStop(0.5, 'rgba(255,255,255,0.65)');
  borderGrad.addColorStop(1, hexToRgba(secondary, focused ? 0.95 : 0.5));
  ctx.strokeStyle = borderGrad;
  ctx.lineWidth = focused ? 2.6 : 1.8;
  ctx.stroke();

  // Inner image viewport (clean white mat behind transparent PNG diagrams so text stays readable)
  const clipX = (w - baseDrawW) / 2;
  const clipY = (h - baseDrawH) / 2;
  ctx.save();
  roundRectPath(ctx, clipX, clipY, baseDrawW, baseDrawH, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.clip();
  const dw = baseDrawW * kbZoom;
  const dh = baseDrawH * kbZoom;
  ctx.drawImage(img, (w - dw) / 2 + panX, (h - dh) / 2 + panY, dw, dh);

  // Live optical scanline sweep across technical diagrams/screenshots
  const scanPhase = (globalTime * 0.48) % 1.4;
  if (scanPhase < 1) {
    const scanY = clipY + baseDrawH * scanPhase;
    const sg = ctx.createLinearGradient(0, scanY - 26, 0, scanY + 4);
    sg.addColorStop(0, hexToRgba(accent, 0));
    sg.addColorStop(0.85, hexToRgba(accent, focused ? 0.28 : 0.16));
    sg.addColorStop(1, hexToRgba(secondary, focused ? 0.65 : 0.35));
    ctx.fillStyle = sg;
    ctx.fillRect(clipX, scanY - 26, baseDrawW, 30);
  }
  ctx.restore();

  // Glass reflection sheen
  drawLightSheen(ctx, 0, 0, w, h, 20, globalTime, 0.36, isDark ? 0.2 : 0.28);

  // Precision viewfinder corner ticks
  const tick = 16;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(8, 8 + tick); ctx.lineTo(8, 8); ctx.lineTo(8 + tick, 8);
  ctx.moveTo(w - 8 - tick, 8); ctx.lineTo(w - 8, 8); ctx.lineTo(w - 8, 8 + tick);
  ctx.stroke();
  ctx.strokeStyle = secondary;
  ctx.beginPath();
  ctx.moveTo(8, h - 8 - tick); ctx.lineTo(8, h - 8); ctx.lineTo(8 + tick, h - 8);
  ctx.moveTo(w - 8 - tick, h - 8); ctx.lineTo(w - 8, h - 8); ctx.lineTo(w - 8, h - 8 - tick);
  ctx.stroke();

  ctx.restore();
}

// Parse KPI string like "99.9%", "4.2x", "Rp 12M" so numbers animate smoothly from 0
function formatCountUp(rawValue: string, t: number): string {
  const match = rawValue.match(/^([^0-9.-]*)([0-9]+(?:\.[0-9]+)?)(.*)$/);
  if (!match) return rawValue;
  const [, prefix, numStr, suffix] = match;
  const target = parseFloat(numStr);
  if (!Number.isFinite(target)) return rawValue;
  const decimals = numStr.includes('.') ? numStr.split('.')[1].length : 0;
  const current = target * easeOutExpo(clamp(t));
  return `${prefix}${current.toFixed(decimals)}${suffix}`;
}

function drawFloatingMetricCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  value: string,
  label: string,
  primary: string,
  secondary: string,
  fontFamily: string,
  reveal: number,
  countT: number,
  globalTime: number,
  isDark: boolean
) {
  ctx.save();
  ctx.translate(x, y + (1 - reveal) * 28 + Math.sin(globalTime * 2.2) * 4);
  ctx.rotate(-0.025 + Math.sin(globalTime * 1.1) * 0.01);
  ctx.globalAlpha = clamp(reveal);

  drawSoftGlowRect(ctx, 0, 0, w, h, 18, primary, 1.2, isDark);
  roundRectPath(ctx, 0, 0, w, h, 18);
  ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.96)';
  ctx.fill();
  ctx.strokeStyle = hexToRgba(primary, isDark ? 0.55 : 0.25);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = isDark ? '#94A3B8' : '#64748B';
  ctx.font = `600 ${Math.round(h * 0.105)}px "${fontFamily}", sans-serif`;
  ctx.fillText(label.slice(0, 22), w * 0.1, h * 0.28);

  const vg = ctx.createLinearGradient(w * 0.1, 0, w * 0.7, 0);
  vg.addColorStop(0, isDark ? '#FFFFFF' : '#0F172A');
  vg.addColorStop(1, primary);
  ctx.fillStyle = vg;
  ctx.font = `800 ${Math.round(h * 0.28)}px "${fontFamily}", sans-serif`;
  ctx.fillText(formatCountUp(value, countT).slice(0, 10), w * 0.1, h * 0.62);

  const barCount = 4;
  const barAreaW = w * 0.28;
  const barW = barAreaW / barCount;
  for (let i = 0; i < barCount; i++) {
    const wave = 1 + Math.sin(globalTime * 3.8 + i * 0.9) * 0.12;
    const bh = h * (0.14 + (i + 1) * 0.09) * clamp(reveal * 1.1) * wave;
    const bx = w * 0.63 + i * barW;
    const by = h * 0.78 - bh;
    const bGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
    bGrad.addColorStop(0, secondary);
    bGrad.addColorStop(1, primary);
    roundRectPath(ctx, bx, by, Math.max(4, barW - 4), bh, 3);
    ctx.fillStyle = bGrad;
    ctx.fill();
  }
  ctx.restore();
}

// Self-drawing spline chart with glowing tracking spark cursor
function drawFloatingChartCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  series: NonNullable<SlideData['chartSeries']>,
  primary: string,
  secondary: string,
  fontFamily: string,
  reveal: number,
  drawProgress: number,
  time: number,
  isDark: boolean
) {
  const rawVals = series.values.filter((v) => Number.isFinite(v));
  if (rawVals.length < 2) return;

  const minVal = Math.min(...rawVals);
  const maxVal = Math.max(...rawVals);
  const span = Math.max(0.0001, maxVal - minVal);

  ctx.save();
  ctx.translate(x, y + (1 - reveal) * 28 + Math.sin(time * 1.9) * 3);
  ctx.rotate(0.014);
  ctx.globalAlpha = clamp(reveal);

  drawSoftGlowRect(ctx, 0, 0, w, h, 20, secondary, 1.25, isDark);
  roundRectPath(ctx, 0, 0, w, h, 20);
  ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.97)';
  ctx.fill();
  ctx.strokeStyle = hexToRgba(primary, isDark ? 0.5 : 0.22);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  ctx.fillStyle = isDark ? '#F8FAFC' : '#0F172A';
  ctx.font = `700 ${Math.round(h * 0.105)}px "${fontFamily}", sans-serif`;
  ctx.fillText((series.title || 'Deck Chart').slice(0, 26), w * 0.08, h * 0.2);

  ctx.fillStyle = isDark ? '#94A3B8' : '#64748B';
  ctx.font = `500 ${Math.round(h * 0.07)}px "${fontFamily}", sans-serif`;
  ctx.fillText(`${rawVals.length} data points from deck`, w * 0.08, h * 0.29);

  const px = w * 0.08;
  const py = h * 0.77;
  const pw = w * 0.84;
  const ph = h * 0.38;

  // Faint horizontal chart gridlines
  ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.06)';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 3; g++) {
    const gy = py - (g / 3) * ph;
    ctx.beginPath();
    ctx.moveTo(px, gy);
    ctx.lineTo(px + pw, gy);
    ctx.stroke();
  }

  const pts = rawVals.map((v, idx, arr) => {
    const norm = maxVal === minVal ? 0.5 : 0.14 + ((v - minVal) / span) * 0.78;
    return {
      x: px + (idx / (arr.length - 1)) * pw,
      y: py - (norm + Math.sin(time * 2.1 + idx) * 0.015) * ph * clamp(reveal),
    };
  });

  const traceT = easeInOutCubic(clamp(drawProgress));
  ctx.save();
  ctx.beginPath();
  ctx.rect(px - 8, py - ph - 18, pw * traceT + 16, ph + 32);
  ctx.clip();

  const areaGrad = ctx.createLinearGradient(0, py - ph, 0, py);
  areaGrad.addColorStop(0, hexToRgba(secondary, isDark ? 0.45 : 0.34));
  areaGrad.addColorStop(1, hexToRgba(primary, 0.02));
  ctx.beginPath();
  ctx.moveTo(pts[0].x, py);
  ctx.lineTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.lineTo(last.x, py);
  ctx.closePath();
  ctx.fillStyle = areaGrad;
  ctx.fill();

  const lineGrad = ctx.createLinearGradient(px, 0, px + pw, 0);
  lineGrad.addColorStop(0, secondary);
  lineGrad.addColorStop(1, primary);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  ctx.lineTo(last.x, last.y);
  ctx.strokeStyle = lineGrad;
  ctx.lineWidth = 3.6;
  ctx.stroke();

  pts.forEach((pt, idx) => {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, idx === pts.length - 1 ? 5.2 : 3.2, 0, Math.PI * 2);
    ctx.fillStyle = idx === pts.length - 1 ? primary : secondary;
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  });
  ctx.restore();

  // Moving glowing cursor head tracing along the chart tip
  const headIdx = Math.min(pts.length - 1, Math.floor(traceT * (pts.length - 1)));
  const headPt = pts[headIdx];
  if (headPt && traceT > 0.03) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(primary, 0.35);
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(headPt.x, py - ph);
    ctx.lineTo(headPt.x, py);
    ctx.stroke();
    ctx.setLineDash([]);
    const glow = ctx.createRadialGradient(headPt.x, headPt.y, 0, headPt.x, headPt.y, 16);
    glow.addColorStop(0, '#FFFFFF');
    glow.addColorStop(0.4, primary);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(headPt.x, headPt.y, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const labels = series.labels || [];
  if (labels.length > 0) {
    ctx.fillStyle = isDark ? '#94A3B8' : '#64748B';
    ctx.font = `500 ${Math.round(h * 0.065)}px "${fontFamily}", sans-serif`;
    const maxLabels = Math.min(5, labels.length);
    for (let i = 0; i < maxLabels; i++) {
      const idx = maxLabels === 1 ? 0 : Math.round((i / (maxLabels - 1)) * (labels.length - 1));
      const lx = maxLabels === 1 ? px : px + (i / (maxLabels - 1)) * (pw - 24);
      ctx.fillText(String(labels[idx] ?? '').slice(0, 8), lx, h * 0.91);
    }
  }
  ctx.restore();
}

// Minimalist cinema chrome (slim bottom progress + subtle audio-reactive EQ + tiny chapter tag)
function drawCinemaChrome(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  slideIndex: number,
  totalSlides: number,
  globalProgress: number,
  slide: SlideData,
  primary: string,
  secondary: string,
  fontFamily: string,
  globalTime: number,
  bpm: number,
  isDark: boolean
) {
  const unit = Math.min(w, h);
  const padX = Math.round(unit * 0.05);
  const topY = Math.round(unit * 0.05);

  // Subtle editorial top-left label (no chunky white pill box!)
  ctx.save();
  const label = `${String(slideIndex + 1).padStart(2, '0')} / ${String(Math.max(1, totalSlides)).padStart(2, '0')}   ·   ${slide.motionType.toUpperCase()}`;
  ctx.font = `700 ${Math.max(10, Math.round(unit * 0.0155))}px "${fontFamily}", sans-serif`;
  ctx.fillStyle = primary;
  ctx.beginPath();
  ctx.arc(padX + 4, topY + 6, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isDark ? 'rgba(241,245,249,0.72)' : 'rgba(15,23,42,0.58)';
  ctx.fillText(label, padX + 15, topY + 10.5);
  ctx.restore();

  // Mini beat-synced audio equalizer top-right (gives instant video/music energy!)
  const beatPeriod = 60 / Math.max(60, bpm);
  const beatPhase = (globalTime % beatPeriod) / beatPeriod;
  const eqCount = 5;
  const eqW = 3.5;
  const eqGap = 4;
  const eqRight = w - padX;
  const eqBaseY = topY + 15;
  ctx.save();
  for (let i = 0; i < eqCount; i++) {
    const wave = 0.35 + 0.65 * Math.abs(Math.sin(globalTime * (4.5 + i * 0.9) + beatPhase * Math.PI));
    const bh = 4 + wave * 14;
    const bx = eqRight - (eqCount - i) * (eqW + eqGap);
    ctx.fillStyle = i % 2 === 0 ? primary : secondary;
    ctx.globalAlpha = isDark ? 0.85 : 0.72;
    roundRectPath(ctx, bx, eqBaseY - bh, eqW, bh, 2);
    ctx.fill();
  }
  ctx.restore();

  // Razor-thin luminous film progress bar at very bottom edge
  const barH = Math.max(3, Math.round(h * 0.0058));
  ctx.save();
  ctx.fillStyle = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.08)';
  ctx.fillRect(0, h - barH, w, barH);
  const filledW = w * clamp(globalProgress);
  const pg = ctx.createLinearGradient(0, 0, Math.max(1, filledW), 0);
  pg.addColorStop(0, primary);
  pg.addColorStop(1, secondary);
  ctx.fillStyle = pg;
  ctx.fillRect(0, h - barH, filledW, barH);
  // Bright leading tip
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(Math.max(0, filledW - 6), h - barH, 6, barH);
  ctx.restore();
}

export function renderStudioFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: Project,
  slide: SlideData,
  localTime: number,
  progress: number,
  globalTime: number,
  slideIndex = 0,
  totalSlides = 1,
  globalProgress = 0
) {
  try {
    renderStudioFrameUnsafe(
      ctx,
      width,
      height,
      project,
      slide,
      localTime,
      progress,
      globalTime,
      slideIndex,
      totalSlides,
      globalProgress
    );
  } catch (err) {
    if (!renderErrorLogged) {
      renderErrorLogged = true;
      clientLogger.error('canvas', 'Frame render error', { error: err, slideId: slide.id });
    }
    ctx.save();
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'center';
    ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Preview could not render this frame', width / 2, height / 2 - 8);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(err instanceof Error ? err.message : 'Unexpected canvas error', width / 2, height / 2 + 20);
    ctx.restore();
  }
}

/**
 * Full timeline renderer with high-impact launch-video transitions:
 * whip cross-zoom with light flash, multi-blade diagonal kinetic wipe,
 * shutter spring-slide with trailing ribbon, and cinema light-leak dissolve.
 */
export function renderStudioFrameAtTime(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: Project,
  globalTime: number
) {
  const slides = project.slides;
  if (slides.length === 0) return;

  const totalDuration = Math.max(
    1,
    slides.reduce((acc, s) => acc + Math.max(0.5, s.durationSec), 0)
  );
  const globalProgress = clamp(globalTime / totalDuration);
  const active = findActiveSlideAtTime(slides, globalTime);
  if (!active.slide) return;

  const TRANSITION_SEC = 0.65;
  const hasIncomingTransition = active.index > 0 && active.localTime < TRANSITION_SEC;

  if (!hasIncomingTransition) {
    renderStudioFrame(
      ctx,
      width,
      height,
      project,
      active.slide,
      active.localTime,
      active.progress,
      globalTime,
      active.index,
      slides.length,
      globalProgress
    );
    return;
  }

  const prevSlide = slides[active.index - 1];
  const transitionType: TransitionType = prevSlide.transition || 'cross-zoom';
  const rawT = clamp(active.localTime / TRANSITION_SEC);
  const t = easeInOutCubic(rawT);
  const { primary, secondary, tertiary } = resolvePalette(project.settings);

  const outBuf = getOffscreen('out', width, height);
  const inBuf = getOffscreen('in', width, height);
  const outCtx = outBuf?.getContext('2d');
  const inCtx = inBuf?.getContext('2d');

  if (!outBuf || !inBuf || !outCtx || !inCtx) {
    renderStudioFrame(
      ctx,
      width,
      height,
      project,
      active.slide,
      active.localTime,
      active.progress,
      globalTime,
      active.index,
      slides.length,
      globalProgress
    );
    return;
  }

  const prevDur = Math.max(0.5, prevSlide.durationSec);
  renderStudioFrame(
    outCtx,
    width,
    height,
    project,
    prevSlide,
    prevDur,
    1,
    globalTime,
    active.index - 1,
    slides.length,
    globalProgress
  );
  renderStudioFrame(
    inCtx,
    width,
    height,
    project,
    active.slide,
    active.localTime,
    active.progress,
    globalTime,
    active.index,
    slides.length,
    globalProgress
  );

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (transitionType === 'spring-slide') {
    const slideT = easeOutSpring(rawT, 1.05);
    const outX = -width * t * 0.55;
    const inX = width * (1 - slideT);
    ctx.globalAlpha = 1 - t * 0.5;
    ctx.drawImage(outBuf, outX, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(inBuf, inX, 0);

    // Double speed-shutter color ribbons
    const slant = width * 0.06;
    [
      { off: -28, w: 22, col: secondary, alpha: 0.72 },
      { off: -8, w: 16, col: primary, alpha: 0.92 },
    ].forEach((bar) => {
      ctx.save();
      ctx.globalAlpha = bar.alpha * (1 - Math.abs(rawT - 0.5) * 1.1);
      ctx.fillStyle = bar.col;
      ctx.beginPath();
      ctx.moveTo(inX + bar.off, 0);
      ctx.lineTo(inX + bar.off + bar.w, 0);
      ctx.lineTo(inX + bar.off + bar.w - slant, height);
      ctx.lineTo(inX + bar.off - slant, height);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });
  } else if (transitionType === 'kinetic-wipe') {
    ctx.drawImage(outBuf, 0, 0);
    const slant = width * 0.2;
    const leadT = easeOutCubic(clamp(rawT * 1.15));
    const midT = easeInOutCubic(rawT);
    const edge = -slant + (width + slant * 2) * midT;
    const leadEdge = -slant + (width + slant * 2) * leadT;

    // Leading colored broadcast shutter blades
    ctx.save();
    ctx.fillStyle = tertiary;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(leadEdge, 0);
    ctx.lineTo(leadEdge - slant, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(edge + width * 0.045, 0);
    ctx.lineTo(edge + width * 0.045 - slant, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Incoming scene cleanly unveiled behind shutter blades
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(edge, 0);
    ctx.lineTo(edge - slant, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(inBuf, 0, 0);
    ctx.restore();
  } else if (transitionType === 'morph-fade') {
    ctx.globalAlpha = 1 - t;
    ctx.drawImage(outBuf, -width * 0.02 * t, -height * 0.04 * t);
    ctx.globalAlpha = t;
    ctx.drawImage(inBuf, width * 0.02 * (1 - t), height * 0.04 * (1 - t));

    // Sweeping cinema anamorphic light-leak flash across frame
    const flare = Math.sin(rawT * Math.PI);
    const fx = width * (-0.2 + rawT * 1.4);
    const leak = ctx.createRadialGradient(fx, height * 0.45, 0, fx, height * 0.45, width * 0.58);
    leak.addColorStop(0, `rgba(255,255,255,${flare * 0.5})`);
    leak.addColorStop(0.35, hexToRgba(primary, flare * 0.32));
    leak.addColorStop(0.7, hexToRgba(secondary, flare * 0.16));
    leak.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = leak;
    ctx.fillRect(0, 0, width, height);
  } else {
    // High-energy whip cross-zoom with speed-streak flash
    const outScale = 1 + easeInCubic(rawT) * 0.38;
    const inScale = 0.78 + easeOutExpo(rawT) * 0.22;
    ctx.save();
    ctx.globalAlpha = 1 - t;
    ctx.translate(width / 2, height / 2);
    ctx.scale(outScale, outScale);
    ctx.drawImage(outBuf, -width / 2, -height / 2);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = t;
    ctx.translate(width / 2, height / 2);
    ctx.scale(inScale, inScale);
    ctx.drawImage(inBuf, -width / 2, -height / 2);
    ctx.restore();

    const flash = Math.sin(rawT * Math.PI);
    if (flash > 0.02) {
      ctx.save();
      ctx.globalAlpha = flash * 0.34;
      const g = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, width * 0.7);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.45, hexToRgba(primary, 0.65));
      g.addColorStop(1, hexToRgba(secondary, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  ctx.restore();
}

function renderStudioFrameUnsafe(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: Project,
  slide: SlideData,
  localTime: number,
  progress: number,
  globalTime: number,
  slideIndex: number,
  totalSlides: number,
  globalProgress: number
) {
  const settings: ProjectSettings = project.settings;
  const { primary, secondary, tertiary, highlight, darkText } = resolvePalette(settings);
  const fontFamily = settings.brand.typography || 'Plus Jakarta Sans';
  const isPortrait = height > width;
  const isSquare = Math.abs(height - width) < 40;
  const isMinimal = settings.preset === 'minimal-eng';
  const isKeynote = settings.preset === 'apple-keynote';
  const isDark = resolveSceneTheme(slide, slideIndex, settings.preset) === 'dark';

  const textMain = isDark ? '#F8FAFC' : darkText;
  const textMuted = isDark ? 'rgba(226, 232, 240, 0.78)' : '#475569';
  const cardBg = isDark ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 255, 255, 0.94)';

  const stiffness = settings.preset === 'cyber-pop' ? 1.3 : isKeynote ? 0.6 : isMinimal ? 0.45 : 1.05;
  const ease = (t: number) => (settings.springEasing && !isMinimal ? easeOutSpring(t, stiffness) : easeOutCubic(t));

  const dur = Math.max(0.5, slide.durationSec);
  // Subtle anticipation exit over final 0.42s of every scene (never freezes hard before cut!)
  const exitT = slideIndex < totalSlides - 1 ? smoothstep(dur - 0.42, dur, localTime) : 0;

  const beatPeriod = 60 / Math.max(60, settings.audio.bpm);
  const beatPhase = (globalTime % beatPeriod) / beatPeriod;
  const beatPulse = settings.audio.syncMotionToBeat ? Math.exp(-beatPhase * 6.2) * 0.018 : 0;

  // Dynamic continuous multi-stage camera move (much more alive than 1.00->1.04!)
  const panFactor = Math.max(0.4, settings.cameraPanSpeed);
  const baseTargetZoom = settings.autoZoomMockup ? Math.max(1.06, slide.cameraTarget.zoom) : 1.05;
  const zoomRamp = easeInOutCubic(progress) * (baseTargetZoom - 0.96);
  const zoom = 0.99 + zoomRamp * 0.62 + exitT * 0.055 + beatPulse;
  const panX = Math.sin(progress * Math.PI * 1.15) * (slide.cameraTarget.panX * 0.7 + 14) * panFactor;
  const panY = Math.cos(progress * Math.PI * 0.95) * (slide.cameraTarget.panY * 0.55 + 8) * panFactor;

  ctx.save();
  drawCinematicBackdrop(
    ctx,
    width,
    height,
    primary,
    secondary,
    tertiary,
    globalTime,
    settings.audio.bpm,
    isDark,
    isMinimal,
    slide.sceneRole === 'architecture' || slide.sceneRole === 'hook',
    slide.title,
    fontFamily
  );

  ctx.save();
  ctx.translate(width / 2 + panX, height / 2 + panY);
  ctx.scale(zoom, zoom);
  ctx.translate(-width / 2, -height / 2);

  if (!isMinimal) {
    drawOrbitTrails(ctx, width, height, primary, secondary, globalTime, isDark, isKeynote ? 0.42 : 0.72);
  }

  const showTitle = isElementVisible(slide, 'title');
  const showMockup = isElementVisible(slide, 'mockup');
  const showCards = isElementVisible(slide, 'cards');
  const showMetric = isElementVisible(slide, 'metric');
  const showLogo = isElementVisible(slide, 'logo');
  const showBullets = isElementVisible(slide, 'bullet');

  const unit = Math.min(width, height);
  const enterT = ease(clamp(localTime / 0.58));
  const enterSub = ease(clamp((localTime - 0.14) / 0.58));
  const enterCard = ease(clamp((localTime - 0.24) / 0.62));
  const mediaImg = preloadImage(slide.mediaUrl);
  const uniqueBullets = getUniqueBullets(slide, 4);

  // =========================================================================
  // SCENE 1 — HOOK (CINEMA LAUNCH OPENER: DARK AURORA + SPOTLIGHT CALLOUTS)
  // =========================================================================
  if (slide.sceneRole === 'hook') {
    const hasHeroMedia = Boolean(mediaImg) && !isPortrait;
    const textX = hasHeroMedia ? width * 0.08 : width / 2;
    const textAlign: CanvasTextAlign = hasHeroMedia ? 'left' : 'center';
    const textMaxW = hasHeroMedia ? width * 0.46 : width * 0.8;

    if (showMetric && slide.metricValue) {
      const chipText = `${slide.metricValue}   •   ${slide.metricLabel || 'Highlight'}`;
      ctx.font = `700 ${Math.round(unit * 0.023)}px "${fontFamily}", sans-serif`;
      const chipW = Math.min(textMaxW, ctx.measureText(chipText).width + 38);
      const chipH = unit * 0.062;
      const cx = hasHeroMedia ? textX : (width - chipW) / 2;
      const cy = height * 0.21 + (1 - enterT) * 20 - exitT * 14;
      ctx.save();
      ctx.globalAlpha = clamp(enterT) * (1 - exitT);
      roundRectPath(ctx, cx, cy, chipW, chipH, chipH / 2);
      ctx.fillStyle = isDark ? hexToRgba(primary, 0.24) : 'rgba(255,255,255,0.9)';
      ctx.fill();
      ctx.strokeStyle = isDark ? hexToRgba(highlight, 0.72) : hexToRgba(primary, 0.45);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = isDark ? '#FFFFFF' : primary;
      ctx.textAlign = 'center';
      ctx.fillText(chipText, cx + chipW / 2, cy + chipH * 0.64);
      ctx.restore();
    }

    if (showTitle) {
      const titleSize = Math.round(unit * (hasHeroMedia ? 0.082 : 0.098));
      drawKineticHeadline(
        ctx,
        slide.title,
        textX,
        height * (isPortrait ? 0.34 : hasHeroMedia ? 0.38 : 0.41),
        textMaxW,
        titleSize,
        fontFamily,
        textMain,
        primary,
        highlight,
        localTime,
        exitT,
        textAlign,
        3,
        true,
        easeOutExpo
      );
    }

    if (slide.subtitle && showBullets) {
      ctx.save();
      ctx.textAlign = textAlign;
      ctx.globalAlpha = clamp(enterSub) * (1 - exitT);
      ctx.fillStyle = textMuted;
      const subSize = Math.round(unit * 0.031);
      ctx.font = `500 ${subSize}px "${fontFamily}", sans-serif`;
      const lines = wrapTextLines(ctx, slide.subtitle, textMaxW, 2);
      const subY = height * (hasHeroMedia ? 0.59 : isPortrait ? 0.54 : 0.59) + (1 - enterSub) * 14 - exitT * 12;
      lines.forEach((line, idx) => ctx.fillText(line, textX, subY + idx * subSize * 1.38));
      ctx.restore();
    }

    if (hasHeroMedia && mediaImg) {
      const isPrism = mediaImg.src.includes('prism_crystal_hero') || mediaImg.src.includes('prism_hero');
      if (isPrism) {
        drawCrystalBadge(ctx, width * 0.75, height * 0.48, unit * 0.6, primary, secondary, tertiary, globalTime, mediaImg, isDark ? 'screen' : 'multiply');
      } else {
        drawCinematicMediaStage(
          ctx,
          width * 0.56,
          height * 0.19,
          width * 0.37,
          height * 0.51,
          mediaImg,
          primary,
          highlight,
          enterCard * (1 - exitT),
          progress,
          globalTime,
          isDark,
          0.03,
          progress > 0.35
        );
      }
    }

    // Sequential Spotlight Callout Strip (each card takes turn glowing & filling progress bar!)
    if (showBullets && uniqueBullets.length > 0) {
      const items = uniqueBullets.slice(0, hasHeroMedia ? 2 : 3);
      const spot = getSpotlightState(localTime, dur, items.length);
      const gap = 18;
      const areaW = hasHeroMedia ? width * 0.84 : width * 0.8;
      const cardW = isPortrait ? width * 0.84 : (areaW - gap * (items.length - 1)) / items.length;
      const cardH = isPortrait ? unit * 0.12 : unit * 0.118;
      const baseStartX = hasHeroMedia ? width * 0.08 : (width - areaW) / 2;

      items.forEach((text, i) => {
        const bt = ease(clamp((localTime - 0.28 - i * 0.12) / 0.52));
        const isActive = spot.activeIdx === i;
        const lift = isActive ? -7 : 0;
        const bx = isPortrait ? (width - cardW) / 2 : baseStartX + i * (cardW + gap);
        const by =
          (isPortrait ? height * 0.66 + i * (cardH + 12) : height * 0.75) +
          (1 - bt) * 26 +
          exitT * 20 +
          lift;

        ctx.save();
        ctx.globalAlpha = clamp(bt) * (1 - exitT) * (spot.activeIdx >= 0 && !isActive ? 0.68 : 1);
        drawSoftGlowRect(ctx, bx, by, cardW, cardH, 16, isActive ? primary : secondary, isActive ? 1.45 : 0.8, isDark);
        roundRectPath(ctx, bx, by, cardW, cardH, 16);
        ctx.fillStyle = isDark ? (isActive ? 'rgba(30, 41, 59, 0.92)' : 'rgba(15, 23, 42, 0.72)') : cardBg;
        ctx.fill();
        ctx.strokeStyle = isActive ? primary : isDark ? 'rgba(255,255,255,0.16)' : hexToRgba(primary, 0.22);
        ctx.lineWidth = isActive ? 2.2 : 1.2;
        ctx.stroke();

        // Active beat progress rail along bottom of card
        if (isActive) {
          ctx.save();
          roundRectPath(ctx, bx, by, cardW, cardH, 16);
          ctx.clip();
          const pg = ctx.createLinearGradient(bx, 0, bx + cardW, 0);
          pg.addColorStop(0, primary);
          pg.addColorStop(1, highlight);
          ctx.fillStyle = pg;
          ctx.fillRect(bx, by + cardH - 4, cardW * spot.beatProgress, 4);
          ctx.restore();
        }

        ctx.fillStyle = isActive ? highlight : primary;
        ctx.font = `800 ${Math.round(unit * 0.019)}px "${fontFamily}", sans-serif`;
        ctx.fillText(`0${i + 1}`, bx + 20, by + 27);

        ctx.fillStyle = textMain;
        ctx.font = `600 ${Math.round(unit * 0.022)}px "${fontFamily}", sans-serif`;
        const bLines = wrapTextLines(ctx, text, cardW - 40, 2);
        bLines.forEach((ln, li) => ctx.fillText(ln, bx + 20, by + 50 + li * 21));
        ctx.restore();
      });
    }
  }

  // =========================================================================
  // SCENE 2 — REVEAL (2-STAGE CAMERA PUSH INTO 3D FLOATING PRODUCT STAGE)
  // =========================================================================
  else if (slide.sceneRole === 'reveal') {
    const winW = isPortrait ? width * 0.86 : isSquare ? width * 0.82 : width * 0.76;
    const winH = isPortrait ? height * 0.45 : isSquare ? height * 0.56 : height * 0.68;
    const winX = (width - winW) / 2;
    const winY = (height - winH) / 2 + unit * 0.012;

    // 2nd-stage camera rack-zoom toward right-side media screenshot mid-scene
    const mediaFocus = Boolean(mediaImg) && !isPortrait ? smoothstep(0.45, 0.82, progress) : 0;

    if (showMockup) {
      ctx.save();
      ctx.globalAlpha = clamp(enterT) * (1 - exitT * 0.9);
      ctx.translate(winX + winW / 2 - mediaFocus * winW * 0.055, winY + winH / 2 + (1 - enterT) * 38 - exitT * 18);
      const tilt = isMinimal ? 0 : (-0.028 + Math.sin(progress * Math.PI) * 0.032) * (1 - mediaFocus * 0.65);
      ctx.rotate(tilt);
      const s = (0.91 + enterT * 0.09) * (1 + mediaFocus * 0.065);
      ctx.scale(s, s);
      ctx.translate(-winW / 2, -winH / 2);

      drawSoftGlowRect(ctx, 0, 0, winW, winH, 22, primary, 1.4, isDark);
      roundRectPath(ctx, 0, 0, winW, winH, 22);
      ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.97)';
      ctx.fill();
      ctx.strokeStyle = isDark ? hexToRgba(primary, 0.55) : hexToRgba(primary, 0.25);
      ctx.lineWidth = 2;
      ctx.stroke();

      // Browser top chrome bar
      ctx.fillStyle = isDark ? 'rgba(30, 41, 59, 0.92)' : '#F8FAFC';
      roundRectPath(ctx, 2, 2, winW - 4, 40, 20);
      ctx.fill();
      ctx.fillRect(2, 22, winW - 4, 20);
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
      ctx.fillRect(0, 41, winW, 1);

      [primary, secondary, tertiary].forEach((c, idx) => {
        ctx.fillStyle = c;
        ctx.globalAlpha = 0.72 + Math.sin(globalTime * 3.4 + idx * 1.1) * 0.26;
        ctx.beginPath();
        ctx.arc(22 + idx * 15, 21, 4.6, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalAlpha = 1;

      ctx.fillStyle = textMain;
      ctx.font = `700 ${Math.round(winW * 0.017)}px "${fontFamily}", sans-serif`;
      ctx.fillText(settings.brand.logoText || project.name || 'ZeroMotion', 78, 25.5);

      const textMaxW = mediaImg ? winW * 0.41 : winW * 0.82;
      if (showTitle) {
        const hSize = Math.round(winW * (isPortrait ? 0.068 : mediaImg ? 0.049 : 0.062));
        drawKineticHeadline(
          ctx,
          slide.title,
          winW * 0.055,
          winH * 0.29,
          textMaxW,
          hSize,
          fontFamily,
          textMain,
          primary,
          secondary,
          localTime,
          exitT,
          'left',
          3,
          true,
          easeOutExpo
        );

        if (slide.subtitle && showBullets) {
          ctx.save();
          ctx.globalAlpha = clamp(enterSub) * (1 - exitT);
          ctx.fillStyle = textMuted;
          const sSize = Math.round(winW * 0.02);
          ctx.font = `500 ${sSize}px "${fontFamily}", sans-serif`;
          const sLines = wrapTextLines(ctx, slide.subtitle, textMaxW, 3);
          sLines.forEach((ln, li) => ctx.fillText(ln, winW * 0.055, winH * 0.61 + li * sSize * 1.45));
          ctx.restore();
        }

        if (slide.ctaLabel) {
          const btnW = Math.min(winW * 0.34, Math.max(winW * 0.19, slide.ctaLabel.length * winW * 0.0125));
          const btnH = winH * 0.092;
          const btnX = winW * 0.055;
          const btnY = winH * 0.77;
          const btnGrad = ctx.createLinearGradient(btnX, 0, btnX + btnW, 0);
          btnGrad.addColorStop(0, primary);
          btnGrad.addColorStop(1, secondary);
          roundRectPath(ctx, btnX, btnY, btnW, btnH, 10);
          ctx.fillStyle = btnGrad;
          ctx.fill();
          drawLightSheen(ctx, btnX, btnY, btnW, btnH, 10, globalTime, 0.72, 0.32);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `700 ${Math.round(winW * 0.017)}px "${fontFamily}", sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(slide.ctaLabel.slice(0, 24), btnX + btnW / 2, btnY + btnH * 0.62);
          ctx.textAlign = 'left';
        }
      }

      if (mediaImg) {
        const isPrism = mediaImg.src.includes('prism_crystal_hero') || mediaImg.src.includes('prism_hero');
        if (isPrism) {
          drawCrystalBadge(ctx, winW * 0.76, winH * 0.54, Math.min(winW, winH) * 0.62, primary, secondary, tertiary, globalTime, mediaImg, isDark ? 'screen' : 'multiply');
        } else {
          drawCinematicMediaStage(
            ctx,
            winW * 0.495,
            winH * 0.135,
            winW * 0.465,
            winH * 0.785,
            mediaImg,
            primary,
            secondary,
            enterSub,
            progress,
            globalTime,
            isDark,
            0,
            mediaFocus > 0.3
          );
        }
      }

      drawLightSheen(ctx, 0, 0, winW, winH, 22, globalTime, 0.28, isDark ? 0.14 : 0.22);
      ctx.restore();
    } else if (showTitle) {
      drawKineticHeadline(ctx, slide.title, width / 2, height * 0.45, width * 0.8, Math.round(unit * 0.08), fontFamily, textMain, primary, secondary, localTime, exitT, 'center', 2, true);
    }

    if (showMetric && showCards && !isPortrait && slide.metricValue) {
      drawFloatingMetricCard(ctx, width * 0.045, height * 0.41, width * 0.17, height * 0.22, slide.metricValue, slide.metricLabel || 'Metric', primary, secondary, fontFamily, enterCard * (1 - exitT), localTime / 1.1, globalTime, isDark);
    }

    if (showCards && slide.chartSeries && slide.chartSeries.values.length >= 2) {
      const cw = isPortrait ? width * 0.66 : width * 0.23;
      const ch = isPortrait ? height * 0.19 : height * 0.24;
      drawFloatingChartCard(ctx, isPortrait ? width * 0.17 : width * 0.66, isPortrait ? height * 0.7 : height * 0.62, cw, ch, slide.chartSeries, primary, secondary, fontFamily, enterCard * (1 - exitT), Math.min(1, progress * 1.45), globalTime, isDark);
    }
  }

  // =========================================================================
  // SCENE 3 — ARCHITECTURE (DARK BLUEPRINT + SEQUENTIAL SPOTLIGHT + DATA BEAM)
  // =========================================================================
  else if (slide.sceneRole === 'architecture') {
    const hasRealMedia = Boolean(mediaImg) && !isPortrait;

    if (showTitle) {
      drawKineticHeadline(
        ctx,
        slide.title,
        hasRealMedia ? width * 0.068 : width / 2,
        height * (isPortrait ? 0.17 : 0.18),
        hasRealMedia ? width * 0.84 : width * 0.8,
        Math.round(unit * (hasRealMedia ? 0.056 : 0.064)),
        fontFamily,
        textMain,
        primary,
        highlight,
        localTime,
        exitT,
        hasRealMedia ? 'left' : 'center',
        2,
        true
      );
      if (slide.subtitle) {
        ctx.save();
        ctx.textAlign = hasRealMedia ? 'left' : 'center';
        ctx.globalAlpha = clamp(enterSub) * (1 - exitT);
        ctx.fillStyle = textMuted;
        ctx.font = `500 ${Math.round(unit * 0.024)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.subtitle.slice(0, 74), hasRealMedia ? width * 0.068 : width / 2, height * (isPortrait ? 0.235 : 0.26));
        ctx.restore();
      }
    }

    if (showCards && uniqueBullets.length > 0) {
      const items = uniqueBullets.slice(0, hasRealMedia ? 3 : 4);
      const spot = getSpotlightState(localTime, dur, items.length);
      const cols = isPortrait || hasRealMedia ? 1 : 2;
      const rows = Math.ceil(items.length / cols);
      const gridW = isPortrait ? width * 0.84 : hasRealMedia ? width * 0.39 : width * 0.78;
      const gridH = isPortrait ? height * 0.6 : height * 0.56;
      const gap = hasRealMedia ? 20 : 24;
      const cellW = (gridW - gap * (cols - 1)) / cols;
      const cellH = (gridH - gap * (rows - 1)) / rows;
      const startX = hasRealMedia ? width * 0.068 : (width - gridW) / 2;
      const startY = height * (isPortrait ? 0.28 : 0.32);

      // Draw active glowing signal Bezier beam connecting active card -> media diagram!
      if (hasRealMedia && spot.activeIdx >= 0) {
        const activeY = startY + spot.activeIdx * (cellH + gap) + cellH / 2;
        const beamStartX = startX + cellW;
        const beamEndX = width * 0.495;
        const beamEndY = height * (0.44 + spot.activeIdx * 0.14);

        ctx.save();
        ctx.strokeStyle = hexToRgba(primary, 0.75);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(beamStartX, activeY);
        ctx.bezierCurveTo(
          (beamStartX + beamEndX) / 2,
          activeY,
          (beamStartX + beamEndX) / 2,
          beamEndY,
          beamEndX,
          beamEndY
        );
        ctx.stroke();

        // Traveling plasma data packet shooting from active card into diagram
        const t = (globalTime * 1.45) % 1;
        const inv = 1 - t;
        const c1x = (beamStartX + beamEndX) / 2;
        const px = inv * inv * inv * beamStartX + 3 * inv * inv * t * c1x + 3 * inv * t * t * c1x + t * t * t * beamEndX;
        const py = inv * inv * inv * activeY + 3 * inv * inv * t * activeY + 3 * inv * t * t * beamEndY + t * t * t * beamEndY;

        const pkt = ctx.createRadialGradient(px, py, 0, px, py, 16);
        pkt.addColorStop(0, '#FFFFFF');
        pkt.addColorStop(0.35, highlight);
        pkt.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = pkt;
        ctx.beginPath();
        ctx.arc(px, py, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw sequential workflow cards with spotlight focus cycle
      items.forEach((text, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const bt = ease(clamp((localTime - 0.14 - i * 0.11) / 0.52));
        const isActive = spot.activeIdx === i;
        const cx = startX + col * (cellW + gap) + (isActive && hasRealMedia ? 10 : 0);
        const cy = startY + row * (cellH + gap) + (1 - bt) * 28 + exitT * 18;

        ctx.save();
        ctx.globalAlpha = clamp(bt) * (1 - exitT) * (spot.activeIdx >= 0 && !isActive ? 0.56 : 1);
        drawSoftGlowRect(ctx, cx, cy, cellW, cellH, 18, isActive ? primary : secondary, isActive ? 1.6 : 0.85, isDark);
        roundRectPath(ctx, cx, cy, cellW, cellH, 18);
        ctx.fillStyle = isDark
          ? isActive
            ? 'rgba(30, 41, 59, 0.94)'
            : 'rgba(15, 23, 42, 0.72)'
          : cardBg;
        ctx.fill();
        ctx.strokeStyle = isActive ? highlight : isDark ? 'rgba(255,255,255,0.14)' : hexToRgba(primary, 0.22);
        ctx.lineWidth = isActive ? 2.4 : 1.3;
        ctx.stroke();

        // Active live timer bar sweeping across card bottom
        if (isActive) {
          ctx.save();
          roundRectPath(ctx, cx, cy, cellW, cellH, 18);
          ctx.clip();
          const pg = ctx.createLinearGradient(cx, 0, cx + cellW, 0);
          pg.addColorStop(0, primary);
          pg.addColorStop(1, highlight);
          ctx.fillStyle = pg;
          ctx.fillRect(cx, cy + cellH - 4, cellW * spot.beatProgress, 4);
          ctx.restore();
        }

        const badgeGrad = ctx.createLinearGradient(cx + 18, cy + 18, cx + 56, cy + 56);
        badgeGrad.addColorStop(0, isActive ? primary : secondary);
        badgeGrad.addColorStop(1, isActive ? highlight : tertiary);
        const badgeY = cy + (cellH - 38) / 2;
        roundRectPath(ctx, cx + 18, badgeY, 38, 38, 12);
        ctx.fillStyle = badgeGrad;
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 14px "${fontFamily}", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(`0${i + 1}`, cx + 37, badgeY + 24);
        ctx.textAlign = 'left';

        ctx.fillStyle = textMain;
        ctx.font = `600 ${Math.round(unit * (hasRealMedia ? 0.022 : 0.026))}px "${fontFamily}", sans-serif`;
        const bLines = wrapTextLines(ctx, text, cellW - 86, 2);
        const lineY = cy + (cellH - (bLines.length - 1) * 22) / 2 + 5;
        bLines.forEach((ln, li) => ctx.fillText(ln, cx + 70, lineY + li * 22));
        ctx.restore();
      });

      if (hasRealMedia && mediaImg) {
        drawCinematicMediaStage(
          ctx,
          width * 0.495,
          height * 0.305,
          width * 0.44,
          height * 0.57,
          mediaImg,
          primary,
          highlight,
          enterCard * (1 - exitT),
          progress,
          globalTime,
          isDark,
          0.012,
          true
        );
      }
    } else if (mediaImg && showCards) {
      drawCinematicMediaStage(ctx, width * 0.12, height * 0.29, width * 0.76, height * 0.58, mediaImg, primary, highlight, enterCard * (1 - exitT), progress, globalTime, isDark, 0, true);
    }
  }

  // =========================================================================
  // SCENE 4 — METRICS (COUNT-UP + SWEEP GAUGE + LIVE TRACKING CHART)
  // =========================================================================
  else if (slide.sceneRole === 'metrics') {
    if (showTitle) {
      drawKineticHeadline(
        ctx,
        slide.title,
        width * 0.075,
        height * 0.19,
        width * 0.85,
        Math.round(unit * 0.06),
        fontFamily,
        textMain,
        primary,
        secondary,
        localTime,
        exitT,
        'left',
        2,
        true
      );
      if (slide.subtitle) {
        ctx.save();
        ctx.globalAlpha = clamp(enterSub) * (1 - exitT);
        ctx.fillStyle = textMuted;
        ctx.font = `500 ${Math.round(unit * 0.024)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.subtitle.slice(0, 74), width * 0.075, height * 0.265);
        ctx.restore();
      }
    }

    const hasRealChart = Boolean(slide.chartSeries && slide.chartSeries.values.length >= 2);
    const hasRealMetric = Boolean(slide.metricValue);
    const hasRightPanel = hasRealChart || Boolean(mediaImg);

    if (showMetric && hasRealMetric) {
      const cardX = width * 0.075;
      const cardY = height * (isPortrait ? 0.32 : 0.34);
      const cardW = isPortrait || !hasRightPanel ? width * 0.85 : width * 0.38;
      const cardH = isPortrait ? height * 0.24 : height * 0.49;
      ctx.save();
      ctx.globalAlpha = clamp(enterSub) * (1 - exitT);
      drawSoftGlowRect(ctx, cardX, cardY, cardW, cardH, 24, primary, 1.3, isDark);
      roundRectPath(ctx, cardX, cardY, cardW, cardH, 24);
      ctx.fillStyle = cardBg;
      ctx.fill();
      ctx.strokeStyle = isDark ? hexToRgba(primary, 0.5) : hexToRgba(primary, 0.24);
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Animated circular sweep gauge
      const gaugeR = Math.min(cardW, cardH) * 0.165;
      const gx = cardX + cardW - gaugeR - 28;
      const gy = cardY + gaugeR + 26;
      ctx.strokeStyle = hexToRgba(primary, isDark ? 0.2 : 0.14);
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(gx, gy, gaugeR, 0, Math.PI * 2);
      ctx.stroke();

      const arcT = easeOutExpo(clamp(localTime / 1.25));
      const ag = ctx.createLinearGradient(gx - gaugeR, gy, gx + gaugeR, gy);
      ag.addColorStop(0, primary);
      ag.addColorStop(1, highlight);
      ctx.strokeStyle = ag;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(gx, gy, gaugeR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (0.76 * arcT));
      ctx.stroke();

      const kpiGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      kpiGrad.addColorStop(0, primary);
      kpiGrad.addColorStop(1, highlight);
      ctx.fillStyle = kpiGrad;
      ctx.font = `900 ${Math.round(unit * 0.13)}px "${fontFamily}", sans-serif`;
      ctx.fillText(formatCountUp(slide.metricValue!, localTime / 1.15), cardX + 34, cardY + cardH * 0.57);

      if (slide.metricLabel) {
        ctx.fillStyle = textMain;
        ctx.font = `600 ${Math.round(unit * 0.028)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.metricLabel.slice(0, 32), cardX + 34, cardY + cardH * 0.77);
      }
      drawLightSheen(ctx, cardX, cardY, cardW, cardH, 24, globalTime, 0.38, isDark ? 0.16 : 0.24);
      ctx.restore();
    } else if (showBullets && uniqueBullets.length > 0) {
      const items = uniqueBullets.slice(0, 4);
      const spot = getSpotlightState(localTime, dur, items.length);
      const cardX = width * 0.075;
      const cardY = height * (isPortrait ? 0.32 : 0.34);
      const cardW = isPortrait || !hasRightPanel ? width * 0.85 : width * 0.38;
      const cardH = isPortrait ? height * 0.25 : height * 0.49;
      ctx.save();
      ctx.globalAlpha = clamp(enterSub) * (1 - exitT);
      drawSoftGlowRect(ctx, cardX, cardY, cardW, cardH, 24, primary, 1.15, isDark);
      roundRectPath(ctx, cardX, cardY, cardW, cardH, 24);
      ctx.fillStyle = cardBg;
      ctx.fill();
      ctx.strokeStyle = isDark ? hexToRgba(primary, 0.45) : hexToRgba(primary, 0.22);
      ctx.lineWidth = 1.6;
      ctx.stroke();

      items.forEach((b, i) => {
        const bt = ease(clamp((localTime - 0.14 - i * 0.1) / 0.5));
        const isActive = spot.activeIdx === i;
        const rowY = cardY + 52 + i * 62 + (1 - bt) * 16;
        ctx.save();
        ctx.globalAlpha = clamp(bt) * (spot.activeIdx >= 0 && !isActive ? 0.55 : 1);
        if (isActive) {
          roundRectPath(ctx, cardX + 14, rowY - 26, cardW - 28, 48, 12);
          ctx.fillStyle = hexToRgba(primary, isDark ? 0.22 : 0.1);
          ctx.fill();
        }
        ctx.fillStyle = isActive ? highlight : primary;
        ctx.font = `800 ${Math.round(unit * 0.02)}px "${fontFamily}", sans-serif`;
        ctx.fillText(`0${i + 1}`, cardX + 26, rowY);
        ctx.fillStyle = textMain;
        ctx.font = `600 ${Math.round(unit * 0.022)}px "${fontFamily}", sans-serif`;
        const bLines = wrapTextLines(ctx, b, cardW - 90, 2);
        bLines.forEach((ln, li) => ctx.fillText(ln, cardX + 62, rowY + li * 20));
        ctx.restore();
      });
      ctx.restore();
    }

    if (showCards && hasRealChart && slide.chartSeries) {
      drawFloatingChartCard(
        ctx,
        isPortrait ? width * 0.075 : width * 0.485,
        isPortrait ? height * 0.6 : height * 0.34,
        isPortrait ? width * 0.85 : width * 0.44,
        isPortrait ? height * 0.28 : height * 0.49,
        slide.chartSeries,
        primary,
        secondary,
        fontFamily,
        enterCard * (1 - exitT),
        Math.min(1, progress * 1.48),
        globalTime,
        isDark
      );
    } else if (showCards && mediaImg) {
      drawCinematicMediaStage(
        ctx,
        isPortrait ? width * 0.075 : width * 0.485,
        isPortrait ? height * 0.6 : height * 0.34,
        isPortrait ? width * 0.85 : width * 0.44,
        isPortrait ? height * 0.28 : height * 0.49,
        mediaImg,
        primary,
        secondary,
        enterCard * (1 - exitT),
        progress,
        globalTime,
        isDark,
        -0.015,
        progress > 0.4
      );
    }
  }

  // =========================================================================
  // SCENE 5 — CTA (HIGH-ENERGY DARK AURORA FINALE WITH SHOCKWAVE RINGS)
  // =========================================================================
  else {
    const cx = width / 2;
    const cy = height * (isPortrait ? 0.32 : 0.3);

    // Rotating subtle sunburst light rays converging on the hero mark
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(globalTime * 0.14);
    for (let r = 0; r < 12; r++) {
      ctx.rotate((Math.PI * 2) / 12);
      const rg = ctx.createLinearGradient(0, 0, unit * 0.56, 0);
      rg.addColorStop(0, hexToRgba(r % 2 === 0 ? primary : secondary, isDark ? 0.18 : 0.09));
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.moveTo(0, -3);
      ctx.lineTo(unit * 0.56, -24);
      ctx.lineTo(unit * 0.56, 24);
      ctx.lineTo(0, 3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Expanding BPM-synced radar shockwave rings
    for (let i = 0; i < 4; i++) {
      const rp = (globalTime * 0.62 + i / 4) % 1;
      const rr = unit * (0.08 + rp * 0.36);
      ctx.save();
      ctx.strokeStyle = hexToRgba(i % 2 === 0 ? primary : highlight, (1 - rp) * (isDark ? 0.48 : 0.32));
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (mediaImg && (showMockup || settings.brand.showLogoOnCta)) {
      const isPrism = mediaImg.src.includes('prism_crystal_hero') || mediaImg.src.includes('prism_hero');
      if (isPrism) {
        drawCrystalBadge(ctx, cx, cy, unit * 0.32, primary, secondary, tertiary, globalTime, mediaImg, isDark ? 'screen' : 'multiply');
      } else {
        drawCinematicMediaStage(ctx, cx - unit * 0.25, cy - unit * 0.145, unit * 0.5, unit * 0.29, mediaImg, primary, highlight, enterT, progress, globalTime, isDark, 0, true);
      }
    }

    if (showLogo && settings.brand.showLogoOnCta) {
      ctx.save();
      ctx.globalAlpha = clamp(enterT);
      const lg = ctx.createLinearGradient(width * 0.3, 0, width * 0.7, 0);
      lg.addColorStop(0, primary);
      lg.addColorStop(1, highlight);
      ctx.textAlign = 'center';
      ctx.fillStyle = lg;
      ctx.font = `800 ${Math.round(unit * 0.036)}px "${fontFamily}", sans-serif`;
      ctx.fillText(settings.brand.logoText || project.name || 'ZeroMotion', cx, height * (isPortrait ? 0.5 : 0.52));
      ctx.restore();
    }

    if (showTitle) {
      drawKineticHeadline(ctx, slide.title, cx, height * (isPortrait ? 0.58 : 0.62), width * 0.82, Math.round(unit * 0.072), fontFamily, textMain, primary, highlight, localTime, 0, 'center', 2, true);
      if (slide.subtitle) {
        ctx.save();
        ctx.textAlign = 'center';
        ctx.globalAlpha = clamp(enterSub);
        ctx.fillStyle = textMuted;
        ctx.font = `500 ${Math.round(unit * 0.025)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.subtitle.slice(0, 74), cx, height * (isPortrait ? 0.69 : 0.74));
        ctx.restore();
      }
    }

    if (slide.ctaLabel) {
      const pulseScale = 1 + beatPulse * 1.4;
      const bw = Math.min(unit * 0.54, Math.max(unit * 0.36, slide.ctaLabel.length * unit * 0.021));
      const bh = unit * 0.092;
      ctx.save();
      ctx.translate(cx, height * (isPortrait ? 0.76 : 0.815) + (1 - enterCard) * 20);
      ctx.scale(pulseScale, pulseScale);
      ctx.globalAlpha = clamp(enterCard);

      // Soft button glow ring
      roundRectPath(ctx, -bw / 2 - 4, -bh / 2 - 4, bw + 8, bh + 8, (bh + 8) / 2);
      ctx.fillStyle = hexToRgba(primary, 0.35);
      ctx.fill();

      const bGrad = ctx.createLinearGradient(-bw / 2, 0, bw / 2, 0);
      bGrad.addColorStop(0, primary);
      bGrad.addColorStop(1, secondary);
      roundRectPath(ctx, -bw / 2, -bh / 2, bw, bh, bh / 2);
      ctx.fillStyle = bGrad;
      ctx.fill();
      drawLightSheen(ctx, -bw / 2, -bh / 2, bw, bh, bh / 2, globalTime, 0.85, 0.34);

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.font = `700 ${Math.round(unit * 0.026)}px "${fontFamily}", sans-serif`;
      ctx.fillText(slide.ctaLabel.slice(0, 28), 0, bh * 0.12);
      ctx.restore();
    }
  }

  ctx.restore(); // undo camera transform

  drawCinemaChrome(
    ctx,
    width,
    height,
    slideIndex,
    totalSlides,
    globalProgress,
    slide,
    primary,
    secondary,
    fontFamily,
    globalTime,
    settings.audio.bpm,
    isDark
  );
  ctx.restore();
}
