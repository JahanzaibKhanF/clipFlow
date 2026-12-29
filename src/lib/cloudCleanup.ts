import { cloudinaryDelete } from "./cloudinary";
import { sql } from "./db";

/**
 * Cloud copies of background-removed clips outlive the clip: "undo" can bring it back, also after a save. A copy
 * that a project no longer uses is only marked. It is deleted days later, and only when no project uses it.
 * Without the table (db/2026-12-29-additions.sql) nothing is ever deleted: that costs space, not work.
 * None of this may make a save fail.
 */
export const KEEP_CLOUD_COPY_DAYS = 7;
const AT_ONCE = 5;

export async function markCloudCopies(userId: string, unused: string[], used: string[] = []): Promise<void> {
  try {
    if (unused.length > 0) {
      await sql`
        INSERT INTO cloud_deletions (public_id, user_id) SELECT unnest(${unused}::text[]), ${userId}::uuid
        ON CONFLICT (public_id) DO UPDATE SET marked_at = now()
      `;
    }
    if (used.length > 0) await sql`DELETE FROM cloud_deletions WHERE public_id = ANY(${used}::text[]) AND user_id = ${userId}`;
  } catch (err) {
    console.warn("[cloudCleanup] WARNING: could not mark cloud copies; they are kept.", (err as Error).message);
  }
}

/** Deletes a few copies whose time is over. Called when somebody lists their projects. */
export async function deleteOldCloudCopies(): Promise<void> {
  try {
    // Taking them starts their time again. So two requests never take the same ones, and what could not be deleted is
    // tried again later. A copy that is in use again, for whatever reason, only leaves the list.
    const due = await sql`
      UPDATE cloud_deletions d SET marked_at = now()
      WHERE d.public_id IN (
        SELECT public_id FROM cloud_deletions WHERE marked_at < now() - make_interval(days => ${KEEP_CLOUD_COPY_DAYS})
        ORDER BY marked_at LIMIT ${AT_ONCE} FOR UPDATE SKIP LOCKED
      )
      RETURNING d.public_id, EXISTS (
        SELECT 1 FROM projects p WHERE p.user_id = d.user_id AND p.project_json @> jsonb_build_object('clips',
          jsonb_build_array(jsonb_build_object('bgRemoved', jsonb_build_object('publicId', d.public_id))))
      ) AS used
    `;
    if (due.length === 0) return;
    const failed = await cloudinaryDelete(due.filter((d) => !d.used).map((d) => d.public_id as string), "video");
    const done = due.map((d) => d.public_id as string).filter((id) => !failed.includes(id));
    if (done.length > 0) await sql`DELETE FROM cloud_deletions WHERE public_id = ANY(${done}::text[])`;
  } catch (err) {
    console.warn("[cloudCleanup] WARNING: could not clean up cloud copies.", (err as Error).message);
  }
}
