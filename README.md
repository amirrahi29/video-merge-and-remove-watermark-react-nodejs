# Video Merger & Watermark Remover

Ek complete full-stack app jisse aap multiple short videos ko merge kar
sakte ho, optionally corner watermark (Grok / TikTok jaisa) hata sakte ho,
aur chuni hui layout (portrait / landscape / square) me ek clean MP4
download kar sakte ho.

- **Backend:** Node.js + Express + FFmpeg (`fluent-ffmpeg` + `ffmpeg-static`), default port `5050`
- **Frontend:** React + Vite, modern dark UI with drag-and-drop reordering
- **Approach:** Har clip ko ek common codec/aspect par re-encode karke
  concat kiya jata hai, isliye different phones / codecs ke clips bhi
  seamlessly merge hote hain — koi audio/video desync ya glitch nahi.

![Empty state](docs/screenshots/01-empty-state.png)

## Features

- **Multi-clip merge** — 2+ videos ko ek MP4 me concatenate karta hai
- **Drag-and-drop reorder** — clips ka order arrows ya drag se set karein
- **Watermark removal** — FFmpeg ke `delogo` filter se corner watermark
  ko surrounding pixels se inpaint karta hai
- **Position picker** — ↖ ↗ ↙ ↘ four corners me se koi bhi
- **Layout selector** — Auto / Landscape (1280×720) / Portrait (720×1280) / Square (1080×1080)
- **Single-video mode** — sirf 1 video bhi process kar sakte ho (watermark removal ke saath)
- **Live progress** — async job + status polling, frontend me progress bar
- **No external dependencies** — FFmpeg binary `ffmpeg-static` ke through bundled

## Screenshots

### Landing (empty state)

Drop videos, configure watermark removal, choose output layout.

![Empty state](docs/screenshots/01-empty-state.png)

### After loading clips

Drag-and-drop video thumbnails with reorder controls. "Remove watermark &
merge" button context-aware label change karta hai.

![With clips loaded](docs/screenshots/02-with-clips.png)

### Portrait layout selected

Portrait videos ko letterbox kiye bina full-screen 720×1280 me output deta hai.

![Portrait layout selected](docs/screenshots/03-layout-portrait.png)

### Watermark off (merge-only mode)

Toggle off karne par position picker dim ho jata hai, CTA "Merge videos" ban
jata hai.

![Watermark off](docs/screenshots/04-watermark-off.png)

## Project structure

```
.
├── backend/                 Express API (port 5050)
│   ├── server.js            Merge + watermark + download endpoints
│   └── package.json
├── frontend/                React + Vite app (port 5173)
│   ├── src/
│   │   ├── App.jsx          Main UI – dropzone, clips, options, progress
│   │   └── App.css          Dark gradient theme
│   └── package.json
├── scripts/                 One-off helper scripts (screenshots, samples)
│   ├── make-sample-clips.js
│   └── take-screenshots.js
└── docs/screenshots/        README screenshots
```

## Requirements

- Node.js 18+ (LTS recommended)
- npm 9+

FFmpeg binary `ffmpeg-static` ke through bundled hai, so aapko alag se
FFmpeg install karne ki zaroorat nahi hai.

## Setup

Pehli baar dependencies install karein:

```bash
cd backend && npm install
cd ../frontend && npm install
```

## Run (development)

Do alag terminals me chalaayein:

**Terminal 1 — Backend** — runs on `http://localhost:5050`:

```bash
cd backend
npm run dev
```

(`npm start` bhi chalega — same cheez.)

**Terminal 2 — Frontend** — runs on `http://localhost:5173`:

```bash
cd frontend
npm run dev
```

> ⚠️ Inline `#` comments mat add karna (jaise `npm run dev # comment`) — zsh
> by default `#` ko comment nahi maanta interactive mode me, aur woh Vite ko
> positional argument ki tarah mil jata hai. Sirf clean command chalao.

Frontend automatically `/api/*` requests ko backend par proxy karta hai
(Vite proxy config dekhein), to development me CORS ki tension nahi.

