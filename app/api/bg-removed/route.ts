import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/getCurrentUser";
import { signUpload } from "@/lib/cloudinary";
import { markCloudCopies } from "@/lib/cloudCleanup";
import { serverErrorResponse } from "@/lib/apiError";
import { bgRemovedFolder } from "@/lib/bgRemovedAssets";

// The transparent WebM clips from AI background removal are a few MB each —
// too big for a serverless request body on most hosts. So this route never
// touches the file: POST hands back a signed upload ticket and the browser
// uploads straight to Cloudinary; DELETE marks assets for later deletion.
export const runtime = "nodejs";

// POST /api/bg-removed — returns a signed ticket for a direct browser →
// Cloudinary upload, scoped to this user's own folder.
export async function POST(req: NextRequest) {
  const user = await getCurrentUser(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const signed = signUpload(bgRemovedFolder(user.id));
  if (!signed) {
    // Background removal still works — it just won't sync across devices.
    return NextResponse.json({ error: "Cloud sync is not configured." }, { status: 503 });
  }
  return NextResponse.json(signed);
}

// DELETE /api/bg-removed — body { publicIds: string[] }. For assets whose
// clip was removed; they are deleted some days later unless a project uses them.
export async function DELETE(req: NextRequest) {
  const user = await getCurrentUser(req);
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  try {
    const body = await req.json().catch(() => ({}));
    const publicIds: string[] = Array.isArray(body.publicIds)
      ? body.publicIds.filter((x: unknown): x is string => typeof x === "string")
      : [];
    // Only ever touch this user's own folder.
    const owned = publicIds.filter((id) => id.startsWith(`${bgRemovedFolder(user.id)}/`));
    await markCloudCopies(user.id, owned);
    return NextResponse.json({ ok: true, marked: owned.length });
  } catch (err) {
    console.error("[api/bg-removed DELETE]", err);
    return serverErrorResponse("Could not clean up synced clips.", err);
  }
}
