<div align="center">

# ⚡ ZeroMotion

**PPT to Animated Product Intro Studio**

Transform static PowerPoint (`.pptx`) decks into 60 FPS animated product launch videos directly in your browser — with native XML parsing, AI-assisted motion choreography, real-time Web Audio beat sync, local SQLite persistence, and on-device WebCodecs H.264 MP4 export.

[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=0F172A)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express](https://img.shields.io/badge/Express-4-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![WebCodecs](https://img.shields.io/badge/Export-WebCodecs_H.264-EC4899?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API)
[![Colab](https://img.shields.io/badge/Run_on-Google_Colab-F9AB00?style=for-the-badge&logo=googlecolab&logoColor=0F172A)](./ZeroMotion_Colab_Runtime.ipynb)

<br />

<img src="./docs/zeromotion-studio.png" alt="ZeroMotion Studio Workspace" width="100%" />

</div>

---

## ✨ Key Features

- **Native `.pptx` XML Parser (Zero LibreOffice):** Reads slide order (`presentation.xml`), titles, bullets, grouped shapes, tables, speaker notes, embedded charts (`bar`, `line`, `scatter`), theme palettes, and media images directly via `jszip` + `fast-xml-parser`.
- **Hardened & Fault-Tolerant Ingestion:** XML entity expansion disabled (`billion-laughs` safe), pre-decompression size limits, per-slide/chart/note fault isolation, path-escape prevention, and automatic orphan-file rollback on DB errors.
- **AI Motion Director with Honest Fallback:** Uses `@google/genai` (Gemini) server-side to classify scene roles (`hook`, `reveal`, `architecture`, `metrics`, `cta`), camera targets, pacing, and transitions — seamlessly falling back to a deterministic local choreographer when the API key is unavailable or billing-limited.
- **60 FPS Real-Time Canvas Viewport:** Multi-aspect live preview (`16:9`, `9:16`, `1:1`) with spring/cubic easing, orbital light trails, floating metric/chart cards driven strictly by extracted deck data, and transparent prism hero cutouts.
- **Audio & Beat Sync Engine:** Built-in synthesized Web Audio tracks plus custom `.mp3`/`.wav`/`.ogg` upload with real PCM waveform peak decoding and beat-grid slide snapping.
- **On-Device Video Export:** Renders directly on the client GPU via **WebCodecs H.264 + `mp4-muxer`** (`.mp4`) with `encodeQueueSize` backpressure and `MediaRecorder` (`.webm`) fallback. Server-side `/api/render` provides FFmpeg-ready timeline JSON export.
- **Zero Browser Mock Storage:** All projects, slides, media assets, and export logs persist in **SQLite** via Drizzle ORM. No `localStorage`, `sessionStorage`, or `indexedDB`.
- **Unified Client–Server Tracing:** Structured JSON logger with secret redaction, `X-Request-Id` correlation across browser and Express, `/api/health` DB readiness check, and one-click diagnostic log export in **Studio Settings**.

---

## 📸 Screenshots & Design Gallery

<details>
<summary><b>Click to expand additional screenshots & UI reference</b></summary>

<br />

| Earlier Storyboard Build | Original Design Mockup Reference |
| :---: | :---: |
| <img src="./docs/zeromotion-storyboard-v1.png" alt="ZeroMotion Earlier Build" width="440" /> | <img src="./docs/design-reference.jpg" alt="Original Design Reference" width="440" /> |

</details>

---

## 📁 Project Structure

```text
ZeroMotion/
├── docs/                                # Documentation screenshots & visual references
│   ├── zeromotion-studio.png            # Current studio workspace screenshot
│   ├── zeromotion-storyboard-v1.png     # Earlier storyboard layout capture
│   └── design-reference.jpg             # Original visual mockup reference
├── server/
│   ├── db/
│   │   ├── index.ts                     # SQLite init, transactions, safeJsonParse, checkDbHealth
│   │   └── schema.ts                    # Drizzle ORM tables (projects, slides, media_assets, export_logs)
│   ├── services/
│   │   ├── pptxParser.ts                # Hardened .pptx ZIP/XML/chart/media extractor
│   │   └── motionDirector.ts            # Gemini AI motion director + local heuristic fallback
│   └── utils/
│       └── logger.ts                    # Structured logger, ring buffer & secret redaction
├── src/
│   ├── assets/images/                   # Bundled studio assets (background, prism hero, avatar)
│   ├── components/
│   │   ├── ErrorBoundary.tsx            # React error boundary wired to clientLogger
│   │   ├── ExportModal.tsx              # On-device MP4/WebM & server timeline JSON exporter
│   │   ├── InspectorPanel.tsx           # Motion presets, brand palette, typography & audio controls
│   │   ├── LeftRail.tsx                 # Vertical navigation icon rail
│   │   ├── PreviewCanvas.tsx            # Responsive 16:9 / 9:16 / 1:1 60 FPS canvas viewport
│   │   ├── SecondaryViews.tsx           # Projects, Media Assets, Export History, Settings & Help
│   │   ├── StoryboardPanel.tsx          # Extracted slide cards & layer visibility toggles
│   │   ├── StudioLogo.tsx               # Brand logo mark
│   │   ├── TimelinePanel.tsx            # Slide blocks, drag-reorder, transitions & audio waveform
│   │   ├── ToggleSwitch.tsx             # Frosted-glass toggle switch control
│   │   └── UploadPptxModal.tsx          # Real .pptx uploader, sample .pptx generator & blank slide
│   ├── lib/
│   │   ├── api.ts                       # Resilient API client (X-Request-Id, idempotent retries)
│   │   ├── audioEngine.ts               # Web Audio synth engine & PCM waveform peak decoder
│   │   ├── canvasRenderer.ts            # Scene layout, animations, charts & prism cutout renderer
│   │   ├── clientLogger.ts              # Browser ring buffer, global error traps & server forwarding
│   │   ├── pptxGenerator.ts             # Generates real binary .pptx decks in-browser for quick testing
│   │   └── videoExporter.ts             # WebCodecs H.264 mp4-muxer & MediaRecorder fallback
│   ├── types/
│   │   └── studio.ts                    # Shared TypeScript types, presets & audio definitions
│   ├── App.tsx                          # Studio workspace orchestration & Undo/Redo persistence
│   ├── index.css                        # Tailwind CSS v4 entry & frosted-glass design tokens
│   └── main.tsx                         # Root mount with global error handlers & ErrorBoundary
├── data/uploads/                        # Runtime SQLite DB & extracted media (git-ignored)
├── server.ts                            # Express server (API routes, uploads, Vite dev / dist prod)
├── ZeroMotion_Colab_Runtime.ipynb       # One-click Google Colab installer & Ngrok launcher
├── package.json
├── tsconfig.json
├── vite.config.ts
├── .env.example
└── .gitignore
```

---

## 🏗️ System Architecture

```mermaid
flowchart LR
    subgraph Client["Browser Client (React 19 + Vite)"]
        UI["Fluent UI v9 Studio Workspace"]
        Canvas["HTML5 Canvas 60 FPS Engine"]
        Audio["Web Audio Synth & PCM Decoder"]
        Export["WebCodecs H.264 + mp4-muxer / MediaRecorder"]
        CLog["clientLogger (X-Request-Id)"]
    end

    subgraph Server["Node.js + Express Backend (server.ts)"]
        API["REST API & Multer Upload Guard"]
        Parser["pptxParser (JSZip + fast-xml-parser)"]
        Director["motionDirector (Gemini / Local Fallback)"]
        SLog["Structured Logger + Redaction Ring Buffer"]
    end

    subgraph Storage["Local Persistent Storage"]
        DB[("SQLite (better-sqlite3 + Drizzle ORM)")]
        Disk["data/uploads/ (Extracted Media & Audio)"]
    end

    Gemini["Gemini API (@google/genai)"]
    FFmpeg["FFmpeg (Optional Server Capability)"]

    UI -->|Upload .pptx / CRUD| API
    API --> Parser
    Parser --> Disk
    Parser --> Director
    Director -.->|Server-side key only| Gemini
    API --> DB
    API -.->|POST /api/render| FFmpeg
    CLog -->|POST /api/logs/client| SLog
    API --> SLog
    UI --> Canvas
    UI --> Audio
    Canvas --> Export
```

### Core Data Flow
1. **Import:** User uploads a `.pptx` file (or generates a real binary `.pptx` via `pptxGenerator.ts`) to `POST /api/projects/upload-pptx`.
2. **Parse & Harden:** `pptxParser.ts` validates ZIP structure and sizes, safely parses XML without entity expansion, extracts slides/charts/notes/media in `presentation.xml` order, and isolates malformed entries.
3. **Direct:** `motionDirector.ts` assigns motion types, scene roles, durations, camera targets, and transitions using Gemini (if available) or deterministic local rules.
4. **Persist:** Project, slides, and asset metadata commit atomically inside a SQLite transaction; on failure, extracted disk files are rolled back immediately.
5. **Preview & Export:** The React studio drives a 60 FPS HTML5 Canvas + Web Audio preview, and exports `.mp4` / `.webm` directly on the user's GPU without uploading rendered video to the cloud.

---

## 🧰 Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 7, Vite 8, Tailwind CSS v4, Microsoft Fluent UI v9 (`@fluentui/react-components`, `@fluentui/react-icons`), Framer Motion 15, Lucide React |
| **Canvas, Audio & Video** | HTML5 Canvas 2D, Web Audio API, WebCodecs API (`VideoEncoder` / `VideoFrame`), `mp4-muxer`, `MediaRecorder` fallback |
| **Backend** | Node.js 22+, Express 4, `tsx`, `multer`, `dotenv` |
| **Database** | SQLite via `better-sqlite3` & Drizzle ORM (`drizzle-orm`) |
| **Document Parsing** | `jszip`, `fast-xml-parser` |
| **AI Choreography** | `@google/genai` (server-side Gemini API with deterministic local fallback) |
| **Observability** | Custom structured JSON logger, 500-entry server ring buffer, 120-entry client ring buffer, `X-Request-Id` correlation, secret redaction |

---

## 🛠️ How to Build & Run Locally

### Prerequisites
- **Node.js `>= 22.x`** (`npm >= 10`)
- **Build tools** (`build-essential` / `python3` on Linux if `better-sqlite3` compiles from source)
- **FFmpeg** *(optional — enables FFmpeg-ready status on `/api/render`)*

### 1. Clone the Repository

```bash
git clone https://gitlab.com/Muhammad-Yunus/ZeroMotion.git
cd ZeroMotion
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

```bash
cp .env.example .env
```

Edit `.env`:

```env
# Optional: enables Gemini AI Motion Director (falls back to local mode if omitted)
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"

# Base URL where the app is served
APP_URL="http://localhost:3000"

# Server port (default: 3000)
PORT="3000"
```

### 4. Development Mode

```bash
npm run dev
```

Express mounts Vite middleware and serves both API routes and SPA at **`http://localhost:3000`**.

### 5. Type-Check & Production Build

```bash
# TypeScript verification
npm run lint

# Build frontend bundle into dist/
npm run build
```

### 6. Start Production Server

```bash
NODE_ENV=production npx tsx server.ts
```

*(Or `NODE_ENV=production npm start` on Node.js 22.18+ with native type-stripping enabled.)*

Verify readiness:

```bash
curl http://localhost:3000/api/health
```

Expected response:

```json
{
  "ok": true,
  "dbOk": true,
  "ffmpegAvailable": true,
  "geminiConfigured": false,
  "uptimeSec": 4
}
```

---

## ☁️ Run in Google Colab

For quick cloud testing with an automatic public **Ngrok** URL, open and run **`ZeroMotion_Colab_Runtime.ipynb`** step by step:

1. Upload `ZeroMotion_Colab_Runtime.ipynb` to [Google Colab](https://colab.research.google.com/).
2. Run Cells **1 → 6** sequentially (auto-installs Node.js 22, build tools, FFmpeg, clones `Muhammad-Yunus/ZeroMotion` from GitLab, verifies `better-sqlite3`, builds `dist/`, verifies `/api/health`, and launches an Ngrok tunnel).
3. Use Cell **7** for quick runtime diagnostics/log tail and Cell **8** to stop cleanly.

---

## 🚀 How to Deploy

### Option A — VPS / Bare Metal (Node.js + PM2 + Nginx)

```bash
git clone https://gitlab.com/Muhammad-Yunus/ZeroMotion.git
cd ZeroMotion
npm install
cp .env.example .env   # Configure GEMINI_API_KEY, APP_URL, PORT
npm run build

# Run with PM2
npm install -g pm2
NODE_ENV=production pm2 start "npx tsx server.ts" --name zeromotion
pm2 save
```

Recommended Nginx reverse proxy snippet:

```nginx
server {
    listen 80;
    server_name zeromotion.example.com;
    client_max_body_size 50M; # Matches .pptx upload limit (45 MB)

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Request-Id $request_id;
    }
}
```

### Option B — Docker

Create a `Dockerfile`:

```dockerfile
FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json bun.lock* package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app ./
RUN mkdir -p /app/data/uploads
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "server.ts"]
```

Build and run with a persistent volume for SQLite & uploads:

```bash
docker build -t zeromotion:latest .
docker run -d \
  --name zeromotion \
  -p 3000:3000 \
  --env-file .env \
  -v $(pwd)/data:/app/data \
  zeromotion:latest
```

### Production Checklist
- Keep `GEMINI_API_KEY` strictly in server environment secrets (never prefixed with `VITE_`).
- Mount `/app/data` on persistent storage so `zeromotion.db` and extracted media survive restarts.
- Set `client_max_body_size` to at least `50M` on your reverse proxy for large `.pptx` decks.
- Ensure `public/assets/aistudio/` stays excluded via `.gitignore` (already configured).

---

## 🔒 Security & Privacy Highlights

- **On-Device Video Rendering:** Video frames encode locally in your browser; finished MP4/WebM files are never uploaded to any external server.
- **Secret Protection:** `GEMINI_API_KEY` is accessed server-side only and automatically scrubbed from structured log outputs.
- **Safe Ingestion & Queries:** Parameterized Drizzle ORM SQLite queries, atomic rollback transactions, XML entity-expansion disabled, MIME/extension allowlists, and strict path confinement inside `data/uploads/`.

---

## 📄 License

Licensed under the Apache-2.0 License (update this section if your repository uses a different license policy).
