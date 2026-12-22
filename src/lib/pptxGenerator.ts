import JSZip from 'jszip';
import { PRISM_HERO_URL } from '../types/studio';

function buildSlideXml(title: string, bullets: string[]): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const bulletXml = bullets
    .map((b) => `<a:p><a:r><a:t>${esc(b)}</a:t></a:r></a:p>`)
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:txBody><a:bodyPr/><a:p><a:r><a:t>${esc(title)}</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr>
        <p:txBody><a:bodyPr/>${bulletXml}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

/**
 * Generates a REAL, standards-compliant binary .pptx ZIP archive in the browser
 * so users without a deck on hand can exercise the full upload -> XML parse -> AI -> SQLite pipeline.
 */
export async function generateRealSamplePptxFile(fileName = 'Product_Launch_Deck.pptx'): Promise<File> {
  const zip = new JSZip();

  // Fetch the generated studio prism hero asset to embed genuinely inside ppt/media/
  let prismBytes: Uint8Array | null = null;
  try {
    const res = await fetch(PRISM_HERO_URL);
    if (res.ok) {
      prismBytes = new Uint8Array(await res.arrayBuffer());
    }
  } catch {
    prismBytes = null;
  }

  zip.file(
    'ppt/theme/theme1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="ZeroMotion">
  <a:themeElements>
    <a:clrScheme name="ZeroMotion">
      <a:accent1><a:srgbClr val="EC4899"/></a:accent1>
      <a:accent2><a:srgbClr val="8B5CF6"/></a:accent2>
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:accent3><a:srgbClr val="38BDF8"/></a:accent3>
    </a:clrScheme>
  </a:themeElements>
</a:theme>`
  );

  const deckSlides = [
    {
      title: 'Problem & Hook',
      bullets: [
        'Static decks lose audience focus within 3.2s',
        'Manual motion editing delays every product launch',
        'Sensitive roadmaps deserve local-only processing',
      ],
    },
    {
      title: 'The Future of Cloud Rendering',
      bullets: [
        'Instant 60 FPS animated product launches straight from PowerPoint.',
        'Native XML parsing extracts text, charts, and media cleanly',
        'Local WebCodecs H.264 MP4 export with zero cloud upload',
      ],
      hasPrism: true,
      hasChart: true,
    },
    {
      title: 'Core Architecture',
      bullets: [
        'PPTX XML & Embedded Media Extractor',
        'Adaptive AI Motion Director Choreography',
        'Deterministic 60 FPS HTML5 Canvas Engine',
        'SQLite Storyboard & Export History Store',
      ],
    },
    {
      title: 'Performance Spec',
      bullets: [
        '60 FPS real-time viewport preview throughput',
        '1080p client-side rendering across 16:9, 9:16, 1:1',
        'Beat-synced scene transitions aligned to BPM',
      ],
      hasChart: true,
    },
    {
      title: 'Launch With ZeroMotion',
      bullets: [
        'Drop any PowerPoint deck to animate in seconds',
        'Customize brand swatches, typography, and soundtrack',
        'Export launch-ready MP4 videos directly on your device',
      ],
      hasPrism: true,
    },
  ];

  if (prismBytes) {
    zip.file('ppt/media/prism_hero.jpg', prismBytes);
  }

  zip.file(
    'ppt/charts/chart1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
  <c:chart>
    <c:title><c:tx><c:rich><a:p xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:r><a:t>Export Velocity</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:lineChart>
        <c:ser>
          <c:tx><c:v>FPS</c:v></c:tx>
          <c:cat><c:strRef><c:strCache>
            <c:pt idx="0"><c:v>v1</c:v></c:pt>
            <c:pt idx="1"><c:v>v2</c:v></c:pt>
            <c:pt idx="2"><c:v>v3</c:v></c:pt>
            <c:pt idx="3"><c:v>v4</c:v></c:pt>
            <c:pt idx="4"><c:v>v5</c:v></c:pt>
          </c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache>
            <c:pt idx="0"><c:v>24</c:v></c:pt>
            <c:pt idx="1"><c:v>36</c:v></c:pt>
            <c:pt idx="2"><c:v>44</c:v></c:pt>
            <c:pt idx="3"><c:v>54</c:v></c:pt>
            <c:pt idx="4"><c:v>60</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
      </c:lineChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`
  );

  const presRels: string[] = [];
  const sldIds: string[] = [];

  deckSlides.forEach((s, i) => {
    const num = i + 1;
    zip.file(`ppt/slides/slide${num}.xml`, buildSlideXml(s.title, s.bullets));

    const relEntries: string[] = [];
    if (s.hasPrism && prismBytes) {
      relEntries.push(
        `<Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/prism_hero.jpg"/>`
      );
    }
    if (s.hasChart) {
      relEntries.push(
        `<Relationship Id="rIdChart" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>`
      );
    }
    if (relEntries.length > 0) {
      zip.file(
        `ppt/slides/_rels/slide${num}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join('')}</Relationships>`
      );
    }

    presRels.push(
      `<Relationship Id="rId${num}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`
    );
    sldIds.push(`<p:sldId id="${255 + num}" r:id="rId${num}"/>`);
  });

  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>${sldIds.join('')}</p:sldIdLst>
</p:presentation>`
  );

  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
  return new File([blob], fileName, {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });
}
