import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { logger } from '../utils/logger.ts';
import type { ChartSeries } from '../../src/types/studio.ts';

export interface ParsedPptxSlide {
  index: number;
  title: string;
  subtitle: string;
  bullets: string[];
  metricValue?: string;
  metricLabel?: string;
  mediaUrl?: string;
  notes?: string;
  chartSeries?: ChartSeries;
  rawText: string;
}

export interface ParsedPptxAsset {
  name: string;
  mimeType: string;
  url: string;
  sizeBytes: number;
  diskPath: string;
}

export interface ParsedPptxResult {
  slides: ParsedPptxSlide[];
  themeColors: string[];
  assets: ParsedPptxAsset[];
  warnings: string[];
}

export class PptxParseError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'PptxParseError';
    this.statusCode = statusCode;
  }
}

const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const MAX_SLIDES = 120;
const MAX_XML_ENTRY_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_EXTRACTED_BYTES = 80 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

function validatePptxSignature(buffer: Buffer) {
  if (!buffer || buffer.length < 4) {
    throw new PptxParseError('Uploaded file is empty or corrupted.');
  }
  // Legacy binary PowerPoint .ppt (OLE2 Compound File)
  if (buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) {
    throw new PptxParseError(
      'Legacy binary .ppt files are not supported. Please save the deck as .pptx in PowerPoint/Keynote and upload again.'
    );
  }
  // Standard ZIP archive magic bytes ("PK\x03\x04" or empty "PK\x05\x06")
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new PptxParseError('Invalid file signature. Please upload a valid unencrypted .pptx PowerPoint archive.');
  }
}

function decodeBasicXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function getZipEntryHintSize(zipObj: JSZip.JSZipObject): number {
  const raw = (zipObj as unknown as { _data?: { uncompressedSize?: number } })?._data?.uncompressedSize;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : -1;
}

function normalizeZipPath(baseDir: string, target: string): string {
  const decoded = (() => {
    try {
      return decodeURIComponent(target);
    } catch {
      return target;
    }
  })().replace(/\\/g, '/');

  if (/^https?:\/\//i.test(decoded) || decoded.startsWith('data:')) {
    return '';
  }

  const joined = decoded.startsWith('/') ? decoded.slice(1) : path.posix.join(baseDir, decoded);
  const normalized = path.posix.normalize(joined).replace(/^\/+/, '');
  // Reject directory escape attempts
  if (normalized.startsWith('../') || normalized === '..') {
    return '';
  }
  return normalized;
}

function extractParagraphRuns(pNode: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown, depth: number) => {
    if (!node || depth > 24) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      if (obj['a:t'] !== undefined) {
        parts.push(decodeBasicXmlEntities(String(obj['a:t'])));
        return;
      }
      if ('a:br' in obj) {
        parts.push(' ');
      }
      for (const [k, v] of Object.entries(obj)) {
        if (!k.startsWith('@_')) walk(v, depth + 1);
      }
    }
  };
  walk(pNode, 0);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function extractParagraphsFromNode(node: unknown, out: string[] = [], depth = 0): string[] {
  if (!node || depth > 24) return out;
  if (Array.isArray(node)) {
    for (const item of node) extractParagraphsFromNode(item, out, depth + 1);
    return out;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if ('a:p' in obj) {
      const ps = Array.isArray(obj['a:p']) ? obj['a:p'] : [obj['a:p']];
      for (const p of ps) {
        const text = extractParagraphRuns(p);
        if (text) out.push(text);
      }
      return out;
    }
    for (const [k, v] of Object.entries(obj)) {
      if (!k.startsWith('@_')) extractParagraphsFromNode(v, out, depth + 1);
    }
  }
  return out;
}

/**
 * Extracts structured titles, body text, grouped shapes, and table cell content from slide XML.
 */
