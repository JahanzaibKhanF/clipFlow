"use client";

/**
 * RenderButton — triggers export with inline progress modal.
 * - No color change on button during render
 * - "Keep working" sends to background (no floating pill — handled elsewhere)
 * - X always cancels AND closes
 */
import { useRef, useState } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { CheckCircle2, XCircle, Ban, Film, X, Download } from "@/utils/icons";
import { renderVideo } from "../../utils/renderVideo";
import { cancelRenderJob } from "../../utils/renderJobRegistry";
import { useAuth } from "../../context/useAuthContext";
import { exportsToRemove, listOwnExports, lowStorageText, MAX_EXPORTS, readStorage, StoredVideo } from "../../utils/recentVideosStore";
import { formatVideoSize } from "../../utils/formatVideoSize";
import { saveFile } from "../../utils/saveFile";

/** What an export is doing, in plain words. */
const stepWords = (step?: string) => (!step || /^(Preparing|Loading|Checking|Queued)/.test(step) ? "Getting ready…" : /^Finalizing/.test(step) ? "Almost done…" : "Making your video…");
/** A rough time, only once there is enough to tell. */
function timeLeft(ms: number, percent: number): string {
  if (percent < 12 || percent > 97 || ms < 4000) return "";
  const s = ((ms - 2000) / (percent - 9)) * (100 - percent) / 1000;
  return s < 12 ? "a few seconds left" : s < 55 ? `about ${Math.ceil(s / 10) * 10} seconds left` : `about ${Math.round(s / 60) || 1} ${Math.round(s / 60) > 1 ? "minutes" : "minute"} left`;
}

