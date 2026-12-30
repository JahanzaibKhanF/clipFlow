"use client";

/**
 * EnhancePanel — AI Enhance for a selected clip: Quality / Denoise / Color,
 * each a click-to-cycle ring (Off/Low/High, or Off/FHD/HD for Quality — the
 * first click lands on FHD, the better result, not the lighter HD option),
 * under an overall Basic/Advanced mode switch — same
 * choosing/running/done/error/cancelled shape as BackgroundRemovalPanel.
 *
 * "Quality" (not "Resolution") on purpose — it isn't a plain resize even in
 * Basic mode (a real unsharp-mask pass runs after the upscale, see
 * frameEnhance.ts's applySharpen), and in Advanced mode it's a genuine
 * AI super-resolution/detail-repair model, not interpolation.
 *
 * Basic = fast classical algorithms, always available. Advanced = real AI
 * models for Quality and Denoise (see enhanceWorker.ts); Advanced Color
 * is a stronger pass of the SAME classical auto-color algorithm, not a
 * separate model — flagged here rather than silently implied as "more AI".
 * Capped at 30s clips — Enhance is real per-frame model work, not instant.
 */
import { useEffect, useRef, useState } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { ClipDetails } from "../../types/types";
import { enhanceClipVideo, EnhanceMode, MAX_ENHANCE_SECONDS } from "../../utils/enhanceClipVideo";
import { EnhanceLevel } from "../../utils/frameEnhance";
import RingDial from "../ui/RingDial";
import EnhanceReviewModal from "../modals/EnhanceReviewModal";
import { Sparkles, Loader2, CheckCircle2, RotateCcw, AlertTriangle, Zap, Gem, Ban, Eye } from "@/utils/icons";