function extractSlideContent(parsedSlide: Record<string, unknown>): {
  titleCandidates: string[];
  bodyLines: string[];
} {
  const titleCandidates: string[] = [];
  const bodyLines: string[] = [];

  const spTree = (parsedSlide as any)?.['p:sld']?.['p:cSld']?.['p:spTree'];
  if (!spTree) {
    return {
      titleCandidates: [],
      bodyLines: extractParagraphsFromNode(parsedSlide),
    };
  }

  const walkTree = (container: Record<string, unknown>, depth: number) => {
    if (!container || depth > 16) return;
    // Standard shapes (p:sp)
    const shapes = container['p:sp'];
    const spList = Array.isArray(shapes) ? shapes : shapes ? [shapes] : [];
    for (const sp of spList as Array<Record<string, any>>) {
      const phType = String(sp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']?.['@_type'] ?? '');
      const txBody = sp?.['p:txBody'];
      if (!txBody) continue;
      const lines = extractParagraphsFromNode(txBody);
      if (lines.length === 0) continue;
      if (phType === 'title' || phType === 'ctrTitle') {
        titleCandidates.push(...lines);
      } else {
        bodyLines.push(...lines);
      }
    }

    // Tables (p:graphicFrame -> a:tbl)
    const frames = container['p:graphicFrame'];
    const frameList = Array.isArray(frames) ? frames : frames ? [frames] : [];
    for (const gf of frameList as Array<Record<string, any>>) {
      const tbl = gf?.['a:graphic']?.['a:graphicData']?.['a:tbl'];
      if (!tbl) continue;
      const rows = Array.isArray(tbl['a:tr']) ? tbl['a:tr'] : tbl['a:tr'] ? [tbl['a:tr']] : [];
      for (const row of rows.slice(0, 6)) {
        const cells = Array.isArray(row['a:tc']) ? row['a:tc'] : row['a:tc'] ? [row['a:tc']] : [];
        const vals = cells
          .map((c: any) => extractParagraphsFromNode(c?.['a:txBody']).join(' ').trim())
          .filter(Boolean);
        if (vals.length > 0) {
          bodyLines.push(vals.join(' — '));
        }
      }
    }

    // Grouped shapes (p:grpSp) recursively with depth guard
    const groups = container['p:grpSp'];
    const grpList = Array.isArray(groups) ? groups : groups ? [groups] : [];
    for (const grp of grpList as Array<Record<string, unknown>>) {
      walkTree(grp, depth + 1);
    }
  };

  walkTree(spTree, 0);
  return { titleCandidates, bodyLines };
}

function parseRelationships(relsXml: string | undefined, parser: XMLParser, baseDir: string) {
  const images: string[] = [];
  const charts: string[] = [];
  const notes: string[] = [];
  const slideTargets = new Map<string, string>();

  if (!relsXml) return { images, charts, notes, slideTargets };

  try {
    const parsed = parser.parse(relsXml);
    const rels = parsed?.Relationships?.Relationship;
    if (!rels) return { images, charts, notes, slideTargets };
    const list = Array.isArray(rels) ? rels : [rels];

    for (const rel of list) {
      const id = String(rel?.['@_Id'] ?? '');
      const type = String(rel?.['@_Type'] ?? '');
      const target = String(rel?.['@_Target'] ?? '');
      const mode = String(rel?.['@_TargetMode'] ?? '');
      if (!target || mode.toLowerCase() === 'external') continue;

      const normalized = normalizeZipPath(baseDir, target);
      if (!normalized) continue;

      if (type.includes('/image')) images.push(normalized);
      else if (type.includes('/chart')) charts.push(normalized);
      else if (type.includes('/notesSlide')) notes.push(normalized);
      else if (type.includes('/slide')) slideTargets.set(id, normalized);
    }
  } catch (err) {
    logger.warn('pptx-parser', 'Failed to parse relationship XML', { error: err, baseDir });
  }

  return { images, charts, notes, slideTargets };
}

async function resolveOrderedSlidePaths(
  zip: JSZip,
  zipLookup: Map<string, string>,
  parser: XMLParser,
  requestId?: string
): Promise<string[]> {
  const presKey = zipLookup.get('ppt/presentation.xml');
  const presRelsKey = zipLookup.get('ppt/_rels/presentation.xml.rels');

  if (presKey && presRelsKey) {
    try {
      const presXml = await zip.file(presKey)!.async('text');
      const relsXml = await zip.file(presRelsKey)!.async('text');
      const { slideTargets } = parseRelationships(relsXml, parser, 'ppt');
      const parsed = parser.parse(presXml);
      const sldIds = parsed?.['p:presentation']?.['p:sldIdLst']?.['p:sldId'];
      const list = Array.isArray(sldIds) ? sldIds : sldIds ? [sldIds] : [];
      const ordered = list
        .map((item: any) => {
          const rawTarget = slideTargets.get(String(item?.['@_r:id'] ?? ''));
          return rawTarget ? zipLookup.get(rawTarget.toLowerCase()) : undefined;
        })
        .filter((p): p is string => Boolean(p && zip.file(p)));
      if (ordered.length > 0) return Array.from(new Set(ordered));
    } catch (err) {
      logger.warn(
        'pptx-parser',
        'Could not resolve presentation.xml slide order; falling back to numeric sort',
        { error: err },
        requestId
      );
    }
  }

  return Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name.replace(/\\/g, '/')))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)/i)?.[1] ?? '0', 10);
      const nb = parseInt(b.match(/slide(\d+)/i)?.[1] ?? '0', 10);
      return na - nb;
    });
}

