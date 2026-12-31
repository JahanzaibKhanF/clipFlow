const EXTENSIONS = {
  video: ["mp4", "mov", "webm", "mkv", "avi", "m4v"],
  image: ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif"],
  audio: ["mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"],
};
export type MediaKind = keyof typeof EXTENSIONS;

/** `File.type` is sometimes empty for files from the File System Access API (seen on Linux), so the name decides then. */
export function mediaKind(file: { name: string; type: string }): MediaKind | "other" {
  const kinds = Object.keys(EXTENSIONS) as MediaKind[], ext = file.name.toLowerCase().split(".").pop() ?? "";
  return kinds.find((k) => file.type.startsWith(`${k}/`)) ?? kinds.find((k) => EXTENSIONS[k].includes(ext)) ?? "other";
}

/** The whole picture inside a frame, in the middle: top-left corner and scale. Never larger than `most` times its size. */
export function fitInside(width: number, height: number, frame: { width: number; height: number }, share = 1, most = Infinity) {
  const scale = Math.min(most, (frame.width * share) / width, (frame.height * share) / height);
  return { scale, x: (frame.width - width * scale) / 2, y: (frame.height - height * scale) / 2 };
}

/** Where music goes: after the music that is there, cut to the length of the video; from the beginning if there is no room. */
export function placeMusic(duration: number, musicEnd: number, videoLength: number): { start: number; end: number } {
  if (!videoLength) return { start: musicEnd, end: musicEnd + duration };
  const start = videoLength - musicEnd > 0.5 ? musicEnd : 0;
  return { start, end: Math.min(start + duration, videoLength) };
}
