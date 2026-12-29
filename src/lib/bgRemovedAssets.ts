/** Where this user's background-removed clips live in Cloudinary. */
export const bgRemovedFolder = (userId: string) => `clipflow/bg-removed/${userId}`;

/**
 * Cloudinary public_ids of the background-removed clips in a project's JSON, used to delete those files with
 * the clip or the project. The JSON comes from the browser, so an id outside this user's own folder is
 * ignored: otherwise anybody could make the server delete somebody else's file.
 */
export function ownBgPublicIds(projectJson: unknown, userId: string): string[] {
  const clips = (projectJson as { clips?: unknown } | null)?.clips;
  if (!Array.isArray(clips)) return [];
  return clips.map((c) => c?.bgRemoved?.publicId).filter((id): id is string => typeof id === "string" && id.startsWith(`${bgRemovedFolder(userId)}/`));
}