Browser me `http://localhost:5173` open karein.

## How to use

1. **Add clips** — Dropzone par click karein ya videos drag-drop karein
   (MP4 / MOV / WebM / MKV).
2. **Reorder** — Up/Down arrows se ya drag-and-drop se clips ka order set
   karein. Yahi order final video me hoga.
3. **Watermark removal (optional)** — toggle ON karke position select
   karein (default ↘ bottom-right Grok ke liye).
4. **Output layout** — choose karein:
   - **Auto** *(default)* — first clip ke orientation se match karta hai
   - **Landscape** 1280×720 (16:9) — YouTube / monitors
   - **Portrait** 720×1280 (9:16) — Reels / Shorts / TikTok
   - **Square** 1080×1080 (1:1) — Instagram feed
5. **Process** — CTA dabao (label automatically badalta hai based on
   selections). Live progress bar dikhega — uploading → normalising / cleaning
   → merging → complete.
6. **Download** — "Download merged video" button se MP4 save karein.

## API endpoints (backend)

| Method | Endpoint                | Description                                   |
| ------ | ----------------------- | --------------------------------------------- |
| GET    | `/api/health`           | Health check                                  |
| POST   | `/api/merge`            | Multipart upload (`videos[]`)                 |
| GET    | `/api/status/:jobId`    | `{ status, progress, stage, error }`          |
| GET    | `/api/download/:jobId`  | Final MP4 download                            |

### `POST /api/merge` form fields

| Field             | Required | Default          | Values                                                          |
| ----------------- | -------- | ---------------- | --------------------------------------------------------------- |
| `videos`          | yes      | —                | One or more video files (2+ required when watermark off)        |
| `removeWatermark` | no       | `false`          | `true` / `false`                                                |
| `position`        | no       | `bottom-right`   | `bottom-right` / `bottom-left` / `top-right` / `top-left`       |
| `layout`          | no       | `auto`           | `auto` / `landscape` / `portrait` / `square`                    |

### Sample `curl`

```bash
# Merge two clips, remove bottom-right watermark, force portrait output
curl -F "videos=@clip1.mp4" \
     -F "videos=@clip2.mp4" \
     -F "removeWatermark=true" \
     -F "position=bottom-right" \
     -F "layout=portrait" \
     http://localhost:5050/api/merge
```

## Production build

```bash
cd frontend
npm run build       # generates frontend/dist
```

Aap `dist/` ko kisi bhi static host (Nginx, Vercel, Netlify, etc.) par
deploy kar sakte hain, aur backend ko alag deploy karke build time par
appropriate API base configure kar sakte hain (yaha simple Vite proxy use
ho rahi hai dev ke liye).

## Configuration

- **Per-file size limit:** 500 MB (`backend/server.js` → `multer` config)
- **Output quality:** H.264 CRF 20, AAC 192 kbps stereo, 30 fps
- **Watermark box size:** ~18% × 11% of source frame (oversized to cover
  Grok-style logo + soft glow). Tweak in `calcWatermarkBox()`.
- **Max files per merge:** 20 (multer config)
- **Layouts available:** Auto, 1280×720, 720×1280, 1080×1080

## Regenerating screenshots

Frontend dev server chal raha ho (`http://localhost:5173`), to:

```bash
cd scripts
npm install                       # first time only
npx playwright install chromium   # first time only
node make-sample-clips.js         # creates fixture videos
node take-screenshots.js          # writes docs/screenshots/*.png
```

## Notes / Tips

- Backend `uploads/` aur `output/` folders me temp files banata hai.
  Server restart pe purani files reh sakti hain — production me ek
  periodic cron job lagana acha rahega.
- Long jobs ke progress in-memory tracked hai. Multi-instance deploy karna
  ho to Redis/queue use karein.
- **delogo limitation:** Detailed backgrounds (busy scenes) par watermark
  ki jagah halki si blur dikh sakti hai. Solid backgrounds par result
  near-perfect hota hai.