function extractChartSeries(chartXml: string, parser: XMLParser): ChartSeries | undefined {
  try {
    const parsed = parser.parse(chartXml);
    const plot = parsed?.['c:chartSpace']?.['c:chart']?.['c:plotArea'];
    if (!plot) return undefined;

    const chartNode =
      plot['c:barChart'] ||
      plot['c:lineChart'] ||
      plot['c:areaChart'] ||
      plot['c:pieChart'] ||
      plot['c:colChart'] ||
      plot['c:scatterChart'];
    const targetChart = Array.isArray(chartNode) ? chartNode[0] : chartNode;
    if (!targetChart) return undefined;

    const serNode = Array.isArray(targetChart['c:ser']) ? targetChart['c:ser'][0] : targetChart['c:ser'];
    if (!serNode) return undefined;

    const extractPts = (cacheNode: any): string[] => {
      const pts = cacheNode?.['c:pt'];
      const list = Array.isArray(pts) ? pts : pts ? [pts] : [];
      return list
        .sort((a: any, b: any) => Number(a?.['@_idx'] ?? 0) - Number(b?.['@_idx'] ?? 0))
        .map((p: any) => decodeBasicXmlEntities(String(p?.['c:v'] ?? '')).trim())
        .filter(Boolean);
    };

    const titleParts = extractParagraphsFromNode(parsed?.['c:chartSpace']?.['c:chart']?.['c:title']);
    const txPts = extractPts(serNode?.['c:tx']?.['c:strRef']?.['c:strCache']);
    const serTitle = txPts[0] || decodeBasicXmlEntities(String(serNode?.['c:tx']?.['c:v'] ?? ''));
    const title = (titleParts[0] || serTitle || 'Deck Chart Data').slice(0, 40);

    const catCache =
      serNode?.['c:cat']?.['c:strRef']?.['c:strCache'] ||
      serNode?.['c:cat']?.['c:numRef']?.['c:numCache'] ||
      serNode?.['c:xVal']?.['c:numRef']?.['c:numCache'];
    const valCache =
      serNode?.['c:val']?.['c:numRef']?.['c:numCache'] ||
      serNode?.['c:yVal']?.['c:numRef']?.['c:numCache'];

    const rawVals = extractPts(valCache).map((v) => Number(v)).filter((n) => Number.isFinite(n));
    if (rawVals.length === 0) return undefined;

    const rawLabels = extractPts(catCache);
    const labels = rawVals.map((_, idx) => rawLabels[idx] || `#${idx + 1}`);

    return {
      title,
      labels: labels.slice(0, 12),
      values: rawVals.slice(0, 12),
    };
  } catch (err) {
    logger.warn('pptx-parser', 'Failed to parse embedded chart XML', { error: err });
    return undefined;
  }
}