export default function RenderButton() {
  const {
    containerDimenions, videos, mediaPath, primaryVideoDimensions,
    textsDetails, blursDetails, imagesDetails, clipsDetails, audioDetails, clipEffects,
    shapesDetails, brushesDetails, generatedCanvasesDetails,
    totalTime, fps, transitionsFrames, imageRefs, layerOrder,
    renderJobs, setRenderJobs,
    setProcessedVideoLink, setIsShowProcessedVideo, missingMediaNames,
  } = useAppDetailsContext();

  const [showModal, setShowModal] = useState(false);
  const { user } = useAuth();
  const began = useRef(0);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  // What the user has to know before the export starts; null when there is nothing to decide.
  const [before, setBefore] = useState<{ old: StoredVideo[]; missing: string[]; low: string | null } | null>(null);
  // Jobs we've already auto-downloaded, so a re-render of the progress
  // callback for the same finished job doesn't download it twice.
  const downloadedJobs = useRef<Set<string>>(new Set());

  // Auto-save the finished export straight to the browser's downloads with
  // a unique name — no save dialog. (User choice: "Auto-download to
  // Downloads".)
  const autoDownload = (url: string, sourceName?: string) => {
    const base = (sourceName ?? videos[0]?.video.name ?? "export").replace(/\.[^.]+$/, "") || "export";
    const stamp = new Date().toISOString().replace(/[:T]/g, "-").replace(/\..+$/, "");
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}-${stamp}.mp4`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  // Render only needs SOMETHING to composite — video is not required
  // (compositeFrame.ts happily draws a text/shape/blur/brush-only
  // composition; the WebCodecs export path just encodes whatever it draws).
  const disabled = clipsDetails.length === 0 && textsDetails.length === 0 && imagesDetails.length === 0
    && blursDetails.length === 0 && shapesDetails.length === 0 && brushesDetails.length === 0
    && generatedCanvasesDetails.length === 0;
  const activeJob = activeJobId ? renderJobs.find(j => j.jobId === activeJobId) : null;
  const isDone = activeJob?.processName === "Completed" || activeJob?.processName === "Failed" || activeJob?.processName === "Cancelled";

  const barColor = activeJob?.processName === "Completed" ? "rgb(var(--success-text))"
    : activeJob?.processName === "Failed" ? "rgb(var(--danger-text))"
    : activeJob?.processName === "Cancelled" ? "rgb(var(--ink-muted))"
    : "rgb(var(--signal-text))";

  const handleExport = async () => {
    const [old, storage] = await Promise.all([listOwnExports(user?.id ?? null).then(exportsToRemove).catch(() => []), readStorage()]);
    const low = storage?.low ? lowStorageText(storage) : null;
    if (old.length > 0 || low || missingMediaNames.length > 0) setBefore({ old, low, missing: missingMediaNames });
    else void handleRender([]);
  };

  const handleRender = async (replacing: string[]) => {
    setBefore(null);
    began.current = Date.now();
    setActiveJobId(null);
    setShowModal(true);

    try {
      await renderVideo(
        videos, mediaPath, primaryVideoDimensions, containerDimenions,
        textsDetails, blursDetails, imagesDetails, clipsDetails, audioDetails,
        totalTime, fps, transitionsFrames,
        (update) => {
          // Track "is this a brand new job" OUTSIDE the setRenderJobs
          // updater below — updater functions must be pure (React can
          // invoke them more than once, e.g. under Strict Mode), so
          // calling a second component's setState (setActiveJobId) from
          // inside another setState's updater is what was triggering
          // "Cannot update a component while rendering a different
          // component". This check only needs the current renderJobs
          // list, which we already have in the outer closure.
          const isNewJob = !renderJobs.some(j => j.jobId === update.jobId);
          if (isNewJob) {
            setActiveJobId(update.jobId);
          }

          if (
            update.processName === "Completed" &&
            update.videoUrl &&
            !downloadedJobs.current.has(update.jobId)
          ) {
            downloadedJobs.current.add(update.jobId);
            autoDownload(update.videoUrl, update.name);
          }

          setRenderJobs(prev => {
            const idx = prev.findIndex(j => j.jobId === update.jobId);
            if (idx === -1) {
              return [...prev, {
                jobId: update.jobId,
                name: update.name ?? videos[0]?.video.name ?? "export",
                processName: update.processName ?? "Queued",
                progress: update.progress ?? 0,
                logs: update.logs ?? [],
                cancelled: update.cancelled ?? false,
                videoUrl: update.videoUrl,
              }];
            }
            const updated = [...prev];
            updated[idx] = { ...updated[idx], ...update };
            return updated;
          });
        },
        imageRefs, layerOrder,
        clipEffects,
        shapesDetails, brushesDetails,
        undefined,
        generatedCanvasesDetails,
        { userId: user?.id ?? null, replacing },
      );
    } catch (err) {
      console.error("Render failed:", err);
    }
  };

  // X button — always cancel active job AND close modal
  const handleClose = () => {
    if (activeJobId && !isDone) {
      cancelRenderJob(activeJobId);
      setRenderJobs(prev => prev.map(j => j.jobId === activeJobId
        ? { ...j, processName: "Cancelled", cancelled: true } : j));
    }
    setShowModal(false);
    setActiveJobId(null);
  };

  const handleSeeLater = () => {
    setShowModal(false);
    // job stays in renderJobs — user can check it from the queue button
  };

  const handleWatch = () => {
    if (activeJob?.videoUrl) {
      setProcessedVideoLink(activeJob.videoUrl);
      setIsShowProcessedVideo(true);
    }
    setShowModal(false);
    setActiveJobId(null);
  };

  const handleDone = () => {
    setShowModal(false);
    setActiveJobId(null);
  };

  return (
    <>
      {/* Export button — no color change during render */}
      <button
        onClick={handleExport}
        disabled={disabled}
        className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[13px] font-bold border-none cursor-pointer font-[inherit] transition-all flex-shrink-0
          ${disabled
            ? "bg-studio-raised text-ink-faint cursor-not-allowed"
            : "text-signal-ink hover:opacity-90 active:scale-95"
          }`}
        style={disabled ? {} : {
          background: "rgb(var(--signal))",
        }}
      >
        <Download size={13} strokeWidth={2.2} />
        Export
      </button>

      {before && (
        <div role="dialog" aria-label="Before you export" className="fixed inset-0 z-[1000] bg-black/55 backdrop-blur-sm flex items-center justify-center px-4">
          <div className="w-[420px] max-w-full max-h-[85vh] overflow-y-auto rounded-[20px] shadow-pop bg-studio-surface border border-studio-border px-6 py-5 text-[13px] text-ink-secondary leading-relaxed">
            <h2 className="text-lg font-extrabold text-ink-primary mb-2">Before you export</h2>
            {before.missing.length > 0 && (
              <p className="mb-3 px-3 py-2.5 rounded-[10px] bg-warning/10 border border-warning/25 text-warning break-words">
                These files are not linked, so their parts will be missing in the video: {before.missing.join(", ")}
              </p>
            )}
            {before.low && <p className="mb-3 px-3 py-2.5 rounded-[10px] bg-warning/10 border border-warning/25 text-warning">{before.low}</p>}
            {before.old.length > 0 && (
              <>
                <p className="mb-2">This browser keeps your last {MAX_EXPORTS} exported videos. When this export is finished, {before.old.length === 1 ? "this old one is" : "these old ones are"} removed:</p>
                <ul className="mb-3 flex flex-col gap-1.5">
                  {before.old.map((v) => (
                    <li key={v.id} className="flex items-center gap-2 px-3 py-2 rounded-[10px] bg-studio-raised border border-studio-border">
                      <span className="flex-1 min-w-0">
                        <span className="block truncate font-semibold text-ink-primary">{v.name}</span>
                        <span className="text-[13px] text-ink-muted">{new Date(v.createdAt).toLocaleString()} · {formatVideoSize(v.sizeBytes)}</span>
                      </span>
                      <button onClick={() => saveFile(v.blob, v.name)} className="flex-shrink-0 font-bold text-signal hover:underline cursor-pointer">Download</button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="flex gap-2">
              <button onClick={() => setBefore(null)} className="flex-1 py-2.5 rounded-[10px] border-[1.5px] border-studio-border bg-transparent cursor-pointer font-bold">Cancel</button>
              <button onClick={() => handleRender(before.old.map((v) => v.id))} className="flex-1 py-2.5 rounded-[10px] border-none cursor-pointer font-bold text-signal-ink" style={{ background: "rgb(var(--signal))" }}>Export anyway</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Progress Modal ──────────────────────────────────────────── */}
      {showModal && (
        <div className="fixed inset-0 z-[1000] bg-black/55 backdrop-blur-sm flex items-center justify-center px-4">
          <div className="w-[420px] max-w-full rounded-[20px] overflow-hidden shadow-pop bg-studio-surface border border-studio-border">

            {/* Header — background is genuinely dynamic (depends on job state), stays inline */}
            <div className={`px-6 pt-5 pb-4 flex items-start justify-between ${isDone ? "text-white" : "text-ink-primary"}`} style={{
              background: isDone
                ? (activeJob?.processName === "Completed" ? "#0B7A53" : "#B3213C")
                : "rgb(var(--studio-raised))",
            }}>
              <div>
                <div className="text-lg font-bold mb-1 flex items-center gap-2">
                  {!activeJob ? "Getting ready…"
                    : activeJob.processName === "Completed" ? (<><CheckCircle2 size={17} /> Export complete!</>)
                    : activeJob.processName === "Failed" ? (<><XCircle size={17} /> Export failed</>)
                    : activeJob.processName === "Cancelled" ? (<><Ban size={17} /> Cancelled</>)
                    : (<><Film size={16} /> {stepWords(activeJob.processName)}</>)}
                </div>
                <div className="text-xs opacity-80 font-medium">
                  {activeJob?.name ?? videos[0]?.video.name ?? "export"}
                </div>
              </div>
              {/* X button — always visible, always cancels+closes */}
              <button onClick={handleClose} className="bg-black/20 border-none rounded-full w-7 h-7 cursor-pointer flex items-center justify-center flex-shrink-0">
                <X size={14} strokeWidth={2.4} />
              </button>
            </div>

            <div className="px-6 py-5">
              {/* Progress bar — width/color are genuinely dynamic, stay inline */}
              <div className="h-2 rounded bg-studio-hover mb-2.5 overflow-hidden">
                <div style={{
                  height: "100%", borderRadius: 4,
                  width: `${activeJob?.progress ?? 0}%`,
                  background: isDone ? barColor : "rgb(var(--signal))",
                  transition: "width .4s ease",
                }} />
              </div>

              <div className="flex items-center justify-between mb-5">
                <span className="text-[28px] font-black font-mono" style={{ color: barColor }}>
                  {activeJob?.progress ?? 0}%
                </span>
                <span className="text-xs text-ink-muted text-right">
                  {isDone ? activeJob?.processName : timeLeft(Date.now() - began.current, activeJob?.progress ?? 0)}
                </span>
              </div>

              {/* Action buttons */}
              {/* On-screen error detail — never let a failure show only a generic status pill */}
              {isDone && activeJob?.processName === "Failed" && activeJob?.error && (
                <div className="mb-3.5 px-3 py-2.5 rounded-[10px] bg-danger/10 border border-danger/25 text-[13px] text-danger leading-relaxed break-words">
                  {activeJob.error}
                </div>
              )}

              {activeJob?.processName === "Completed" && activeJob.note && (
                <div className="mb-3.5 px-3 py-2.5 rounded-[10px] bg-warning/10 border border-warning/25 text-[13px] text-warning leading-relaxed">
                  {activeJob.note}
                </div>
              )}

              <div className="flex gap-2">
                {!isDone && (
                  <>
                    <button onClick={handleClose}
                      className="flex-1 py-2.5 rounded-[10px] border-[1.5px] border-studio-border bg-transparent cursor-pointer text-[13px] font-bold text-ink-secondary">
                      Cancel
                    </button>
                    <button onClick={handleSeeLater}
                      className="flex-1 py-2.5 rounded-[10px] border-[1.5px] border-studio-border bg-transparent cursor-pointer text-[13px] font-bold text-ink-secondary">
                      Keep working
                    </button>
                  </>
                )}
                {isDone && activeJob?.processName === "Completed" && (
                  <>
                    <button onClick={handleWatch}
                      className="flex-1 py-2.5 rounded-[10px] border-none cursor-pointer text-[13px] font-bold text-signal-ink"
                      style={{ background: "rgb(var(--signal))" }}>
                      Watch Video
                    </button>
                    <button onClick={handleDone}
                      className="flex-1 py-2.5 rounded-[10px] border-[1.5px] border-studio-border bg-transparent cursor-pointer text-[13px] font-bold text-ink-secondary">
                      Close
                    </button>
                  </>
                )}
                {isDone && activeJob?.processName !== "Completed" && (
                  <button onClick={handleDone}
                    className="flex-1 py-2.5 rounded-[10px] border-[1.5px] border-studio-border bg-transparent cursor-pointer text-[13px] font-bold text-ink-secondary">
                    Close
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}