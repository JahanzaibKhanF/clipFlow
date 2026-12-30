"use client";

/**
 * TemplateBar — shown above timeline when a template is active.
 * Shows slot thumbnails (click to swap), aspect ratio chip, Exit Template button.
 * Only text editing is allowed in template mode.
 *
 * Reads display metadata (name/accentColor/coverImage) straight off
 * `activeTemplate` instead of re-looking the template up by id in the
 * static TEMPLATES array — this is what makes admin-authored / DB-only
 * templates (which never appear in TEMPLATES) work correctly here too.
 */
import { useState } from "react";
import { useAppDetailsContext } from "../../context/useAppContext";
import { LayoutTemplate, Plus, X } from "@/utils/icons";
import TemplateClipRangeModal from "./TemplateClipRangeModal";

export default function TemplateBar() {
  const {
    activeTemplate, setActiveTemplate, setTextsDetails, setBlursDetails,
    setClipsDetails, setAudioDetails, setVideos, setTotalTime,
    setLayerOrder, setClipEffects,
  } = useAppDetailsContext();
  const [rangeModalSlot, setRangeModalSlot] = useState<number | null>(null);

  if (!activeTemplate) return null;

  const exitTemplate = () => {
    setActiveTemplate(null);
    setTextsDetails([]);
    setBlursDetails([]);
    setClipsDetails([]);
    setAudioDetails([]);
    setVideos([]);
    setTotalTime(0);
    setLayerOrder([]);
    setClipEffects([]);
  };

  return (
    <div
      className="flex items-center gap-2.5 px-3 py-2 border-b border-studio-border bg-studio-raised flex-shrink-0"
    >
      {/* Template badge */}
      <div className="flex items-center gap-2 flex-shrink-0">
        {activeTemplate.coverImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={activeTemplate.coverImage}
            alt=""
            className="w-7 h-7 rounded-md object-cover"
          />
        ) : (
          <div
            className="w-7 h-7 rounded-md flex items-center justify-center bg-studio-hover"
          >
            <LayoutTemplate size={13} />
          </div>
        )}
        <div>
          <div className="text-[13px] font-bold leading-tight text-ink-primary">
            {activeTemplate.templateName}
          </div>
          <div className="text-[13px] text-ink-muted">Template: only text can be edited</div>
        </div>
      </div>

      <div className="w-px h-7 flex-shrink-0 bg-studio-borderLight" />

      {/* Slot thumbnails */}
      <div className="flex gap-1.5 overflow-x-auto scrollbar-thin flex-1">
        {activeTemplate.slots.map((slot, i) => (
          <div
            key={i}
            onClick={() => setRangeModalSlot(i)}
            title={`Edit ${slot.label} — pick range or replace`}
            className="w-20 h-11 rounded-md flex-shrink-0 cursor-pointer bg-studio-base border border-studio-borderLight flex items-center justify-center overflow-hidden relative transition-colors"
          >
            {slot.objectUrl ? (
              <video src={slot.objectUrl} className="w-full h-full object-cover" muted />
            ) : (
              <Plus size={14} className="text-ink-faint" />
            )}
            <div className="absolute bottom-0 left-0 right-0 bg-black/60 text-[13px] font-bold text-white text-center py-px">
              {slot.label.slice(0, 8)}
            </div>
          </div>
        ))}
      </div>

      {/* Info + exit */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <span className="text-[13px] text-ink-muted bg-studio-hover px-1.5 py-0.5 rounded font-mono">
          {activeTemplate.aspectRatio}
        </span>
        <button
          onClick={exitTemplate}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-danger/30 bg-danger/10 text-[13px] font-bold text-danger flex-shrink-0 hover:bg-danger/15 transition-colors"
        >
          <X size={11} /> Exit
        </button>
      </div>

      {rangeModalSlot !== null && (
        <TemplateClipRangeModal slotIndex={rangeModalSlot} onClose={() => setRangeModalSlot(null)} />
      )}
    </div>
  );
}
