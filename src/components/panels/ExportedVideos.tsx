"use client";

/** The exported videos kept in this browser (at most MAX_EXPORTS): how much space they use, watch, download, delete. */
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import { useAppDetailsContext } from "../../context/useAppContext";
import { useAuth } from "../../context/useAuthContext";
import { deleteRecentVideos, EXPORTS_CHANGED, listOwnExports, lowStorageText, MAX_EXPORTS, readStorage, StorageState, StoredVideo } from "../../utils/recentVideosStore";
import { formatVideoSize } from "../../utils/formatVideoSize";
import { saveFile } from "../../utils/saveFile";
import { Download, Play, Trash2 } from "@/utils/icons";
import SectionLabel from "../ui/SectionLabel";
import Button from "../ui/Button";

const ICON_BUTTON = "w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-ink-muted hover:text-ink-primary hover:bg-studio-hover cursor-pointer";

export default function ExportedVideos() {
  const { setProcessedVideoLink, setIsShowProcessedVideo } = useAppDetailsContext();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [videos, setVideos] = useState<StoredVideo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [storage, setStorage] = useState<StorageState | null>(null);

  const load = useCallback(async () => {
    try { setVideos(await listOwnExports(userId)); setFailed(false); } catch { setFailed(true); }
    setStorage(await readStorage());
  }, [userId]);

  useEffect(() => {
    void load();
    window.addEventListener(EXPORTS_CHANGED, load);
    return () => window.removeEventListener(EXPORTS_CHANGED, load);
  }, [load]);

  const remove = async (list: StoredVideo[], question: string) => {
    if (!confirm(`${question} This can't be undone. Your projects are not touched.`)) return;
    try { await deleteRecentVideos(list.map((v) => v.id)); } catch { toast.error("Could not delete. Please try again."); }
    await load();
  };

  const watch = (v: StoredVideo) => {
    setProcessedVideoLink(URL.createObjectURL(v.blob));
    setIsShowProcessedVideo(true);
  };

  const used = (videos ?? []).reduce((sum, v) => sum + v.sizeBytes, 0);
  return (
    <section aria-label="Exported videos" className="mt-2 pt-1 border-t border-studio-border">
      <SectionLabel
        className="px-1"
        right={videos && videos.length > 0 && (
          <Button size="sm" variant="danger" onClick={() => remove(videos, `Delete all ${videos.length} exported videos from this browser?`)}>Delete all</Button>
        )}
      >
        Exported videos
      </SectionLabel>
      <p className="px-1 text-[11px] text-ink-muted leading-snug">
        {failed ? "Exported videos could not be read in this browser."
          : `${videos?.length ?? 0} of ${MAX_EXPORTS} kept in this browser · ${formatVideoSize(used)}`}
        {storage && <><br />All browser storage of ClipFlow: {formatVideoSize(storage.usage)} of {formatVideoSize(storage.quota)}</>}
      </p>
      {storage?.low && <p role="alert" className="mx-1 mt-2 px-2.5 py-2 rounded-lg bg-warning/10 border border-warning/25 text-[11px] text-warning leading-relaxed">{lowStorageText(storage)}</p>}
      <ul className="mt-1.5 flex flex-col gap-1">
        {(videos ?? []).map((v) => (
          <li key={v.id} className="flex items-center gap-0.5 p-1.5 rounded-lg bg-studio-raised">
            <span className="flex-1 min-w-0">
              <span className="block truncate text-[12px] font-semibold text-ink-primary">{v.name}</span>
              <span className="text-[10px] text-ink-muted">{new Date(v.createdAt).toLocaleString()} · {formatVideoSize(v.sizeBytes)}</span>
            </span>
            <button aria-label={`Watch ${v.name}`} title="Watch" onClick={() => watch(v)} className={ICON_BUTTON}><Play size={13} /></button>
            <button aria-label={`Download ${v.name}`} title="Download" onClick={() => saveFile(v.blob, v.name)} className={ICON_BUTTON}><Download size={13} /></button>
            <button aria-label={`Delete ${v.name}`} title="Delete exported video" onClick={() => remove([v], `Delete the exported video "${v.name}"?`)} className={ICON_BUTTON}><Trash2 size={13} /></button>
          </li>
        ))}
      </ul>
    </section>
  );
}
