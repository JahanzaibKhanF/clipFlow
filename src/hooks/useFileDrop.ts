"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { droppedMediaFiles, type PickedMediaFile } from "../utils/pickMediaFiles";

/**
 * Files dropped anywhere on the page go to the prompt box. A drop beside it would otherwise make the browser open the
 * file and leave the project. Returns whether files are being dragged over the page.
 */
export function useFileDrop(onFiles: (files: PickedMediaFile[]) => void, ready: boolean): boolean {
  const [over, setOver] = useState(false), port = useRef({ onFiles, ready }); port.current = { onFiles, ready };
  useEffect(() => {
    const withFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const onOver = (e: DragEvent) => {
      if (!withFiles(e)) return;
      e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; setOver(port.current.ready);
    };
    const onLeave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const onDrop = (e: DragEvent) => {
      if (!withFiles(e)) return;
      e.preventDefault(); setOver(false);
      if (!port.current.ready) { toast.info("Files can be added when the current step is done.", { toastId: "clipflow-drop-later" }); return; }
      void droppedMediaFiles(e.dataTransfer!).then((files) => { if (files.length) port.current.onFiles(files); });
    };
    window.addEventListener("dragover", onOver); window.addEventListener("dragleave", onLeave); window.addEventListener("drop", onDrop);
    return () => { window.removeEventListener("dragover", onOver); window.removeEventListener("dragleave", onLeave); window.removeEventListener("drop", onDrop); };
  }, []);
  return over;
}
