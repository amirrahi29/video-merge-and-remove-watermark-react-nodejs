/**
 * Professional Video Merger + Watermark Remover – Backend
 * --------------------------------------------------------
 * Express server that accepts short videos and can:
 *   1. Remove a corner watermark (e.g. the "Grok" logo) using FFmpeg's
 *      `delogo` filter, which interpolates the surrounding pixels.
 *   2. Concatenate multiple clips into one MP4.
 *
 * Why re-encode instead of using the simple `concat` demuxer?
 *   Short videos uploaded from phones / different sources often have different
 *   codecs, resolutions, frame rates or audio sample rates. The concat demuxer
 *   fails (or produces broken output) in that case. We normalise every clip to
 *   the SAME codec/resolution/fps/audio params first, then concatenate. This
 *   gives a clean, professional, glitch-free output.
 */

const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { v4: uuidv4 } = require("uuid");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegPath = require("ffmpeg-static");
const ffprobeStatic = require("ffprobe-static");

ffmpeg.setFfmpegPath(ffmpegPath);
ffmpeg.setFfprobePath(ffprobeStatic.path);

const app = express();
// Default to 5050 because macOS uses port 5000 for the AirPlay Receiver.
const PORT = process.env.PORT || 5050;

const UPLOAD_DIR = path.join(__dirname, "uploads");
const OUTPUT_DIR = path.join(__dirname, "output");
for (const dir of [UPLOAD_DIR, OUTPUT_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

app.use(cors());
app.use(express.json());

// Track merge jobs in memory so the frontend can poll progress.
const jobs = new Map();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || ".mp4";
    cb(null, `${uuidv4()}${ext}`);
  },
});

const VIDEO_EXT = /\.(mp4|m4v|mov|mkv|webm|avi|3gp|ogv|ts|flv|wmv)$/i;

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB per file
  fileFilter: (_req, file, cb) => {
    // Accept by MIME type OR by extension – some browsers / clients set the
    // mime to application/octet-stream for valid video files.
    if (
      file.mimetype.startsWith("video/") ||
      VIDEO_EXT.test(file.originalname || "")
    ) {
      cb(null, true);
    } else {
      cb(new Error("Only video files are allowed"));
    }
  },
});

function cleanupFiles(files) {
  for (const f of files) {
    fs.promises.unlink(f).catch(() => {});
  }
}

const VALID_POSITIONS = new Set([
  "bottom-right",
  "bottom-left",
  "top-right",
  "top-left",
]);

// Output layouts. "auto" picks one of the others based on the orientation of
// the first uploaded clip, so portrait sources stay portrait, etc.
const LAYOUT_SIZES = {
  landscape: { width: 1280, height: 720 },
  portrait: { width: 720, height: 1280 },
  square: { width: 1080, height: 1080 },
};
const VALID_LAYOUTS = new Set(["auto", ...Object.keys(LAYOUT_SIZES)]);

async function resolveLayout(layout, firstFilePath) {
  if (layout !== "auto") {
    return LAYOUT_SIZES[layout] || LAYOUT_SIZES.landscape;
  }
  try {
    const { width, height } = await probeVideo(firstFilePath);
    if (height > width * 1.1) return LAYOUT_SIZES.portrait;
    if (width > height * 1.1) return LAYOUT_SIZES.landscape;
    return LAYOUT_SIZES.square;
  } catch {
    return LAYOUT_SIZES.landscape;
  }
}

/**
 * Inspect a video file and return its width/height in pixels.
 */
function probeVideo(inputPath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, data) => {
      if (err) return reject(err);
      const stream = data.streams.find((s) => s.codec_type === "video");
      if (!stream) return reject(new Error("No video stream found"));
      resolve({ width: stream.width, height: stream.height });
    });
  });
}

/**
 * Compute a delogo rectangle for a known corner. The size is chosen to
 * comfortably cover the Grok-style watermark (logo icon + short text). FFmpeg
 * requires the rectangle to be strictly inside the frame, so we keep at least
 * a 2px margin from every edge.
 */
