# Video Merger – Merge Short Clips Professionally

Ek complete full-stack app jisse aap multiple short videos ko select karke ek
single MP4 me merge kar sakte ho, fir use download kar sakte ho.

- **Backend:** Node.js + Express + FFmpeg (`fluent-ffmpeg` + `ffmpeg-static`), default port `5050`
- **Frontend:** React + Vite, modern dark UI with drag-and-drop reordering
- **Approach:** Har clip ko pehle ek common format (H.264 / AAC / 720p / 30fps)
  me re-encode kiya jata hai, taaki different phones / codecs se aaye clips
  bhi cleanly merge ho — koi audio/video desync ya glitch nahi.

## Project structure

```
.
├── backend/        Express API (port 5050)
│   ├── server.js
│   └── package.json
└── frontend/       React + Vite app (port 5173)
    ├── src/
    │   ├── App.jsx
    │   └── App.css
    └── package.json
```

## Requirements

- Node.js 18+ (LTS recommended)
- npm 9+

FFmpeg binary is bundled via `ffmpeg-static`, so aapko alag se FFmpeg install
karne ki zaroorat nahi hai.

## Setup

Pehli baar dependencies install karein (root se):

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
3. **Merge** — “Merge videos” button click karein. Backend pehle har clip ko
   normalise karta hai, fir concat karta hai. Live progress bar dikhega.
4. **Download** — Done hone par “Download merged video” button se MP4 save
   karein.

## API endpoints (backend)

| Method | Endpoint                | Description                                   |
| ------ | ----------------------- | --------------------------------------------- |
| GET    | `/api/health`           | Health check                                  |
| POST   | `/api/merge`            | Multipart upload (`videos[]`), 2+ files       |
| GET    | `/api/status/:jobId`    | `{ status, progress, stage, error }`          |
| GET    | `/api/download/:jobId`  | Merged MP4 download                           |

### Sample `curl` for the merge endpoint

```bash
curl -F "videos=@clip1.mp4" -F "videos=@clip2.mp4" \
     http://localhost:5050/api/merge
```

## Production build

```bash
cd frontend
npm run build       # generates frontend/dist
```

Aap `dist/` ko kisi bhi static host (Nginx, Vercel, Netlify, etc.) par deploy
kar sakte hain, aur backend ko alag deploy karke `VITE` build time par
appropriate API base configure kar sakte hain (yaha simple proxy use ho rahi
hai dev ke liye).

## Configuration

- **Per-file size limit:** 500 MB (backend/server.js → `multer` config)
- **Output quality:** 1280×720, 30 fps, H.264 CRF 20, AAC 192 kbps stereo.
  In values ko `normaliseClip()` me adjust kar sakte ho.
- **Max files per merge:** 20 (multer me change kar sakte ho).

## Notes / Tips

- Backend `uploads/` aur `output/` folders me temp files banata hai. Server
  process khatam hone ke baad cleanup zaroori nahi, but production me ek
  periodic cron job lagana acha rahega.
- Long jobs ke liye progress in-memory tracked hai. Agar multi-instance
  deploy karna ho, Redis/queue use karein.
