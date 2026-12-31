"use client";

import { useCallback, useRef } from "react";
import { toast } from "react-toastify";
import { v4 as uuidv4 } from "uuid";
import { EMPTY_PROJECT_SECONDS, useAppDetailsContext } from "../context/useAppContext";
import { addClipToTimeline } from "../utils/addClipToTimeline";
import { compositionSize } from "../utils/aspectRatios";
import { fitInside, mediaKind, placeMusic } from "../utils/mediaKind";
import type { PickedMediaFile } from "../utils/pickMediaFiles";
import { allLayerZs, behindTitlesZ, frontmostZ } from "../utils/zStack";
import { useProjectMedia } from "./useProjectMedia";

const loadImage = (src: string) => new Promise<HTMLImageElement | null>((done) => {
  const el = new Image(); el.onload = () => done(el); el.onerror = () => done(null); el.src = src;
});

/**
 * The one way files of the user become layers: used by the media panel and by the prompt box. Nothing is uploaded.
 * `fit` (prompt box): everything is added whole and in the middle, and the shape of a video that has content stays.
 * Returns the names of the files that were added.
 */
export function useMediaImport() {
  const app = useAppDetailsContext(), latest = useRef(app); latest.current = app;
  const { registerFiles } = useProjectMedia();

  return useCallback(async (picked: PickedMediaFile[], { fit = false } = {}): Promise<string[]> => {
    if (!picked.length) return [];
    // The handles let a reopened project find its files again without asking (see useProjectMedia).
    await registerFiles(picked);
    const files = picked.map((p) => p.file), before = latest.current, added: string[] = [];
    const { setVideos, setTotalTime, setClipsDetails, setPrimaryVideoDimensions, setAudioDetails, setImagesDetails, setImageRefs, setSelectedImageID } = before;
    const of = (kind: string) => files.filter((f) => mediaKind(f) === kind), videos = of("video"), images = of("image");
    for (const f of of("other")) toast.error(`"${f.name}" was not added: it is not a supported video, picture or sound file.`);

    const others = [before.textsDetails, before.imagesDetails, before.blursDetails, before.shapesDetails, before.brushesDetails, before.generatedCanvasesDetails].flat();
    const clips = before.clipsDetails.filter((c) => !c.audioOnly), empty = !others.length && !before.clipsDetails.length, zs = allLayerZs(before);
    let frame = before.containerDimenions, end = empty ? 0 : before.totalTime, name = 0;
    const video = (file: File) => ({ video: file, name: `video${Date.now()}_${name++}` });
    const add = async (file: File, options: Partial<Parameters<typeof addClipToTimeline>[0]>) => {
      const source = video(file); setVideos((prev) => [...prev, source]);
      const stop = await addClipToTimeline({ video: source, setTotalTime, clipsDetails: before.clipsDetails, setClipsDetails, setPrimaryVideoDimensions, setAudioDetails, ...options });
      if (stop === null) setVideos((prev) => prev.filter((v) => v.name !== source.name)); else added.push(file.name);
      return stop;
    };

    // One after the other: the place of each clip depends on the end of the one before.
    let cursor = clips.reduce((max, c) => Math.max(max, c.endPosition ?? 0), 0), first = !clips.length;
    const z = !fit || empty ? 0 : clips.length ? clips[clips.length - 1].zIndex ?? 0
      : behindTitlesZ(before.textsDetails.map((t) => t.zIndex ?? 0), [...others.filter((l) => !before.textsDetails.includes(l as never)), ...before.clipsDetails].map((l) => l.zIndex ?? 0));
    for (const file of videos) {
      const keepShape = fit && !!others.length;
      const stop = await add(file, {
        startAt: cursor, zIndex: z, fitTotal: empty && cursor === 0 && !images.length, setsSize: first && !keepShape,
        ...(fit ? { place: (width: number, height: number) => { if (first && !keepShape) frame = compositionSize(before.selectedAspectRatio, { width, height }); return fitInside(width, height, frame); } } : {}),
      });
      if (stop === null) continue;
      first = false; cursor = stop; end = Math.max(end, stop); zs.push(z);
    }

    // Each picture lies in front of everything that is there, as new layers do everywhere.
    let count = before.imagesDetails.length;
    for (const file of images) {
      const src = URL.createObjectURL(file), el = await loadImage(src);
      if (!el || !el.width || !el.height) { URL.revokeObjectURL(src); toast.error(`"${file.name}" could not be read as an image.`); continue; }
      const id = uuidv4(), zIndex = frontmostZ(zs), length = Math.max(before.totalTime > 0 ? before.totalTime : EMPTY_PROJECT_SECONDS, end);
      // Without a video, "original" takes the size of the first picture (see Screen.tsx).
      if (fit && empty && !count && !cursor && before.selectedAspectRatio === "original") frame = { width: el.width, height: el.height };
      const at = fit && frame.width ? fitInside(el.width, el.height, frame, 0.6, 1) : { x: count * 40, y: count * 30, scale: 0.4 };
      setImagesDetails((prev) => [...prev, { id, src, image: file, sourceFileName: file.name, opacity: 1, imageX: at.x, imageY: at.y, width: el.width, height: el.height, scaleX: at.scale, scaleY: at.scale, startTime: 0, endTime: length, animation: "none", zIndex }]);
      setImageRefs((prev) => ({ ...prev, [id]: el }));
      setSelectedImageID(id); setTotalTime((prev) => Math.max(prev, length));
      zs.push(zIndex); count++; end = Math.max(end, length); added.push(file.name);
    }

    // Music last, because it is cut to the length of the video. It has a track of its own, behind the pictures.
    const videoLength = end; let musicEnd = before.clipsDetails.filter((c) => c.audioOnly).reduce((max, c) => Math.max(max, c.endPosition), 0);
    for (const file of of("audio")) {
      const zIndex = Math.max(-1, ...zs) + 1, stop = await add(file, { zIndex, when: (duration: number) => placeMusic(duration, musicEnd, videoLength), fitTotal: !videoLength && !musicEnd });
      if (stop !== null) { musicEnd = Math.max(musicEnd, stop); zs.push(zIndex); }
    }
    return added;
  }, [registerFiles]);
}