export default function EnhancePanel({ clip }: { clip: ClipDetails }) {
  const { setClipsDetails } = useAppDetailsContext();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [mode, setMode] = useState<EnhanceMode>("basic");
  const [resolution, setResolution] = useState<EnhanceLevel>(0);
  const [denoise, setDenoise] = useState<EnhanceLevel>(0);
  const [color, setColor] = useState<EnhanceLevel>(0);

  const [status, setStatus] = useState<"choosing" | "running" | "done" | "error" | "cancelled">("choosing");
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);

  const clipDuration = (clip.endTime ?? clip.duration ?? 0) - (clip.startTime ?? 0);
  const tooLong = clipDuration > MAX_ENHANCE_SECONDS + 0.05;
  const nothingSelected = resolution === 0 && denoise === 0 && color === 0;

  useEffect(() => {
    abortRef.current?.abort();
    setStatus("choosing");
    setProgress(0);
    setResultUrl(null);
    setResultBlob(null);
    setErrorMsg("");
    setReviewOpen(false);
  }, [clip.id]);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const start = async () => {
    setStatus("running");
    setProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const { blobUrl, blob } = await enhanceClipVideo({
        clip, settings: { mode, resolution, denoise, color }, signal: controller.signal,
        onProgress: (p) => { setProgress(p.fraction); setLabel(p.label); },
        onFramePreview: (canvas) => {
          const target = canvasRef.current;
          if (!target) return;
          const ctx = target.getContext("2d");
          if (!ctx) return;
          target.width = canvas.width; target.height = canvas.height;
          ctx.drawImage(canvas, 0, 0);
        },
      });
      setResultUrl(blobUrl);
      setResultBlob(blob);
      setStatus("done");
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        setStatus("cancelled");
      } else {
        console.error("Enhance failed:", err);
        setErrorMsg((err as Error)?.message ?? "Something went wrong.");
        setStatus("error");
      }
    }
  };

  const cancel = () => { abortRef.current?.abort(); setStatus("cancelled"); };
  const discard = () => { setStatus("choosing"); setResultUrl(null); setResultBlob(null); setReviewOpen(false); };

  const applyResult = () => {
    if (!resultUrl || !resultBlob) return;
    const span = clipDuration;
    // The result video's own dimensions may have changed (Resolution ring
    // above Off) — read them back off the preview canvas we already painted
    // to, rather than re-decoding the blob just to ask its size.
    const w = canvasRef.current?.width || clip.width;
    const h = canvasRef.current?.height || clip.height;
    setClipsDetails(prev => prev.map(c => c.id === clip.id
      ? { ...c, src: resultUrl, startTime: 0, endTime: span, duration: span, sourceDuration: span, width: w, height: h }
      : c));
    setStatus("choosing");
    setResultUrl(null);
    setResultBlob(null);
    setResolution(0); setDenoise(0); setColor(0);
    setReviewOpen(false);
  };

  const chip = (Icon: any, text: string) => (
    <div className="flex items-center gap-1.5 bg-studio-hover rounded-full px-2.5 py-1">
      <Icon size={10} className="text-ink-primary" />
      <span className="text-[13px] font-semibold text-ink-secondary">{text}</span>
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      {status === "choosing" && (
        <div className="rounded-xl p-4 relative overflow-hidden"
          style={{ background: "rgb(var(--studio-raised))" }}>
          <div className="flex items-center gap-3 mb-3">
            <div className="w-11 h-11 rounded-lg bg-studio-hover flex items-center justify-center flex-shrink-0 relative">
              <Sparkles size={20} className="text-ink-primary" />
              <span className="absolute -top-1.5 -right-1.5 text-[13px] font-black bg-signal text-signal-ink rounded-full px-1.5 py-px leading-tight">AI</span>
            </div>
            <div>
              <div className="text-[15px] font-bold text-ink-primary">AI Enhance</div>
              <div className="text-[13px] text-ink-secondary">Sharpen, clean up, and color-correct this clip</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {chip(Ban, "Cancel anytime")}
            {chip(CheckCircle2, `Up to ${MAX_ENHANCE_SECONDS}s clips`)}
          </div>
        </div>
      )}

      {status === "choosing" && tooLong && (
        <div className="flex items-start gap-2 rounded-lg bg-warning/10 border border-warning/30 px-3 py-2.5">
          <AlertTriangle size={14} className="text-warning flex-shrink-0 mt-0.5" />
          <div className="text-[13px] text-warning leading-snug">
            This clip is {clipDuration.toFixed(1)}s — Enhance works on clips up to {MAX_ENHANCE_SECONDS}s. Trim it shorter first.
          </div>
        </div>
      )}

      <div className="rounded-xl overflow-hidden aspect-video relative bg-studio-void">
        <canvas ref={canvasRef} className="w-full h-full object-contain" />
        {status === "choosing" && (
          <div className="absolute inset-0 flex items-center justify-center text-ink-faint text-[13px] italic text-center px-4">
            Preview will appear here once processing starts
          </div>
        )}
        {status === "running" && (
          <div className="absolute bottom-2 left-2 right-2 flex items-center gap-2 bg-black/60 rounded-lg px-2.5 py-1.5 backdrop-blur-sm">
            <Loader2 size={12} className="animate-spin text-ink-primary flex-shrink-0" />
            <span className="text-[13px] text-ink-secondary truncate">{label}</span>
          </div>
        )}
        {status === "done" && (
          <div className="absolute bottom-2 left-2 right-2 flex items-center gap-1.5 bg-success/20 border border-success/40 rounded-lg px-2.5 py-1.5 backdrop-blur-sm">
            <CheckCircle2 size={12} className="text-success flex-shrink-0" />
            <span className="text-[13px] text-ink-secondary">Done</span>
          </div>
        )}
      </div>

      {status === "running" && (
        <div>
          <div className="h-1.5 rounded-full bg-studio-void overflow-hidden">
            <div className="h-full transition-all" style={{ width: `${Math.round(progress * 100)}%`, background: "rgb(var(--signal))" }} />
          </div>
          <div className="text-[13px] text-ink-faint text-right mt-1">{Math.round(progress * 100)}%</div>
        </div>
      )}

      {status === "error" && (
        <div className="flex items-start gap-2 rounded-lg bg-danger/10 border border-danger/30 px-3 py-2.5">
          <AlertTriangle size={14} className="text-danger flex-shrink-0 mt-0.5" />
          <div className="text-[13px] text-danger leading-snug">{errorMsg}</div>
        </div>
      )}
      {status === "cancelled" && (
        <div className="rounded-lg bg-studio-hover px-3 py-2 text-[13px] text-ink-secondary">
          Cancelled — no changes were made to your clip.
        </div>
      )}

      {status === "choosing" && (
        <>
          <div>
            <div className="text-[13px] font-semibold text-ink-secondary mb-1.5">Mode</div>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setMode("basic")}
                className={`flex flex-col items-start gap-1.5 p-3 rounded-xl text-left transition-all ${mode === "basic" ? "ring-2 ring-signal" : "hover:brightness-110"}`}
                style={{ background: "rgb(var(--studio-raised))" }}>
                <Zap size={15} className="text-ink-primary" />
                <span className="text-[13px] font-bold text-ink-primary">Basic</span>
                <span className="text-[13px] text-ink-secondary">Fast, always available</span>
              </button>
              <button onClick={() => setMode("advanced")}
                className={`flex flex-col items-start gap-1.5 p-3 rounded-xl text-left transition-all ${mode === "advanced" ? "ring-2 ring-signal" : "hover:brightness-110"}`}
                style={{ background: "rgb(var(--studio-raised))" }}>
                <Gem size={15} className="text-ink-primary" />
                <span className="text-[13px] font-bold text-ink-primary">Advanced</span>
                <span className="text-[13px] text-ink-secondary">Real AI models, slower</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-around py-2 rounded-xl bg-studio-surface border border-studio-border">
            <RingDial label="Quality" value={resolution} labels={["Off", "FHD", "HD"]} onChange={setResolution} fillFractions={[0, 1, 0.5]} />
            <RingDial label="Denoise" value={denoise} labels={["Off", "Low", "High"]} onChange={setDenoise} accent="#33D8A0" />
            <RingDial label="Color" value={color} labels={["Off", "On", "On+"]} onChange={setColor} />
          </div>
          {mode === "advanced" && (
            <p className="text-[13px] text-ink-faint leading-snug px-0.5">
              Color in Advanced mode is a stronger version of the same auto-correction — Quality and Denoise are the two that run a real AI model.
            </p>
          )}
        </>
      )}

      <div className="flex gap-2">
        {status === "choosing" && (
          <button onClick={start} disabled={tooLong || nothingSelected}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[13px] font-bold text-signal-ink transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ background: "rgb(var(--signal))" }}>
            <Sparkles size={13} /> Start
          </button>
        )}
        {status === "running" && (
          <button onClick={cancel}
            className="flex-1 py-2.5 rounded-xl border border-danger/40 bg-danger/10 text-danger text-[13px] font-bold hover:bg-danger/15 transition-colors">
            Cancel
          </button>
        )}
        {status === "done" && (
          <>
            <button onClick={discard} className="flex-1 py-2.5 rounded-xl border border-studio-border text-ink-secondary text-[13px] font-bold hover:bg-studio-hover transition-colors">
              Discard
            </button>
            <button onClick={() => setReviewOpen(true)}
              className="flex-[2] flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[13px] font-bold text-signal-ink transition-all"
              style={{ background: "rgb(var(--signal))" }}>
              <Eye size={13} /> Review
            </button>
          </>
        )}
        {(status === "error" || status === "cancelled") && (
          <button onClick={() => setStatus("choosing")}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-studio-border text-ink-secondary text-[13px] font-bold hover:bg-studio-hover transition-colors">
            <RotateCcw size={12} /> Try again
          </button>
        )}
      </div>

      {reviewOpen && resultUrl && (
        <EnhanceReviewModal
          originalSrc={clip.src}
          enhancedSrc={resultUrl}
          onApply={applyResult}
          onClose={() => setReviewOpen(false)}
        />
      )}
    </div>
  );
}
