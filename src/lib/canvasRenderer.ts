import type { AspectRatio, Project, ProjectSettings, SlideData } from '../types/studio';
import { clientLogger } from './clientLogger';

const imageCache = new Map<string, HTMLImageElement>();
const failedImages = new Set<string>();
const cutoutCache = new Map<string, HTMLCanvasElement>();
const imageLoadListeners = new Set<() => void>();
let renderErrorLogged = false;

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

    // Remove neutral off-white studio background smoothly so the crystal floats with zero box edge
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
          const idx = (y * w + x) * 4 + 3;
          d[idx] = 0;
        }
      }
    }

    octx.putImageData(imgData, 0, 0);
  } catch (err) {
    clientLogger.warn('canvas', 'Unable to extract transparent cutout (CORS or tainted canvas)', { error: err });
    return off;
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

/**
 * Ensures all slide media images finish loading (or fail/timeout cleanly)
 * before client-side video export starts encoding frames.
 */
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

function clamp(v: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - clamp(t), 3);
}

function easeOutSpring(t: number, stiffness = 1) {
  const x = clamp(t);
  if (x === 0 || x === 1) return x;
  const c4 = (2 * Math.PI) / (3.2 - Math.min(1.1, stiffness * 0.5));
  return Math.pow(2, -9 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(139, 92, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return `rgba(139, 92, 246, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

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

function drawAmbientBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primary: string,
  secondary: string,
  tertiary: string,
  time: number,
  isCyber: boolean,
  isMinimal: boolean
) {
  // Base luminous wash matching the mockup's diagonal pink → lavender → pale sky blue
  const baseGrad = ctx.createLinearGradient(0, 0, w, h);
  if (isMinimal) {
    baseGrad.addColorStop(0, '#F8FAFC');
    baseGrad.addColorStop(0.55, '#F1F5F9');
    baseGrad.addColorStop(1, '#E2E8F0');
  } else if (isCyber) {
    baseGrad.addColorStop(0, '#FDE2F3');
    baseGrad.addColorStop(0.45, '#ECE5FF');
    baseGrad.addColorStop(1, '#D5EAFF');
  } else {
    baseGrad.addColorStop(0, '#F6DFEE');
    baseGrad.addColorStop(0.48, '#ECE6FC');
    baseGrad.addColorStop(1, '#D4EBFA');
  }
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft ambient glowing orbs
  const driftX = Math.sin(time * 0.4) * w * 0.03;
  const driftY = Math.cos(time * 0.35) * h * 0.03;

  const orb1 = ctx.createRadialGradient(
    w * 0.16 + driftX,
    h * 0.22 + driftY,
    0,
    w * 0.16 + driftX,
    h * 0.22 + driftY,
    Math.max(w, h) * 0.56
  );
  orb1.addColorStop(0, hexToRgba(primary, isMinimal ? 0.08 : 0.2));
  orb1.addColorStop(1, hexToRgba(primary, 0));
  ctx.fillStyle = orb1;
  ctx.fillRect(0, 0, w, h);

  const orb2 = ctx.createRadialGradient(
    w * 0.84 - driftX,
    h * 0.78 - driftY,
    0,
    w * 0.84 - driftX,
    h * 0.78 - driftY,
    Math.max(w, h) * 0.56
  );
  orb2.addColorStop(0, hexToRgba(tertiary, isMinimal ? 0.08 : 0.25));
  orb2.addColorStop(1, hexToRgba(tertiary, 0));
  ctx.fillStyle = orb2;
  ctx.fillRect(0, 0, w, h);

  const orb3 = ctx.createRadialGradient(w * 0.56, h * 0.46, 0, w * 0.56, h * 0.46, Math.max(w, h) * 0.35);
  orb3.addColorStop(0, hexToRgba(secondary, isMinimal ? 0.05 : 0.16));
  orb3.addColorStop(1, hexToRgba(secondary, 0));
  ctx.fillStyle = orb3;
  ctx.fillRect(0, 0, w, h);

  // Delicate flowing wave silk lines in far background matching mockup
  if (!isMinimal) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1.1;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      const yBase = h * (0.28 + i * 0.065);
      for (let x = 0; x <= w; x += w / 16) {
        const y = yBase + Math.sin(x / (w * 0.18) + i * 0.4 + time * 0.35) * (h * 0.045);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawOrbitTrails(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  primary: string,
  secondary: string,
  time: number,
  opacity = 1
) {
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(w * 0.53, h * 0.52);

  for (let i = 0; i < 3; i++) {
    ctx.save();
    const rot = -0.32 + i * 0.24 + Math.sin(time * 0.5 + i) * 0.04;
    ctx.rotate(rot);
    const rx = w * (0.37 + i * 0.05);
    const ry = h * (0.25 + i * 0.04);

    const grad = ctx.createLinearGradient(-rx, -ry, rx, ry);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.22, hexToRgba(primary, 0.65 - i * 0.14));
    grad.addColorStop(0.5, 'rgba(255,255,255,0.98)');
    grad.addColorStop(0.78, hexToRgba(secondary, 0.55 - i * 0.1));
    grad.addColorStop(1, 'rgba(255,255,255,0)');

    ctx.save();
    ctx.shadowColor = hexToRgba(i % 2 === 0 ? primary : secondary, 0.35);
    ctx.shadowBlur = 12;
    ctx.strokeStyle = grad;
    ctx.lineWidth = i === 0 ? 3 : 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Small glowing light spark riding the orbital curve
    const angle = time * (0.65 + i * 0.22) + i * 2.2;
    const cx = Math.cos(angle) * rx;
    const cy = Math.sin(angle) * ry;
    const spark = ctx.createRadialGradient(cx, cy, 0, cx, cy, 11);
    spark.addColorStop(0, '#ffffff');
    spark.addColorStop(0.35, hexToRgba(i % 2 === 0 ? primary : secondary, 0.85));
    spark.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = spark;
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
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
  blendMode: GlobalCompositeOperation = 'multiply'
) {
  ctx.save();
  ctx.translate(cx, cy + Math.sin(time * 2.0) * (size * 0.025));

  // Soft luminous halo behind the crystal
  const halo = ctx.createRadialGradient(0, 0, size * 0.08, 0, 0, size * 0.72);
  halo.addColorStop(0, hexToRgba(primary, 0.3));
  halo.addColorStop(0.45, hexToRgba(secondary, 0.2));
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.72, 0, Math.PI * 2);
  ctx.fill();

  if (mediaImg) {
    // Render transparent cutout sprite of the prism so zero gray square border appears
    const isPrism =
      mediaImg.src.includes('prism_crystal_hero') || mediaImg.src.includes('prism_hero');
    if (isPrism) {
      const fileKey = mediaImg.src.split('/').pop() || '';
      const spriteEntry = Array.from(cutoutCache.entries()).find(([k]) => fileKey && k.includes(fileKey));
      const sprite = spriteEntry?.[1];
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
      ctx.save();
      roundRectPath(ctx, -size * 0.44, -size * 0.44, size * 0.88, size * 0.88, size * 0.18);
      ctx.clip();
      const imgRatio = mediaImg.naturalWidth / Math.max(1, mediaImg.naturalHeight);
      let dw = size * 0.92;
      let dh = size * 0.92;
      if (imgRatio > 1) dw = dh * imgRatio;
      else dh = dw / imgRatio;
      ctx.drawImage(mediaImg, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2;
      roundRectPath(ctx, -size * 0.44, -size * 0.44, size * 0.88, size * 0.88, size * 0.18);
      ctx.stroke();
    }
  } else {
    // Faceted crystal fallback while image loads
    ctx.rotate(Math.sin(time * 0.7) * 0.08);
    const r = size * 0.4;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r * 0.86, -r * 0.12);
    ctx.lineTo(r * 0.62, r * 0.72);
    ctx.lineTo(-r * 0.62, r * 0.72);
    ctx.lineTo(-r * 0.86, -r * 0.12);
    ctx.closePath();

    const facetGrad = ctx.createLinearGradient(-r, -r, r, r);
    facetGrad.addColorStop(0, hexToRgba(primary, 0.82));
    facetGrad.addColorStop(0.5, hexToRgba(secondary, 0.78));
    facetGrad.addColorStop(1, hexToRgba(tertiary, 0.86));
    ctx.fillStyle = facetGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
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
  reveal: number
) {
  ctx.save();
  ctx.translate(x, y + (1 - reveal) * 20);
  ctx.rotate(-0.04);
  ctx.globalAlpha = clamp(reveal);

  ctx.shadowColor = 'rgba(79, 70, 229, 0.15)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 10;
  roundRectPath(ctx, 0, 0, w, h, 16);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = `600 ${Math.round(h * 0.1)}px "${fontFamily}", sans-serif`;
  ctx.fillText(label.slice(0, 22), w * 0.1, h * 0.28);

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${Math.round(h * 0.28)}px "${fontFamily}", sans-serif`;
  ctx.fillText(value.slice(0, 10), w * 0.1, h * 0.62);

  // Subtle decorative accent bars scaling proportionally to card reveal
  const barCount = 4;
  const barAreaW = w * 0.28;
  const barW = barAreaW / barCount;
  for (let i = 0; i < barCount; i++) {
    const bh = h * (0.14 + (i + 1) * 0.09) * clamp(reveal * 1.1);
    const bx = w * 0.63 + i * barW;
    const by = h * 0.78 - bh;
    const bGrad = ctx.createLinearGradient(bx, by, bx, by + bh);
    bGrad.addColorStop(0, secondary);
    bGrad.addColorStop(1, primary);
    roundRectPath(ctx, bx, by, Math.max(4, barW - 4), bh, 3);
    ctx.fillStyle = bGrad;
    ctx.globalAlpha = clamp(reveal) * (0.35 + i * 0.18);
    ctx.fill();
  }

  ctx.restore();
}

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
  time: number
) {
  const rawVals = series.values.filter((v) => Number.isFinite(v));
  if (rawVals.length < 2) return;

  const minVal = Math.min(...rawVals);
  const maxVal = Math.max(...rawVals);
  const span = Math.max(0.0001, maxVal - minVal);

  ctx.save();
  ctx.translate(x, y + (1 - reveal) * 24);
  ctx.rotate(0.025);
  ctx.globalAlpha = clamp(reveal);

  ctx.shadowColor = 'rgba(79, 70, 229, 0.17)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetY = 12;
  roundRectPath(ctx, 0, 0, w, h, 18);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${Math.round(h * 0.11)}px "${fontFamily}", sans-serif`;
  ctx.fillText((series.title || 'Embedded Chart').slice(0, 26), w * 0.08, h * 0.21);

  ctx.fillStyle = '#64748B';
  ctx.font = `500 ${Math.round(h * 0.078)}px "${fontFamily}", sans-serif`;
  ctx.fillText(`${rawVals.length} data points from deck`, w * 0.08, h * 0.32);

  // Subtle accent dot top-right
  ctx.strokeStyle = hexToRgba(primary, 0.55);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(w * 0.9, h * 0.19, 5, 0, Math.PI * 2);
  ctx.stroke();

  const px = w * 0.08;
  const py = h * 0.77;
  const pw = w * 0.84;
  const ph = h * 0.34;

  const normalized = rawVals.map((v) =>
    maxVal === minVal ? 0.5 : 0.12 + ((v - minVal) / span) * 0.8
  );

  const pts = normalized.map((val, idx, arr) => ({
    x: px + (idx / (arr.length - 1)) * pw,
    y: py - (val + Math.sin(time * 1.4 + idx) * 0.015) * ph * clamp(reveal),
  }));

  // Gradient fill under real spline
  const areaGrad = ctx.createLinearGradient(0, py - ph, 0, py);
  areaGrad.addColorStop(0, hexToRgba(secondary, 0.32));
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

  // Stroke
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
  ctx.lineWidth = 2.8;
  ctx.stroke();

  // Data nodes
  pts.forEach((pt, idx) => {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, idx === pts.length - 1 ? 4.4 : 2.8, 0, Math.PI * 2);
    ctx.fillStyle = idx === pts.length - 1 ? primary : secondary;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  });

  // Real category labels from PPTX chart XML
  const labels = series.labels && series.labels.length > 0 ? series.labels : [];
  if (labels.length > 0) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = `500 ${Math.round(h * 0.068)}px "${fontFamily}", sans-serif`;
    const maxLabels = Math.min(5, labels.length);
    for (let i = 0; i < maxLabels; i++) {
      const idx =
        maxLabels === 1 ? 0 : Math.round((i / (maxLabels - 1)) * (labels.length - 1));
      const lbl = String(labels[idx] ?? '').slice(0, 8);
      const lx =
        maxLabels === 1 ? px : px + (i / (maxLabels - 1)) * (pw - 24);
      ctx.fillText(lbl, lx, h * 0.91);
    }
  }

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
  globalTime: number
) {
  try {
    renderStudioFrameUnsafe(ctx, width, height, project, slide, localTime, progress, globalTime);
  } catch (err) {
    if (!renderErrorLogged) {
      renderErrorLogged = true;
      clientLogger.error('canvas', 'Frame render error', { error: err, slideId: slide.id });
    }
    ctx.save();
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.font = '700 22px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Preview could not render this frame', width / 2, height / 2 - 8);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(err instanceof Error ? err.message : 'Unexpected canvas error', width / 2, height / 2 + 20);
    ctx.restore();
  }
}

function renderStudioFrameUnsafe(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: Project,
  slide: SlideData,
  localTime: number,
  progress: number,
  globalTime: number
) {
  const settings: ProjectSettings = project.settings;
  const colors = settings.brand.colors.length >= 2 ? settings.brand.colors : ['#EC4899', '#8B5CF6', '#0F172A', '#FFFFFF', '#38BDF8'];
  const primary = colors[0] || '#EC4899';
  const secondary = colors[1] || '#8B5CF6';
  const darkText = colors.find((c) => c.toUpperCase() === '#0F172A' || c.toUpperCase() === '#1E293B') || '#0F172A';
  const tertiary = colors[4] || '#38BDF8';
  const fontFamily = settings.brand.typography || 'Plus Jakarta Sans';
  const isPortrait = height > width;
  const isSquare = Math.abs(height - width) < 40;
  const isCyber = settings.preset === 'cyber-pop';
  const isMinimal = settings.preset === 'minimal-eng';
  const isKeynote = settings.preset === 'apple-keynote';

  const stiffness = isCyber ? 1.3 : isKeynote ? 0.55 : isMinimal ? 0.45 : 1.0;
  const ease = (t: number) => (settings.springEasing && !isMinimal ? easeOutSpring(t, stiffness) : easeOutCubic(t));

  // Audio beat micro-pulse
  const beatPeriod = 60 / Math.max(60, settings.audio.bpm);
  const beatPhase = (globalTime % beatPeriod) / beatPeriod;
  const beatPulse = settings.audio.syncMotionToBeat ? Math.exp(-beatPhase * 6.5) * 0.012 : 0;

  // Camera zoom / pan transform
  const panFactor = settings.cameraPanSpeed;
  const targetZoom = settings.autoZoomMockup ? slide.cameraTarget.zoom : 1.0;
  const zoom = 1 + (targetZoom - 1) * 0.45 * easeOutCubic(Math.min(1, progress * 1.15)) + beatPulse;
  const panX = Math.sin(progress * Math.PI) * slide.cameraTarget.panX * 0.45 * panFactor;
  const panY = Math.cos(progress * Math.PI * 0.85) * slide.cameraTarget.panY * 0.45 * panFactor;

  ctx.save();
  drawAmbientBackground(ctx, width, height, primary, secondary, tertiary, globalTime, isCyber, isMinimal);

  // Subtle rounded dashed inner safe-area frame inside canvas matching mockup
  const inset = Math.min(width, height) * 0.045;
  ctx.save();
  ctx.setLineDash([7, 6]);
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.28)';
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, inset, inset, width - inset * 2, height - inset * 2, 18);
  ctx.stroke();
  ctx.restore();

  // Gentle exit fade at very end of slide
  const exitAlpha = progress > 0.9 ? clamp(1 - (progress - 0.9) / 0.1) : 1;
  ctx.globalAlpha = exitAlpha;

  ctx.translate(width / 2 + panX, height / 2 + panY);
  ctx.scale(zoom, zoom);
  ctx.translate(-width / 2, -height / 2);

  if (!isMinimal) {
    drawOrbitTrails(ctx, width, height, primary, secondary, globalTime, isKeynote ? 0.42 : 0.72);
  }

  const showTitle = isElementVisible(slide, 'title');
  const showMockup = isElementVisible(slide, 'mockup');
  const showCards = isElementVisible(slide, 'cards');
  const showMetric = isElementVisible(slide, 'metric');
  const showLogo = isElementVisible(slide, 'logo');
  const showBullets = isElementVisible(slide, 'bullet');

  const unit = Math.min(width, height);
  const enterT = ease(Math.min(1, localTime / 0.65));
  const enterSub = ease(Math.min(1, Math.max(0, (localTime - 0.12) / 0.65)));
  const enterCard = ease(Math.min(1, Math.max(0, (localTime - 0.22) / 0.7)));

  const mediaImg = preloadImage(slide.mediaUrl);

  // ---- SCENE ROLE: HOOK ----
  if (slide.sceneRole === 'hook') {
    if (showMetric && slide.metricValue) {
      const chipW = unit * 0.34;
      const chipH = unit * 0.082;
      const cx = (width - chipW) / 2;
      const cy = height * (isPortrait ? 0.28 : 0.22) + (1 - enterT) * 18;
      ctx.save();
      roundRectPath(ctx, cx, cy, chipW, chipH, chipH / 2);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fill();
      ctx.strokeStyle = hexToRgba(primary, 0.45);
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = primary;
      ctx.font = `700 ${Math.round(unit * 0.03)}px "${fontFamily}", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(`${slide.metricValue}  •  Hook Window`, width / 2, cy + chipH * 0.63);
      ctx.restore();
    }

    if (showTitle) {
      ctx.save();
      ctx.textAlign = 'center';
      const titleSize = Math.round(unit * (isPortrait ? 0.085 : 0.088));
      ctx.font = `700 ${titleSize}px "${fontFamily}", sans-serif`;
      ctx.fillStyle = darkText;
      const lines = wrapTextLines(ctx, slide.title, width * 0.78, 2);
      lines.forEach((line, idx) => {
        const lineT = ease(Math.min(1, Math.max(0, (localTime - idx * 0.08) / 0.6)));
        ctx.globalAlpha = exitAlpha * clamp(lineT);
        ctx.fillText(line, width / 2, height * (isPortrait ? 0.44 : 0.43) + idx * titleSize * 1.12 + (1 - lineT) * 24);
      });
      ctx.restore();
    }

    if (slide.subtitle && showBullets) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.globalAlpha = exitAlpha * clamp(enterSub);
      ctx.fillStyle = '#475569';
      const subSize = Math.round(unit * 0.03);
      ctx.font = `500 ${subSize}px "${fontFamily}", sans-serif`;
      const lines = wrapTextLines(ctx, slide.subtitle, width * 0.66, 2);
      lines.forEach((line, idx) => {
        ctx.fillText(line, width / 2, height * (isPortrait ? 0.56 : 0.58) + idx * subSize * 1.4);
      });
      ctx.restore();
    }

    if (showBullets && slide.bullets.length > 0) {
      const cardCount = Math.min(3, slide.bullets.length);
      const cardW = isPortrait ? width * 0.8 : (width * 0.76) / cardCount - 16;
      const cardH = isPortrait ? unit * 0.12 : unit * 0.14;
      slide.bullets.slice(0, cardCount).forEach((text, i) => {
        const bt = ease(Math.min(1, Math.max(0, (localTime - 0.25 - i * 0.08) / 0.6)));
        const bx = isPortrait
          ? (width - cardW) / 2
          : width * 0.12 + i * (cardW + 16);
        const by = isPortrait
          ? height * 0.66 + i * (cardH + 14) + (1 - bt) * 18
          : height * 0.7 + (1 - bt) * 20;

        ctx.save();
        ctx.globalAlpha = exitAlpha * clamp(bt);
        roundRectPath(ctx, bx, by, cardW, cardH, 16);
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,1)';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        ctx.fillStyle = primary;
        ctx.font = `700 ${Math.round(unit * 0.022)}px "${fontFamily}", sans-serif`;
        ctx.fillText(`0${i + 1}`, bx + 18, by + 28);

        ctx.fillStyle = darkText;
        ctx.font = `600 ${Math.round(unit * 0.022)}px "${fontFamily}", sans-serif`;
        const bLines = wrapTextLines(ctx, text, cardW - 36, 2);
        bLines.forEach((ln, li) => ctx.fillText(ln, bx + 18, by + 54 + li * 20));
        ctx.restore();
      });
    }
  }

  // ---- SCENE ROLE: REVEAL (EXACT MATCH TO MOCKUP) ----
  else if (slide.sceneRole === 'reveal') {
    const winW = isPortrait ? width * 0.84 : isSquare ? width * 0.78 : width * 0.56;
    const winH = isPortrait ? height * 0.42 : isSquare ? height * 0.56 : height * 0.64;
    const winX = isPortrait ? (width - winW) / 2 : (width - winW) / 2 + width * 0.02;
    const winY = (height - winH) / 2 - unit * 0.035;

    if (showMockup) {
      ctx.save();
      ctx.translate(winX + winW / 2, winY + winH / 2 + (1 - enterT) * 26);
      const tilt = isMinimal ? 0 : -0.028 + Math.sin(progress * Math.PI * 0.85) * 0.02;
      ctx.rotate(tilt);
      ctx.scale(0.95 + enterT * 0.05, 0.95 + enterT * 0.05);
      ctx.translate(-winW / 2, -winH / 2);

      // Clean elevated frosted browser card shadow
      ctx.shadowColor = 'rgba(79, 70, 229, 0.16)';
      ctx.shadowBlur = 42;
      ctx.shadowOffsetY = 18;
      roundRectPath(ctx, 0, 0, winW, winH, 22);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Browser top chrome bar
      ctx.fillStyle = '#F8FAFC';
      roundRectPath(ctx, 2, 2, winW - 4, 40, 20);
      ctx.fill();
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(2, 24, winW - 4, 18);
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(0, 41, winW, 1);

      // Traffic dots
      ['#F472B6', '#FBBF24', '#34D399'].forEach((c, idx) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(22 + idx * 15, 21, 4.2, 0, Math.PI * 2);
        ctx.fill();
      });

      // Brand wordmark inside mockup frame header
      ctx.fillStyle = darkText;
      ctx.font = `700 ${Math.round(winW * 0.02)}px "${fontFamily}", sans-serif`;
      ctx.fillText(settings.brand.logoText || project.name || 'ZeroMotion', 78, 25.5);

      // Real slide role & motion badge in header (no fake nav links)
      const roleLabel = slide.motionType || slide.sceneRole.toUpperCase();
      ctx.fillStyle = '#64748B';
      ctx.font = `500 ${Math.round(winW * 0.0145)}px "${fontFamily}", sans-serif`;
      ctx.textAlign = 'right';
      ctx.fillText(roleLabel, winW - 22, 25);
      ctx.textAlign = 'left';

      // Interior Left Content: Real slide headline, subtitle, bullets & optional CTA
      const textMaxW = mediaImg ? winW * 0.48 : winW * 0.82;
      if (showTitle) {
        ctx.fillStyle = darkText;
        const hSize = Math.round(winW * (isPortrait ? 0.068 : mediaImg ? 0.056 : 0.062));
        ctx.font = `700 ${hSize}px "${fontFamily}", sans-serif`;
        const hLines = wrapTextLines(ctx, slide.title, textMaxW, 3);
        hLines.forEach((ln, li) => {
          ctx.fillText(ln, winW * 0.085, winH * 0.34 + li * hSize * 1.15);
        });

        const subStartY = winH * 0.34 + hLines.length * hSize * 1.15 + 10;
        if (slide.subtitle && showBullets) {
          ctx.fillStyle = '#64748B';
          const sSize = Math.round(winW * 0.02);
          ctx.font = `500 ${sSize}px "${fontFamily}", sans-serif`;
          const sLines = wrapTextLines(ctx, slide.subtitle, textMaxW, 3);
          sLines.forEach((ln, li) => {
            ctx.fillText(ln, winW * 0.085, subStartY + li * sSize * 1.45);
          });
        }

        if (slide.ctaLabel) {
          const btnW = Math.min(winW * 0.36, Math.max(winW * 0.2, slide.ctaLabel.length * winW * 0.013));
          const btnH = winH * 0.092;
          const btnY = winH * 0.74;
          const btnGrad = ctx.createLinearGradient(winW * 0.085, 0, winW * 0.085 + btnW, 0);
          btnGrad.addColorStop(0, primary);
          btnGrad.addColorStop(1, secondary);
          roundRectPath(ctx, winW * 0.085, btnY, btnW, btnH, 9);
          ctx.fillStyle = btnGrad;
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = `600 ${Math.round(winW * 0.0175)}px "${fontFamily}", sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText(slide.ctaLabel.slice(0, 24), winW * 0.085 + btnW / 2, btnY + btnH * 0.62);
          ctx.textAlign = 'left';
        }
      }

      // Render real embedded slide image if present
      if (mediaImg) {
        drawCrystalBadge(
          ctx,
          winW * 0.76,
          winH * 0.54,
          Math.min(winW, winH) * 0.62,
          primary,
          secondary,
          tertiary,
          globalTime,
          mediaImg,
          'multiply'
        );
      }

      ctx.restore();
    } else if (showTitle) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = darkText;
      ctx.font = `700 ${Math.round(unit * 0.075)}px "${fontFamily}", sans-serif`;
      const lines = wrapTextLines(ctx, slide.title, width * 0.8, 2);
      lines.forEach((ln, i) => ctx.fillText(ln, width / 2, height * 0.46 + i * unit * 0.085));
      ctx.restore();
    }

    // Floating Left Metric Bar Card — ONLY rendered when slide actually contains a real extracted metric
    if (showMetric && showCards && !isPortrait && slide.metricValue) {
      drawFloatingMetricCard(
        ctx,
        width * 0.085,
        height * 0.4,
        width * 0.165,
        height * 0.215,
        slide.metricValue,
        slide.metricLabel || 'Slide Metric',
        primary,
        secondary,
        fontFamily,
        enterCard
      );
    }

    // Floating Right Bottom Chart Card — ONLY rendered when slide has real embedded PPTX chart data
    if (showCards && slide.chartSeries && slide.chartSeries.values.length >= 2) {
      const cw = isPortrait ? width * 0.62 : width * 0.22;
      const ch = isPortrait ? height * 0.18 : height * 0.235;
      const cx = isPortrait ? width * 0.19 : width * 0.62;
      const cy = isPortrait ? height * 0.7 : height * 0.605;
      drawFloatingChartCard(ctx, cx, cy, cw, ch, slide.chartSeries, primary, secondary, fontFamily, enterCard, globalTime);
    }
  }

  // ---- SCENE ROLE: ARCHITECTURE (BENTO GRID BOUNCE) ----
  else if (slide.sceneRole === 'architecture') {
    if (showTitle) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = darkText;
      ctx.font = `700 ${Math.round(unit * 0.064)}px "${fontFamily}", sans-serif`;
      ctx.fillText(slide.title, width / 2, height * (isPortrait ? 0.16 : 0.18) + (1 - enterT) * 18);
      if (slide.subtitle) {
        ctx.fillStyle = '#64748B';
        ctx.font = `500 ${Math.round(unit * 0.025)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.subtitle.slice(0, 72), width / 2, height * (isPortrait ? 0.215 : 0.245));
      }
      ctx.restore();
    }

    if (showCards && slide.bullets.length > 0) {
      const items = slide.bullets.slice(0, 4);
      const cols = isPortrait ? 1 : 2;
      const rows = Math.ceil(items.length / cols);
      const gridW = isPortrait ? width * 0.8 : width * 0.74;
      const gridH = isPortrait ? height * 0.62 : height * 0.54;
      const gap = 20;
      const cellW = (gridW - gap * (cols - 1)) / cols;
      const cellH = (gridH - gap * (rows - 1)) / rows;
      const startX = (width - gridW) / 2;
      const startY = height * (isPortrait ? 0.26 : 0.31);

      items.forEach((text, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const bt = ease(Math.min(1, Math.max(0, (localTime - 0.12 - i * 0.08) / 0.62)));
        const cx = startX + col * (cellW + gap);
        const cy = startY + row * (cellH + gap) + (1 - bt) * 24;

        ctx.save();
        ctx.globalAlpha = exitAlpha * clamp(bt);
        ctx.shadowColor = 'rgba(79,70,229,0.12)';
        ctx.shadowBlur = 22;
        ctx.shadowOffsetY = 8;
        roundRectPath(ctx, cx, cy, cellW, cellH, 20);
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(255,255,255,1)';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        const badgeGrad = ctx.createLinearGradient(cx + 22, cy + 22, cx + 56, cy + 56);
        badgeGrad.addColorStop(0, i % 2 === 0 ? primary : secondary);
        badgeGrad.addColorStop(1, i % 2 === 0 ? secondary : tertiary);
        roundRectPath(ctx, cx + 22, cy + 22, 38, 38, 12);
        ctx.fillStyle = badgeGrad;
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = `700 15px "${fontFamily}", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(`0${i + 1}`, cx + 41, cy + 46);
        ctx.textAlign = 'left';

        ctx.fillStyle = darkText;
        ctx.font = `600 ${Math.round(unit * 0.026)}px "${fontFamily}", sans-serif`;
        const bLines = wrapTextLines(ctx, text, cellW - 92, 2);
        bLines.forEach((ln, li) => ctx.fillText(ln, cx + 76, cy + 42 + li * 26));
        ctx.restore();
      });
    }
  }

  // ---- SCENE ROLE: METRICS (METRIC POP-UP) ----
  else if (slide.sceneRole === 'metrics') {
    if (showTitle) {
      ctx.save();
      ctx.fillStyle = darkText;
      ctx.font = `700 ${Math.round(unit * 0.06)}px "${fontFamily}", sans-serif`;
      ctx.fillText(slide.title, width * 0.095, height * 0.195 + (1 - enterT) * 18);
      if (slide.subtitle) {
        ctx.fillStyle = '#64748B';
        ctx.font = `500 ${Math.round(unit * 0.024)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.subtitle.slice(0, 72), width * 0.095, height * 0.255);
      }
      ctx.restore();
    }

    const hasRealChart = Boolean(slide.chartSeries && slide.chartSeries.values.length >= 2);
    const hasRealMetric = Boolean(slide.metricValue);

    if (showMetric && hasRealMetric) {
      const cardX = width * 0.095;
      const cardY = height * (isPortrait ? 0.3 : 0.33);
      const cardW = isPortrait || !hasRealChart ? width * 0.81 : width * 0.35;
      const cardH = isPortrait ? height * 0.25 : height * 0.45;
      ctx.save();
      ctx.globalAlpha = exitAlpha * clamp(enterSub);
      roundRectPath(ctx, cardX, cardY, cardW, cardH, 24);
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,1)';
      ctx.lineWidth = 2;
      ctx.stroke();

      const kpiGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      kpiGrad.addColorStop(0, primary);
      kpiGrad.addColorStop(1, secondary);
      ctx.fillStyle = kpiGrad;
      ctx.font = `700 ${Math.round(unit * 0.125)}px "${fontFamily}", sans-serif`;
      ctx.fillText(slide.metricValue!, cardX + 32, cardY + cardH * 0.5);

      if (slide.metricLabel) {
        ctx.fillStyle = darkText;
        ctx.font = `600 ${Math.round(unit * 0.029)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.metricLabel.slice(0, 32), cardX + 32, cardY + cardH * 0.72);
      }
      ctx.restore();
    } else if (showBullets && slide.bullets.length > 0 && !hasRealMetric) {
      const cardX = width * 0.095;
      const cardY = height * (isPortrait ? 0.3 : 0.33);
      const cardW = isPortrait || !hasRealChart ? width * 0.81 : width * 0.35;
      const cardH = isPortrait ? height * 0.26 : height * 0.45;
      ctx.save();
      ctx.globalAlpha = exitAlpha * clamp(enterSub);
      roundRectPath(ctx, cardX, cardY, cardW, cardH, 24);
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,1)';
      ctx.lineWidth = 2;
      ctx.stroke();

      slide.bullets.slice(0, 4).forEach((b, i) => {
        ctx.fillStyle = primary;
        ctx.font = `700 ${Math.round(unit * 0.02)}px "${fontFamily}", sans-serif`;
        ctx.fillText(`0${i + 1}`, cardX + 26, cardY + 46 + i * 54);
        ctx.fillStyle = darkText;
        ctx.font = `600 ${Math.round(unit * 0.022)}px "${fontFamily}", sans-serif`;
        const bLines = wrapTextLines(ctx, b, cardW - 86, 2);
        bLines.forEach((ln, li) => ctx.fillText(ln, cardX + 60, cardY + 46 + i * 54 + li * 20));
      });
      ctx.restore();
    }

    if (showCards && hasRealChart && slide.chartSeries) {
      const sx = isPortrait ? width * 0.095 : width * 0.48;
      const sy = isPortrait ? height * 0.59 : height * 0.33;
      const sw = isPortrait ? width * 0.81 : width * 0.425;
      const sh = isPortrait ? height * 0.3 : height * 0.45;
      drawFloatingChartCard(ctx, sx, sy, sw, sh, slide.chartSeries, primary, secondary, fontFamily, enterCard, globalTime);
    }
  }

  // ---- SCENE ROLE: CTA (LOGO REVEAL) ----
  else {
    if (mediaImg && (showMockup || settings.brand.showLogoOnCta)) {
      drawCrystalBadge(
        ctx,
        width / 2,
        height * (isPortrait ? 0.32 : 0.3),
        unit * (isPortrait ? 0.28 : 0.3),
        primary,
        secondary,
        tertiary,
        globalTime,
        mediaImg,
        'multiply'
      );
    }

    if (showLogo && settings.brand.showLogoOnCta) {
      ctx.save();
      ctx.globalAlpha = exitAlpha * clamp(enterT);
      const lGrad = ctx.createLinearGradient(width * 0.3, 0, width * 0.7, 0);
      lGrad.addColorStop(0, primary);
      lGrad.addColorStop(1, secondary);
      ctx.textAlign = 'center';
      ctx.fillStyle = lGrad;
      ctx.font = `700 ${Math.round(unit * 0.042)}px "${fontFamily}", sans-serif`;
      ctx.fillText(settings.brand.logoText || project.name || 'ZeroMotion', width / 2, height * (isPortrait ? 0.48 : 0.5));
      ctx.restore();
    }

    if (showTitle) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.globalAlpha = exitAlpha * clamp(enterSub);
      ctx.fillStyle = darkText;
      const tSize = Math.round(unit * 0.068);
      ctx.font = `700 ${tSize}px "${fontFamily}", sans-serif`;
      const lines = wrapTextLines(ctx, slide.title, width * 0.8, 2);
      lines.forEach((ln, idx) =>
        ctx.fillText(ln, width / 2, height * (isPortrait ? 0.56 : 0.6) + idx * tSize * 1.1)
      );
      if (slide.subtitle) {
        ctx.fillStyle = '#475569';
        ctx.font = `500 ${Math.round(unit * 0.026)}px "${fontFamily}", sans-serif`;
        ctx.fillText(slide.subtitle.slice(0, 72), width / 2, height * (isPortrait ? 0.66 : 0.71));
      }
      ctx.restore();
    }

    if (slide.ctaLabel) {
      const bw = Math.min(unit * 0.52, Math.max(unit * 0.34, slide.ctaLabel.length * unit * 0.02));
      const bh = unit * 0.088;
      const bx = (width - bw) / 2;
      const by = height * (isPortrait ? 0.72 : 0.77) + (1 - enterCard) * 18;
      ctx.save();
      ctx.globalAlpha = exitAlpha * clamp(enterCard);
      ctx.shadowColor = hexToRgba(primary, 0.4);
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
      const bGrad = ctx.createLinearGradient(bx, by, bx + bw, by);
      bGrad.addColorStop(0, primary);
      bGrad.addColorStop(1, secondary);
      roundRectPath(ctx, bx, by, bw, bh, bh / 2);
      ctx.fillStyle = bGrad;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.font = `600 ${Math.round(unit * 0.026)}px "${fontFamily}", sans-serif`;
      ctx.fillText(slide.ctaLabel.slice(0, 28), width / 2, by + bh * 0.61);
      ctx.restore();
    }
  }

  ctx.restore();
}
