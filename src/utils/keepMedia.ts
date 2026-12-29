import type { ClipDetails, ImageDetails } from "../types/types";

export type KnownMedia = { clips: Map<string, string>; images: Map<string, Pick<ImageDetails, "src" | "image">> };
/** An older state of the project with the media that has been linked since: undo must not unlink a file. */
export function keepMedia<T extends { clips: ClipDetails[]; images: ImageDetails[] }>(doc: T, known: KnownMedia): T {
  return {
    ...doc,
    clips: doc.clips.map((c) => (c.src ? c : { ...c, src: known.clips.get(c.id) ?? c.src })),
    images: doc.images.map((i) => (i.src ? i : { ...i, ...known.images.get(i.id) })),
  };
}
