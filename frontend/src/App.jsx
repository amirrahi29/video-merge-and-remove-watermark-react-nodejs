import { useEffect, useMemo, useRef, useState } from "react";
import "./App.css";

const STATUS_POLL_MS = 1000;

function formatSize(bytes) {
  if (!bytes && bytes !== 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export default function App() {
  const [clips, setClips] = useState([]); // { id, file, url }
  const [dragOver, setDragOver] = useState(false);
  const [merging, setMerging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [error, setError] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [jobId, setJobId] = useState("");
  const [removeWatermark, setRemoveWatermark] = useState(true);
  const [position, setPosition] = useState("bottom-right");
  const [layout, setLayout] = useState("auto");
  const fileInputRef = useRef(null);
  const dragItemId = useRef(null);

  // Revoke object URLs when clips change/unmount to avoid memory leaks.
  useEffect(() => {
    return () => {
      clips.forEach((c) => URL.revokeObjectURL(c.url));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalSize = useMemo(
    () => clips.reduce((s, c) => s + c.file.size, 0),
    [clips]
  );

  function addFiles(fileList) {
    const arr = Array.from(fileList).filter((f) => f.type.startsWith("video/"));
    if (!arr.length) return;
    const next = arr.map((file) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${Math.random()
        .toString(36)
        .slice(2, 7)}`,
      file,
      url: URL.createObjectURL(file),
    }));
    setClips((prev) => [...prev, ...next]);
    setDownloadUrl("");
    setError("");
  }

  function removeClip(id) {
    setClips((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((c) => c.id !== id);
    });
  }

  function moveClip(id, dir) {
    setClips((prev) => {
      const idx = prev.findIndex((c) => c.id === id);
      if (idx < 0) return prev;
      const newIdx = idx + dir;
      if (newIdx < 0 || newIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(newIdx, 0, item);
      return next;
    });
  }

  function onDragStart(id) {
    dragItemId.current = id;
  }

  function onDragOverItem(e, overId) {
    e.preventDefault();
    const draggedId = dragItemId.current;
    if (!draggedId || draggedId === overId) return;
    setClips((prev) => {
      const from = prev.findIndex((c) => c.id === draggedId);
      const to = prev.findIndex((c) => c.id === overId);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  }

  function clearAll() {
    clips.forEach((c) => URL.revokeObjectURL(c.url));
    setClips([]);
    setDownloadUrl("");
    setError("");
    setProgress(0);
    setStage("");
  }

  async function pollStatus(id) {
    while (true) {
      try {
        const res = await fetch(`/api/status/${id}`);
        if (!res.ok) throw new Error("Status check failed");
        const data = await res.json();
        if (typeof data.progress === "number") setProgress(data.progress);
        if (data.stage) setStage(data.stage);

        if (data.status === "done") return true;
        if (data.status === "error") {
          throw new Error(data.error || "Merge failed");
        }
      } catch (err) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, STATUS_POLL_MS));
    }
  }

  const minClips = removeWatermark ? 1 : 2;
  const isMergeMode = clips.length > 1;

  async function handleMerge() {
    if (clips.length < minClips) {
      setError(
        minClips === 1
          ? "Please add at least 1 video"
          : "Please add at least 2 videos to merge (or enable watermark removal to process a single video)"
      );
      return;
    }
    setError("");
    setDownloadUrl("");
    setMerging(true);
    setProgress(2);
    setStage("uploading");

    try {
      const form = new FormData();
      clips.forEach((c) => form.append("videos", c.file, c.file.name));
      form.append("removeWatermark", removeWatermark ? "true" : "false");
      form.append("position", position);
      form.append("layout", layout);

      const res = await fetch("/api/merge", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Upload failed");
      }
      const { jobId: id, downloadUrl: url } = await res.json();
      setJobId(id);
      setProgress(8);
      setStage("processing");

      await pollStatus(id);

      setDownloadUrl(url);
      setStage("ready to download");
      setProgress(100);
    } catch (err) {
      setError(err.message || "Something went wrong");
      setStage("");
    } finally {
      setMerging(false);
    }
  }

  const actionLabel = merging
    ? "Processing..."
    : removeWatermark && !isMergeMode
    ? "Remove watermark"
    : removeWatermark && isMergeMode
    ? "Remove watermark & merge"
    : "Merge videos";

  return (
    <div className="page">
      <header className="hero">
        <div className="logo">
          <span className="logo-dot" />
          <span>VideoMerge</span>
        </div>
        <h1>
          Merge clips & remove the{" "}
          <span className="grad">Grok watermark</span>
        </h1>
        <p className="tagline">
          Drop your videos, optionally erase a corner watermark with FFmpeg's
          delogo filter, and download one clean 720p MP4.
        </p>
      </header>

      <main className="card">
        <div
          className={`dropzone ${dragOver ? "dropzone--over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="dropzone-icon" aria-hidden>
            <svg viewBox="0 0 24 24" width="34" height="34" fill="none">
              <path
                d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="dropzone-text">
            <strong>Click to select</strong> or drag &amp; drop your video files
          </div>
          <div className="dropzone-sub">MP4, MOV, WebM, MKV · up to 500MB each</div>
        </div>

        {clips.length > 0 && (
          <>
            <div className="clips-header">
              <div>
                <strong>{clips.length}</strong> clip{clips.length !== 1 && "s"}
                <span className="muted"> · {formatSize(totalSize)}</span>
              </div>
              <button className="btn-ghost" onClick={clearAll} disabled={merging}>
                Clear all
              </button>
            </div>

            <ul className="clips">
              {clips.map((c, i) => (
                <li
                  key={c.id}
                  className="clip"
                  draggable={!merging}
                  onDragStart={() => onDragStart(c.id)}
                  onDragOver={(e) => onDragOverItem(e, c.id)}
                  onDragEnd={() => (dragItemId.current = null)}
                >
                  <div className="clip-index">{i + 1}</div>
                  <video
                    src={c.url}
                    className="clip-thumb"
                    muted
                    playsInline
                    preload="metadata"
                    onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                    onMouseLeave={(e) => {
                      e.currentTarget.pause();
                      e.currentTarget.currentTime = 0;
                    }}
                  />
                  <div className="clip-info">
                    <div className="clip-name" title={c.file.name}>
                      {c.file.name}
                    </div>
                    <div className="clip-meta">{formatSize(c.file.size)}</div>
                  </div>
                  <div className="clip-actions">
                    <button
                      className="icon-btn"
                      onClick={() => moveClip(c.id, -1)}
                      disabled={i === 0 || merging}
                      aria-label="Move up"
                      title="Move up"
                    >
                      ▲
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => moveClip(c.id, 1)}
                      disabled={i === clips.length - 1 || merging}
                      aria-label="Move down"
                      title="Move down"
                    >
                      ▼
                    </button>
                    <button
                      className="icon-btn icon-btn--danger"
                      onClick={() => removeClip(c.id)}
                      disabled={merging}
                      aria-label="Remove"
                      title="Remove"
                    >
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        <div className="options">
          <label className={`toggle ${removeWatermark ? "toggle--on" : ""}`}>
            <input
              type="checkbox"
              checked={removeWatermark}
              onChange={(e) => setRemoveWatermark(e.target.checked)}
              disabled={merging}
            />
            <span className="toggle-track">
              <span className="toggle-thumb" />
            </span>
            <span className="toggle-label">
              <strong>Remove watermark</strong>
              <small>Erases a corner watermark (Grok / TikTok / etc.)</small>
            </span>
          </label>

          <div className={`position-picker ${removeWatermark ? "" : "is-dim"}`}>
            <span className="position-label">Position</span>
            <div className="position-grid" role="radiogroup" aria-label="Watermark position">
              {[
                { id: "top-left", label: "↖" },
                { id: "top-right", label: "↗" },
                { id: "bottom-left", label: "↙" },
                { id: "bottom-right", label: "↘" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`position-btn ${
                    position === opt.id ? "position-btn--active" : ""
                  }`}
                  onClick={() => setPosition(opt.id)}
                  disabled={!removeWatermark || merging}
                  role="radio"
                  aria-checked={position === opt.id}
                  title={opt.id.replace("-", " ")}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="layout-section">
          <div className="layout-section-head">
            <span className="layout-title">Output layout</span>
            <span className="layout-sub">Final video size & orientation</span>
          </div>
          <div className="layout-grid" role="radiogroup" aria-label="Output layout">
            {[
              {
                id: "auto",
                title: "Auto",
                hint: "Match the first clip",
                icon: (
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
                    <path d="M12 4v16M4 12h16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
                    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6"/>
                  </svg>
                ),
              },
              {
                id: "landscape",
                title: "Landscape",
                hint: "1280 × 720 (16:9)",
                icon: <span className="layout-shape layout-shape--landscape" />,
              },
              {
                id: "portrait",
                title: "Portrait",
                hint: "720 × 1280 (9:16)",
                icon: <span className="layout-shape layout-shape--portrait" />,
              },
              {
                id: "square",
                title: "Square",
                hint: "1080 × 1080 (1:1)",
                icon: <span className="layout-shape layout-shape--square" />,
              },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`layout-card ${
                  layout === opt.id ? "layout-card--active" : ""
                }`}
                onClick={() => setLayout(opt.id)}
                disabled={merging}
                role="radio"
                aria-checked={layout === opt.id}
              >
                <span className="layout-icon">{opt.icon}</span>
                <span className="layout-text">
                  <span className="layout-name">{opt.title}</span>
                  <span className="layout-hint">{opt.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>

        {(merging || progress > 0) && (
          <div className="progress-wrap">
            <div className="progress-row">
              <span className="progress-label">
                {stage ? stage[0].toUpperCase() + stage.slice(1) : "Working..."}
              </span>
              <span className="progress-value">{progress}%</span>
            </div>
            <div className="progress">
              <div
                className="progress-bar"
                style={{ width: `${Math.max(2, progress)}%` }}
              />
            </div>
          </div>
        )}

        {error && <div className="alert alert--error">{error}</div>}

        <div className="actions">
          <button
            className="btn-primary"
            onClick={handleMerge}
            disabled={merging || clips.length < minClips}
          >
            {actionLabel}
          </button>

          {downloadUrl && !merging && (
            <a
              className="btn-success"
              href={downloadUrl}
              download={`merged-${jobId}.mp4`}
            >
              Download merged video
            </a>
          )}
        </div>
      </main>

      <footer className="footer">
        Built with React + Node.js + FFmpeg
      </footer>
    </div>
  );
}