function extractThemeColors(themeXml: string | undefined, parser: XMLParser): string[] {
  const neutralFallback = ['#EC4899', '#8B5CF6', '#0F172A', '#FFFFFF', '#38BDF8'];
  if (!themeXml) return neutralFallback;

  const colors: string[] = [];
  const tryPush = (rawHex: unknown) => {
    if (typeof rawHex !== 'string') return;
    const clean = rawHex.trim().replace(/^#/, '');
    if (/^[0-9A-Fa-f]{6}$/.test(clean)) {
      const hex = `#${clean.toUpperCase()}`;
      if (!colors.includes(hex) && hex !== '#000000') {
        colors.push(hex);
      }
    }
  };

  try {
    const parsed = parser.parse(themeXml);
    const scheme = parsed?.['a:theme']?.['a:themeElements']?.['a:clrScheme'];
    if (scheme) {
      const preferredOrder = ['a:accent1', 'a:accent2', 'a:dk1', 'a:lt1', 'a:accent3', 'a:accent4', 'a:accent5'];
      for (const key of preferredOrder) {
        const node = scheme[key];
        tryPush(node?.['a:srgbClr']?.['@_val']);
        if (colors.length >= 5) break;
      }
    }
  } catch (err) {
    logger.warn('pptx-parser', 'Malformed theme1.xml; using regex fallback', { error: err });
  }

  if (colors.length < 3) {
    for (const match of themeXml.matchAll(/<a:srgbClr\s+val="([0-9A-Fa-f]{6})"/g)) {
      tryPush(match[1]);
      if (colors.length >= 5) break;
    }
  }

  if (colors.length < 2) return neutralFallback;
  while (colors.length < 5) {
    colors.push(neutralFallback[colors.length]);
  }
  return colors.slice(0, 5);
}

export async function parsePptxBuffer(buffer: Buffer, requestId?: string): Promise<ParsedPptxResult> {
  const startedAt = Date.now();
  validatePptxSignature(buffer);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  } catch (err) {
    logger.warn('pptx-parser', 'Failed to open ZIP container', { error: err }, requestId);
    throw new PptxParseError(
      'Unable to read .pptx archive. The file may be corrupted, truncated, or password-protected.'
    );
  }

  // Disable external/custom entity expansion to block billion-laughs XML attacks
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: false,
    processEntities: false,
  });

  // Case-insensitive lookup map supporting Windows backslash zip paths
  const zipLookup = new Map<string, string>();
  for (const key of Object.keys(zip.files)) {
    zipLookup.set(key.replace(/\\/g, '/').toLowerCase(), key);
  }

  const warnings: string[] = [];
  const writtenFiles: string[] = [];
  let totalExtractedBytes = 0;

  try {
    // 1. Extract supported embedded media assets safely with pre-decompression size hints
    const mediaMap = new Map<string, ParsedPptxAsset>();
    const assets: ParsedPptxAsset[] = [];

    for (const [entryPath, zipObj] of Object.entries(zip.files)) {
      if (zipObj.dir) continue;
      const normPath = path.posix.normalize(entryPath.replace(/\\/g, '/'));
      if (!normPath.toLowerCase().startsWith('ppt/media/')) continue;

      const ext = path.extname(normPath).toLowerCase();
      const mimeType = MIME_BY_EXT[ext];
      if (!mimeType) {
        warnings.push(`Skipped unsupported media format: ${path.basename(normPath)}`);
        logger.debug('pptx-parser', 'Skipped unsupported embedded media', { entryPath: normPath, ext }, requestId);
        continue;
      }

      const hintSize = getZipEntryHintSize(zipObj);
      if (hintSize > MAX_IMAGE_BYTES) {
        warnings.push(`Skipped oversized image (>15MB): ${path.basename(normPath)}`);
        logger.warn('pptx-parser', 'Blocked oversized media entry via ZIP header hint', { entryPath: normPath, hintSize }, requestId);
        continue;
      }
      if (hintSize > 0 && totalExtractedBytes + hintSize > MAX_TOTAL_EXTRACTED_BYTES) {
        warnings.push('Reached 80MB media extraction cap; remaining images were skipped.');
        break;
      }

      const data = await zipObj.async('nodebuffer');
      if (data.length === 0) continue;
      if (data.length > MAX_IMAGE_BYTES) {
        warnings.push(`Skipped oversized image (>15MB): ${path.basename(normPath)}`);
        continue;
      }
      totalExtractedBytes += data.length;
      if (totalExtractedBytes > MAX_TOTAL_EXTRACTED_BYTES) {
        warnings.push('Reached 80MB media extraction cap; remaining images were skipped.');
        break;
      }

      const origName = path.basename(normPath);
      const safeName = `${crypto.randomUUID().slice(0, 8)}-${origName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const diskPath = path.resolve(UPLOADS_DIR, safeName);
      if (!diskPath.startsWith(UPLOADS_DIR + path.sep)) {
        throw new PptxParseError('Unsafe archive entry path detected.');
      }
      fs.writeFileSync(diskPath, data);
      writtenFiles.push(diskPath);

      const asset: ParsedPptxAsset = {
        name: origName,
        mimeType,
        url: `/uploads/${safeName}`,
        sizeBytes: data.length,
        diskPath,
      };
      mediaMap.set(normPath.toLowerCase(), asset);
      mediaMap.set(origName.toLowerCase(), asset);
      assets.push(asset);
    }

    // 2. Theme colors
    const themeKey = zipLookup.get('ppt/theme/theme1.xml');
    let themeXml: string | undefined;
    if (themeKey) {
      const themeEntry = zip.file(themeKey)!;
      const hint = getZipEntryHintSize(themeEntry);
      if (hint <= MAX_XML_ENTRY_BYTES) {
        const themeBuf = await themeEntry.async('nodebuffer');
        if (themeBuf.length <= MAX_XML_ENTRY_BYTES) {
          themeXml = themeBuf.toString('utf8');
        }
      }
    }
    const themeColors = extractThemeColors(themeXml, parser);

    // 3. Slide entries in true presentation.xml order
    const slidePaths = await resolveOrderedSlidePaths(zip, zipLookup, parser, requestId);
    if (slidePaths.length === 0) {
      throw new PptxParseError('No slides found inside ppt/slides/. Confirm this is a valid PowerPoint deck.');
    }
    if (slidePaths.length > MAX_SLIDES) {
      warnings.push(`Deck contains ${slidePaths.length} slides; imported the first ${MAX_SLIDES}.`);
    }

    const cappedPaths = slidePaths.slice(0, MAX_SLIDES);
    const slides: ParsedPptxSlide[] = [];

    for (let i = 0; i < cappedPaths.length; i++) {
      const slidePath = cappedPaths[i];
      const slideObj = zip.file(slidePath);
      if (!slideObj) continue;

      const hint = getZipEntryHintSize(slideObj);
      if (hint > MAX_XML_ENTRY_BYTES) {
        warnings.push(`Skipped oversized XML slide ${i + 1}.`);
        logger.warn('pptx-parser', 'Skipped oversized slide XML via hint', { slidePath, hint }, requestId);
        continue;
      }

      let parsed: Record<string, unknown>;
      try {
        const slideBuf = await slideObj.async('nodebuffer');
        if (slideBuf.length > MAX_XML_ENTRY_BYTES) {
          warnings.push(`Skipped oversized XML slide ${i + 1}.`);
          continue;
        }
        const xml = slideBuf.toString('utf8');
        parsed = parser.parse(xml) as Record<string, unknown>;
      } catch (slideErr) {
        warnings.push(`Skipped malformed slide ${i + 1}.`);
        logger.warn('pptx-parser', 'Failed to parse individual slide XML; continuing deck import', { slidePath, error: slideErr }, requestId);
        continue;
      }

      const showAttr = (parsed as any)?.['p:sld']?.['@_show'];
      if (showAttr === '0' || showAttr === 'false') {
        warnings.push(`Slide ${i + 1} is marked hidden in PowerPoint (still imported).`);
      }

      const { titleCandidates, bodyLines } = extractSlideContent(parsed);

      const dedupe = (list: string[]) => {
        const seen = new Set<string>();
        const out: string[] = [];
        for (const item of list) {
          const clean = item.trim();
          if (clean && clean.length < 320 && !seen.has(clean)) {
            seen.add(clean);
            out.push(clean);
          }
        }
        return out;
      };

      const cleanTitles = dedupe(titleCandidates);
      const cleanBody = dedupe(bodyLines.filter((l) => !cleanTitles.includes(l)));
      const allLines = [...cleanTitles, ...cleanBody];

      const title = (cleanTitles[0] || cleanBody[0] || `Slide ${i + 1}`).slice(0, 90);
      const remaining = allLines.filter((l) => l !== title);
      const subtitle = remaining[0] || '';
      const bullets = remaining.slice(0, 6);
      const rawText = allLines.join(' | ');

      // Parse slide relationships (images, charts, speaker notes) case-insensitively
      const slideDir = path.posix.dirname(slidePath.replace(/\\/g, '/'));
      const slideFile = path.posix.basename(slidePath.replace(/\\/g, '/'));
      const relsKey = zipLookup.get(path.posix.join(slideDir, '_rels', `${slideFile}.rels`).toLowerCase());
      const relsXml = relsKey && zip.file(relsKey) ? await zip.file(relsKey)!.async('text') : undefined;
      const rels = parseRelationships(relsXml, parser, slideDir);

      // Pick first supported image relationship
      let matchedAsset: ParsedPptxAsset | undefined;
      for (const imgTarget of rels.images) {
        matchedAsset =
          mediaMap.get(imgTarget.toLowerCase()) ??
          mediaMap.get(path.posix.basename(imgTarget).toLowerCase());
        if (matchedAsset) break;
      }

      // Extract real embedded chart values safely with size cap
      let chartSeries: ChartSeries | undefined;
      for (const chartPath of rels.charts) {
        const chartKey = zipLookup.get(chartPath.toLowerCase());
        const chartFile = chartKey ? zip.file(chartKey) : null;
        if (!chartFile) continue;
        if (getZipEntryHintSize(chartFile) > MAX_XML_ENTRY_BYTES) continue;
        try {
          const chartBuf = await chartFile.async('nodebuffer');
          if (chartBuf.length <= MAX_XML_ENTRY_BYTES) {
            chartSeries = extractChartSeries(chartBuf.toString('utf8'), parser);
            if (chartSeries) break;
          }
        } catch (chartErr) {
          logger.warn('pptx-parser', 'Failed to read chart XML entry', { chartPath, error: chartErr }, requestId);
        }
      }

      // Extract speaker notes safely with size cap
      let notes: string | undefined;
      for (const notePath of rels.notes) {
        const noteKey = zipLookup.get(notePath.toLowerCase());
        const noteFile = noteKey ? zip.file(noteKey) : null;
        if (!noteFile) continue;
        if (getZipEntryHintSize(noteFile) > MAX_XML_ENTRY_BYTES) continue;
        try {
          const noteBuf = await noteFile.async('nodebuffer');
          if (noteBuf.length > MAX_XML_ENTRY_BYTES) continue;
          const parsedNote = parser.parse(noteBuf.toString('utf8'));
          const noteLines = extractParagraphsFromNode(parsedNote).filter(
            (l) => !/^\d+$/.test(l)
          );
          if (noteLines.length > 0) {
            notes = noteLines.join(' ').slice(0, 500);
            break;
          }
        } catch (noteErr) {
          logger.warn('pptx-parser', 'Failed to parse speaker notes XML', { notePath, error: noteErr }, requestId);
        }
      }

      // Detect real numeric KPI metric in slide text (no fake fallback!)
      const metricMatch = rawText.match(/(?:^|[\s(])(\$?\d+(?:\.\d+)?(?:%|x|X|ms|K|M|B|FPS|\+))(?=$|[\s.,;:!?—-])/);
      const metricValue = metricMatch?.[1];
      const metricLabel = metricValue
        ? (allLines.find((l) => l.includes(metricValue)) ?? '')
            .replace(metricValue, '')
            .replace(/^[\s\-—:•]+|[\s\-—:•]+$/g, '')
            .slice(0, 42) || undefined
        : undefined;

      slides.push({
        index: slides.length,
        title,
        subtitle,
        bullets,
        metricValue,
        metricLabel,
        mediaUrl: matchedAsset?.url,
        notes,
        chartSeries,
        rawText,
      });
    }

    if (slides.length === 0) {
      throw new PptxParseError('All slides in this archive were unreadable or exceeded size limits.');
    }

    logger.info(
      'pptx-parser',
      'Successfully parsed PPTX deck',
      {
        slideCount: slides.length,
        assetCount: assets.length,
        warningCount: warnings.length,
        totalExtractedBytes,
        durationMs: Date.now() - startedAt,
      },
      requestId
    );

    return { slides, themeColors, assets, warnings };
  } catch (err) {
    // Roll back written disk files so partial failures leave zero orphans
    for (const filePath of writtenFiles) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch (cleanupErr) {
        logger.warn('pptx-parser', 'Failed to clean up extracted file during rollback', { filePath, error: cleanupErr }, requestId);
      }
    }
    throw err;
  }
}