function calcWatermarkBox(width, height, position) {
  // Watermark is roughly ~17% of width and ~10% of height of typical Grok clips.
  // We slightly oversize the box so the entire logo is covered, including the
  // soft glow around it.
  const w = Math.max(60, Math.round(width * 0.18));
  const h = Math.max(28, Math.round(height * 0.11));
  const margin = Math.max(6, Math.round(width * 0.015));

  let x;
  let y;
  switch (position) {
    case "bottom-left":
      x = margin;
      y = height - h - margin;
      break;
    case "top-right":
      x = width - w - margin;
      y = margin;
      break;
    case "top-left":
      x = margin;
      y = margin;
      break;
    case "bottom-right":
    default:
      x = width - w - margin;
      y = height - h - margin;
      break;
  }

  // Clamp – delogo needs the rect strictly inside the frame (>= 1px border).
  x = Math.max(2, Math.min(x, width - w - 2));
  y = Math.max(2, Math.min(y, height - h - 2));
  return { x, y, w, h };
}

/**
 * Normalise a single input video to a known codec, resolution & frame rate so
 * that concatenation works seamlessly.
 *
 * options:
 *   removeWatermark: boolean – apply FFmpeg's delogo filter on a corner.
 *   position:        one of bottom-right | bottom-left | top-right | top-left
 *   target:          { width, height } of the final canvas
 */
async function normaliseClip(inputPath, outputPath, options = {}) {
  const filters = [];
  const position = options.position || "bottom-right";
  const target = options.target || LAYOUT_SIZES.landscape;
  const { width: tw, height: th } = target;

  // delogo has to run on the ORIGINAL pixel space – we probe to get accurate
  // coordinates regardless of source resolution / aspect ratio.
  if (options.removeWatermark) {
    try {
      const { width, height } = await probeVideo(inputPath);
      const { x, y, w, h } = calcWatermarkBox(width, height, position);
      filters.push(`delogo=x=${x}:y=${y}:w=${w}:h=${h}:show=0`);
    } catch (err) {
      console.warn("probeVideo failed, skipping delogo:", err.message);
    }
  }

  // Fit-and-pad to the target canvas. This keeps source aspect ratio intact
  // and black-pads as needed. Portrait sources stay portrait when the target
  // is portrait, etc.
  filters.push(
    `scale=${tw}:${th}:force_original_aspect_ratio=decrease`,
    `pad=${tw}:${th}:(ow-iw)/2:(oh-ih)/2:black`,
    "setsar=1"
  );

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoCodec("libx264")
      .audioCodec("aac")
      .outputOptions([
        "-preset veryfast",
        "-crf 20",
        "-pix_fmt yuv420p",
        "-r 30",
        `-vf ${filters.join(",")}`,
        "-ar 44100",
        "-ac 2",
        "-b:a 192k",
        "-movflags +faststart",
      ])
      .on("error", reject)
      .on("end", () => resolve(outputPath))
      .save(outputPath);
  });
}

/**
 * Concatenate the already normalised clips using the FFmpeg `concat` demuxer.
 * Because every clip now shares the same codecs/params we can stream-copy and
 * the operation is fast.
 */
function concatClips(normalisedPaths, outputPath, onProgress) {
  return new Promise((resolve, reject) => {
    const listFile = path.join(
      os.tmpdir(),
      `concat-${crypto.randomBytes(4).toString("hex")}.txt`
    );
    const listContent = normalisedPaths
      .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
      .join("\n");
    fs.writeFileSync(listFile, listContent);

    ffmpeg()
      .input(listFile)
      .inputOptions(["-f concat", "-safe 0"])
      .outputOptions(["-c copy", "-movflags +faststart"])
      .on("progress", (p) => onProgress && onProgress(p))
      .on("error", (err) => {
        fs.promises.unlink(listFile).catch(() => {});
        reject(err);
      })
      .on("end", () => {
        fs.promises.unlink(listFile).catch(() => {});
        resolve(outputPath);
      })
      .save(outputPath);
  });
}

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", service: "video-merge-backend" });
});

/**
 * POST /api/merge
 *   multipart/form-data with:
 *     videos:           video files (>=1 if removeWatermark, else >=2)
 *     removeWatermark:  "true" | "false"  (optional, default false)
 *     position:         bottom-right | bottom-left | top-right | top-left
 *                       (optional, default bottom-right)
 *
 *   The order of the uploaded files defines the order in the merged output.
 *
 * Response: { jobId, statusUrl, downloadUrl }
 */
