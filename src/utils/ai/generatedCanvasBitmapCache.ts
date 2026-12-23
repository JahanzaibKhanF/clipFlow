/**
 * GeneratedCanvasBitmapCache — the one place that owns closing a generated-canvas
 * layer's cached ImageBitmap, shared by the live preview cache (CompositorCanvas.tsx)
 * and the export frame loop (webCodecsRender.ts). Pulled out specifically so "close
 * every replaced or unused ImageBitmap — no leaks" (Milestone 3 approval condition 3)
 * is enforced in exactly one place instead of two ad-hoc copies that could drift.
 */
export class GeneratedCanvasBitmapCache {
  private map = new Map<string, ImageBitmap | null>();

  get(id: string): ImageBitmap | null {
    return this.map.get(id) ?? null;
  }

  /** Replaces the cached bitmap for `id`, closing whatever was there before. */
  set(id: string, bmp: ImageBitmap): void {
    this.map.get(id)?.close();
    this.map.set(id, bmp);
  }

  /** Closes and removes the cached bitmap for `id` (a layer that no longer exists). */
  delete(id: string): void {
    this.map.get(id)?.close();
    this.map.delete(id);
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  /** Closes every cached bitmap — call once when the whole cache is torn down. */
  disposeAll(): void {
    for (const bmp of this.map.values()) bmp?.close();
    this.map.clear();
  }
}
