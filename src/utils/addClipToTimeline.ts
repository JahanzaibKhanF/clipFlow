import { toast } from "react-toastify";
import { v4 as uuidv4 } from "uuid";
import { AudioDetails, ClipDetails } from "../types/types";
import { mediaKind, placeMusic } from "./mediaKind";

export const addClipToTimeline = ({
  video,
  clipsDetails,
  setTotalTime,
  setClipsDetails,
  setPrimaryVideoDimensions,
  setAudioDetails,
  startAt,
  fitTotal,
  setsSize,
  zIndex,
  place,
  when,
}: {
  video: { video: File; name: string };
  clipsDetails: Array<ClipDetails>;
  setTotalTime: React.Dispatch<React.SetStateAction<number>>;
  setClipsDetails: React.Dispatch<React.SetStateAction<Array<ClipDetails>>>;
  setPrimaryVideoDimensions: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>;
  setAudioDetails?: React.Dispatch<React.SetStateAction<Array<AudioDetails>>>;
  // Explicit placement override. Callers importing MULTIPLE files in one
  // batch should compute this themselves and chain calls sequentially
  // (using the resolved end position returned below as the next file's
  // startAt) rather than relying on the `clipsDetails` snapshot, which is
  // captured once per call and goes stale the moment more than one clip is
  // being added in the same batch — every file would otherwise compute the
  // same "current last clip" position and land on top of each other instead
  // of stacking one after another. When omitted, falls back to the last
  // clip's end time from `clipsDetails` (correct for single-file imports).
  startAt?: number;
  /** Nothing else is in the project: it becomes as long as this clip. */
  fitTotal?: boolean;
  /** This clip decides the size of the composition. Normally the first one with a picture does. */
  setsSize?: boolean;
  zIndex?: number;
  /** Position and scale for a video of this size. */
  place?: (width: number, height: number) => { x: number; y: number; scale: number };
  /** Start and end for music of this length. */
  when?: (duration: number) => { start: number; end: number };
}): Promise<number | null> => {
  // Resolves with the end of the new clip, or null if the file could not be read.
  const audioOnly = mediaKind(video.video) === "audio", pictures = clipsDetails.filter((c) => !c.audioOnly);
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(video.video);
    const videoEl = document.createElement("video");
    videoEl.preload = "metadata";
    videoEl.src = objectUrl;

    videoEl.onloadedmetadata = () => {
      const duration = videoEl.duration || 0;
      const width = videoEl.videoWidth || 0;
      const height = videoEl.videoHeight || 0;

      if (audioOnly && !(duration > 0 && Number.isFinite(duration))) { videoEl.onerror?.(new Event("error")); return; }

      const span = audioOnly ? (when ?? ((d: number) => placeMusic(d, 0, pictures.reduce((max, c) => Math.max(max, c.endPosition), 0))))(duration) : null;
      const maxEnd = span?.start ?? startAt ?? pictures.reduce(
        (max, clip) => Math.max(max, clip.endPosition ?? 0),
        0
      );
      const end = span?.end ?? maxEnd + duration;
      const at = audioOnly ? undefined : place?.(width, height);

      // The first clip decides the size, not the last one of a batch.
      if (!audioOnly && (setsSize ?? (pictures.length === 0 && !startAt))) {
        setPrimaryVideoDimensions({ width, height });
      }

      const clipId = uuidv4();

      const newClip: ClipDetails = {
        id: clipId,
        name: video.name,
        duration,
        startPosition: maxEnd,
        endPosition: end,
        startTime: 0,
        endTime: end - maxEnd,
        transition: "none",
        src: objectUrl,
        video: video.name,
        sourceFileName: video.video.name,
        x: at?.x ?? 0,
        y: at?.y ?? 0,
        scale: at?.scale ?? 1,
        ...(audioOnly ? { audioOnly } : {}),
        width,
        height,
        // All sequentially-imported clips land on the SAME base track
        // (zIndex 0 = "Video 1") one after another in time, matching every
        // other NLE's default import behaviour. zIndex here doubles as the
        // clip's TRACK id (see VideoClipsRangeSlider.tsx) — clips only end
        // up on a different track when the user explicitly drags/moves one
        // there. Previously this was `clipsDetails.length`, which gave every
        // single imported clip its own unique "track" and was the root
        // cause of the timeline growing a brand-new row per clip (and per
        // split) instead of laying clips out along one row.
        zIndex: zIndex ?? (audioOnly ? Math.max(0, ...clipsDetails.map((c) => c.zIndex ?? 0)) + 1 : 0),
      };

      setClipsDetails(prev => [...prev, newClip]);
      // An empty project is 5 s long only so that it has a timeline; keeping that would add black to a shorter video.
      setTotalTime(prev => (fitTotal ? end : Math.max(prev, end)));

      // Create matching audio track entry
      if (setAudioDetails) {
        const audioEntry: AudioDetails = {
          id: uuidv4(),
          clipId,
          // Real source filename (e.g. "beach.mp4"), matching the clip's
          // `sourceFileName` — NOT the synthetic internal `video.name` id,
          // so the audio lane label reads the same as its video row.
          name: video.video.name,
          startTime: maxEnd,
          endTime: end,
          volume: 1,
          muted: false,
        };
        setAudioDetails(prev => [...prev, audioEntry]);
      }

      videoEl.remove();
      resolve(end);
    };

    videoEl.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      videoEl.remove();
      toast.error(`"${video.video.name}" could not be read as a ${audioOnly ? "sound file" : "video"}.`);
      resolve(null);
    };
  });
};