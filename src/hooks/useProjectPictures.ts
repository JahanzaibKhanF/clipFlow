"use client";

import { useEffect, useState } from "react";
import { useAuth } from "../context/useAuthContext";
import { loadPictures, savePicture } from "../utils/projectLocalStore";

const WIDTH = 320, SETTLED_MS = 1500, TRIES = 12;

/** Nothing to see: every pixel looks about the same, like an empty or black frame. */
export function isBlank(pixels: ArrayLike<number>): boolean {
  for (let i = 4; i < pixels.length; i += 4) if ([0, 1, 2].some((c) => Math.abs(pixels[i + c] - pixels[c]) > 12)) return false;
  return true;
}

/** A small picture of what the preview shows, or null if there is nothing to see. */
async function smallPicture(canvas: HTMLCanvasElement): Promise<Blob | null> {
  if (!canvas.width || !canvas.height) return null;
  const small = document.createElement("canvas"), scale = Math.min(1, WIDTH / Math.max(canvas.width, canvas.height));
  small.width = Math.max(1, Math.round(canvas.width * scale)); small.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = small.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, small.width, small.height); ctx.drawImage(canvas, 0, 0, small.width, small.height);
  if (isBlank(ctx.getImageData(0, 0, small.width, small.height).data)) return null;
  return new Promise((done) => small.toBlob(done, "image/webp", 0.75));
}

/**
 * Keeps a small picture of the open project in this browser, renewed after each change (`content`).
 * `complete` says whether everything of the current moment is really on the canvas: a frame with missing files or an
 * unfinished drawing never replaces a good picture.
 */
export function useKeepProjectPicture(canvas: React.RefObject<HTMLCanvasElement | null>, project: string | null, content: unknown[], complete: () => boolean) {
  const owner = useAuth().user?.id;
  useEffect(() => {
    if (!owner || !project) return;
    let timer: ReturnType<typeof setTimeout>, left = TRIES, current = true;
    const take = async () => {
      const picture = canvas.current && complete() ? await smallPicture(canvas.current).catch(() => null) : null;
      if (!current) return;
      if (picture) void savePicture(owner, project, picture); else if (--left > 0) timer = setTimeout(take, SETTLED_MS);
    };
    timer = setTimeout(take, SETTLED_MS);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, project, ...content]);
}

/** The kept pictures of this account: project id to image address. `list` is the list they are shown in. */
export function useProjectPictures(list: unknown): Record<string, string> {
  const owner = useAuth().user?.id, [pictures, setPictures] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!owner) { setPictures({}); return; }
    let current = true, made: string[] = [];
    void loadPictures(owner).then((rows) => {
      if (!current) return;
      const found = Object.fromEntries(rows.map(({ project, picture }) => [project, URL.createObjectURL(picture)]));
      made = Object.values(found); setPictures(found);
    });
    return () => { current = false; made.forEach((url) => URL.revokeObjectURL(url)); };
  }, [owner, list]);
  return pictures;
}
