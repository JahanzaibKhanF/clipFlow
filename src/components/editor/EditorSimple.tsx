"use client";

import { useAppDetailsContext, useEngineControls } from "../../context/useAppContext";
import Header from "../chrome/Header";
import MediaRelinkBanner from "../chrome/MediaRelinkBanner";
import Screen from "../preview/Screen";
import BufferedScrubBar from "../preview/BufferedScrubBar";
import AssistantBox from "./AssistantBox";
import { formatVideoDuration } from "../../utils/formatVideoDuration";
import { FaPause, FaPlay } from "@/utils/icons";

/** Simple view: a big preview and one box to say what should happen. Same project as the full editor, on desktop and phone. */
export default function EditorSimple({ onAdvanced }: { onAdvanced: () => void }) {
  const { currentTime, totalTime } = useAppDetailsContext();
  const { play, pause, isPlaying } = useEngineControls();
  return (
    <div className="w-screen flex flex-col bg-studio-base overflow-hidden select-none" style={{ height: "100dvh" }}>
      <Header view="simple" onSwitchView={onAdvanced} />
      <MediaRelinkBanner />
      <main className="flex flex-1 min-h-0 flex-col beside:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-hidden"><Screen plain /></div>
          <div className="mx-auto flex w-full max-w-3xl flex-shrink-0 items-center gap-3 px-3 pb-3 pt-2 sm:px-4 beside:max-w-none">
            <button type="button" onClick={isPlaying ? pause : play} aria-label={isPlaying ? "Pause" : "Play"} title={`${isPlaying ? "Pause" : "Play"} (Space)`} className="player-tbtn player-tbtn-large" style={{ width: 44, height: 44, borderRadius: 22 }}>
              {isPlaying ? <FaPause size={14} /> : <FaPlay size={14} style={{ marginLeft: 2 }} />}
            </button>
            <div className="min-w-0 flex-1"><BufferedScrubBar /></div>
            <span className="flex-shrink-0 text-[13px] tabular-nums text-ink-secondary">{formatVideoDuration(currentTime)} / {formatVideoDuration(totalTime)}</span>
          </div>
        </div>
        <div className="mx-auto w-full max-w-3xl flex-shrink-0 px-3 pb-3 sm:px-4 sm:pb-5 beside:mx-0 beside:w-[clamp(280px,26vw,380px)] beside:border-l beside:border-studio-border beside:p-3">
          <AssistantBox />
        </div>
      </main>
    </div>
  );
}