app.post("/api/merge", upload.array("videos", 20), async (req, res) => {
  const removeWatermark =
    req.body?.removeWatermark === "true" || req.body?.removeWatermark === true;
  const positionRaw = (req.body?.position || "bottom-right").toString();
  const position = VALID_POSITIONS.has(positionRaw)
    ? positionRaw
    : "bottom-right";
  const layoutRaw = (req.body?.layout || "auto").toString();
  const layout = VALID_LAYOUTS.has(layoutRaw) ? layoutRaw : "auto";

  const minFiles = removeWatermark ? 1 : 2;

  if (!req.files || req.files.length < minFiles) {
    if (req.files) cleanupFiles(req.files.map((f) => f.path));
    return res.status(400).json({
      error:
        minFiles === 1
          ? "Please upload at least 1 video"
          : "Please upload at least 2 videos to merge",
    });
  }

  const jobId = uuidv4();
  const outputPath = path.join(OUTPUT_DIR, `${jobId}.mp4`);
  const normalisedPaths = [];
  const singleVideo = req.files.length === 1;

  jobs.set(jobId, {
    status: "processing",
    progress: 0,
    stage: removeWatermark ? "removing watermark" : "normalising",
    outputPath,
  });

  // Respond immediately so the client can start polling.
  res.json({
    jobId,
    statusUrl: `/api/status/${jobId}`,
    downloadUrl: `/api/download/${jobId}`,
  });

  try {
    // Resolve the target canvas size ONCE based on the first clip (in auto
    // mode) so that every clip in the merge gets the same target. Mixing
    // canvas sizes between clips would break concat.
    const target = await resolveLayout(layout, req.files[0].path);

    for (let i = 0; i < req.files.length; i++) {
      const file = req.files[i];
      // If only one file, write the processed output straight to the final
      // path – no need for a separate concat pass.
      const normPath = singleVideo
        ? outputPath
        : path.join(UPLOAD_DIR, `norm-${jobId}-${i}.mp4`);

      await normaliseClip(file.path, normPath, {
        removeWatermark,
        position,
        target,
      });

      if (!singleVideo) normalisedPaths.push(normPath);

      const job = jobs.get(jobId);
      if (job) {
        if (singleVideo) {
          job.progress = 95;
          job.stage = removeWatermark
            ? "cleaning watermark"
            : "processing video";
        } else {
          job.progress = Math.round(((i + 1) / req.files.length) * 70);
          job.stage = `${
            removeWatermark ? "cleaning" : "normalising"
          } clip ${i + 1}/${req.files.length}`;
        }
      }
    }

    if (!singleVideo) {
      const job = jobs.get(jobId);
      if (job) {
        job.stage = "merging";
        job.progress = 75;
      }

      await concatClips(normalisedPaths, outputPath, (p) => {
        const j = jobs.get(jobId);
        if (j && p.percent) {
          j.progress = Math.min(99, 75 + Math.round(p.percent * 0.25));
        }
      });
    }

    const finalJob = jobs.get(jobId);
    if (finalJob) {
      finalJob.status = "done";
      finalJob.progress = 100;
      finalJob.stage = "complete";
    }
  } catch (err) {
    console.error(`Job ${jobId} failed:`, err);
    const job = jobs.get(jobId);
    if (job) {
      job.status = "error";
      job.error = err.message || "Processing failed";
    }
  } finally {
    cleanupFiles(req.files.map((f) => f.path));
    cleanupFiles(normalisedPaths);
  }
});

app.get("/api/status/:jobId", (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Job not found" });
  res.json({
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    error: job.error,
  });
});

app.get("/api/download/:jobId", (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Job not found" });
  if (job.status !== "done") {
    return res.status(409).json({ error: "Job not finished yet" });
  }
  if (!fs.existsSync(job.outputPath)) {
    return res.status(404).json({ error: "Output file missing" });
  }

  res.download(job.outputPath, `video-${req.params.jobId}.mp4`, (err) => {
    if (err) console.error("Download error:", err);
  });
});

app.use((err, _req, res, _next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: err.message || "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`Video merger backend running on http://localhost:${PORT}`);
});
