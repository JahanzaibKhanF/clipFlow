/**
 * Shared render-job cancellation registry — single source of truth used by
 * both render engines (clientRender.ts's FFmpeg pipeline and
 * webCodecsRender.ts), so RenderButton.tsx's cancel button works no matter
 * which engine actually ended up running the job.
 */
const activeJobs = new Map<string, { cancelled: boolean }>();

const exportListeners = new Set<() => void>();
/** Called when an export begins: from then on the picture must stay what the user exported. Returns how to stop listening. */
export const onExportStart = (l: () => void) => { exportListeners.add(l); return () => { exportListeners.delete(l); }; };
export const exportStarts = () => exportListeners.forEach((l) => l());

export function registerJob(jobId: string) {
  activeJobs.set(jobId, { cancelled: false });
}

export function isJobCancelled(jobId: string): boolean {
  return activeJobs.get(jobId)?.cancelled ?? false;
}

export function cancelRenderJob(jobId: string) {
  const job = activeJobs.get(jobId);
  if (job) job.cancelled = true;
}

export function unregisterJob(jobId: string) {
  activeJobs.delete(jobId);
}
